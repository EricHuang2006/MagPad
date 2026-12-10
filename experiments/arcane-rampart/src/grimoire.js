// Spell and upgrade tables. The numbers in this file are the whole balance sheet.

export const BASIC = {name: 'Spark', interval: 2, damage: 10, radius: 3.4, color: '#8fdcff'};
export const MAX_RANK = 5;
export const TITLES = ['Apprentice', 'Conjurer', 'Adept', 'Magus', 'Warlock', 'Archmage', 'Spellwarden'];

export function wizardTitle(level) {
  return TITLES[Math.min(TITLES.length - 1, Math.floor((level - 1) / 3))];
}

// Icons share one 24 px stroke style. Shapes that should be solid carry their own fill.
export const ICONS = {
  spark: '<path fill="currentColor" stroke="none" d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z"/>',
  flame: '<path fill="currentColor" stroke="none" d="M12.5 2c.6 4 4.5 6 4.5 11a5 5 0 0 1-10 0c0-2 .8-3.4 2-4.6.1 2 .9 3.1 2 3.3C11 8 10.500 5.500 12.5 2z"/>',
  bolt: '<path fill="currentColor" stroke="none" d="M13.500 2L5 13h5l-1.500 9L17 10.500h-5z"/>',
  frost: '<path d="M12 2v20M3.300 7l17.400 10M3.300 17L20.700 7M9.500 3.500L12 6l2.500-2.500M9.500 20.500L12 18l2.500 2.500"/>',
  lance: '<path d="M4 20L19 5M13 4h7v7M4 15l5 5"/>',
  meteor: '<circle cx="8" cy="16" r="4.200" fill="currentColor" stroke="none"/><path d="M13 11l7-7M15 16l5-5M8 9l5-5"/>',
  wave: '<path d="M3 19a9 9 0 0 1 18 0M7 19a5 5 0 0 1 10 0"/><circle cx="12" cy="19" r="1.600" fill="currentColor" stroke="none"/>',
  hourglass: '<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9"/>',
  power: '<path d="M12 21V5M5.500 11.500L12 5l6.500 6.500"/>',
  ring: '<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  split: '<path d="M12 21v-8M12 13L5 4M12 13l7-9M5 8V4h4M19 8V4h-4"/>',
  surge: '<circle cx="12" cy="12" r="9"/><path fill="currentColor" stroke="none" d="M13 5l-5 8h3.500L10.500 19l5-8H12z"/>',
  eye: '<path d="M2 12s4-6.500 10-6.500S22 12 22 12s-4 6.500-10 6.500S2 12 2 12z"/><circle cx="12" cy="12" r="2.600" fill="currentColor" stroke="none"/>',
  book: '<path d="M12 5v15M4 5a2 2 0 0 1 2-2h6v16H6a2 2 0 0 0-2 2zM20 5a2 2 0 0 0-2-2h-6v16h6a2 2 0 0 1 2 2z"/>',
  wall: '<path d="M3 6h18v12H3zM3 12h18M9 6v6M15 6v6M12 12v6"/>',
  thorns: '<path d="M12 21V8M12 8L9 3M12 8l3-5M12 14l-5-3M12 14l5-3M12 18l-4-2M12 18l4-2"/>',
  heart: '<path d="M12 20s-7-4.500-7-10a4 4 0 0 1 7-2.500A4 4 0 0 1 19 10c0 5.500-7 10-7 10z"/>',
  might: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.600 5.600l2.800 2.800M15.600 15.600l2.800 2.800M18.400 5.600l-2.800 2.800M8.400 15.600l-2.800 2.800"/>',
};

export function iconMarkup(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
}

const scale = (base, rank, growth) => base * (1 + growth * (rank - 1));
const cooldown = (base, rank) => base * 0.92 ** (rank - 1);

// Every second rank a spell takes on a greater form: a new name, a new look and a new power.
// Ranks 1 and 2 cast the first form, ranks 3 and 4 the second, rank 5 the last.
export const formOf = rank => rank >= 5 ? 2 : rank >= 3 ? 1 : 0;
export const spellName = (id, rank) => SPELLS[id].forms[formOf(rank)];

// aim: 'point' spells land on the reticle, 'line' spells fire through it, 'field' spells need no aim.
// perks are what the forms at ranks 3 and 5 add.
export const SPELLS = {
  fireball: {
    name: 'Fireball', forms: ['Fireball', 'Pyroclasm', 'Hellfire'], icon: 'flame', color: '#ff8a3c', aim: 'point',
    learn: 'Hurls a fireball at your aim. It waits until a monster is inside the blast.',
    perks: {3: 'Leaves burning ground for 4 s', 5: 'The blast hurls four cinder bombs around it'},
    stats: rank => ({cooldown: cooldown(6.5, rank), damage: scale(34, rank, 0.35),
      radius: 6.5 + 0.5 * (rank - 1), scorch: rank >= 3 ? 4 : 0, cinders: rank >= 5 ? 4 : 0}),
  },
  chain: {
    name: 'Chain Lightning', forms: ['Chain Lightning', 'Forked Lightning', 'Tempest'], icon: 'bolt', color: '#ffe86b', aim: 'point',
    learn: 'Strikes the monster nearest your aim, then leaps to others close by.',
    perks: {3: 'Leaps reach 40% farther', 5: 'A bolt from the sky stuns every monster struck for 0.6 s'},
    stats: rank => ({cooldown: cooldown(4.5, rank), damage: scale(18, rank, 0.3),
      jumps: 2 + rank, reach: rank >= 3 ? 15.5 : 11, daze: rank >= 5 ? 0.6 : 0}),
  },
  frost: {
    name: 'Frost Nova', forms: ['Frost Nova', 'Glacial Nova', 'Absolute Zero'], icon: 'frost', color: '#9fe6ff', aim: 'point',
    learn: 'Bursts into ice at your aim, chilling every monster caught to a crawl.',
    perks: {3: 'Freezes monsters solid for 1.2 s first', 5: 'The ground stays frozen for 5 s, chilling all who cross it'},
    stats: rank => ({cooldown: cooldown(10, rank), damage: scale(8, rank, 0.4),
      radius: 8 + rank, chill: 3 + 0.5 * rank, freeze: rank >= 3 ? 1.2 : 0, linger: rank >= 5 ? 5 : 0}),
  },
  lance: {
    name: 'Arcane Lance', forms: ['Arcane Lance', 'Arcane Ray', 'Annihilation'], icon: 'lance', color: '#c79bff', aim: 'line',
    learn: 'Fires a beam from the wall through your aim, piercing every monster in its path.',
    perks: {3: 'Pierced monsters are slowed for 2.5 s', 5: 'The beam fires a second time for half damage'},
    stats: rank => ({cooldown: cooldown(7.5, rank), damage: scale(30, rank, 0.35),
      width: 4.5 + 0.9 * (rank - 1), drag: rank >= 3 ? 2.5 : 0, echo: rank >= 5}),
  },
  starfall: {
    name: 'Starfall', forms: ['Starfall', 'Meteor Shower', 'Cataclysm'], icon: 'meteor', color: '#ff6f59', aim: 'field',
    learn: 'Calls meteors down on random monsters anywhere on the field. No aiming needed.',
    perks: {3: 'Meteors leave burning craters for 3 s', 5: 'A last great meteor falls on the strongest monster'},
    stats: rank => ({cooldown: cooldown(13, rank), damage: scale(28, rank, 0.3),
      meteors: 3 + rank, radius: 5, scorch: rank >= 3 ? 3 : 0, finale: rank >= 5}),
  },
  shockwave: {
    name: 'Shockwave', forms: ['Shockwave', 'Earthshaker', 'Worldbreaker'], icon: 'wave', color: '#7df2c4', aim: 'field',
    learn: 'A wave rolls out from the gate, hurting every monster and throwing them back.',
    perks: {3: 'Thrown monsters are slowed for 3 s', 5: 'A second wave follows the first'},
    stats: rank => ({cooldown: cooldown(16, rank), damage: scale(12, rank, 0.4),
      push: 8 + 2 * rank, stun: 0.75 + 0.25 * rank, drag: rank >= 3 ? 3 : 0, echo: rank >= 5}),
  },
};

const STAT_LABELS = {
  damage: ['Damage', value => String(Math.round(value))],
  cooldown: ['Cooldown', value => value.toFixed(1) + ' s'],
  radius: ['Radius', value => value.toFixed(1) + ' m'],
  jumps: ['Leaps', String],
  chill: ['Chill', value => value.toFixed(1) + ' s'],
  width: ['Beam width', value => value.toFixed(1) + ' m'],
  meteors: ['Meteors', String],
  push: ['Knockback', value => value + ' m'],
  stun: ['Stun', value => value.toFixed(2).replace(/0$/, '') + ' s'],
};

// Lists what the next rank changes, read straight from the stat tables above.
export function rankChanges(id, rank) {
  const spell = SPELLS[id];
  const before = spell.stats(rank - 1);
  const after = spell.stats(rank);
  const lines = [];
  if (spell.perks[rank]) lines.push(spell.perks[rank]);
  for (const key in STAT_LABELS) {
    if (!(key in after)) continue;
    const [label, format] = STAT_LABELS[key];
    const from = format(before[key]);
    const to = format(after[key]);
    if (from !== to) lines.push(label + ' ' + from + ' → ' + to);
  }
  return lines;
}

// kind groups the cards by colour: basic attack, spellcraft or castle.
export const UPGRADES = [
  {id: 'quick', kind: 'basic', icon: 'hourglass', name: 'Quick Hands', max: 6,
    text: 'Your basic attack casts 15% faster.',
    apply: stats => { stats.interval *= 0.85; }},
  {id: 'sharp', kind: 'basic', icon: 'power', name: 'Focused Spark', max: 8,
    text: 'Your basic attack deals 40% more damage.',
    apply: stats => { stats.damage += 0.4; }},
  {id: 'wide', kind: 'basic', icon: 'ring', name: 'Wide Burst', max: 4,
    text: 'Your basic attack bursts 20% wider.',
    apply: stats => { stats.radius += 0.2; }},
  {id: 'split', kind: 'basic', icon: 'split', name: 'Split Bolt', max: 3,
    text: 'Each basic attack throws one more bolt at a monster near your aim.',
    apply: stats => { stats.bolts += 1; }},
  {id: 'ember', kind: 'basic', icon: 'flame', name: 'Ember Touch', max: 3,
    text: 'Basic attacks set monsters alight for 4 damage a second over 3 s.',
    apply: stats => { stats.ember += 4; }},
  {id: 'surge', kind: 'basic', icon: 'surge', name: 'Mana Surge', max: 1,
    text: 'Every fifth basic attack deals triple damage in a far wider burst.',
    apply: stats => { stats.surge = true; }},
  {id: 'swift', kind: 'craft', icon: 'hourglass', name: 'Swift Incantation', max: 5, needsSpell: true,
    text: 'Every spell cools down 10% faster.',
    apply: stats => { stats.haste *= 0.9; }},
  {id: 'might', kind: 'craft', icon: 'might', name: 'Arcane Might', max: 5, needsSpell: true,
    text: 'Every spell deals 20% more damage.',
    apply: stats => { stats.power += 0.2; }},
  {id: 'keen', kind: 'craft', icon: 'eye', name: 'Keen Eye', max: 5,
    text: 'Gain 8% chance to strike a critical hit for double damage.',
    apply: stats => { stats.crit += 0.08; }},
  {id: 'scholar', kind: 'craft', icon: 'book', name: 'Scholar', max: 3,
    text: 'Gain 20% more experience from every monster.',
    apply: stats => { stats.xp += 0.2; }},
  {id: 'mason', kind: 'castle', icon: 'wall', name: 'Stonemason',
    text: 'Repair 45 gate health and raise its maximum by 25.',
    weight: run => 0.5 + 3.5 * (1 - run.gate.hp / run.gate.max),
    apply: (stats, run) => {
      run.gate.max += 25;
      run.gate.hp = Math.min(run.gate.max, run.gate.hp + 45);
    }},
  {id: 'thorns', kind: 'castle', icon: 'thorns', name: 'Thorned Gate', max: 3,
    text: 'Monsters attacking the gate take 6 damage a second.',
    apply: stats => { stats.thorns += 6; }},
  {id: 'siphon', kind: 'castle', icon: 'heart', name: 'Soul Siphon', max: 3,
    text: 'Every monster you slay repairs the gate by 0.4.',
    apply: stats => { stats.siphon += 0.4; }},
];

export const KIND_LABELS = {learn: 'New spell', rank: 'Spell rank', evolve: 'New form', basic: 'Basic attack', craft: 'Spellcraft', castle: 'Castle'};
