export const SHEET = {
  halfWidth: 2.6,
  width: 5.2,
  length: 17.6,
  launch: {
    minX: -2.05,
    maxX: 2.05,
    minZ: 0.55,
    dockZ: 2.45,
    restX: 0,
    restZ: 1.45,
    hogLine: 3.2,
    maxReachZ: 4.2,
  },
  house: {
    x: 0,
    z: 14.2,
    outerRadius: 2.0,
    midRadius: 1.38,
    innerRadius: 0.76,
    buttonRadius: 0.22,
  },
  backLine: 16.6,
  padRange: 30,
};

export const STONE = {
  radius: 0.3,
  restitution: 0.86,
  stopSpeed: 0.08,
  settleThreshold: 0.45,
  settleBonus: 0.18,
  maxSlideTime: 18,
};

export const PHYSICS = {
  step: 1 / 120,
  slideTimeScale: 0.78,
  baseDecel: 0.78,
  sweepFrictionMin: 0.42,
  sweepCurlAccel: 0.95,
  minTriggerVz: 1.25,
  launchGain: 0.52,
  launchBase: 2.15,
  minSpeed: 2.1,
  maxSpeed: 6.6,
  maxAngle: 0.28, // ~16 degrees
  sweepGrace: 0.22,
  historyWindow: 0.14,
};

export const SWEEP = {
  deadzoneSpeed: 0.8,
  fullMotionSpeed: 5.4,
  decayRate: 4.2,
  riseRate: 10.5,
  steerSmoothRate: 8.5,
  oscillationSpeed: 24,
  steerDeadzone: 0.18,
  steerSpan: 1.17,
};

export const CPU_DRAW = {
  speedReserve: 0.31,
  speedJitter: 0.12,
  sweepTolerance: 0.12,
  sweepRange: 1.45,
  maxSweepPower: 0.8,
  stopSweepingDistance: 0.5,
};

export const RULES = {
  ends: 3,
  stones1P: 3,
  stones2P: 3,
  stones3P: 2,
  endSummaryHold: 3.0,
  cpuAimDuration: 0.95,
};

export const PLAYERS = {
  P1: {label: 'P1', color: '#1aa698', rim: '#0d5c54', glow: '#a6f1d8'},
  P2: {label: 'P2', color: '#e45d45', rim: '#7c2a1c', glow: '#ffaf92'},
  P3: {label: 'P3', color: '#7868df', rim: '#3c3185', glow: '#c4bcff'},
  CPU: {label: '電腦', color: '#e0b342', rim: '#76510f', glow: '#ffe18a'},
};

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
