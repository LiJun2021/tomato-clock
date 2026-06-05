// ── SVG Circular Progress Ring ──────────────────────────────

const CIRCUMFERENCE = 2 * Math.PI * 130; // r=130

export function createRing(svgElement) {
  const track = svgElement.querySelector('.timer-ring__track');
  const progress = svgElement.querySelector('.timer-ring__progress');

  // Initialize geometry
  track.setAttribute('stroke-dasharray', CIRCUMFERENCE);
  track.setAttribute('stroke-dashoffset', '0');
  progress.setAttribute('stroke-dasharray', CIRCUMFERENCE);
  progress.setAttribute('stroke-dashoffset', '0');

  return {
    update(remainingSeconds, totalSeconds, sessionType) {
      if (totalSeconds <= 0) {
        progress.setAttribute('stroke-dashoffset', '0');
        return;
      }

      const fraction = remainingSeconds / totalSeconds;
      const offset = CIRCUMFERENCE * (1 - fraction);
      progress.setAttribute('stroke-dashoffset', offset);

      // Toggle complete animation
      if (remainingSeconds <= 0) {
        progress.classList.add('timer-ring__progress--complete');
      } else {
        progress.classList.remove('timer-ring__progress--complete');
      }
    },

    reset() {
      progress.setAttribute('stroke-dashoffset', '0');
      progress.classList.remove('timer-ring__progress--complete');
    },
  };
}
