import {ASSASSIN, CORE, ENEMIES, FIELD, FOOTPRINT, GUARD, PLAYER_COLORS, SHIELD_LUNGE} from './config.js';
import {mix, mixAngle} from './arena.js';

const {width: WIDTH, height: HEIGHT} = FIELD;
const TAU = 2 * Math.PI;
const enemyShells = {
  shooter: [[22, 0], [7, 14], [-13, 11], [-18, 0], [-13, -11], [7, -14]],
  rapid: [[18, 0], [-2, 14], [-12, 14], [-5, 0], [-12, -14], [-2, -14]],
  heavy: [[21, -13], [21, 13], [10, 22], [-15, 20], [-23, 10], [-23, -10], [-15, -20], [10, -22]],
  charger: [[22, 0], [3, 10], [-2, 17], [-16, 10], [-11, 0], [-16, -10], [-2, -17], [3, -10]],
  sniper: [[24, 0], [3, 8], [-3, 16], [-16, 11], [-13, 0], [-16, -11], [-3, -16], [3, -8]],
  boss: [[33, -12], [22, -30], [-11, -33], [-32, -13], [-32, 13], [-11, 33], [22, 30], [33, 12]],
};
const guardShells = {
  P1: ['#426e84', '#a9cbd4'],
  P2: ['#934d48', '#e1a098'],
  P3: ['#4b765c', '#adcf9d'],
};
const enemyPaint = {
  shooter: ['#9c553e', '#d39056'],
  rapid: ['#78683e', '#c4a353'],
  heavy: ['#864339', '#b56850'],
  charger: ['#884b47', '#c37463'],
  sniper: ['#6f536b', '#af82a0'],
  boss: ['#773d36', '#a95e47'],
};

function line(ctx, x1, y1, x2, y2, color, width = 1) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function arc(ctx, x, y, radius, start, end, color, width) {
  ctx.beginPath();
  ctx.arc(x, y, radius, start, end);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function disk(ctx, x, y, radius, color) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function polygon(ctx, points, fill, stroke, width = 1) {
  ctx.beginPath();
  for (const [index, [x, y]] of points.entries()) {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function drawPlatformTrim(ctx, shape) {
  const offset = shape.map(([x, y]) => [x + 5, y + 11]);
  polygon(ctx, offset, '#557f79');
  polygon(ctx, shape, '#6d7964');
  const inner = [[56, 28], [1021, 28], [1048, 56], [1048, 575],
    [1016, 607], [64, 607], [31, 575], [31, 64]];
  polygon(ctx, inner, '#a9b39a', '#d7d6b4', 2);
  return inner;
}

function platformFloor() {
  const floor = document.createElement('canvas');
  floor.width = WIDTH;
  floor.height = HEIGHT;
  const ctx = floor.getContext('2d');
  ctx.fillStyle = '#6caaab';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  const waterFacets = [
    [[[0, 0], [340, 0], [470, 64], [0, 138]], '#8cbbbb'],
    [[[622, 0], [1080, 0], [1080, 195], [920, 94]], '#7db0ad'],
    [[[0, 291], [200, 488], [279, 640], [0, 640]], '#569597'],
    [[[0, 640], [416, 577], [872, 611], [1080, 492], [1080, 640]], '#519093'],
  ];
  for (const [points, color] of waterFacets) polygon(ctx, points, color);

  const shape = [[51, 17], [1025, 17], [1062, 54], [1062, 584],
    [1020, 621], [61, 621], [18, 583], [18, 60]];
  const inner = drawPlatformTrim(ctx, shape);
  ctx.save();
  // Keep all surface facets inside the platform while leaving the water visible around it.
  polygon(ctx, inner, '#a9b39a');
  ctx.clip();
  const facets = [
    [[[18, 19], [353, 24], [221, 208], [18, 295]], '#b7bea0'],
    [[[350, 19], [548, 19], [600, 220], [221, 208]], '#aeb99d'],
    [[[545, 22], [849, 19], [747, 237], [600, 220]], '#a2b194'],
    [[[845, 20], [1060, 20], [1060, 285], [747, 237]], '#bac09f'],
    [[[18, 293], [222, 208], [379, 409], [153, 476], [27, 407]], '#a0ad92'],
    [[[222, 208], [600, 220], [696, 435], [379, 409]], '#abb79a'],
    [[[600, 220], [747, 237], [1060, 285], [696, 435]], '#a7b497'],
    [[[1060, 286], [1060, 536], [893, 500], [696, 435]], '#9daf94'],
    [[[18, 406], [153, 476], [305, 622], [18, 622]], '#a7b49a'],
    [[[153, 476], [379, 409], [531, 622], [305, 622]], '#b5bea0'],
    [[[379, 409], [696, 435], [735, 621], [531, 622]], '#a2b095'],
    [[[696, 435], [893, 500], [1060, 536], [1060, 622], [735, 621]], '#aab69a'],
  ];
  for (const [points, color] of facets) polygon(ctx, points, color);
  ctx.restore();

  for (const radius of [89, 172, 255]) {
    arc(ctx, CORE.x, CORE.y + 2, radius, 0, TAU, '#5c766547', 3);
    arc(ctx, CORE.x, CORE.y, radius, 0, TAU, '#e3e0bd', radius === 172 ? 2.5 : 1.5);
  }
  for (let index = 0; index < 12; index++) {
    const angle = index * TAU / 12;
    const x = Math.cos(angle);
    const y = Math.sin(angle);
    arc(ctx, CORE.x, CORE.y, 262, angle + 0.12, angle + 0.36, '#6086779e', 4);
    line(ctx, CORE.x + x * 181, CORE.y + y * 181, CORE.x + x * 188,
      CORE.y + y * 188, '#668b7a', 2);
  }

  for (const [x, y, angle] of [
    [CORE.x, 36, 0], [WIDTH - 38, CORE.y, Math.PI / 2],
    [CORE.x, HEIGHT - 38, Math.PI], [36, CORE.y, -Math.PI / 2],
  ]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    polygon(ctx, [[-51, -12], [51, -12], [57, 1], [48, 12], [-48, 12], [-57, 1]],
      '#718673', '#d7d6b4', 2);
    polygon(ctx, [[-10, -4], [0, 6], [10, -4], [6, -4], [0, 1], [-6, -4]], '#f5cc92');
    for (const shift of [-37, -28, 27, 36]) line(ctx, shift, -4, shift + 4, 4, '#b4bc9c', 2);
    ctx.restore();
  }

  for (const [x, y, sx, sy] of [[62, 61, 1, 1], [WIDTH - 62, 61, -1, 1],
    [62, HEIGHT - 61, 1, -1], [WIDTH - 62, HEIGHT - 61, -1, -1]]) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx, sy);
    polygon(ctx, [[-13, 28], [-13, -2], [-1, -14], [81, -14], [81, -4], [12, -4], [-2, 11], [-2, 28]],
      '#7c917a', '#d7d6b4');
    for (let index = 0; index < 5; index++) {
      line(ctx, 20 + index * 9, -5, 15 + index * 9, -13, '#c08259', 3);
    }
    polygon(ctx, [[67, -12], [71, -12], [74, -8], [71, -5], [67, -5], [64, -8]], '#ecd7a7');
    ctx.restore();
  }
  for (const [x, y, width] of [[9, 9, 106], [954, 10, 84], [6, 607, 28], [876, 631, 120], [87, 632, 173]]) {
    polygon(ctx, [[x, y], [x + width * .8, y - 2], [x + width, y + 1], [x + width * .15, y + 3]], '#b3d2bc86');
  }
  return floor;
}

function drawCore(ctx, core, time, reducedMotion) {
  const low = core.hp <= CORE.health * CORE.lowFraction;
  const warning = core.flash > 0 || low;
  const phase = reducedMotion ? 0 : Math.sin(time * (low ? 6 : 2.8));
  const color = warning ? '#ff986e' : '#88eacb';
  const dark = warning ? '#b24f3e' : '#298c81';
  const light = warning ? '#fff0bd' : '#e5f8d5';
  ctx.save();
  ctx.translate(CORE.x, CORE.y);
  disk(ctx, 3, 6, 49, '#536a544f');
  const foundation = [[-22, -41], [22, -41], [42, -22], [42, 22], [22, 42],
    [-22, 42], [-42, 22], [-42, -22]];
  polygon(ctx, foundation.map(([x, y]) => [x + 2, y + 6]), '#4e6557');
  polygon(ctx, foundation, '#cdc7a3', '#657a69', 2);
  polygon(ctx, [[-42, -22], [-22, -41], [22, -41], [42, -22], [21, -17], [-24, -17]], '#e3dbb3');
  polygon(ctx, [[-22, 42], [22, 42], [42, 22], [28, 16], [-28, 16], [-42, 22]], '#a3a58b');
  disk(ctx, 0, 0, 32, '#567e70');
  disk(ctx, 0, 0, 27, '#2f5d55');
  for (let index = 0; index < 6; index++) {
    const a = index * TAU / 6;
    ctx.save();
    ctx.rotate(a);
    polygon(ctx, [[30, -6], [44, -7], [47, 0], [44, 7], [30, 6]], '#738875', '#536b5c', 1);
    line(ctx, 35, -2, 42, -2, color, 3);
    ctx.restore();
    const sweep = a + (reducedMotion ? 0 : time * .38);
    arc(ctx, 0, 0, 24, sweep, sweep + .31, color, 1.6);
  }
  ctx.translate(0, -4 - phase * 2);
  const crystal = [[0, -21], [15, -9], [16, 9], [0, 21], [-16, 9], [-15, -9]];
  polygon(ctx, crystal, color, dark, 1.5);
  polygon(ctx, [[0, -21], [15, -9], [0, -3], [-15, -9]], light);
  polygon(ctx, [[0, -3], [15, -9], [16, 9], [0, 21]], dark);
  polygon(ctx, [[-15, -9], [0, -3], [0, 21], [-16, 9]], color);
  ctx.restore();

  if (low) arc(ctx, CORE.x, CORE.y, 55 + phase * 3, 0, TAU, '#bb5543', 2.5);
}

function label(ctx, text, x, y, color) {
  ctx.font = '700 12px ui-monospace, monospace';
  ctx.textAlign = 'center';
  const width = ctx.measureText(text).width + 11;
  ctx.fillStyle = '#284c42';
  ctx.fillRect(x - width / 2, y - 12, width, 16);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawFootprints(ctx, run) {
  for (const {x, y, direction, id, expires} of run.footprints) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(direction);
    ctx.globalAlpha = Math.max(0, (expires - run.time) / FOOTPRINT.life) * 0.54;
    polygon(ctx, [[-5, -3], [0, -3], [4, -2], [6, 0], [4, 3], [-5, 3]], '#304e48');
    line(ctx, 1, -2, 1, 2, PLAYER_COLORS[id], 1.6);
    ctx.restore();
  }
}

function drawDash(ctx, guard, x, y, color) {
  const distance = Math.hypot(x - guard.dash.x, y - guard.dash.y);
  const length = Math.min(82, distance);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(guard.angle);
  polygon(ctx, [[-length - 10, 0], [-15, -15], [8, -8], [4, 9], [-19, 15]], color + '62');
  for (const side of [-1, 1]) {
    line(ctx, -length - 9, side * 10, -9, side * 8, color + 'c4', 2);
    line(ctx, -length * .55 - 9, side * 18, 12, side * 15, '#fff4d6ae', 1.8);
  }
  ctx.restore();
}

function drawShield(ctx, guard, color) {
  const radius = GUARD.shieldRadius;
  const half = GUARD.shieldHalfAngle;
  ctx.beginPath();
  ctx.arc(0, 0, radius, -half, half);
  ctx.arc(0, 0, radius - 11, half, -half, true);
  ctx.closePath();
  ctx.fillStyle = color + (guard.flash > 0 ? '92' : '62');
  ctx.fill();
  arc(ctx, 0, 0, radius, -half, half, '#416754b8', 5.5);
  arc(ctx, 0, 0, radius, -half, half, guard.flash > 0 ? '#fff9d7' : color, 3);
  arc(ctx, 0, 0, radius - 5, -half + 0.12, -0.05, '#f5f2d7b5', 1.2);
  arc(ctx, 0, 0, radius - 5, 0.07, half - 0.12, '#f5f2d774', 1.2);
}

function drawRecharge(ctx, guard, cooldown, color) {
  const progress = 1 - guard.abilityIn / cooldown;
  if (guard.dash || progress <= 0) return;
  const ready = progress === 1;
  arc(ctx, 0, 0, 25, 0, TAU * progress, color + (ready ? 'ff' : '80'), ready ? 2.8 : 1.8);
}

function drawGuard(ctx, guard, alpha, time, reducedMotion) {
  const color = PLAYER_COLORS[guard.id];
  const [base, highlight] = guardShells[guard.id];
  const x = mix(guard.prevX, guard.x, alpha);
  const y = mix(guard.prevY, guard.y, alpha);
  if (guard.hp <= 0) {
    arc(ctx, x, y, 20, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - guard.respawn / GUARD.respawn), color, 2);
    label(ctx, guard.id, x, y, color);
    return;
  }
  if (guard.dash && !reducedMotion) drawDash(ctx, guard, x, y, color);
  ctx.save();
  ctx.translate(x, y);
  disk(ctx, 4, 5, 17, '#526c5670');
  ctx.rotate(mixAngle(guard.prevAngle, guard.angle, alpha));
  const stride = guard.dash ? 4 : Math.sin(guard.walk) * Math.min(4, Math.hypot(guard.vx, guard.vy) / 70);
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(stride * side, side * 7);
    polygon(ctx, [[-16, -3], [-6, -4], [-4, 2], [-13, 4], [-17, 1]], '#4b6055', '#364d42');
    line(ctx, -15, -2, -9, -2, '#b1baa0', 1.6);
    ctx.restore();
    const armY = side * 12;
    polygon(ctx, [[-5, armY - 4], [9, armY - 3], [15, armY], [10, armY + 4], [-5, armY + 3]],
      base, '#40594f', 1.5);
    polygon(ctx, [[8, armY - 3], [13, armY - 2], [15, armY], [11, armY + 3]], '#e7dcaf');
  }
  polygon(ctx, [[-13, -8], [-7, -13], [7, -11], [11, -5], [11, 5], [7, 11], [-7, 13], [-13, 8]],
    base, '#3b554c', 1.5);
  polygon(ctx, [[-10, -8], [-4, -13], [6, -9], [-1, -5]], highlight);
  polygon(ctx, [[-7, -7], [4, -9], [10, -5], [11, 3], [5, 9], [-5, 8], [-9, 2]],
    guard.role === 'assassin' ? '#304c49' : '#efe3bc', '#516457', 1.5);
  polygon(ctx, [[2, -7], [9, -5], [10, 3], [5, 7], [3, 4]], '#45685f');
  line(ctx, 6, -4, 7, 0, color, 2);
  line(ctx, 7, 0, 6, 4, color, 2);
  if (guard.role === 'shield') {
    drawShield(ctx, guard, color);
    drawRecharge(ctx, guard, SHIELD_LUNGE.cooldown, color);
  } else if (guard.role === 'gunner') {
    polygon(ctx, [[5, 7], [12, 4], [20, 4], [24, 7], [24, 12], [13, 13], [8, 16]], '#354d47', '#263e37', 1.5);
    line(ctx, 16, 6, 22, 6, color, 2.5);
  } else if (guard.role === 'assassin') {
    for (const side of [-1, 1]) {
      polygon(ctx, [[7, side * 14], [14, side * 19], [24, side * 14], [15, side * 13]], '#eeeacd', base, 1.5);
    }
    drawRecharge(ctx, guard, ASSASSIN.cooldown, color);
  }
  if (guard.protectedFor > 0) arc(ctx, 0, 0, 21, time * 2, time * 2 + 1.7, color + 'ad', 1.5);
  ctx.restore();
  label(ctx, guard.id, x, y - 22, color);
}

function aimLine(ctx, x, y, angle, offset, color) {
  ctx.setLineDash([9, 8]);
  ctx.lineDashOffset = offset;
  const endX = x + Math.cos(angle) * WIDTH * 1.3;
  const endY = y + Math.sin(angle) * WIDTH * 1.3;
  line(ctx, x, y, endX, endY, '#64464d82', 3);
  line(ctx, x, y, endX, endY, color, 1.5);
  ctx.setLineDash([]);
}

function drawEnemy(ctx, enemy, alpha, time) {
  const info = ENEMIES[enemy.kind];
  const [base, highlight] = enemyPaint[enemy.kind];
  const x = mix(enemy.prevX, enemy.x, alpha);
  const y = mix(enemy.prevY, enemy.y, alpha);
  if (enemy.entry > 0) {
    const phase = Math.sin((1 - enemy.entry) * 22);
    arc(ctx, x, y, info.radius + 10 + phase * 5, -time * 2, -time * 2 + Math.PI * 1.6, '#7e5d497a', 4.5);
    arc(ctx, x, y, info.radius + 10 + phase * 5, -time * 2, -time * 2 + Math.PI * 1.6, info.color, 2);
    line(ctx, x - 6, y, x + 6, y, info.color);
    line(ctx, x, y - 6, x, y + 6, info.color);
    return;
  }
  if (enemy.aim > 0) {
    const progress = 1 - enemy.aim / info.windup;
    if (enemy.kind === 'sniper' || (enemy.kind === 'boss' && enemy.pattern === 'fan')) {
      const opacity = Math.round(75 + progress * 170).toString(16).padStart(2, '0');
      const guide = info.color + opacity;
      aimLine(ctx, x, y, enemy.aimAngle, -time * 38, guide);
      if (enemy.kind === 'boss') {
        const spread = (info.fanShots - 1) / 2 * info.fanSpread;
        for (const angle of [-spread, spread]) aimLine(ctx, x, y, enemy.aimAngle + angle, -time * 38, guide);
      }
    } else {
      arc(ctx, x, y, info.radius + 9 + progress * 14, 0, TAU, info.color + 'b8', 2);
      arc(ctx, x, y, info.radius + 5, time, time + TAU * progress, info.color, 3);
    }
  }
  ctx.save();
  ctx.translate(x, y);
  disk(ctx, 3, 5, info.radius * .96, '#56654c80');
  ctx.rotate(enemy.angle);
  polygon(ctx, enemyShells[enemy.kind], enemy.flash > 0 ? '#ffe6b8' : base, '#5b493f', 2);
  polygon(ctx, [[-11, -4], [0, -9], [12, -4], [10, 0], [-11, 0]], highlight);
  if (enemy.kind === 'boss') {
    arc(ctx, -3, 0, 23, time * 1.2, time * 1.2 + Math.PI * 1.5, info.color, 2.5);
    for (const side of [-1, 1]) {
      polygon(ctx, [[-12, side * 25], [15, side * 26], [20, side * 18], [-8, side * 17]],
        '#aa735a', '#694637', 1.3);
    }
  } else if (enemy.kind === 'heavy') {
    for (const side of [-1, 1]) {
      polygon(ctx, [[-14, side * 18], [13, side * 19], [16, side * 10], [-14, side * 10]], '#ad7455', '#684c40', 1.2);
    }
  } else if (enemy.kind === 'sniper') {
    line(ctx, -11, 0, 26, 0, '#f5c7fc', 3.5);
  }
  if (enemy.kind === 'rapid') line(ctx, -7, -8, 4, 0, info.color, 2);
  polygon(ctx, [[-8, -5], [4, -7], [10, 0], [4, 7], [-8, 5]], '#5d493c', highlight);
  disk(ctx, 3, 0, enemy.kind === 'boss' ? 7 : 3.2, enemy.aim > 0 ? '#fff3db' : info.color);
  ctx.restore();
  if (enemy.maxHp > 1 || enemy.hp < enemy.maxHp) {
    const width = info.radius * 1.8;
    ctx.fillStyle = '#5c6052';
    ctx.fillRect(x - width / 2, y + info.radius + 6, width, 4);
    ctx.fillStyle = info.color;
    ctx.fillRect(x - width / 2, y + info.radius + 6, width * enemy.hp / enemy.maxHp, 3);
  }
}

function drawBullet(ctx, bullet, alpha) {
  const x = mix(bullet.prevX, bullet.x, alpha);
  const y = mix(bullet.prevY, bullet.y, alpha);
  const color = bullet.owner ? PLAYER_COLORS[bullet.owner.id] : bullet.color;
  const distance = Math.hypot(bullet.vx, bullet.vy);
  const tail = Math.min(distance * 0.075, 43);
  const tx = x - bullet.vx * tail / distance;
  const ty = y - bullet.vy * tail / distance;
  const streak = ctx.createLinearGradient(tx, ty, x, y);
  streak.addColorStop(0, color + '00');
  streak.addColorStop(1, color);
  line(ctx, tx, ty, x, y, streak, bullet.radius * 1.28);
  disk(ctx, x, y, bullet.radius * 1.22, bullet.owner ? '#416c62' : '#78503f');
  disk(ctx, x, y, bullet.radius, color);
  disk(ctx, x, y, bullet.radius * .46, '#fff5dc');
}

export function createPainter(canvas) {
  const ctx = canvas.getContext('2d');
  const floor = platformFloor();
  const particles = [];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const colors = {clear: '#61e5cc', wave: '#61cde5', 'boss-wave': '#ff765f'};

  function resize() {
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const {width, height} = canvas.getBoundingClientRect();
    const dw = Math.max(1, Math.round(width * density));
    const dh = Math.max(1, Math.round(height * density));
    if (canvas.width !== dw || canvas.height !== dh) {
      canvas.width = dw;
      canvas.height = dh;
    }
    ctx.setTransform(dw / WIDTH, 0, 0, dh / HEIGHT, 0, 0);
  }
  new ResizeObserver(resize).observe(canvas);
  resize();

  function burst(event) {
    const size = {block: 16, bash: 24, gunfire: 4, dash: 8, 'dash-hit': 11, heal: 10,
      destroy: 23, 'core-hit': 20, 'guard-hit': 12, respawn: 18, end: 32, burst: 13};
    const color = PLAYER_COLORS[event.color] || event.color || colors[event.type];
    if (!color) return;
    const count = reducedMotion ? 4 : size[event.type] ?? 6;
    for (let index = 0; index < count && particles.length < 250; index++) {
      const direction = Math.random() * TAU;
      const speed = 28 + Math.random() * 175;
      const life = .15 + Math.random() * .34;
      particles.push({x: event.x, y: event.y, vx: Math.cos(direction) * speed, vy: Math.sin(direction) * speed,
        life, age: 0, color, size: 1 + Math.random() * 2});
    }
  }

  function draw(run, alpha, time, dt, events) {
    ctx.drawImage(floor, 0, 0);
    drawFootprints(ctx, run);
    drawCore(ctx, run.core, time, reducedMotion);
    for (const enemy of run.enemies) drawEnemy(ctx, enemy, alpha, time);
    for (const guard of run.guards) drawGuard(ctx, guard, alpha, time, reducedMotion);
    for (const bullet of run.bullets) drawBullet(ctx, bullet, alpha);
    for (const event of events) burst(event);
    for (let index = particles.length - 1; index >= 0; index--) {
      const particle = particles[index];
      particle.age += dt;
      if (particle.age >= particle.life) {
        particles.splice(index, 1);
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      ctx.globalAlpha = 1 - particle.age / particle.life;
      line(ctx, particle.x, particle.y, particle.x - particle.vx * 0.033, particle.y - particle.vy * 0.033,
        particle.color, particle.size);
    }
    ctx.globalAlpha = 1;
  }

  return {draw, reset: () => { particles.length = 0; }};
}
