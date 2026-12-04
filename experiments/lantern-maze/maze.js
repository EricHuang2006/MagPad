export const MAP = [
  '###############',
  '#G..#....+....#',
  '#.#.#.###.#.#.#',
  '#.#...#...#...#',
  '#.###.#.#.###.#',
  '#...#.....#~..#',
  '###.#.###.#.###',
  '#.+...#...#...#',
  '#.#.#.#.###.#.#',
  '#...#...+...#B#',
  '#.###.#####.#.#',
  '#...~.....#A..#',
  '###############',
];

export const CELL = 3.4;
export const RULES = {time: 60, step: 1 / 120, turn: 2.2, turnDeadZone: .16, padRange: 30, radius: 0.42,
  ghostSpeed: 5.6, runnerSpeed: 4.9, botSpeed: 4.05, reach: 2.05, halfAngle: 0.62, swing: 0.28};
export const PLATES = {boost: {duration: 1.8, speed: 1.55, cooldown: 5.5},
  slow: {duration: 2.1, speed: 0.55, cooldown: 3.8}};
export const COLORS = {P1: '#76caff', P2: '#ff9779', P3: '#b4e496', CPU: '#8df0ce'};
const DIRECTIONS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const SPAWNS = new Map();
export const PLATE_LAYOUT = [];

for (const [row, line] of MAP.entries()) {
  for (const [col, tile] of [...line].entries()) {
    const point = {x: (col + .5) * CELL, z: (row + .5) * CELL};
    if ('GAB'.includes(tile)) SPAWNS.set(tile, point);
    if (tile === '+' || tile === '~') PLATE_LAYOUT.push({...point, kind: tile === '+' ? 'boost' : 'slow'});
  }
}

export function createRun(players, ghostId = players[0], random = Math.random) {
  const runnerIds = players.filter(id => id !== ghostId);
  const actor = (id, position, angle, ghost, bot = false) => ({id, ...position, angle, ghost, bot,
    caught: false, swing: 0, effect: null, effectLeft: 0, plate: null, next: null, previousCell: null});
  const ghost = actor(ghostId, SPAWNS.get('G'), Math.PI / 2, true);
  const runners = runnerIds.length ? runnerIds.map((id, index) => actor(id, SPAWNS.get(index ? 'B' : 'A'), 0, false)) :
    [actor('CPU', SPAWNS.get('A'), 0, false, true)];
  return {ghost, runners, actors: [ghost, ...runners], plates: PLATE_LAYOUT.map(plate => ({...plate, readyAt: 0})),
    random, time: 0, winner: null, lastCaught: null};
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function inputAxis(value) {
  const strength = clamp((Math.abs(value) - .12) / .88, 0, 1);
  return Math.sign(value) * strength;
}

export function turnAxis(value, raw = value) {
  const deadZone = RULES.turnDeadZone;
  // Stop immediately at center, including while the shared input smoothing settles.
  if (Math.abs(raw) <= deadZone || Math.sign(raw) !== Math.sign(value)) return 0;
  const strength = clamp((Math.abs(value) - deadZone) / (1 - deadZone), 0, 1);
  return Math.sign(value) * strength * (.38 + .62 * strength);
}

export function angleDelta(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

function wallAt(col, row) {
  return (MAP[row]?.[col] ?? '#') === '#';
}

function canStand(x, z) {
  const radius = RULES.radius;
  for (let row = Math.floor((z - radius) / CELL); row <= Math.floor((z + radius) / CELL); row++) {
    for (let col = Math.floor((x - radius) / CELL); col <= Math.floor((x + radius) / CELL); col++) {
      if (!wallAt(col, row)) continue;
      const dx = x - clamp(x, col * CELL, (col + 1) * CELL);
      const dz = z - clamp(z, row * CELL, (row + 1) * CELL);
      if (dx * dx + dz * dz < radius * radius) return false;
    }
  }
  return true;
}

function move(actor, x, z) {
  if (canStand(x, actor.z)) actor.x = x;
  if (canStand(actor.x, z)) actor.z = z;
}

function clearPath(a, b) {
  let col = Math.floor(a.x / CELL);
  let row = Math.floor(a.z / CELL);
  const endCol = Math.floor(b.x / CELL);
  const endRow = Math.floor(b.z / CELL);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const stepX = Math.sign(dx);
  const stepZ = Math.sign(dz);
  const strideX = CELL / Math.abs(dx);
  const strideZ = CELL / Math.abs(dz);
  let nextX = dx ? ((col + (dx > 0 ? 1 : 0)) * CELL - a.x) / dx : Infinity;
  let nextZ = dz ? ((row + (dz > 0 ? 1 : 0)) * CELL - a.z) / dz : Infinity;
  while (col !== endCol || row !== endRow) {
    if (row === endRow || (col !== endCol && nextX < nextZ)) {
      col += stepX;
      nextX += strideX;
    } else {
      row += stepZ;
      nextZ += strideZ;
    }
    if (wallAt(col, row)) return false;
  }
  return true;
}

function chooseBotCell(run, bot) {
  const col = Math.floor(bot.x / CELL);
  const row = Math.floor(bot.z / CELL);
  let best = null;
  let highest = -Infinity;
  for (const [dx, dz] of DIRECTIONS) {
    const c = col + dx;
    const r = row + dz;
    if (wallAt(c, r)) continue;
    const x = (c + .5) * CELL;
    const z = (r + .5) * CELL;
    const tile = MAP[r][c];
    const previous = bot.previousCell?.col === c && bot.previousCell?.row === r;
    const score = Math.hypot(x - run.ghost.x, z - run.ghost.z) + run.random() * 3 - (previous ? 6 : 0) +
      (tile === '+' ? 2 : tile === '~' ? -3 : 0);
    if (score > highest) {
      highest = score;
      best = {x, z};
    }
  }
  bot.previousCell = {col, row};
  return best;
}

function moveBot(run, bot, travel, dt) {
  bot.next ??= chooseBotCell(run, bot);
  if (!bot.next) return;
  const dx = bot.next.x - bot.x;
  const dz = bot.next.z - bot.z;
  const distance = Math.hypot(dx, dz);
  if (distance < .001) {
    bot.next = null;
    return;
  }
  const stride = Math.min(travel, distance) / distance;
  bot.angle += clamp(angleDelta(bot.angle, Math.atan2(dx, -dz)), -5 * dt, 5 * dt);
  move(bot, bot.x + dx * stride, bot.z + dz * stride);
}

function applyPlate(run, actor) {
  const plate = run.plates.find(tile => Math.hypot(actor.x - tile.x, actor.z - tile.z) < CELL * .37) ?? null;
  if (actor.plate === plate) return;
  actor.plate = plate;
  if (!plate || plate.readyAt > run.time) return;
  const rule = PLATES[plate.kind];
  actor.effect = plate.kind;
  actor.effectLeft = rule.duration;
  plate.readyAt = run.time + rule.cooldown;
}

function tryCatch(run) {
  const {ghost} = run;
  if (ghost.swing > 0) return;
  const forwardX = Math.sin(ghost.angle);
  const forwardZ = -Math.cos(ghost.angle);
  let closest = RULES.reach;
  let target = null;
  for (const runner of run.runners) {
    if (runner.caught) continue;
    const dx = runner.x - ghost.x;
    const dz = runner.z - ghost.z;
    const distance = Math.hypot(dx, dz);
    if (distance > closest || dx * forwardX + dz * forwardZ < distance * Math.cos(RULES.halfAngle)) continue;
    if (!clearPath(ghost, runner)) continue;
    closest = distance;
    target = runner;
  }
  if (target) {
    target.caught = true;
    ghost.swing = RULES.swing;
    run.lastCaught = target.id;
  }
}

export function step(run, controls, dt = RULES.step) {
  if (run.winner) return;
  run.time = Math.min(RULES.time, run.time + dt);
  for (const actor of run.actors) {
    if (actor.caught) continue;
    actor.swing = Math.max(0, actor.swing - dt);
    actor.effectLeft = Math.max(0, actor.effectLeft - dt);
    if (!actor.effectLeft) actor.effect = null;
    const speed = actor.bot ? RULES.botSpeed : actor.ghost ? RULES.ghostSpeed : RULES.runnerSpeed;
    const travel = speed * (PLATES[actor.effect]?.speed ?? 1) * dt;
    if (actor.bot) moveBot(run, actor, travel, dt);
    else {
      const {turn = 0, drive = 0} = controls[actor.id] ?? {};
      actor.angle += turn * RULES.turn * dt;
      const distance = drive * travel;
      move(actor, actor.x + Math.sin(actor.angle) * distance, actor.z - Math.cos(actor.angle) * distance);
    }
    applyPlate(run, actor);
  }
  tryCatch(run);
  if (run.runners.every(runner => runner.caught)) run.winner = 'ghost';
  else if (run.time >= RULES.time) run.winner = 'runners';
}
