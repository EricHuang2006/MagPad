export const FIELD = {width: 1080, height: 640, margin: 27, padRange: 30, step: 1 / 120};
export const CORE = {x: FIELD.width / 2, y: FIELD.height / 2, radius: 37, health: 240, repair: 18, lowFraction: .25};
export const GUARD = {
  health: 100, lowFraction: .25, radius: 15, speed: 495, positionResponse: 0.08, deadZone: 3.8, facingSpeed: 26,
  turnSpeed: 13, turnResponse: 0.055, shieldRadius: 37, shieldHalfAngle: Math.PI / 3,
  respawn: 4.5, protection: 0.9,
};
export const PLAYER_COLORS = {P1: '#64bdff', P2: '#ff737b', P3: '#62e5a0'};
export const ROLES = {shield: '盾兵', gunner: '槍手', assassin: '刺客'};
export const GUNNER = {cooldown: 0.45, muzzle: 25,
  bullet: {speed: 540, radius: 3.5, damage: 1, life: 0.92}};
export const ASSASSIN = {cooldown: 1.5, buffer: 0.25, duration: 0.17, speed: 1000, reach: 25, damage: 1, heal: 16};
export const FOOTPRINT = {spacing: 21, life: 1.4};
export const SHIELD_BASH = {
  damage: 0.5, approachSpeed: 70, closeApproachSpeed: 32, cooldown: 0.4,
  knockback: 185, stun: 0.24, bossResistance: 0.45,
};
// The shield keeps blocking during a lunge.
export const SHIELD_LUNGE = {
  cooldown: 2.5, buffer: 0.25, duration: 0.14, speed: 800, damage: 1, knockback: 390, stun: 0.6,
};

export const WAVE = {
  opening: 2.5, rest: 4.2, bossEvery: 5, startingCount: 4, extraPerPlayer: 3, maxEnemies: 38,
  spawnGap: 2.9, minSpawnGap: 1.85, spawnPacePerWave: 0.04, spawnPacePerPlayer: 0.04,
  maxActive: 10, extraActiveEvery: 2, entry: 0.95,
  speedPerWave: 0.033, maxSpeedScale: 1.95, bulletSpeedPerWave: 0.022, maxBulletSpeedScale: 1.55,
  ratePerWave: 0.045, ratePerPlayer: 0.075, maxRateScale: 2.15, firstShotDelay: 0.65,
  bossEscortFraction: 0.66, bossHealthPerPlayer: 2,
};

export const PROJECTILE = {life: 9, reboundSpeed: 1.13, reboundLife: 5, edge: 24};
export const SCORE = {block: 10, wave: 150};

export const ENEMIES = {
  shooter: {health: 1, radius: 16, color: '#ffb964', speed: 104, range: 233, cooldown: 2.35, impact: 16,
    bullet: {speed: 148, radius: 4.5, damage: 16, reflected: 1}, reward: 100},
  rapid: {health: 1, radius: 13, color: '#ffe288', speed: 132, range: 220, cooldown: 0.98, impact: 10,
    bullet: {speed: 164, radius: 3.3, damage: 8, reflected: 1}, reward: 135},
  heavy: {health: 2, radius: 23, color: '#ff7856', speed: 66, range: 205, cooldown: 3.3, impact: 32,
    bullet: {speed: 118, radius: 7.7, damage: 32, reflected: 2}, reward: 200},
  charger: {health: 2, radius: 17, color: '#ff636e', speed: 172, dash: 315, dashRange: 202,
    windup: 0.45, impact: 27, knockback: 320, knockTime: 0.42, reward: 180},
  sniper: {health: 1, radius: 17, color: '#eb95f4', speed: 91, range: 279, cooldown: 3.5, windup: 0.84, impact: 18,
    bullet: {speed: 330, radius: 4.1, damage: 23, reflected: 2}, reward: 235},
  boss: {health: 8, radius: 35, color: '#ff846b', speed: 63, range: 249, cooldown: 2.85, windup: 0.88, impact: 45,
    fanShots: 5, fanSpread: 0.22, ringShots: 12, bullet: {speed: 160, radius: 5.2, damage: 18, reflected: 2},
    reward: 1250},
};

export const ENEMY_DEBUTS = {2: ['rapid'], 3: ['charger', 'heavy'], 4: ['sniper']};

export function waveDifficulty(wave, players) {
  const boss = wave % WAVE.bossEvery === 0;
  const cleared = wave - 1;
  const teammates = players - 1;
  return {
    boss,
    count: Math.min(WAVE.maxEnemies, WAVE.startingCount + Math.floor(cleared * 0.85) +
      teammates * WAVE.extraPerPlayer),
    activeLimit: Math.min(WAVE.maxActive, players + 1 + Math.floor(cleared / WAVE.extraActiveEvery)),
    speed: Math.min(WAVE.maxSpeedScale, 1 + cleared * WAVE.speedPerWave),
    bulletSpeedScale: Math.min(WAVE.maxBulletSpeedScale, 1 + cleared * WAVE.bulletSpeedPerWave),
    rate: Math.min(WAVE.maxRateScale, 1 + cleared * WAVE.ratePerWave + teammates * WAVE.ratePerPlayer),
    gap: Math.max(WAVE.minSpawnGap, WAVE.spawnGap /
      (1 + cleared * WAVE.spawnPacePerWave + teammates * WAVE.spawnPacePerPlayer)),
  };
}
