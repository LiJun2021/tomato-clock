// ── Settings Panel ──────────────────────────────────────────

export function createSettingsPanel() {
  const panel = document.getElementById('settings-panel');
  const toggleBtn = document.getElementById('btn-settings-toggle');
  const saveBtn = document.getElementById('btn-save-settings');
  const cancelBtn = document.getElementById('btn-cancel-settings');

  // Input elements
  const inputs = {
    workDuration: document.getElementById('setting-work'),
    shortBreakDuration: document.getElementById('setting-short-break'),
    longBreakDuration: document.getElementById('setting-long-break'),
    longBreakInterval: document.getElementById('setting-interval'),
    soundEnabled: document.getElementById('setting-sound'),
    notificationEnabled: document.getElementById('setting-notification'),
  };

  let isOpen = false;
  let savedSettings = null;

  function open(settings) {
    savedSettings = { ...settings };
    // Populate fields
    inputs.workDuration.value = settings.workDuration;
    inputs.shortBreakDuration.value = settings.shortBreakDuration;
    inputs.longBreakDuration.value = settings.longBreakDuration;
    inputs.longBreakInterval.value = settings.longBreakInterval;
    inputs.soundEnabled.checked = settings.soundEnabled;
    inputs.notificationEnabled.checked = settings.notificationEnabled;

    panel.classList.add('settings-panel--open');
    isOpen = true;
  }

  function close() {
    panel.classList.remove('settings-panel--open');
    isOpen = false;
  }

  function getFormValues() {
    return {
      workDuration: Math.max(1, Math.min(120, parseInt(inputs.workDuration.value) || 25)),
      shortBreakDuration: Math.max(1, Math.min(60, parseInt(inputs.shortBreakDuration.value) || 5)),
      longBreakDuration: Math.max(1, Math.min(60, parseInt(inputs.longBreakDuration.value) || 15)),
      longBreakInterval: Math.max(1, Math.min(10, parseInt(inputs.longBreakInterval.value) || 4)),
      soundEnabled: inputs.soundEnabled.checked,
      notificationEnabled: inputs.notificationEnabled.checked,
    };
  }

  return {
    isOpen: () => isOpen,

    toggle(settings) {
      if (isOpen) {
        close();
      } else {
        open(settings);
      }
    },

    close() {
      close();
    },

    onSave(callback) {
      saveBtn.addEventListener('click', () => {
        const values = getFormValues();
        callback(values);
      });
    },

    onCancel(callback) {
      cancelBtn.addEventListener('click', () => {
        close();
        if (savedSettings) {
          // Restore previous values
          open(savedSettings);
          close();
        }
        if (callback) callback();
      });
    },

    onToggle(callback) {
      toggleBtn.addEventListener('click', callback);
    },
  };
}
