/**
 * ============================================================================
 * generate-icons.js — 番茄钟应用图标生成器
 * ============================================================================
 *
 * 【整体作用】
 * 本脚本不依赖任何第三方图片处理库，纯手写二进制编码器，从零生成以下文件：
 *   1. icon.png       — 512×512 主应用图标
 *   2. tray-icon.png  — 32×32   系统托盘图标
 *   3. icon.ico       — 32×32   Windows .ico 格式（用于安装包）
 *
 * 【为什么手写而不用 Canvas/Skia？】
 * 保持零依赖——不需要安装 sharp、canvas 等 native 模块，Node.js 原生 Buffer 即可完成。
 *
 * 【数据流】
 *   像素数组 (RGBA Buffer)
 *     → PNG 编码 (签名 + IHDR + IDAT[deflate] + IEND)
 *     → ICO 封装 (ICO头 + 图像条目 + 嵌入的 PNG 数据)
 *     → 写入磁盘
 */

const fs = require('fs');
const path = require('path');

// ============================================================================
// 一、像素绘制 —— 用数学公式「画」出一个番茄形状
// ============================================================================

/**
 * 用纯像素计算生成一个番茄图标的 RGBA 原始数据。
 *
 * 【绘制思路】
 * 遍历 size×size 的每一个像素 (x, y)，用几何判断来决定该像素的颜色：
 *
 *   - 主体：红色圆形（圆心在画面正中，半径 = size × 0.44）
 *         颜色带轻微径向渐变（越靠近边缘越暗），模拟 3D 立体感。
 *
 *   - 叶子：绿色小椭圆形（位于圆形顶部正中偏上方）
 *         用一个椭圆距离公式判断像素是否在叶子区域内。
 *
 *   - 其他区域：完全透明（Alpha = 0）
 *
 * 【像素布局】
 *   (0,0) ──────────── (size,0)
 *   │                                │
 *   │         🍃 叶子                │
 *   │       ╭──────────╮           │
 *   │       │  红色圆形 │           │
 *   │       │  番茄主体 │           │
 *   │       ╰──────────╯           │
 *   │                                │
 *   (0,size) ──────── (size,size)
 *
 * @param {number} size - 图标宽高（像素），正方形
 * @returns {Buffer} RGBA 原始像素数据，长度 = size × size × 4
 */
function createTomatoIcon(size) {
  // 每个像素 4 字节：R、G、B、A，共 size×size 个像素
  const pixels = Buffer.alloc(size * size * 4);

  // 圆心坐标（画面正中央）
  const center = size / 2;

  // 番茄主体的半径（占画面宽度的 44%，留出边距）
  const radius = size * 0.44;

  // 叶子椭圆的半宽（用于水平方向的椭圆判断）
  const leafRadius = size * 0.08;

  // 逐行扫描
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 每个像素在 Buffer 中的起始索引（RGBA = 4 字节）
      const idx = (y * size + x) * 4;

      // 当前像素相对于圆心的偏移量
      const dx = x - center;
      const dy = y - center;

      // 当前像素到圆心的欧几里得距离
      const dist = Math.sqrt(dx * dx + dy * dy);

      // ── 判断 1：是否在番茄主体（红色圆形）内？ ──
      if (dist < radius) {
        // 径向渐变系数：圆心处 shade≈1（最亮），边缘处 shade≈0.75（略暗）
        // 这样让番茄看起来有球体的立体感
        const shade = 1 - (dist / radius) * 0.25;

        // 番茄红：R=231, G=76, B=60（经典 Pomodoro 红）
        pixels[idx]     = Math.floor(231 * shade);  // R — 红色通道
        pixels[idx + 1] = Math.floor(76 * shade);   // G — 绿色通道
        pixels[idx + 2] = Math.floor(60 * shade);   // B — 蓝色通道
        pixels[idx + 3] = 255;                       // A — 完全不透明
      }

      // ── 判断 2：是否在叶子（绿色椭圆）内？ ──
      // 叶子位置：圆形顶部正上方，水平宽度约 3×leafRadius，垂直从圆顶向上延伸约 size×0.12
      else if (dx > -leafRadius * 3 && dx < leafRadius * 3 &&                          // 水平范围约束
               dy < -(radius - 2) && dy > -(radius + size * 0.12)) {                   // 垂直范围约束（圆顶以上）

        // 椭圆距离公式（归一化到 [0,1] 区间，<1 表示在椭圆内）
        // |dx| / 半宽  +  |dy| / 半高，这是菱形/椭圆的一个近似
        const leafDist = Math.abs(dx) / (leafRadius * 3) + Math.abs(dy + radius) / (size * 0.12);

        if (leafDist < 1) {
          // 叶子绿
          pixels[idx]     = 39;   // R
          pixels[idx + 1] = 174;  // G
          pixels[idx + 2] = 96;   // B
          pixels[idx + 3] = 255;  // A — 不透明
        }
        // 椭圆判断失败 → 保持透明（Buffer 初始化时默认为 0，即 RGBA(0,0,0,0)）
      }

      // 两个判断都不满足 → 透明背景，不做任何操作
    }
  }

  // 将像素 Buffer 编码为 PNG 文件格式
  return encodePNG(size, size, pixels);
}

// ============================================================================
// 二、PNG 编码器 —— 把 RGBA 像素变成合法的 .png 文件
// ============================================================================

/**
 * 【PNG 文件格式简述】
 * PNG 文件由以下部分组成（按顺序）：
 *
 *   ┌──────────────────────────────────────┐
 *   │ 8 字节 PNG 签名                      │  固定魔数，标识"我是 PNG"
 *   ├──────────────────────────────────────┤
 *   │ IHDR 块（图像头）                    │  宽、高、色深、颜色类型等元信息
 *   ├──────────────────────────────────────┤
 *   │ IDAT 块（图像数据）                  │  压缩后的像素数据（zlib/deflate）
 *   │   ... 可以有多个 IDAT 块 ...        │
 *   ├──────────────────────────────────────┤
 *   │ IEND 块（图像结束标记）              │  空数据，仅表示 PNG 文件到此结束
 *   └──────────────────────────────────────┘
 *
 * 【每个 Chunk（块）的结构】
 *   ┌──────────┬──────────┬──────────┬──────────┐
 *   │ 4 字节    │ 4 字节    │ N 字节   │ 4 字节    │
 *   │ 数据长度  │ 类型名    │ 数据     │ CRC32     │
 *   │ (大端)   │ (ASCII)  │          │ 校验      │
 *   └──────────┴──────────┴──────────┴──────────┘
 */

/**
 * 将 RGBA 原始像素数据编码为完整的 PNG 文件 Buffer。
 * @param {number} width - 图像宽度
 * @param {number} height - 图像高度
 * @param {Buffer} rgba - RGBA 像素数据
 * @returns {Buffer} 完整 PNG 文件
 */
function encodePNG(width, height, rgba) {
  // ── PNG 文件签名（8 字节固定魔数）──
  // 十进制: 137 80 78 71 13 10 26 10
  // 这个签名用来识别 PNG 文件，任何合法的 PNG 文件都以这 8 个字节开头
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // ── IHDR 块（Image Header，图像头）──
  // IHDR 块数据固定 13 字节，包含图像的基本元信息
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);   // 字节 0-3:  图像宽度（Big-Endian 32位无符号整数）
  ihdr.writeUInt32BE(height, 4);  // 字节 4-7:  图像高度
  ihdr[8] = 8;                     // 字节 8:    位深度 = 8（每个通道 8 位，即 256 级）
  ihdr[9] = 6;                     // 字节 9:    颜色类型 = 6（RGBA，真彩色 + Alpha 通道）
  ihdr[10] = 0;                    // 字节 10:   压缩方法 = 0（deflate）
  ihdr[11] = 0;                    // 字节 11:   滤波方法 = 0
  ihdr[12] = 0;                    // 字节 12:   隔行扫描 = 0（无隔行）

  // ── 准备 IDAT 原始数据 ──
  // PNG 在压缩前，每行像素数据前要加一个"滤波字节"
  // 这里滤波方式统一为 0（None，不做滤波），即每行前面加一个 0x00
  // 所以每行数据 = 1 字节(滤波类型=0) + width×4 字节(RGBA)
  const rawData = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    // 每行的第一个字节 = 滤波类型（0 = None，原始数据不做变换）
    rawData[y * (1 + width * 4)] = 0;

    // 把这一行的 RGBA 数据拷贝到 rawData 中（跳过第一个滤波字节）
    rgba.copy(
      rawData,                        // 目标 Buffer
      y * (1 + width * 4) + 1,       // 目标起始偏移（跳过滤波字节）
      y * width * 4,                  // 源起始偏移（该行第一个像素）
      (y + 1) * width * 4             // 源结束偏移（该行最后一个像素之后）
    );
  }

  // ── 对原始数据进行 deflate 压缩 ──
  const deflated = deflateSync(rawData);

  // ── 组装完整 PNG 文件 ──
  return Buffer.concat([
    signature,                         // 1. PNG 签名
    createChunk('IHDR', ihdr),         // 2. 图像头块
    createChunk('IDAT', deflated),     // 3. 图像数据块（压缩后）
    createChunk('IEND', Buffer.alloc(0)), // 4. 图像结束块（空数据）
  ]);
}

/**
 * 创建一个 PNG Chunk（块）。
 *
 * 【Chunk 结构回顾】
 *   4字节(数据长度) + 4字节(类型名) + N字节(数据) + 4字节(CRC32校验)
 *
 * CRC32 的计算范围：仅类型名 + 数据（不包含长度字段本身）
 *
 * @param {string} type - 块类型，如 'IHDR', 'IDAT', 'IEND'（4个ASCII字符）
 * @param {Buffer} data - 块数据
 * @returns {Buffer} 完整的块
 */
function createChunk(type, data) {
  // 数据长度（4 字节，Big-Endian）
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  // 类型名（4 字节，ASCII 编码）
  const typeBuffer = Buffer.from(type, 'ascii');

  // 计算 CRC32 校验值
  // 校验范围 = 类型名 + 数据（不含长度字段）
  const crcData = Buffer.concat([typeBuffer, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcData), 0);

  // 拼接：长度 + 类型 + 数据 + CRC
  return Buffer.concat([length, typeBuffer, data, crc]);
}

// ============================================================================
// 三、Deflate 压缩（存储模式）—— 把数据包装成 zlib/deflate 格式
// ============================================================================

/**
 * 【Deflate 压缩简述】
 * deflate 是 PNG 使用的压缩算法，定义在 RFC 1951。
 * zlib 是包裹 deflate 的外层格式，定义在 RFC 1950。
 *
 * PNG 中的 IDAT 数据 = zlib 格式 = zlib头 + deflate原始数据 + Adler32校验
 *
 * 真正的 deflate 压缩需要实现 LZ77 + Huffman 编码，非常复杂。
 * 这里为了简洁，使用 deflate 的「存储模式」（BTYPE=00）——
 * 数据不做压缩，仅按 deflate 块格式包装。虽然文件会大一些，
 * 但实现简单，且图标也就几百 KB，完全可接受。
 *
 * 【Deflate 块结构（存储模式）】
 *   ┌──────────┬──────────┬──────────┬──────────┐
 *   │ 1 字节    │ 2 字节   │ 2 字节   │ 0~65535  │
 *   │ 块头      │ LEN      │ NLEN     │ 原始数据  │
 *   │ BFINAL+   │ 数据长度  │ 长度取反  │          │
 *   │ BTYPE     │          │ (校验)   │          │
 *   └──────────┴──────────┴──────────┴──────────┘
 *
 * 块头（1 字节）：bit 0-1 = BTYPE（00=存储），bit 2-6 保留，bit 7 = BFINAL（是否最后一块）
 */

/** deflate 块最大数据长度 */
const DEFLATE_CHUNK_SIZE = 65535; // 2^16 - 1

/**
 * 对数据进行 deflate 压缩（存储模式，不做实际压缩）+ zlib 包装。
 * @param {Buffer} data - 原始（未压缩的）PNG 行数据
 * @returns {Buffer} zlib(deflate(data))
 */
function deflateSync(data) {
  const blocks = [];

  // 数据可能超过 65535 字节，需要拆成多个 deflate 块
  for (let i = 0; i < data.length; i += DEFLATE_CHUNK_SIZE) {
    // 取出当前块的数据片段
    const chunk = data.subarray(i, Math.min(i + DEFLATE_CHUNK_SIZE, data.length));

    // 判断是否是最后一个块
    const isLast = i + DEFLATE_CHUNK_SIZE >= data.length;

    // ── 块头（1 字节）──
    // bit 0-1 = BTYPE = 00（不压缩/存储模式）
    // bit 7   = BFINAL（1 = 这是最后一块，0 = 后面还有块）
    const header = Buffer.alloc(1);
    header[0] = isLast ? 0x01 : 0x00;  // BFINAL=1, BTYPE=00 或 BFINAL=0, BTYPE=00

    // LEN：数据长度（2 字节，Little-Endian）
    const len = Buffer.alloc(2);
    len.writeUInt16LE(chunk.length, 0);

    // NLEN：数据长度的按位取反（用于校验，NLEN = 0xFFFF ^ LEN）
    const nlen = Buffer.alloc(2);
    nlen.writeUInt16LE(0xFFFF ^ chunk.length, 0);

    // 组装当前块：块头 + LEN + NLEN + 原始数据
    blocks.push(Buffer.concat([header, len, nlen, chunk]));
  }

  // ── Zlib 包装（RFC 1950）──
  // zlib 格式 = CMF(1字节) + FLG(1字节) + 压缩数据 + Adler32(4字节)

  // CMF（Compression Method and Flags）
  //   高 4 位 = 压缩方法（8 = deflate）
  //   低 4 位 = 窗口大小（7 = 32KB 窗口）
  const cmf = Buffer.from([0x78]); // 0x78 = 0111 1000 → CM=8(即deflate), CINFO=7(32KB窗口)

  // FLG（Flags）
  //   需要满足 (CMF*256 + FLG) % 31 == 0
  //   0x78 * 256 = 30720, 30720 + 0x01 = 30721, 30721 / 31 = 991 余 0 ✓
  const flg = Buffer.from([0x01]); // 压缩级别 0（不压缩），校验通过

  // 合并所有 deflate 块
  const raw = Buffer.concat(blocks);

  // ── Adler-32 校验（zlib 尾部）──
  const adler = adler32(data);  // 注意：校验的是原始未包装的数据
  const adlerBuf = Buffer.alloc(4);
  adlerBuf.writeUInt32BE(adler, 0);

  // 完整 zlib 格式：CMF + FLG + deflate数据 + Adler32
  return Buffer.concat([cmf, flg, raw, adlerBuf]);
}

// ============================================================================
// 四、CRC32 与 Adler32 —— 两种校验和算法
// ============================================================================

/**
 * CRC32（Cyclic Redundancy Check，32位循环冗余校验）
 *
 * 【用途】PNG 每个 Chunk 的完整性校验。
 * 【原理】将数据视为一个巨大的二进制多项式，除以一个固定的生成多项式
 *        （0xEDB88320 即 IEEE 802.3 标准多项式），取余数作为校验值。
 * 【特点】对 burst error（连续位错误）检测能力极强，广泛用于网络和文件格式。
 *
 * 这里使用的是查表法的简化版本（逐位计算），性能足够处理小图标。
 *
 * @param {Buffer} data - 需要计算 CRC32 的数据
 * @returns {number} 32 位无符号 CRC 值
 */
function crc32(data) {
  // 初始值全 1（0xFFFFFFFF），这是 CRC32 的标准初始值
  let crc = 0xFFFFFFFF;

  for (let i = 0; i < data.length; i++) {
    // 将当前字节与 CRC 低 8 位异或
    crc ^= data[i];

    // 逐位处理（共 8 位）
    // 如果最低位是 1：右移一位后与多项式异或
    // 如果最低位是 0：仅右移一位
    for (let j = 0; j < 8; j++) {
      if (crc & 1) {
        // 最低位为 1 → 右移并异或多项式（0xEDB88320 是多项式 0x04C11DB7 的位反转形式）
        crc = (crc >>> 1) ^ 0xEDB88320;
      } else {
        // 最低位为 0 → 仅右移
        crc >>>= 1;
      }
    }
  }

  // 最终异或全 1，并转为无符号 32 位整数
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/**
 * Adler-32 校验和
 *
 * 【用途】zlib 格式尾部校验（比 CRC32 快但可靠性略低）。
 * 【原理】
 *   将数据分成两部分累计：
 *     A = (1 + 所有字节之和) % 65521
 *     B = (每次迭代的 A 之和) % 65521
 *   最终结果 = B << 16 | A
 *
 *   65521 是小于 2^16 的最大素数，取它能最大程度减少碰撞。
 *
 * @param {Buffer} data - 需要计算 Adler32 的数据
 * @returns {number} 32 位 Adler 校验值
 */
function adler32(data) {
  let a = 1;  // A 初始值为 1
  let b = 0;  // B 初始值为 0

  for (let i = 0; i < data.length; i++) {
    // A = (A + 当前字节) mod 65521
    a = (a + data[i]) % 65521;
    // B = (B + 新的A) mod 65521
    b = (b + a) % 65521;
  }

  // 拼成 32 位：高 16 位 = B，低 16 位 = A
  return (b << 16) | a;
}

// ============================================================================
// 五、ICO 格式封装 —— Windows 图标文件
// ============================================================================

/**
 * 【ICO 文件格式简述】
 * 一个 .ico 文件就是一个容器，里面可以嵌入多张不同尺寸的 PNG 或 BMP 图像。
 * Windows 会根据使用场景（桌面、任务栏、资源管理器等）自动选择最合适的尺寸。
 *
 * 【ICO 文件结构】
 *   ┌──────────────────────────────────────┐
 *   │ ICO 文件头（6 字节）                  │
 *   │   2 字节: 保留（必须为 0）            │
 *   │   2 字节: 类型（1=ICO, 2=CUR）        │
 *   │   2 字节: 图像数量                    │
 *   ├──────────────────────────────────────┤
 *   │ 图像条目数组（每个 16 字节）           │
 *   │   1 字节: 宽度                       │
 *   │   1 字节: 高度                       │
 *   │   1 字节: 调色板颜色数               │
 *   │   1 字节: 保留                       │
 *   │   2 字节: 色彩平面数                 │
 *   │   2 字节: 每像素位数                 │
 *   │   4 字节: 图像数据大小（字节）        │
 *   │   4 字节: 图像数据在文件中的偏移量     │
 *   ├──────────────────────────────────────┤
 *   │ 实际图像数据（PNG 或 BMP 格式）       │
 *   └──────────────────────────────────────┘
 */

// ============================================================================
// 六、主流程 —— 生成所有图标并写入磁盘
// ============================================================================

// 资源输出目录
const assetsDir = path.join(__dirname, 'src', 'assets');

// 需要生成的 PNG 图标尺寸列表
const sizes = [
  { name: 'icon.png',       size: 512 }, // 主应用图标（高清），用于任务栏、桌面快捷方式
  { name: 'tray-icon.png',  size: 32  }, // 系统托盘图标（小尺寸），显示在右下角通知区域
];

// 逐个生成 PNG 文件
for (const { name, size } of sizes) {
  const pngBuffer = createTomatoIcon(size);         // 1. 绘制番茄像素
  fs.writeFileSync(path.join(assetsDir, name), pngBuffer); // 2. 写入文件
  console.log(`Created ${name} (${size}×${size})`);
}

// ── 额外生成 Windows .ico 文件 ──
// .ico 本质上就是把 PNG 数据包一层 ICO 头。
// 这里只嵌入一张 32×32 的图像。

const png32 = createTomatoIcon(32);  // 先生成 32×32 的 PNG 图像数据

// ICO 文件头（6 字节）
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);   // 字节 0-1: 保留字段，必须为 0
icoHeader.writeUInt16LE(1, 2);   // 字节 2-3: 类型 = 1（ICO 图标，2 表示光标文件）
icoHeader.writeUInt16LE(1, 4);   // 字节 4-5: 包含的图像数量 = 1

// ICO 图像条目（16 字节）—— 描述嵌入的 PNG 图像
const icoEntry = Buffer.alloc(16);
icoEntry[0] = 32;                            // 字节 0:   宽度 = 32px
icoEntry[1] = 32;                            // 字节 1:   高度 = 32px
icoEntry[2] = 0;                             // 字节 2:   调色板颜色数（0=不使用调色板，因为 PNG 是真彩色）
icoEntry[3] = 0;                             // 字节 3:   保留
icoEntry.writeUInt16LE(1, 4);                // 字节 4-5: 色彩平面数（通常为 1）
icoEntry.writeUInt16LE(32, 6);               // 字节 6-7: 每像素位数（32 = RGBA 各 8 位）
icoEntry.writeUInt32LE(png32.length, 8);     // 字节 8-11: 图像数据的字节大小
icoEntry.writeUInt32LE(22, 12);              // 字节 12-15: 图像数据在文件中的偏移量
                                               // 22 = 6(ICO头) + 16(条目1)
                                               // 即紧跟在头+条目之后

// 组装并写入 ICO 文件：头 + 条目 + PNG 数据
fs.writeFileSync(
  path.join(assetsDir, 'icon.ico'),
  Buffer.concat([icoHeader, icoEntry, png32])
);
console.log('Created icon.ico (32×32)');

console.log('Done! All icons generated.');
