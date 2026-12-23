import {ASSASSIN, CORE, ENEMIES, ENEMY_DEBUTS, FIELD, FOOTPRINT, GUARD, GUNNER, PROJECTILE, SCORE,
  SHIELD_BASH, SHIELD_LUNGE, WAVE, waveDifficulty} from './config.js';

const TAU = 2 * Math.PI;
const EPSILON = 1e-7;
const DASHES = {assassin: ASSASSIN, shield: SHIELD_LUNGE};
const ARC_COSINE = Math.cos(GUARD.shieldHalfAngle);
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const mix = (from, to, fraction) => from + (to - from) * fraction;
export const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
export const mixAngle = (from, to, fraction) => from + angleDelta(from, to) * fraction;

function spawnGuard(guard, index, count) {
  const angle = -Math.PI / 2 + index * TAU / count;
  guard.x = guard.prevX = CORE.x + Math.cos(angle) * 91;
  guard.y = guard.prevY = CORE.y + Math.sin(angle) * 91;
  guard.angle = guard.prevAngle = angle;
  guard.vx = guard.vy = guard.walk = 0;
  guard.bashCooldown = 0;
  guard.abilityIn = 0;
  guard.dashRequest = null;
  guard.dash = null;
  guard.dashLanding = null;
  guard.stepDistance = 0;
  guard.stepSide = -1;
  guard.hp = GUARD.health;
  guard.respawn = 0;
  guard.protectedFor = GUARD.protection;
}

export function createRun(players, random = Math.random) {
  const guards = players.map((player, index) => {
    const {id, role = 'shield'} = typeof player === 'string' ? {id: player} : player;
    const guard = {id, role, stats: {blocks: 0, kills: 0, bashKills: 0, attackKills: 0, healing: 0, damage: 0}, flash: 0};
    spawnGuard(guard, index, players.length);
    return guard;
  });
  return {
    random, guards, core: {hp: CORE.health, flash: 0}, time: 0, wave: 0, cleared: 0,
    rest: WAVE.opening, spawnIn: 0, queued: [], enemies: [], bullets: [], events: [], footprints: [],
    score: 0, coreDamage: 0, finished: false, difficulty: null,
  };
}

export function remainingEnemies(run) {
  return run.queued.length + run.enemies.length;
}

export function targetOnField(x, y) {
  return {x: clamp(x, FIELD.margin, FIELD.width - FIELD.margin), y: clamp(y, FIELD.margin, FIELD.height - FIELD.margin)};
}

function effect(run, type, x, y, color) {
  run.events.push({type, x, y, color});
}

function leaveFootprints(run, guard, distance) {
  guard.stepDistance += distance;
  if (guard.stepDistance < FOOTPRINT.spacing) return;
  guard.stepDistance -= FOOTPRINT.spacing;
  const direction = Math.atan2(guard.vy, guard.vx);
  const dx = Math.cos(direction);
  const dy = Math.sin(direction);
  const offset = guard.stepSide * 7;
  const back = 10 + guard.stepDistance;
  const x = guard.x - dx * back - dy * offset;
  const y = guard.y - dy * back + dx * offset;
  run.footprints.push({x, y, direction, id: guard.id, expires: run.time + FOOTPRINT.life});
  guard.stepSide *= -1;
}

// A request made just before the cooldown ends waits for it.
export function requestDash(run, index, angle = null) {
  const guard = run.guards[index];
  const dash = DASHES[guard?.role];
  if (!dash || guard.hp <= 0) return;
  guard.dashRequest = {angle, expires: run.time + dash.buffer};
}

function moveDash(run, guard, dt) {
  const {cooldown, duration, speed} = DASHES[guard.role];
  if (guard.dashRequest && guard.dashRequest.expires < run.time) guard.dashRequest = null;
  if (guard.dashRequest && guard.abilityIn <= EPSILON) {
    guard.angle = guard.dashRequest.angle ?? guard.angle;
    guard.dashRequest = null;
    guard.abilityIn = cooldown;
    guard.dash = {left: duration, x: guard.x, y: guard.y, touched: new Set()};
    effect(run, 'dash', guard.x, guard.y, guard.id);
  }
  if (!guard.dash || guard.dash.left <= EPSILON) {
    guard.dash = null;
    return false;
  }

  const elapsed = Math.min(dt, guard.dash.left);
  const travel = elapsed * speed;
  const destination = targetOnField(guard.x + Math.cos(guard.angle) * travel, guard.y + Math.sin(guard.angle) * travel);
  guard.x = destination.x;
  guard.y = destination.y;
  guard.vx = (guard.x - guard.prevX) / dt;
  guard.vy = (guard.y - guard.prevY) / dt;
  guard.dash.left -= elapsed;
  return true;
}

function axisAfterDash(value, anchor, landing, limit) {
  if (value === anchor) return landing;
  const edge = value < anchor ? FIELD.margin : limit - FIELD.margin;
  return mix(landing, edge, (value - anchor) / (edge - anchor));
}

function moveGuard(run, guard, target, dt, index) {
  guard.prevX = guard.x;
  guard.prevY = guard.y;
  guard.prevAngle = guard.angle;
  guard.flash = Math.max(0, guard.flash - dt);
  guard.protectedFor = Math.max(0, guard.protectedFor - dt);
  guard.bashCooldown = Math.max(0, guard.bashCooldown - dt);
  if (guard.hp <= 0) {
    guard.respawn -= dt;
    if (guard.respawn <= 0) {
      spawnGuard(guard, index, run.guards.length);
      effect(run, 'respawn', guard.x, guard.y, guard.id);
    }
    return;
  }

  guard.abilityIn = Math.max(0, guard.abilityIn - dt);
  if (DASHES[guard.role] && moveDash(run, guard, dt)) {
    // The held input now points to the landing position. Further movement still reaches the field edges.
    if (guard.dash.left <= EPSILON) {
      guard.dashLanding = {x: guard.x, y: guard.y, input: target && targetOnField(target.x, target.y)};
    }
    return;
  }

  const landing = guard.dashLanding;
  if (landing && target) {
    const input = targetOnField(target.x, target.y);
    const anchor = landing.input ??= input;
    target = {
      x: axisAfterDash(input.x, anchor.x, landing.x, FIELD.width),
      y: axisAfterDash(input.y, anchor.y, landing.y, FIELD.height),
    };
  }

  const dx = target ? target.x - guard.x : 0;
  const dy = target ? target.y - guard.y : 0;
  const distance = Math.hypot(dx, dy);
  const speed = Math.min(GUARD.speed, Math.max(0, distance - GUARD.deadZone) / GUARD.positionResponse);
  guard.vx = distance > 0 ? dx * speed / distance : 0;
  guard.vy = distance > 0 ? dy * speed / distance : 0;
  guard.x += guard.vx * dt;
  guard.y += guard.vy * dt;
  guard.walk += speed * dt * 0.06;
  leaveFootprints(run, guard, speed * dt);
  if (speed > GUARD.facingSpeed) {
    const error = angleDelta(guard.angle, Math.atan2(guard.vy, guard.vx));
    const rotation = error * (1 - Math.exp(-dt / GUARD.turnResponse));
    guard.angle += clamp(rotation, -GUARD.turnSpeed * dt, GUARD.turnSpeed * dt);
  }
}

function beginWave(run) {
  run.wave++;
  const stage = waveDifficulty(run.wave, run.guards.length);
  run.difficulty = stage;
  const kinds = ['shooter'];
  for (const [wave, introduced] of Object.entries(ENEMY_DEBUTS)) {
    if (run.wave >= Number(wave)) kinds.push(...introduced);
  }
  const debut = ENEMY_DEBUTS[run.wave] ?? [];
  const firstEdge = Math.floor(run.random() * 4);
  const count = stage.boss ? Math.max(2, Math.floor(stage.count * WAVE.bossEscortFraction)) : stage.count;
  if (stage.boss) run.queued.push({kind: 'boss', edge: firstEdge});
  for (let index = 0; index < count; index++) {
    const kind = debut[index] ?? kinds[Math.floor(run.random() * kinds.length)];
    run.queued.push({kind, edge: (firstEdge + index + Number(stage.boss)) % 4});
  }
  run.spawnIn = 0;
  run.rest = null;
  effect(run, stage.boss ? 'boss-wave' : 'wave', CORE.x, CORE.y);
}

function spawnEnemy(run, {kind, edge}) {
  const info = ENEMIES[kind];
  const lane = mix(0.19, 0.81, run.random());
  const x = edge % 2 === 0 ? FIELD.width * lane : edge === 1 ? FIELD.width - 34 : 34;
  const y = edge % 2 === 1 ? FIELD.height * lane : edge === 0 ? 34 : FIELD.height - 34;
  const bonusHealth = kind === 'boss' ?
    (run.guards.length - 1) * WAVE.bossHealthPerPlayer + Math.floor(run.wave / WAVE.bossEvery) - 1 : 0;
  const health = info.health + bonusHealth;
  run.enemies.push({
    kind, x, y, prevX: x, prevY: y, hp: health, maxHp: health, entry: WAVE.entry,
    angle: Math.atan2(CORE.y - y, CORE.x - x), cooldown: WAVE.firstShotDelay * (1 + run.random()),
    aim: 0, pattern: 'fan', aimAngle: 0, stunned: 0, vx: 0, vy: 0, dash: false, flash: 0,
  });
}

function hitCore(run, damage, x, y) {
  const amount = Math.min(run.core.hp, damage);
  run.core.hp -= amount;
  run.coreDamage += amount;
  run.core.flash = 0.35;
  effect(run, 'core-hit', x, y, '#ff846b');
  if (run.core.hp <= 0) {
    run.finished = true;
    effect(run, 'end', CORE.x, CORE.y, '#ff846b');
  }
}

function hitGuard(run, guard, damage, x, y) {
  if (guard.protectedFor > 0) return;
  const amount = Math.min(guard.hp, damage);
  guard.hp -= amount;
  guard.stats.damage += amount;
  guard.protectedFor = GUARD.protection;
  guard.flash = 0.24;
  effect(run, 'guard-hit', x, y, guard.id);
  if (guard.hp <= 0) guard.respawn = GUARD.respawn;
}

function hitEnemy(run, enemy, damage, owner, killStat = null) {
  if (enemy.hp <= 0) return;
  enemy.hp -= damage;
  enemy.flash = 0.16;
  effect(run, enemy.hp > 0 ? 'armor' : 'destroy', enemy.x, enemy.y, ENEMIES[enemy.kind].color);
  if (enemy.hp <= 0) {
    run.score += ENEMIES[enemy.kind].reward;
    if (killStat) owner.stats[killStat]++;
  }
}

// The first intersection of a swept point with a circle. Bullet radii are added by callers.
function circleHit(x, y, dx, dy, radius) {
  const c = x * x + y * y - radius * radius;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  const b = x * dx + y * dy;
  const disc = b * b - a * c;
  if (a < EPSILON || b >= 0 || disc < 0) return null;
  const time = (-b - Math.sqrt(disc)) / a;
  return time >= 0 && time <= 1 ? time : null;
}

function shieldHit(x, y, dx, dy, guard, radius) {
  const outer = GUARD.shieldRadius + radius;
  const relativeX = x - guard.prevX;
  const relativeY = y - guard.prevY;
  const motionX = dx - (guard.x - guard.prevX);
  const motionY = dy - (guard.y - guard.prevY);
  if (Math.hypot(relativeX, relativeY) < outer - EPSILON) return null;
  const time = circleHit(relativeX, relativeY, motionX, motionY, outer);
  if (time === null) return null;
  const nx = (relativeX + time * motionX) / outer;
  const ny = (relativeY + time * motionY) / outer;
  const angle = mixAngle(guard.prevAngle, guard.angle, time);
  if (nx * Math.cos(angle) + ny * Math.sin(angle) < ARC_COSINE - EPSILON || motionX * nx + motionY * ny >= 0) {
    return null;
  }
  return {time, nx, ny, guard};
}

function hostileHit(run, x, y, dx, dy, vx, vy, radius) {
  let closest = null;
  const coreTime = circleHit(x - CORE.x, y - CORE.y, dx, dy, CORE.radius + radius);
  if (coreTime !== null) closest = {type: 'core', time: coreTime};
  for (const guard of run.guards) {
    // An assassin's dash stays active through its final movement step, letting incoming attacks pass through.
    if (guard.hp <= 0 || (guard.dash && guard.role === 'assassin')) continue;
    const shield = guard.role === 'shield' ? shieldHit(x, y, dx, dy, guard, radius) : null;
    if (shield && vx * shield.nx + vy * shield.ny < 0 && (!closest || shield.time <= closest.time)) {
      closest = {type: 'shield', ...shield};
    }
    const body = circleHit(x - guard.prevX, y - guard.prevY, dx - guard.x + guard.prevX,
      dy - guard.y + guard.prevY, GUARD.radius + radius);
    if (body !== null && (!closest || body < closest.time)) closest = {type: 'guard', guard, time: body};
  }
  return closest;
}

function block(run, guard, x, y) {
  guard.stats.blocks++;
  guard.flash = 0.15;
  run.score += SCORE.block;
  effect(run, 'block', x, y, guard.id);
}

function knockBack(enemy, vx, vy, stun) {
  enemy.vx = vx;
  enemy.vy = vy;
  enemy.stunned = stun;
  enemy.aim = 0;
  enemy.dash = false;
}

function canBash({guard, nx, ny}, approachSpeed = SHIELD_BASH.approachSpeed) {
  return guard.bashCooldown === 0 && guard.vx * nx + guard.vy * ny >= approachSpeed;
}

function bash(run, enemy, {guard, nx, ny, time}, {damage, knockback, stun} = SHIELD_BASH) {
  guard.bashCooldown = SHIELD_BASH.cooldown;
  guard.flash = 0.22;
  const x = mix(guard.prevX, guard.x, time) + nx * GUARD.shieldRadius;
  const y = mix(guard.prevY, guard.y, time) + ny * GUARD.shieldRadius;
  effect(run, 'bash', x, y, guard.id);
  hitEnemy(run, enemy, damage, guard, 'bashKills');
  const strength = enemy.kind === 'boss' ? SHIELD_BASH.bossResistance : 1;
  knockBack(enemy, nx * knockback * strength, ny * knockback * strength, stun * strength);
}

function closeBashContact(guard, enemy, radius, time) {
  const dx = mix(enemy.prevX - guard.prevX, enemy.x - guard.x, time);
  const dy = mix(enemy.prevY - guard.prevY, enemy.y - guard.y, time);
  const distance = Math.hypot(dx, dy);
  if (distance > GUARD.shieldRadius + radius) return null;

  const facing = time === 0 ? guard.prevAngle : guard.angle;
  const fx = Math.cos(facing);
  const fy = Math.sin(facing);
  const nx = distance > EPSILON ? dx / distance : fx;
  const ny = distance > EPSILON ? dy / distance : fy;
  const contact = {time, nx, ny, guard};
  return nx * fx + ny * fy >= ARC_COSINE - EPSILON && canBash(contact, SHIELD_BASH.closeApproachSpeed) ? contact : null;
}

function bashWithShield(run, guard) {
  if (guard.hp <= 0 || guard.bashCooldown > 0 || Math.hypot(guard.vx, guard.vy) < SHIELD_BASH.closeApproachSpeed) return;
  let first = null;
  let target = null;
  for (const enemy of run.enemies) {
    if (enemy.hp <= 0 || enemy.entry > 0 || enemy.stunned > 0) continue;
    const radius = ENEMIES[enemy.kind].radius;
    const sweep = shieldHit(enemy.prevX, enemy.prevY, enemy.x - enemy.prevX, enemy.y - enemy.prevY, guard, radius);
    // At close range the enemy can already be inside the shield's arc at the start of the step.
    const contact = sweep && canBash(sweep) ? sweep :
      closeBashContact(guard, enemy, radius, 0) ?? closeBashContact(guard, enemy, radius, 1);
    if (contact && (!first || contact.time < first.time)) {
      first = contact;
      target = enemy;
    }
  }
  if (first) bash(run, target, first);
}

function fireGunner(run, guard) {
  if (guard.abilityIn > 0) return;
  const dx = Math.cos(guard.angle);
  const dy = Math.sin(guard.angle);
  const x = guard.x + dx * GUNNER.muzzle;
  const y = guard.y + dy * GUNNER.muzzle;
  run.bullets.push({
    ...GUNNER.bullet, x, y, prevX: x, prevY: y, owner: guard, killStat: 'attackKills',
    vx: dx * GUNNER.bullet.speed, vy: dy * GUNNER.bullet.speed,
  });
  guard.abilityIn = GUNNER.cooldown;
  effect(run, 'gunfire', x, y, guard.id);
}

function dashContact(guard, target, radius, reach = ASSASSIN.reach) {
  const dx = target.prevX - guard.prevX;
  const dy = target.prevY - guard.prevY;
  return circleHit(dx, dy, target.x - guard.x - dx, target.y - guard.y - dy, reach + radius) !== null;
}

// A lunge bashes every enemy in front once, harder than walking into them.
function resolveLunge(run, guard) {
  const fx = Math.cos(guard.angle);
  const fy = Math.sin(guard.angle);
  for (const enemy of run.enemies) {
    if (enemy.hp <= 0 || enemy.entry > 0 || guard.dash.touched.has(enemy) ||
      !dashContact(guard, enemy, ENEMIES[enemy.kind].radius, GUARD.shieldRadius)) continue;
    const dx = enemy.x - guard.prevX;
    const dy = enemy.y - guard.prevY;
    const distance = Math.hypot(dx, dy);
    const nx = distance > EPSILON ? dx / distance : fx;
    const ny = distance > EPSILON ? dy / distance : fy;
    if (nx * fx + ny * fy < ARC_COSINE) continue;
    guard.dash.touched.add(enemy);
    bash(run, enemy, {guard, nx, ny, time: 1}, SHIELD_LUNGE);
  }
}

function resolveDash(run, guard) {
  if (guard.hp <= 0 || !guard.dash || (guard.vx === 0 && guard.vy === 0)) return;
  const {touched} = guard.dash;
  for (const enemy of run.enemies) {
    if (enemy.hp <= 0 || enemy.entry > 0 || touched.has(enemy) || !dashContact(guard, enemy, ENEMIES[enemy.kind].radius)) continue;
    touched.add(enemy);
    hitEnemy(run, enemy, ASSASSIN.damage, guard, 'attackKills');
    effect(run, 'dash-hit', enemy.x, enemy.y, guard.id);
  }
  for (const ally of run.guards) {
    if (ally === guard || ally.hp <= 0 || ally.hp >= GUARD.health || touched.has(ally) || !dashContact(guard, ally, GUARD.radius)) continue;
    touched.add(ally);
    const amount = Math.min(GUARD.health - ally.hp, ASSASSIN.heal);
    ally.hp += amount;
    guard.stats.healing += amount;
    effect(run, 'heal', ally.x, ally.y, '#98e8b3');
  }
}

function createBullet(run, enemy, angle) {
  const info = ENEMIES[enemy.kind];
  const speed = info.bullet.speed * run.difficulty.bulletSpeedScale;
  const x = enemy.x + Math.cos(angle) * info.radius;
  const y = enemy.y + Math.sin(angle) * info.radius;
  run.bullets.push({
    ...info.bullet, x, y, prevX: x, prevY: y, color: info.color,
    vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: PROJECTILE.life, owner: null,
  });
}

function fire(run, enemy) {
  const info = ENEMIES[enemy.kind];
  const angle = enemy.aimAngle;
  if (enemy.kind === 'boss') {
    const ring = enemy.pattern === 'ring';
    const count = ring ? info.ringShots : info.fanShots;
    for (let index = 0; index < count; index++) {
      createBullet(run, enemy, angle + (ring ? index * TAU / count : (index - (count - 1) / 2) * info.fanSpread));
    }
    enemy.pattern = ring ? 'fan' : 'ring';
  } else {
    createBullet(run, enemy, angle);
  }
  const cooldownScale = (enemy.kind === 'sniper' || enemy.kind === 'boss') ? 0.11 : 0.22;
  enemy.cooldown = info.cooldown * (1 + cooldownScale * run.random()) / run.difficulty.rate;
  effect(run, enemy.kind === 'boss' ? 'burst' : 'shot', enemy.x, enemy.y, info.color);
}

function moveCharger(run, enemy, info, distance, dt) {
  if (!enemy.dash && distance < info.dashRange && enemy.aim <= 0) {
    enemy.aim = info.windup;
    enemy.dash = true;
  }
  if (enemy.aim > 0) {
    enemy.aim -= dt;
    return;
  }
  const speed = (enemy.dash ? info.dash : info.speed) * Math.sqrt(run.difficulty.speed);
  const vx = Math.cos(enemy.angle) * speed;
  const vy = Math.sin(enemy.angle) * speed;
  const dx = vx * dt;
  const dy = vy * dt;
  const hit = hostileHit(run, enemy.x, enemy.y, dx, dy, vx, vy, info.radius);
  enemy.x += dx * (hit?.time ?? 1);
  enemy.y += dy * (hit?.time ?? 1);
  if (!hit) return;
  if (hit.type === 'core') {
    hitCore(run, info.impact, enemy.x, enemy.y);
    enemy.hp = 0;
  } else if (hit.type === 'shield') {
    block(run, hit.guard, hit.guard.x + hit.nx * GUARD.shieldRadius, hit.guard.y + hit.ny * GUARD.shieldRadius);
    if (canBash(hit)) {
      bash(run, enemy, hit);
    } else {
      hitEnemy(run, enemy, 1, hit.guard);
      knockBack(enemy, hit.nx * info.knockback, hit.ny * info.knockback, info.knockTime);
    }
  } else {
    const close = hit.guard.role === 'shield' ? closeBashContact(hit.guard, enemy, info.radius, 0) : null;
    if (close) {
      bash(run, enemy, close);
      return;
    }
    hitGuard(run, hit.guard, info.impact, enemy.x, enemy.y);
    // A ram glances off the body after dealing damage.
    const escape = Math.atan2(enemy.y - hit.guard.y, enemy.x - hit.guard.x) + Math.PI / 5;
    knockBack(enemy, Math.cos(escape) * info.knockback * 0.66,
      Math.sin(escape) * info.knockback * 0.66, info.knockTime);
  }
}

function moveEnemy(run, enemy, dt) {
  const info = ENEMIES[enemy.kind];
  enemy.prevX = enemy.x;
  enemy.prevY = enemy.y;
  enemy.flash = Math.max(0, enemy.flash - dt);
  if (enemy.entry > 0) {
    enemy.entry -= dt;
    return;
  }
  if (enemy.stunned > 0) {
    enemy.stunned -= dt;
    enemy.x = clamp(enemy.x + enemy.vx * dt, FIELD.margin, FIELD.width - FIELD.margin);
    enemy.y = clamp(enemy.y + enemy.vy * dt, FIELD.margin, FIELD.height - FIELD.margin);
    const drag = Math.exp(-4 * dt);
    enemy.vx *= drag;
    enemy.vy *= drag;
    return;
  }
  const dx = CORE.x - enemy.x;
  const dy = CORE.y - enemy.y;
  const distance = Math.hypot(dx, dy);
  enemy.angle = Math.atan2(dy, dx);
  if (enemy.kind === 'charger') {
    moveCharger(run, enemy, info, distance, dt);
    return;
  }
  if (distance < CORE.radius + info.radius) {
    hitCore(run, info.impact, enemy.x, enemy.y);
    enemy.hp = 0;
    return;
  }
  if (distance > info.range + 0.01) {
    const travel = Math.min(distance - info.range, info.speed * Math.sqrt(run.difficulty.speed) * dt);
    enemy.x += dx / distance * travel;
    enemy.y += dy / distance * travel;
  }
  if (enemy.aim > 0) {
    enemy.aim -= dt;
    if (enemy.aim <= 0) fire(run, enemy);
  } else {
    enemy.cooldown -= dt;
    if (enemy.cooldown <= 0) {
      enemy.aimAngle = enemy.angle;
      if (info.windup) enemy.aim = info.windup;
      else fire(run, enemy);
    }
  }
}

function moveFriendly(run, bullet, dx, dy, since) {
  let first = 1;
  let target = null;
  for (const enemy of run.enemies) {
    if (enemy.hp <= 0 || enemy.entry > 0) continue;
    const enemyX = mix(enemy.prevX, enemy.x, since);
    const enemyY = mix(enemy.prevY, enemy.y, since);
    const time = circleHit(bullet.x - enemyX, bullet.y - enemyY, dx - enemy.x + enemyX,
      dy - enemy.y + enemyY, ENEMIES[enemy.kind].radius + bullet.radius);
    if (time !== null && time <= first) {
      first = time;
      target = enemy;
    }
  }
  bullet.x += dx * first;
  bullet.y += dy * first;
  if (target) {
    hitEnemy(run, target, bullet.damage, bullet.owner, bullet.killStat);
    bullet.life = 0;
  }
}

function moveBullet(run, bullet, dt) {
  bullet.prevX = bullet.x;
  bullet.prevY = bullet.y;
  bullet.life -= dt;
  const dx = bullet.vx * dt;
  const dy = bullet.vy * dt;
  if (bullet.owner) {
    moveFriendly(run, bullet, dx, dy, 0);
    return;
  }
  const hit = hostileHit(run, bullet.x, bullet.y, dx, dy, bullet.vx, bullet.vy, bullet.radius);
  bullet.x += dx * (hit?.time ?? 1);
  bullet.y += dy * (hit?.time ?? 1);
  if (!hit) return;
  if (hit.type === 'shield') {
    const dot = bullet.vx * hit.nx + bullet.vy * hit.ny;
    bullet.vx = (bullet.vx - 2 * dot * hit.nx) * PROJECTILE.reboundSpeed;
    bullet.vy = (bullet.vy - 2 * dot * hit.ny) * PROJECTILE.reboundSpeed;
    bullet.owner = hit.guard;
    bullet.damage = bullet.reflected;
    bullet.killStat = 'kills';
    bullet.life = PROJECTILE.reboundLife;
    const leftover = dt * (1 - hit.time);
    block(run, hit.guard, bullet.x, bullet.y);
    // Preserve the remaining sweep so a fast reflection can hit at close range.
    moveFriendly(run, bullet, bullet.vx * leftover, bullet.vy * leftover, hit.time);
  } else {
    if (hit.type === 'core') hitCore(run, bullet.damage, bullet.x, bullet.y);
    else hitGuard(run, hit.guard, bullet.damage, bullet.x, bullet.y);
    bullet.life = 0;
  }
}

function endWave(run) {
  run.cleared = run.wave;
  run.score += SCORE.wave * run.wave;
  run.core.hp = Math.min(CORE.health, run.core.hp + CORE.repair);
  run.bullets.length = 0;
  run.rest = WAVE.rest;
  effect(run, 'clear', CORE.x, CORE.y);
}

export function step(run, targets, dt = FIELD.step) {
  if (run.finished) return;
  run.time += dt;
  while (run.footprints[0]?.expires <= run.time) run.footprints.shift();
  run.core.flash = Math.max(0, run.core.flash - dt);
  run.guards.forEach((guard, index) => moveGuard(run, guard, targets[index], dt, index));
  if (run.rest !== null) {
    run.rest -= dt;
    if (run.rest <= 0) beginWave(run);
  }
  if (run.rest === null) {
    run.spawnIn = Math.max(0, run.spawnIn - dt);
    if (run.queued.length && run.spawnIn === 0 && run.enemies.length < run.difficulty.activeLimit) {
      spawnEnemy(run, run.queued.shift());
      run.spawnIn = run.difficulty.gap;
    }
    for (const enemy of run.enemies) {
      moveEnemy(run, enemy, dt);
      if (run.finished) return;
    }
  }
  for (const guard of run.guards) {
    if (guard.hp <= 0) continue;
    if (guard.role === 'shield') (guard.dash ? resolveLunge : bashWithShield)(run, guard);
    else if (guard.role === 'gunner') fireGunner(run, guard);
    else if (guard.role === 'assassin') resolveDash(run, guard);
  }
  for (const bullet of run.bullets) {
    moveBullet(run, bullet, dt);
    if (run.finished) return;
  }
  const edge = PROJECTILE.edge;
  run.enemies = run.enemies.filter(enemy => enemy.hp > 0);
  run.bullets = run.bullets.filter(bullet => bullet.life > 0 &&
    bullet.x > -edge && bullet.x < FIELD.width + edge && bullet.y > -edge && bullet.y < FIELD.height + edge);
  if (run.rest === null && !remainingEnemies(run)) endWave(run);
}
