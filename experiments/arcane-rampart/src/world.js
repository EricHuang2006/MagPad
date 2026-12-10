import {BASIC, KIND_LABELS, MAX_RANK, SPELLS, UPGRADES, formOf, rankChanges, spellName} from './grimoire.js';

// Positions are (x, d): x is metres left or right of the gate, d is metres out from the wizard's wall.
// The field is a wedge that widens with distance so it fills the first-person view.
export const FIELD = {near: 21.5, far: 104, nearHalf: 14, farHalf: 50, step: 1 / 60, padRange: 30, waveTime: 28};

export const KINDS = {
  ghoul: {name: 'Ghoul', hp: 8, speed: 4, hit: 2, every: 1.3, xp: 1, size: 2.1, score: 10},
  warg: {name: 'Warg', hp: 7, speed: 7, hit: 2, every: 1.0, xp: 2, size: 2.3, score: 15},
  gargoyle: {name: 'Gargoyle', hp: 10, speed: 6, hit: 2, every: 1.1, xp: 2, size: 2.3, score: 20, weave: 7, flying: true},
  orc: {name: 'Orc Ravager', hp: 55, speed: 2.8, hit: 6, every: 1.6, xp: 6, size: 3.4, score: 60},
  giant: {name: 'Siege Giant', hp: 220, speed: 2.1, hit: 10, every: 1.8, xp: 35, size: 6.5, score: 500, boss: true},
  // The dragon follows its own script (see dragonBrain). Its hit is the damage of one tick of fire breath.
  dragon: {name: 'Ashen Wyrm', hp: 340, speed: 2.4, hit: 2.5, every: 2.2, xp: 40, size: 6.5, score: 800, boss: true, brain: dragonBrain},
  // Spat by the grounded dragon. It bursts on the gate unless it is shot out of the air first.
  firebolt: {name: 'Firebolt', hp: 8, speed: 8, hit: 4, every: 1, xp: 0, size: 1.4, score: 5, flying: true, volatile: true},
};

// The share of its health a dragon must lose while drawing breath to be knocked out of the sky.
export const STAGGER_SHARE = 0.08;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function halfWidth(d) {
  const along = clamp((d - FIELD.near) / (FIELD.far - FIELD.near), 0, 1);
  return FIELD.nearHalf + (FIELD.farHalf - FIELD.nearHalf) * along;
}

export function clampAim(x, d) {
  const depth = clamp(d, FIELD.near, FIELD.far);
  const half = halfWidth(depth);
  return {x: clamp(x, -half, half), d: depth};
}

// The pad is a map of the field. Depth grows geometrically so that the near ground,
// where most of the fighting happens, gets as much magnet travel as the far ground.
export function aimFromPad(padX, padY) {
  const across = clamp(padX / FIELD.padRange, -1, 1);
  const along = clamp((padY / FIELD.padRange + 1) / 2, 0, 1);
  const d = FIELD.near * (FIELD.far / FIELD.near) ** along;
  return {x: across * halfWidth(d), d};
}

function mulberry(seed) {
  return () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function xpNeeded(level) {
  return Math.round(3 + 1.6 * level + 0.25 * level * level);
}

export function createRun(seed = Date.now()) {
  return {
    random: mulberry(seed),
    time: 0, wave: 0, finished: false,
    gate: {hp: 120, max: 120},
    level: 1, xp: 0, xpNeed: xpNeeded(1), pending: 0, kills: 0, score: 0,
    aim: {x: 0, d: 48},
    basic: {timer: 1, casts: 0},
    stats: {interval: 1, damage: 1, radius: 1, bolts: 1, ember: 0, surge: false,
      haste: 1, power: 1, crit: 0.05, critMult: 2, xp: 1, thorns: 0, siphon: 0},
    spells: [], taken: {},
    monsters: [], shots: [], zones: [], events: [],
    nextId: 1, spawnTimer: 0.3,
    // Set by meta mode: {field, tough, gate, quick}. See practise() and the checks on run.lab.
    lab: null,
  };
}

export const basicInterval = run => Math.max(0.5, BASIC.interval * run.stats.interval);
export const basicDamage = run => BASIC.damage * run.stats.damage;
export const basicRadius = run => BASIC.radius * run.stats.radius;

export function spellStats(run, spell) {
  const stats = SPELLS[spell.id].stats(spell.rank);
  stats.cooldown *= run.stats.haste;
  stats.damage *= run.stats.power;
  stats.tier = formOf(spell.rank);
  return stats;
}

const alive = run => run.monsters.filter(monster => !monster.dead);
const distance = (a, b) => Math.hypot(a.x - b.x, a.d - b.d);
const inBlast = (monster, point, radius) => distance(monster, point) <= radius + monster.size * 0.4;

// Whether the next basic attack, cast where the wizard is aiming now, would catch this monster.
export const inAim = (run, monster) => inBlast(monster, run.aim, basicRadius(run));

export function spawn(run, kind, lane, d = FIELD.far + 4) {
  const base = KINDS[kind];
  const wave = Math.max(0, run.wave - 1);
  const hp = Math.round(base.hp * (1 + 0.14 * wave + 0.01 * wave * wave));
  run.monsters.push({
    id: run.nextId++, kind, lane, d, x: lane * halfWidth(d), hp, maxHp: hp, size: base.size,
    speed: base.speed * Math.min(1.45, 1 + 0.022 * wave) * (0.9 + 0.2 * run.random()),
    hit: base.hit * (1 + 0.07 * wave),
    // Attackers halt a few strides short of the wall, where the wizard above can still see them.
    stop: base.volatile ? FIELD.near - 4 : FIELD.near + 3 + run.random() * 3,
    phase: run.random() * 6.283, age: 0,
    state: base.brain ? 'soar' : null, stateTime: 0, stagger: 0, spit: 2, tick: 0,
    grounded: false, enraged: false, vulnerable: false, flying: Boolean(base.flying || base.brain),
    slow: 0, stun: 0, burn: 0, burnDps: 0, burnTick: 0, thornTick: 0, knock: 0,
    swing: 0, attacking: false, dead: false,
  });
}

function pickKind(run) {
  const wave = run.wave;
  const options = [['ghoul', 10]];
  if (wave >= 2) options.push(['warg', 2.5 + wave * 0.6]);
  if (wave >= 3) options.push(['gargoyle', 1.5 + wave * 0.5]);
  if (wave >= 4) options.push(['orc', 0.6 + (wave - 3) * 0.45]);
  let roll = run.random() * options.reduce((sum, option) => sum + option[1], 0);
  for (const [kind, weight] of options) {
    roll -= weight;
    if (roll < 0) return kind;
  }
  return 'ghoul';
}

// Meta mode's practice field: a standing formation of monsters to try spells on. Each one that
// falls is replaced a moment later, and each walks back to its place after being thrown.
const PRACTICE = [
  ['orc', 0, 58], ['ghoul', -0.2, 50], ['ghoul', 0.22, 52], ['warg', -0.45, 60], ['warg', 0.48, 62],
  ['ghoul', -0.12, 68], ['ghoul', 0.14, 70], ['gargoyle', -0.6, 74], ['gargoyle', 0.62, 76], ['orc', -0.3, 82],
  ['orc', 0.32, 84], ['ghoul', 0, 40], ['ghoul', -0.5, 44], ['ghoul', 0.5, 46], ['warg', 0, 92],
];

function practise(run, dt) {
  const lab = run.lab;
  run.wave = Math.max(1, run.wave);
  lab.slots ??= PRACTICE.map(() => ({id: 0, wait: 0}));
  PRACTICE.forEach(([kind, lane, d], index) => {
    const slot = lab.slots[index];
    const monster = slot.id ? run.monsters.find(other => other.id === slot.id && !other.dead) : null;
    if (!monster) {
      if ((slot.wait -= dt) > 0) return;
      spawn(run, kind, lane, d);
      const fresh = run.monsters.at(-1);
      Object.assign(fresh, {dummy: true, speed: 0, stop: 0, home: d});
      slot.id = fresh.id;
      slot.wait = 1.4;
      return;
    }
    if (lab.tough) monster.hp = Math.min(monster.maxHp, monster.hp + monster.maxHp * dt);
    if (monster.knock <= 0 && monster.stun <= 0) monster.d += (monster.home - monster.d) * Math.min(1, dt * 1.2);
  });
}

function direct(run, dt) {
  if (run.lab?.field) {
    practise(run, dt);
    return;
  }
  const wave = 1 + Math.floor(run.time / FIELD.waveTime);
  if (wave !== run.wave) {
    run.wave = wave;
    const boss = wave % 5 === 0;
    // Bosses alternate: the dragon comes first, on wave 5, then the giant on wave 10.
    const kind = wave % 10 === 5 ? 'dragon' : 'giant';
    if (boss) spawn(run, kind, (run.random() - 0.5) * 0.8);
    run.events.push(boss ? {type: 'boss', wave, name: KINDS[kind].name} : {type: 'wave', wave});
  }
  run.spawnTimer -= dt;
  if (run.spawnTimer > 0 || run.monsters.length >= 90) return;
  // The horde thins while a boss holds the field, so the fight is about the boss.
  const lull = run.monsters.some(monster => KINDS[monster.kind].boss) ? 1.8 : 1;
  run.spawnTimer += Math.max(0.35, 2.2 * 0.91 ** (wave - 1)) * (0.7 + 0.6 * run.random()) * lull;
  const lane = run.random() * 1.8 - 0.9;
  if (wave >= 3 && run.random() < 0.18) {
    // A pack arrives shoulder to shoulder, which rewards a well placed burst.
    const kind = run.random() < 0.6 ? 'ghoul' : 'warg';
    const size = 3 + Math.floor(run.random() * 3);
    for (let i = 0; i < size; i++) spawn(run, kind, clamp(lane + (i - (size - 1) / 2) * 0.09, -0.95, 0.95));
  } else {
    spawn(run, pickKind(run), lane);
  }
}

function gainXp(run, amount) {
  // Nothing is earned on the practice field, so no card choice interrupts it.
  if (run.lab?.field) return;
  run.xp += amount * run.stats.xp;
  while (run.xp >= run.xpNeed) {
    run.xp -= run.xpNeed;
    run.level++;
    run.pending++;
    run.xpNeed = xpNeeded(run.level);
    run.events.push({type: 'level', level: run.level});
  }
}

function hurt(run, monster, amount, tag) {
  if (monster.dead) return;
  const overTime = tag === 'burn' || tag === 'thorns';
  const crit = !overTime && run.random() < run.stats.crit;
  if (crit) amount *= run.stats.critMult;
  if (monster.vulnerable) amount *= 1.6;
  if (monster.state === 'inhale') monster.stagger += amount;
  if (run.lab?.tough && monster.dummy) amount = Math.min(amount, monster.hp - 0.5);
  monster.hp -= amount;
  run.events.push({type: 'hit', id: monster.id, x: monster.x, d: monster.d, amount, crit, tag, overTime});
  if (monster.hp > 0) return;
  const kind = KINDS[monster.kind];
  monster.dead = true;
  run.kills++;
  run.score += kind.score * Math.max(1, run.wave);
  // Felling a boss rallies the garrison, who patch the gate.
  run.gate.hp = Math.min(run.gate.max, run.gate.hp + run.stats.siphon + (kind.boss ? 35 : 0));
  run.events.push({type: 'kill', id: monster.id, kind: monster.kind, x: monster.x, d: monster.d});
  gainXp(run, kind.xp);
}

function ignite(monster, dps, seconds) {
  if (dps >= monster.burnDps || monster.burn <= 0) monster.burnDps = dps;
  monster.burn = Math.max(monster.burn, seconds);
}

function burst(run, shot) {
  run.events.push({type: 'burst', tag: shot.tag, x: shot.x, d: shot.d, radius: shot.radius, surge: shot.surge, tier: shot.tier, big: shot.big});
  for (const monster of run.monsters) {
    if (monster.dead || !inBlast(monster, shot, shot.radius)) continue;
    if (shot.ember) ignite(monster, shot.ember, 3);
    hurt(run, monster, shot.damage, shot.tag);
  }
  if (shot.scorch) {
    run.zones.push({x: shot.x, d: shot.d, radius: shot.radius * 0.8, dps: shot.damage * 0.25, time: shot.scorch, tick: 0.5});
    run.events.push({type: 'zone', kind: 'fire', x: shot.x, d: shot.d, radius: shot.radius * 0.8, time: shot.scorch});
  }
  // Hellfire: cinder bombs arc out of the blast and burst in a ring around it.
  for (let i = 0; i < (shot.cinders ?? 0); i++) {
    const angle = 0.6 + i * Math.PI * 2 / shot.cinders;
    const target = clampAim(shot.x + Math.cos(angle) * shot.radius * 0.95, shot.d + Math.sin(angle) * shot.radius * 0.95);
    launch(run, 'cinder', target, {radius: 3.8, damage: shot.damage * 0.4, fall: 0.5, from: {x: shot.x, d: shot.d}, tier: shot.tier}, i * 0.05);
  }
}

// A shot is committed to the spot it was aimed at and bursts there when its flight ends.
function launch(run, tag, target, shot, delay = 0) {
  const flight = shot.fall ?? 0.18 + Math.hypot(target.x, target.d) * 0.0045;
  run.shots.push({tag, x: target.x, d: target.d, time: flight + delay, ...shot});
  run.events.push({type: 'cast', tag, x: target.x, d: target.d, flight, delay, surge: shot.surge, tier: shot.tier, big: shot.big, from: shot.from, radius: shot.radius});
}

function extraTargets(run, count, radius) {
  const chosen = [run.aim];
  const nearby = alive(run).filter(monster => distance(monster, run.aim) < 30)
    .sort((a, b) => distance(a, run.aim) - distance(b, run.aim));
  for (const monster of nearby) {
    if (chosen.length > count) break;
    if (chosen.every(point => distance(monster, point) > radius)) chosen.push({x: monster.x, d: monster.d});
  }
  for (let i = chosen.length; i <= count; i++) {
    const angle = i * 2.4;
    chosen.push(clampAim(run.aim.x + Math.cos(angle) * radius * 1.7, run.aim.d + Math.sin(angle) * radius * 1.7));
  }
  return chosen.slice(1);
}

function castBasic(run, dt) {
  const basic = run.basic;
  basic.timer -= dt;
  if (basic.timer > 0) return;
  basic.timer += basicInterval(run);
  basic.casts++;
  const surge = run.stats.surge && basic.casts % 5 === 0;
  const shot = {
    radius: basicRadius(run) * (surge ? 1.8 : 1),
    damage: basicDamage(run) * (surge ? 3 : 1),
    ember: run.stats.ember, surge,
  };
  const targets = [run.aim, ...extraTargets(run, run.stats.bolts - 1, shot.radius)];
  targets.forEach((target, index) => launch(run, 'bolt', target, shot, index * 0.07));
}

// Each caster returns false to hold a ready spell until it would hit something.
const CASTERS = {
  fireball(run, stats, monsters) {
    if (!monsters.some(monster => inBlast(monster, run.aim, stats.radius * 0.75))) return false;
    launch(run, 'fireball', run.aim, {radius: stats.radius, damage: stats.damage, scorch: stats.scorch, cinders: stats.cinders, tier: stats.tier});
    return true;
  },
  chain(run, stats, monsters) {
    let from = run.aim;
    let reach = 10;
    let damage = stats.damage;
    const struck = [];
    for (let leap = 0; leap <= stats.jumps; leap++) {
      let next = null;
      for (const monster of monsters) {
        if (monster.dead || struck.includes(monster)) continue;
        if (distance(monster, from) <= reach && (!next || distance(monster, from) < distance(next, from))) next = monster;
      }
      if (!next) break;
      struck.push(next);
      from = next;
      reach = stats.reach;
    }
    if (!struck.length) return false;
    run.events.push({type: 'chain', tier: stats.tier, points: struck.map(monster => ({id: monster.id, x: monster.x, d: monster.d}))});
    for (const monster of struck) {
      if (stats.daze) monster.stun = Math.max(monster.stun, stats.daze * (KINDS[monster.kind].boss ? 0.5 : 1));
      hurt(run, monster, damage, 'chain');
      damage *= 0.85;
    }
    return true;
  },
  frost(run, stats, monsters) {
    if (!monsters.some(monster => inBlast(monster, run.aim, stats.radius * 0.8))) return false;
    run.events.push({type: 'frost', tier: stats.tier, x: run.aim.x, d: run.aim.d, radius: stats.radius, freeze: stats.freeze});
    if (stats.linger) {
      run.zones.push({x: run.aim.x, d: run.aim.d, radius: stats.radius, dps: 0, chill: 1.2, time: stats.linger, tick: 0.5});
      run.events.push({type: 'zone', kind: 'frost', x: run.aim.x, d: run.aim.d, radius: stats.radius, time: stats.linger});
    }
    for (const monster of monsters) {
      if (!inBlast(monster, run.aim, stats.radius)) continue;
      const resist = KINDS[monster.kind].boss ? 0.5 : 1;
      monster.slow = Math.max(monster.slow, stats.chill * resist);
      monster.stun = Math.max(monster.stun, stats.freeze * resist);
      hurt(run, monster, stats.damage, 'frost');
    }
    return true;
  },
  lance(run, stats, monsters) {
    const length = Math.hypot(run.aim.x, run.aim.d);
    const ux = run.aim.x / length;
    const ud = run.aim.d / length;
    const inPath = monster => !monster.dead && monster.x * ux + monster.d * ud > 0 &&
      Math.abs(monster.x * ud - monster.d * ux) <= stats.width / 2 + monster.size * 0.4;
    if (!monsters.some(inPath)) return false;
    const fire = (share, echo) => {
      run.events.push({type: 'lance', tier: stats.tier, x: ux, d: ud, width: stats.width, echo});
      for (const monster of run.monsters.filter(inPath)) {
        if (stats.drag) monster.slow = Math.max(monster.slow, stats.drag * (KINDS[monster.kind].boss ? 0.5 : 1));
        hurt(run, monster, stats.damage * share, 'lance');
      }
    };
    fire(1, false);
    if (stats.echo) run.shots.push({time: 0.5, fire: () => fire(0.5, true)});
    return true;
  },
  starfall(run, stats, monsters) {
    const pool = monsters.slice();
    for (let i = 0; i < stats.meteors; i++) {
      const fall = 0.85;
      const delay = i * 0.16;
      let target;
      if (pool.length) {
        const monster = pool.splice(Math.floor(run.random() * pool.length), 1)[0];
        const pace = monster.stun > 0 ? 0 : monster.speed * (monster.slow > 0 ? 0.45 : 1);
        target = {x: monster.x, d: Math.max(monster.stop, monster.d - pace * (fall + delay))};
      } else {
        const near = monsters[Math.floor(run.random() * monsters.length)];
        target = clampAim(near.x + (run.random() - 0.5) * 14, near.d + (run.random() - 0.5) * 14);
      }
      launch(run, 'meteor', target, {radius: stats.radius, damage: stats.damage, fall, scorch: stats.scorch, tier: stats.tier}, delay);
    }
    if (stats.finale) {
      // Cataclysm: one great meteor for whichever monster has the most life left.
      const strongest = monsters.reduce((best, monster) => monster.hp > best.hp ? monster : best);
      launch(run, 'meteor', {x: strongest.x, d: Math.max(strongest.stop, strongest.d - strongest.speed * 0.5)},
        {radius: 9, damage: stats.damage * 2.5, fall: 1.2, scorch: stats.scorch, tier: stats.tier, big: true}, stats.meteors * 0.16 + 0.3);
    }
    return true;
  },
  shockwave(run, stats, monsters) {
    if (!monsters.some(monster => monster.d < FIELD.near + 38)) return false;
    const roll = (share, echo) => {
      run.events.push({type: 'shockwave', tier: stats.tier, echo});
      for (const monster of run.monsters) {
        if (monster.dead) continue;
        const resist = KINDS[monster.kind].boss ? 0.35 : 1;
        monster.knock += stats.push * resist * share;
        monster.stun = Math.max(monster.stun, stats.stun * resist * share);
        if (stats.drag) monster.slow = Math.max(monster.slow, stats.drag * resist);
        hurt(run, monster, stats.damage * share, 'shockwave');
      }
    };
    roll(1, false);
    if (stats.echo) run.shots.push({time: 0.8, fire: () => roll(0.6, true)});
    return true;
  },
};

function castSpells(run, dt) {
  for (const spell of run.spells) spell.timer = Math.max(0, spell.timer - dt);
  const monsters = alive(run);
  if (!monsters.length) return;
  for (const spell of run.spells) {
    if (spell.timer > 0) continue;
    // An earlier spell in this same step may already have cleared the field.
    const targets = monsters.filter(monster => !monster.dead);
    if (!targets.length) return;
    const stats = spellStats(run, spell);
    if (CASTERS[spell.id](run, stats, targets)) {
      spell.timer = spell.cooldown = run.lab?.quick ? Math.min(stats.cooldown, 2.5) : stats.cooldown;
      run.events.push({type: 'spell', id: spell.id, tier: stats.tier});
    }
  }
}

function flyShots(run, dt) {
  for (const shot of run.shots) {
    shot.time -= dt;
    if (shot.time <= 0) (shot.fire ?? burst)(run, shot);
  }
  run.shots = run.shots.filter(shot => shot.time > 0);
  for (const zone of run.zones) {
    zone.time -= dt;
    zone.tick -= dt;
    if (zone.tick > 0) continue;
    zone.tick += 0.5;
    for (const monster of run.monsters) {
      if (monster.dead || !inBlast(monster, zone, zone.radius)) continue;
      if (zone.chill) monster.slow = Math.max(monster.slow, zone.chill);
      if (zone.dps) hurt(run, monster, zone.dps * 0.5, 'burn');
    }
  }
  run.zones = run.zones.filter(zone => zone.time > 0);
}

function strikeGate(run, monster, amount) {
  if (run.lab?.gate) return;
  run.gate.hp = Math.max(0, run.gate.hp - amount);
  run.events.push({type: 'gate', id: monster.id, x: monster.x, d: monster.d, amount});
}

function enter(monster, state) {
  monster.state = state;
  monster.stateTime = 0;
}

// The dragon's fight, in the order a player meets it:
//   soar    circles over the field out of the horde's way
//   inhale  rears back for 2.4 s; enough damage in that window staggers it out of the sky
//   breath  otherwise it bathes the gate in fire, then soars again
//   downed  lies stunned and takes extra damage
//   prowl   once its wings are torn (55% health) it walks in, spitting firebolts and biting the gate
// Below a quarter health it enrages: faster attacks and a pack of wargs answering its roar.
function dragonBrain(run, monster, dt) {
  const kind = KINDS.dragon;
  monster.stateTime += dt;
  monster.knock = monster.stun = 0;
  monster.slow = Math.max(0, monster.slow - dt);
  if (!monster.enraged && monster.hp <= monster.maxHp * 0.25) {
    monster.enraged = true;
    run.events.push({type: 'roar', id: monster.id, enraged: true});
    for (let i = 0; i < 4; i++) spawn(run, 'warg', clamp(monster.lane + (i - 1.5) * 0.12, -0.95, 0.95));
  }
  if (!monster.grounded && monster.hp <= monster.maxHp * 0.55) {
    monster.grounded = true;
    enter(monster, 'downed');
    run.events.push({type: 'wingbreak', id: monster.id});
  }
  const hold = FIELD.near + 34;
  if (monster.state === 'soar') {
    if (monster.d > hold) monster.d = Math.max(hold, monster.d - 11 * dt);
    else if (monster.stateTime > (monster.enraged ? 4 : 6.5)) {
      enter(monster, 'inhale');
      monster.stagger = 0;
      run.events.push({type: 'inhale', id: monster.id});
    }
    monster.lane = Math.sin(monster.age * 0.55 + monster.phase) * 0.7;
  } else if (monster.state === 'inhale') {
    if (monster.stagger >= monster.maxHp * STAGGER_SHARE) {
      enter(monster, 'downed');
      run.events.push({type: 'stagger', id: monster.id});
    } else if (monster.stateTime >= 2.4) {
      enter(monster, 'breath');
      monster.tick = 0;
      run.events.push({type: 'breath', id: monster.id});
    }
  } else if (monster.state === 'breath') {
    monster.tick -= dt;
    if (monster.tick <= 0) {
      monster.tick += 0.25;
      strikeGate(run, monster, monster.hit);
    }
    if (monster.stateTime >= 1.5) enter(monster, 'soar');
  } else if (monster.state === 'downed') {
    if (monster.stateTime >= 4.5) enter(monster, monster.grounded ? 'prowl' : 'soar');
  } else {
    const reach = monster.stop + 5;
    if (monster.d > reach) {
      monster.d = Math.max(reach, monster.d - kind.speed * (monster.slow > 0 ? 0.45 : 1) * dt);
    } else {
      monster.swing -= dt;
      if (monster.swing <= 0) {
        monster.swing = kind.every;
        strikeGate(run, monster, monster.hit * 2);
      }
    }
    monster.spit -= dt;
    if (monster.spit <= 0) {
      monster.spit = monster.enraged ? 2.4 : 3.6;
      spawn(run, 'firebolt', monster.lane, monster.d - 5);
      run.events.push({type: 'spit', id: monster.id});
    }
  }
  monster.vulnerable = monster.state === 'downed';
  monster.flying = monster.state !== 'downed' && monster.state !== 'prowl';
  monster.attacking = monster.state === 'prowl' && monster.d <= monster.stop + 5;
  const half = halfWidth(monster.d);
  monster.x = clamp(monster.lane * half, -half, half);
}

function moveMonsters(run, dt) {
  for (const monster of run.monsters) {
    if (monster.dead) continue;
    const kind = KINDS[monster.kind];
    monster.age += dt;
    if (monster.burn > 0) {
      monster.burn -= dt;
      monster.burnTick -= dt;
      if (monster.burnTick <= 0) {
        monster.burnTick += 0.5;
        hurt(run, monster, monster.burnDps * 0.5, 'burn');
        if (monster.dead) continue;
      }
    }
    if (kind.brain) {
      kind.brain(run, monster, dt);
      continue;
    }
    if (monster.knock > 0) {
      const push = Math.min(monster.knock, 34 * dt);
      monster.knock -= push;
      monster.d = Math.min(FIELD.far, monster.d + push);
    }
    monster.slow = Math.max(0, monster.slow - dt);
    if (monster.stun > 0) {
      monster.stun -= dt;
    } else if (monster.d > monster.stop) {
      monster.attacking = false;
      monster.d = Math.max(monster.stop, monster.d - monster.speed * (monster.slow > 0 ? 0.45 : 1) * dt);
    } else if (kind.volatile) {
      strikeGate(run, monster, monster.hit);
      run.events.push({type: 'burst', tag: 'firebolt', x: monster.x, d: monster.d, radius: 3.5});
      monster.dead = true;
      continue;
    } else {
      if (!monster.attacking) {
        monster.attacking = true;
        monster.swing = kind.every * 0.6;
      }
      monster.swing -= dt * (monster.slow > 0 ? 0.6 : 1);
      if (monster.swing <= 0) {
        monster.swing += kind.every;
        strikeGate(run, monster, monster.hit);
      }
      if (run.stats.thorns) {
        monster.thornTick -= dt;
        if (monster.thornTick <= 0) {
          monster.thornTick += 0.5;
          hurt(run, monster, run.stats.thorns * 0.5, 'thorns');
          if (monster.dead) continue;
        }
      }
    }
    const half = halfWidth(monster.d);
    const weave = kind.weave ? Math.sin(monster.age * 1.6 + monster.phase) * kind.weave *
      clamp((monster.d - monster.stop) / 12, 0, 1) : 0;
    monster.x = clamp(monster.lane * half + weave, -half, half);
  }
}

export function step(run, aim) {
  if (run.finished) return;
  const dt = FIELD.step;
  run.time += dt;
  run.aim = clampAim(aim.x, aim.d);
  direct(run, dt);
  castBasic(run, dt);
  castSpells(run, dt);
  flyShots(run, dt);
  moveMonsters(run, dt);
  run.monsters = run.monsters.filter(monster => !monster.dead);
  if (run.gate.hp <= 0) {
    run.finished = true;
    run.events.push({type: 'fallen'});
  }
}

function card(option) {
  if (option.spell) {
    const spell = SPELLS[option.spell];
    // A rank that changes the spell's form is offered as an awakening, under its new name.
    const evolve = option.kind === 'rank' && formOf(option.rank) !== formOf(option.rank - 1);
    const title = spellName(option.spell, option.rank ?? 1);
    return {...option, icon: spell.icon, color: spell.color, title, evolve,
      label: option.kind === 'learn' ? KIND_LABELS.learn : evolve ? KIND_LABELS.evolve + ' · Rank ' + option.rank : 'Rank ' + option.rank,
      lines: option.kind === 'learn' ? [spell.learn] : evolve ?
        [spellName(option.spell, option.rank - 1) + ' awakens as ' + title + '.', ...rankChanges(option.spell, option.rank)] : rankChanges(option.spell, option.rank)};
  }
  const {upgrade} = option;
  const progress = Number.isFinite(upgrade.max) && upgrade.max > 1 ? ' · ' + (option.count + 1) + '/' + upgrade.max : '';
  return {...option, icon: upgrade.icon, title: upgrade.name, label: KIND_LABELS[upgrade.kind] + progress, lines: [upgrade.text]};
}

// Draws three different cards. A wizard with no spells is always offered one.
export function rollChoices(run) {
  const owned = new Map(run.spells.map(spell => [spell.id, spell]));
  let pool = [];
  for (const id in SPELLS) {
    const spell = owned.get(id);
    if (!spell) pool.push({key: 'learn-' + id, kind: 'learn', spell: id, weight: owned.size < 2 ? 5 : 2.6});
    // A rank that awakens a new form turns up a little more readily than a plain one.
    else if (spell.rank < MAX_RANK) pool.push({key: 'rank-' + id, kind: 'rank', spell: id, rank: spell.rank + 1, weight: formOf(spell.rank + 1) !== formOf(spell.rank) ? 3 : 2.2});
  }
  for (const upgrade of UPGRADES) {
    const count = run.taken[upgrade.id] ?? 0;
    if (count >= (upgrade.max ?? Infinity) || (upgrade.needsSpell && !owned.size)) continue;
    pool.push({key: upgrade.id, kind: upgrade.kind, upgrade, count,
      weight: upgrade.weight?.(run) ?? (upgrade.kind === 'basic' ? 2 : 1.4)});
  }
  const picks = [];
  while (picks.length < 3 && pool.length) {
    let candidates = pool;
    if (!picks.length && !owned.size) candidates = pool.filter(option => option.kind === 'learn');
    else if (picks.filter(option => option.kind === 'learn').length >= 2) candidates = pool.filter(option => option.kind !== 'learn');
    if (!candidates.length) candidates = pool;
    let roll = run.random() * candidates.reduce((sum, option) => sum + option.weight, 0);
    const pick = candidates.find(option => (roll -= option.weight) < 0) ?? candidates[candidates.length - 1];
    pool = pool.filter(option => option !== pick);
    picks.push(pick);
  }
  return picks.map(card);
}

export function choose(run, option) {
  // How great the boon is: 0 a craft, 1 a spell's rank, 2 a new spell, 3 and 4 a spell's second and last forms.
  let grade = 0;
  if (option.kind === 'learn') {
    // New magic is loosed almost at once, so the first sight of it follows its naming.
    run.spells.push({id: option.spell, rank: 1, timer: 0.3, cooldown: 1});
    grade = 2;
  } else if (option.kind === 'rank') {
    const spell = run.spells.find(known => known.id === option.spell);
    const evolve = formOf(option.rank) !== formOf(spell.rank);
    spell.rank = option.rank;
    spell.timer = Math.min(spell.timer, 0.3);
    grade = evolve ? 2 + formOf(option.rank) : 1;
  } else {
    run.taken[option.upgrade.id] = (run.taken[option.upgrade.id] ?? 0) + 1;
    option.upgrade.apply(run.stats, run);
  }
  run.pending = Math.max(0, run.pending - 1);
  const event = {type: 'chosen', kind: option.kind, spell: option.spell, evolve: grade > 2, tier: option.spell ? formOf(option.rank ?? 1) : 0, grade};
  run.events.push(event);
  return event;
}
