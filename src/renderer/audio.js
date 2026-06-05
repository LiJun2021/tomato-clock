// ── Audio Alert Player ─────────────────────────────────────
// Uses Web Audio API — generate pleasant chime sounds
// No external audio files needed.

export function createAudioPlayer() {
  let audioCtx = null;
  let enabled = true;

  function getContext() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    // Resume if suspended (browser autoplay policy)
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    return audioCtx;
  }

  /**
   * Play a pleasant chime sound.
   * @param {'work-end'|'break-end'} type
   */
  function playAlert(type) {
    if (!enabled) return;

    try {
      const ctx = getContext();
      const now = ctx.currentTime;

      // Different tone sequences for work-end vs break-end
      const notes = type === 'work-end'
        ? [523.25, 659.25, 783.99] // C5, E5, G5 — major chord, energetic
        : [523.25, 440.00, 349.23]; // C5, A4, F4 — descending, calming

      notes.forEach((freq, i) => {
        const startTime = now + i * 0.18;
        playTone(ctx, freq, startTime, 0.35, 0.3);
      });
    } catch (e) {
      // Audio not available — silently ignore
    }
  }

  function playTone(ctx, frequency, startTime, duration, volume) {
    const oscillator = ctx.createOscillator();
    const gainNode = ctx.createGain();

    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, startTime);

    // ADSR-like envelope
    gainNode.gain.setValueAtTime(0, startTime);
    gainNode.gain.linearRampToValueAtTime(volume, startTime + 0.02); // attack
    gainNode.gain.linearRampToValueAtTime(volume * 0.7, startTime + duration * 0.6); // sustain
    gainNode.gain.linearRampToValueAtTime(0, startTime + duration); // release

    oscillator.connect(gainNode);
    gainNode.connect(ctx.destination);

    oscillator.start(startTime);
    oscillator.stop(startTime + duration + 0.05);
  }

  return {
    playAlert,
    setEnabled(val) { enabled = val; },
    isEnabled() { return enabled; },
  };
}
