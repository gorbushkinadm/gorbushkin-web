const BUSY_PERIOD_MS = 10000;

let lastInputAt: number | undefined;

// Captured at the window, so a component that stops an event does not hide it
export function initActivityTracking() {
  window.addEventListener('keydown', markInput, { capture: true, passive: true });
  window.addEventListener('pointerdown', markInput, { capture: true, passive: true });
}

// The seller is working in the window right now, so the screen is not taken from them
export function getIsUserBusy() {
  return lastInputAt !== undefined && performance.now() - lastInputAt < BUSY_PERIOD_MS;
}

function markInput() {
  lastInputAt = performance.now();
}
