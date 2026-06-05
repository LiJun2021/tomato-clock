// ── App Orchestrator ────────────────────────────────────────
// Wires timer state machine to DOM, ring, audio, and persistence.
// Works in both Electron (IPC) and browser (fetch API) modes.

import { createTimer, States } from './timer.js';
import { createRing } from './ring.js';
import { createAudioPlayer } from './audio.js';
import { createSettingsPanel } from './settings-panel.js';

// ── DOM Elements ──────────────────────────────────────────
const timeDisplay = document.getElementById('time-display');
const stateLabel = document.getElementById('state-label');
const sessionDots = document.getElementById('session-dots');
const sessionLabel = document.getElementById('session-label');
const btnStart = document.getElementById('btn-start');
const btnPause = document.getElementById('btn-pause');
const btnReset = document.getElementById('btn-reset');
const svgRing = document.querySelector('.timer-ring');
const html = document.documentElement;

// ── Init modules ──────────────────────────────────────────
const ring = createRing(svgRing);
const audio = createAudioPlayer();
const settingsPanel = createSettingsPanel();

let timer = null;
let currentSettings = null;
let notificationPermission = 'default';

// ── API abstraction (Electron IPC vs Browser fetch) ──────
const api = {
  async getSettings() {
    if (window.pomodoroAPI) {
      return window.pomodoroAPI.getSettings();
    }
    const res = await fetch('/api/settings');
    return res.json();
  },

  async saveSettings(data) {
    if (window.pomodoroAPI) {
      return window.pomodoroAPI.saveSettings(data);
    }
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
  },

  notify(title, body) {
    if (window.pomodoroAPI) {
      window.pomodoroAPI.notify(title, body);
      return;
    }
    // Browser Notification API
    if (Notification.permission === 'granted') {
      new Notification(title, { body, silent: false });
    } else if (Notification.permission === 'default') {
      Notification.requestPermission().then(perm => {
        notificationPermission = perm;
        if (perm === 'granted') {
          new Notification(title, { body, silent: false });
        }
      });
    }
  },

  updateTrayTooltip(text) {
    if (window.pomodoroAPI) {
      window.pomodoroAPI.updateTrayTooltip(text);
    }
    // Browser: update page title
    document.title = `🍅 ${text}`;
  },

  updateTrayMenu(state) {
    if (window.pomodoroAPI) {
      window.pomodoroAPI.updateTrayMenu(state);
    }
  },
};

// ── Helpers ───────────────────────────────────────────────
function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateButtonStates(state) {
  switch (state) {
    case States.IDLE:
      btnStart.disabled = false;
      btnPause.disabled = true;
      btnReset.disabled = true;
      btnStart.querySelector('.btn__text').textContent = '开始';
      btnStart.querySelector('.btn__icon').textContent = '▶';
      break;
    case States.WORKING:
    case States.SHORT_BREAK:
    case States.LONG_BREAK:
      btnStart.disabled = true;
      btnPause.disabled = false;
      btnReset.disabled = false;
      btnPause.querySelector('.btn__text').textContent = '暂停';
      btnPause.querySelector('.btn__icon').textContent = '⏸';
      break;
    case States.PAUSED:
      btnStart.disabled = false;
      btnPause.disabled = false;
      btnReset.disabled = false;
      btnStart.querySelector('.btn__text').textContent = '继续';
      btnStart.querySelector('.btn__icon').textContent = '▶';
      btnPause.querySelector('.btn__text').textContent = '暂停';
      btnPause.querySelector('.btn__icon').textContent = '⏸';
      break;
  }
}

function updateStateLabel(state) {
  const labels = {
    [States.IDLE]: '就绪',
    [States.WORKING]: '专注',
    [States.SHORT_BREAK]: '短休息',
    [States.LONG_BREAK]: '长休息',
    [States.PAUSED]: '已暂停',
  };
  stateLabel.textContent = labels[state] || '';
}

function updateTheme(sessionType) {
  if (sessionType === 'short-break') {
    html.setAttribute('data-session', 'short-break');
  } else if (sessionType === 'long-break') {
    html.setAttribute('data-session', 'long-break');
  } else {
    html.setAttribute('data-session', 'work');
  }
}

function updateSessionDots(completedInCycle, interval) {
  const dots = sessionDots.querySelectorAll('.session-dot');
  dots.forEach((dot, i) => {
    dot.classList.remove('session-dot--filled', 'session-dot--current');
    if (i < completedInCycle) {
      dot.classList.add('session-dot--filled');
    } else if (i === completedInCycle && completedInCycle < interval) {
      dot.classList.add('session-dot--current');
    }
  });
  sessionLabel.textContent = `${completedInCycle} / ${interval} 轮`;
}

function getSessionTypeForState(state) {
  if (state === States.WORKING) return 'work';
  if (state === States.SHORT_BREAK) return 'short-break';
  if (state === States.LONG_BREAK) return 'long-break';
  return 'work';
}

// ── Timer event handlers ──────────────────────────────────
function onTick({ remainingSeconds, totalSeconds, state }) {
  timeDisplay.textContent = formatTime(remainingSeconds);
  ring.update(remainingSeconds, totalSeconds, getSessionTypeForState(state));

  const stateLabelText = state === States.WORKING ? '专注' :
    state === States.SHORT_BREAK ? '短休息' :
    state === States.LONG_BREAK ? '长休息' : '';
  api.updateTrayTooltip(`${formatTime(remainingSeconds)} (${stateLabelText})`);
}

function onStateChange({ state, remainingSeconds, totalSeconds, completedSessions, sessionCountInCycle }) {
  const interval = currentSettings.longBreakInterval;
  const sessionType = getSessionTypeForState(state);

  updateButtonStates(state);
  updateStateLabel(state);
  updateTheme(sessionType);
  updateSessionDots(sessionCountInCycle, interval);

  if (state === States.IDLE) {
    timeDisplay.textContent = formatTime(currentSettings.workDuration * 60);
    ring.reset();
    updateTheme('work');
    updateSessionDots(completedSessions % interval, interval);
    api.updateTrayTooltip('就绪');
    api.updateTrayMenu('IDLE');
  } else {
    timeDisplay.textContent = formatTime(remainingSeconds);
    ring.update(remainingSeconds, totalSeconds, sessionType);
    api.updateTrayMenu(state);
  }
}

function onTimerEnd({ state }) {
  if (!currentSettings.soundEnabled) return;

  if (state === States.WORKING) {
    audio.playAlert('work-end');
    if (currentSettings.notificationEnabled) {
      api.notify('🍅 专注时间结束！', '该休息一下了，起来走走或喝杯水吧。');
    }
  } else {
    audio.playAlert('break-end');
    if (currentSettings.notificationEnabled) {
      api.notify('☕ 休息结束！', '休息好了，开始下一轮专注吧。');
    }
  }
}

// ── Button handlers ───────────────────────────────────────
btnStart.addEventListener('click', () => {
  const currentState = timer.getState().state;
  if (currentState === States.PAUSED) {
    timer.resume();
  } else {
    timer.start();
  }
});

btnPause.addEventListener('click', () => {
  timer.pause();
});

btnReset.addEventListener('click', () => {
  timer.reset();
});

// ── Settings panel ────────────────────────────────────────
settingsPanel.onToggle(() => {
  settingsPanel.toggle(currentSettings);
});

settingsPanel.onSave(async (newSettings) => {
  currentSettings = newSettings;
  timer.setDurations(newSettings);
  audio.setEnabled(newSettings.soundEnabled);
  settingsPanel.close();

  await api.saveSettings(newSettings);

  const st = timer.getState();
  onStateChange({
    state: st.state,
    remainingSeconds: st.remainingSeconds,
    totalSeconds: st.totalSeconds,
    completedSessions: st.completedSessions,
    sessionCountInCycle: st.sessionCountInCycle,
  });
});

settingsPanel.onCancel(() => {
  settingsPanel.close();
});

// ── Tray actions from main process ────────────────────────
if (window.pomodoroAPI) {
  window.pomodoroAPI.onTrayAction((action) => {
    switch (action) {
      case 'pause': timer.pause(); break;
      case 'resume': timer.resume(); break;
      case 'reset': timer.reset(); break;
    }
  });
}

// ── Window controls ──────────────────────────────────────
document.getElementById('btn-minimize')?.addEventListener('click', () => {
  if (window.pomodoroAPI) {
    window.pomodoroAPI.minimizeWindow();
  }
});

document.getElementById('btn-close')?.addEventListener('click', () => {
  if (window.pomodoroAPI) {
    window.pomodoroAPI.closeWindow();
  }
});

// ── Environment-specific UI adjustments ──────────────────
// Hide Electron title bar buttons in browser mode
if (!window.pomodoroAPI) {
  const actions = document.querySelector('.title-bar__actions');
  if (actions) actions.style.display = 'none';
  // Make the whole title bar non-draggable
  const titleBar = document.querySelector('.title-bar');
  if (titleBar) {
    titleBar.style.webkitAppRegion = 'no-drag';
    titleBar.style.cursor = 'default';
  }
}

// ── Bootstrap ─────────────────────────────────────────────
async function init() {
  const defaults = {
    workDuration: 25,
    shortBreakDuration: 5,
    longBreakDuration: 15,
    longBreakInterval: 4,
    soundEnabled: true,
    notificationEnabled: true,
  };

  try {
    currentSettings = await api.getSettings();
  } catch (e) {
    currentSettings = { ...defaults };
  }

  timer = createTimer(currentSettings);
  audio.setEnabled(currentSettings.soundEnabled);

  timer.on('tick', onTick);
  timer.on('state-change', onStateChange);
  timer.on('timer-end', onTimerEnd);

  // Request notification permission early (browser mode)
  if (!window.pomodoroAPI && Notification.permission === 'default') {
    Notification.requestPermission().then(perm => {
      notificationPermission = perm;
    });
  }

  const st = timer.getState();
  const interval = currentSettings.longBreakInterval;
  timeDisplay.textContent = formatTime(currentSettings.workDuration * 60);
  updateButtonStates(States.IDLE);
  updateStateLabel(States.IDLE);
  updateTheme('work');
  updateSessionDots(st.completedSessions % interval, interval);
  ring.reset();
  api.updateTrayTooltip('就绪');
}

init();
