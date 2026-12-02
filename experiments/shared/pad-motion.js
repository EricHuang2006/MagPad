const STORAGE_KEY = 'magpad-motion-smoothing';
const HOLD_RADIUS_MM = 0.65;
const TRACKING_TIMEOUT_MS = 350;
const SLOW_RESPONSE_MS = 48;
const FAST_RESPONSE_MS = 18;
const FAST_DISTANCE_MM = 7;
const SETTLE_DISTANCE_MM = 0.01;

let smoothing = true;
try {
  smoothing = localStorage.getItem(STORAGE_KEY) !== 'off';
} catch (error) {
  console.warn('Could not read the MagPad motion setting.', error);
}

window.addEventListener('storage', event => {
  if (event.key === STORAGE_KEY || event.key === null) smoothing = event.newValue !== 'off';
});

export function motionSmoothingEnabled() {
  return smoothing;
}

export function setMotionSmoothing(enabled) {
  smoothing = enabled;
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off');
  } catch (error) {
    console.warn('Could not save the MagPad motion setting.', error);
  }
}

export class PadMotion {
  constructor() { this.reset(); }

  reset() {
    this.rawX = this.rawY = this.targetX = this.targetY = this.filteredX = this.filteredY = 0;
    this.lastSample = -Infinity;
    this.filteredAt = -Infinity;
  }

  update(x, y, now) {
    const freshStart = now - this.lastSample >= TRACKING_TIMEOUT_MS;
    this.rawX = x;
    this.rawY = y;
    this.lastSample = now;
    if (freshStart) {
      this.targetX = this.filteredX = x;
      this.targetY = this.filteredY = y;
      this.filteredAt = now;
      return;
    }

    this.advance(now);
    const dx = x - this.targetX;
    const dy = y - this.targetY;
    const distance = Math.hypot(dx, dy);
    if (distance <= HOLD_RADIUS_MM) return;
    // Keep the noise radius without making the target jump when it leaves that radius.
    const excess = 1 - HOLD_RADIUS_MM / distance;
    this.targetX += dx * excess;
    this.targetY += dy * excess;
  }

  advance(now) {
    if (!Number.isFinite(this.filteredAt) || now <= this.filteredAt) return;
    const elapsed = now - this.filteredAt;
    this.filteredAt = now;
    const dx = this.targetX - this.filteredX;
    const dy = this.targetY - this.filteredY;
    const distance = Math.hypot(dx, dy);
    if (distance <= SETTLE_DISTANCE_MM) {
      this.filteredX = this.targetX;
      this.filteredY = this.targetY;
      return;
    }
    // A large motion catches up faster than a small adjustment.
    const speedup = Math.min(1, distance / FAST_DISTANCE_MM);
    const response = SLOW_RESPONSE_MS + (FAST_RESPONSE_MS - SLOW_RESPONSE_MS) * speedup;
    const weight = 1 - Math.exp(-elapsed / response);
    this.filteredX += dx * weight;
    this.filteredY += dy * weight;
  }

  position(now) {
    this.advance(now);
    return smoothing ? {x: this.filteredX, y: this.filteredY} : {x: this.rawX, y: this.rawY};
  }
}
