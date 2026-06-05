// ── Pure Timer State Machine ────────────────────────────────
// Zero DOM dependencies — fully self-contained logic module.

const States = Object.freeze({
  IDLE: 'IDLE',
  WORKING: 'WORKING',
  SHORT_BREAK: 'SHORT_BREAK',
  LONG_BREAK: 'LONG_BREAK',
  PAUSED: 'PAUSED',
});

export function createTimer(config) {
  // config: { workDuration, shortBreakDuration, longBreakDuration, longBreakInterval }

  // ── Internal state ──────────────────────────────────────
  let state = States.IDLE;
  let previousState = null; // what to resume to after PAUSED
  let remainingSeconds = 0;
  let totalSeconds = 0;
  let completedSessions = 0; // total completed WORK sessions (all time)
  let sessionCountInCycle = 0; // completed WORK sessions in current cycle (0..interval)
  let intervalHandle = null;
  let targetEndTime = null; // for drift correction
  let durations = { ...config };

  // ── Event emitter (mini pub-sub) ──────────────────────
  const listeners = {};

  function on(event, cb) {
    if (!listeners[event]) listeners[event] = [];
    listeners[event].push(cb);
  }

  function off(event, cb) {
    if (!listeners[event]) return;
    listeners[event] = listeners[event].filter(fn => fn !== cb);
  }

  function emit(event, data) {
    if (!listeners[event]) return;
    for (const cb of listeners[event]) {
      try { cb(data); } catch (e) { /* swallow */ }
    }
  }

  // ── Helpers ────────────────────────────────────────────
  function clearTimer() {
    if (intervalHandle !== null) {
      clearInterval(intervalHandle);
      intervalHandle = null;
    }
    targetEndTime = null;
  }

  function startCountdown() {
    clearTimer();
    targetEndTime = Date.now() + remainingSeconds * 1000;
    intervalHandle = setInterval(tick, 200); // tick every 200ms for accurate display
  }

  function tick() {
    if (!targetEndTime) return;
    const now = Date.now();
    const newRemaining = Math.max(0, Math.ceil((targetEndTime - now) / 1000));

    if (newRemaining !== remainingSeconds) {
      remainingSeconds = newRemaining;
      emit('tick', { remainingSeconds, totalSeconds, state });
    }

    if (remainingSeconds <= 0) {
      handleTimerEnd();
    }
  }

  function handleTimerEnd() {
    clearTimer();
    emit('timer-end', { state, completedSessions, sessionCountInCycle });

    if (state === States.WORKING) {
      completedSessions++;
      sessionCountInCycle++;

      if (sessionCountInCycle >= durations.longBreakInterval) {
        sessionCountInCycle = 0;
        transitionTo(States.LONG_BREAK);
      } else {
        transitionTo(States.SHORT_BREAK);
      }
      // Auto-start break
      startCountdown();
    } else {
      // Break ended — return to IDLE
      transitionTo(States.IDLE);
    }
  }

  function transitionTo(newState) {
    const oldState = state;
    state = newState;

    switch (newState) {
      case States.WORKING:
        remainingSeconds = durations.workDuration * 60;
        totalSeconds = remainingSeconds;
        break;
      case States.SHORT_BREAK:
        remainingSeconds = durations.shortBreakDuration * 60;
        totalSeconds = remainingSeconds;
        break;
      case States.LONG_BREAK:
        remainingSeconds = durations.longBreakDuration * 60;
        totalSeconds = remainingSeconds;
        break;
      case States.IDLE:
        remainingSeconds = 0;
        totalSeconds = 0;
        previousState = null;
        clearTimer();
        break;
      case States.PAUSED:
        previousState = oldState;
        clearTimer();
        break;
    }

    emit('state-change', { state: newState, previousState: oldState, remainingSeconds, totalSeconds, completedSessions, sessionCountInCycle });
  }

  // ── Public API ──────────────────────────────────────────
  return {
    // Actions
    start() {
      if (state !== States.IDLE) return false;
      sessionCountInCycle = completedSessions % durations.longBreakInterval;
      transitionTo(States.WORKING);
      startCountdown();
      return true;
    },

    pause() {
      if (state !== States.WORKING && state !== States.SHORT_BREAK && state !== States.LONG_BREAK) return false;
      transitionTo(States.PAUSED);
      return true;
    },

    resume() {
      if (state !== States.PAUSED || !previousState) return false;
      const resumeTo = previousState;
      previousState = null;
      state = resumeTo;
      totalSeconds = remainingSeconds; // keep remaining, total for ring calc
      emit('state-change', { state, remainingSeconds, totalSeconds, completedSessions, sessionCountInCycle });
      startCountdown();
      return true;
    },

    reset() {
      if (state === States.IDLE) return false;
      clearTimer();
      transitionTo(States.IDLE);
      return true;
    },

    // Duration update (only effective from IDLE)
    setDurations(d) {
      durations = { ...d };
      if (state === States.IDLE) {
        emit('state-change', { state, remainingSeconds: 0, totalSeconds: 0, completedSessions, sessionCountInCycle });
      }
    },

    // Getters
    getState() {
      return {
        state,
        previousState,
        remainingSeconds,
        totalSeconds,
        completedSessions,
        sessionCountInCycle,
      };
    },

    // Events
    on,
    off,
  };
}

export { States };
