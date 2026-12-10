import {findHostLobby, installLobbyMenu} from '../../shared/host-pad.js';
import {BASIC, MAX_RANK, SPELLS, formOf, iconMarkup, spellName, wizardTitle} from './grimoire.js';
import {FIELD, KINDS, STAGGER_SHARE, aimFromPad, basicInterval, choose, clampAim, createRun, rollChoices, spawn, step} from './world.js';
import {createView} from './view.js';
import {createSound} from './sound.js';
import {createMeta} from './meta.js';

const el = id => document.getElementById(id);
const stage = el('stage');
const sound = createSound();
const localMouse = {player: 'P1', transport: 'mouse'};
const inputNames = {usb: 'MagPad USB', ble: 'MagPad BLE', mouse: 'Mouse and arrow keys'};
const cardTints = {basic: BASIC.color, craft: '#c9a8ff', castle: '#f2c46b'};
const numerals = ['', 'I', 'II', 'III', 'IV', 'V'];
const arrows = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const keys = new Set();
const BEST_KEY = 'arcane-rampart-best';
const DWELL_MS = 1100;

let lobby;
let hostFailed = false;
try {
  lobby = await findHostLobby();
} catch (error) {
  hostFailed = true;
  console.warn('Arcane Rampart could not read the Arcade lobby.', error);
}

// The first assigned player defends the wall. Without the Arcade host the mouse plays.
const assignedPlayer = () => lobby ? lobby.players.find(player => player.transport) ?? null : localMouse;
const untracked = (player, now) => !player || (player.transport !== 'mouse' && !player.tracking(now));

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function formatTime(seconds) {
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function unlockSound() {
  void sound.unlock().catch(error => console.warn('Arcane Rampart audio could not start.', error));
}

let best = null;
try {
  best = JSON.parse(localStorage.getItem(BEST_KEY));
} catch {
  best = null;
}

// The view arrives once its textures and models have loaded; until then the menu shows progress.
let view = null;
let loading = 0;

let mode = 'ready';
let run = createRun();
let controller = assignedPlayer();
let mouseAim = {x: 0, d: 48};
let pauseMessage = '';
let announcement = null;
let accumulator = 0;
let last = performance.now();
let nextHud = 0;
let choices = [];
let shownAt = 0;
let mouseArmed = false;
let dwell = null;
let slotKey = '';
let slots = [];
// A boon just taken: its banner, the slot it raised, and how long the battle holds its breath for it.
let herald = null;
let risen = null;
let hush = 0;
const HERALD_SECONDS = [1.6, 1.9, 2.7, 3.2, 3.6];
const HUSH_SECONDS = [0, 0, 0.9, 1.5, 1.9];

// Meta mode: any spell at any rank on a practice field, for looking at the magic itself. It is
// opened with the M key or by adding ?meta to the address. `lab` is what the simulation reads.
const meta = {active: false, open: false, field: true, tough: false, gate: true, quick: true, moment: false, speed: 1};
const labOf = () => meta.active ? {field: meta.field, tough: meta.tough, gate: meta.gate, quick: meta.quick} : null;

function newRun() {
  run = createRun();
  run.lab = labOf();
}

function syncMenu() {
  const playing = mode === 'playing';
  stage.toggleAttribute('data-playing', playing);
  el('overlay').hidden = playing || mode === 'levelup';
  el('levelup').hidden = mode !== 'levelup';
  el('hud').toggleAttribute('data-idle', mode === 'ready');
  el('pause').disabled = !playing;
  el('restart').hidden = mode !== 'paused';
  el('results').hidden = mode !== 'finished';
  if (playing || mode === 'levelup') return;
  const record = best ? ' Your best is ' + formatTime(best.time) + ' at level ' + best.level + '.' : '';
  const menus = {
    ready: ['Hold the gate', 'Aim with the magnet. Your staff casts on its own, so slay the horde to level up and choose new magic. A dragon comes with the fifth wave.' + record, 'Take the wall'],
    paused: ['Paused', pauseMessage, 'Return to the wall'],
    finished: ['The gate has fallen', 'You held the wall for ' + formatTime(run.time) + ' and reached level ' + run.level + '.', 'Defend again'],
  };
  const [title, hint, action] = view ? menus[mode] : loading === null ?
    ['Graphics unavailable', 'Enable WebGL 2 or hardware acceleration in your browser, then reload.', 'Take the wall'] :
    [menus.ready[0], menus.ready[1], 'Raising the walls ' + Math.round(loading * 100) + '%'];
  setText(el('menu-title'), title);
  setText(el('menu-hint'), hint);
  el('play').firstChild.textContent = action + ' ';
}

function syncSpellbar() {
  const key = run.spells.map(spell => spell.id + spell.rank).join();
  if (key === slotKey && slots.length) return;
  slotKey = key;
  const entries = [{name: BASIC.name, icon: 'spark', color: BASIC.color, rank: 0, basic: true},
    ...run.spells.map(spell => ({...SPELLS[spell.id], name: spellName(spell.id, spell.rank), rank: spell.rank, spell}))];
  slots = entries.map(entry => {
    const slot = document.createElement('li');
    slot.className = 'slot';
    slot.style.setProperty('--tint', entry.color);
    slot.innerHTML = '<span class="slot-icon">' + iconMarkup(entry.icon) + '</span>';
    const rank = document.createElement('span');
    rank.className = 'slot-rank';
    rank.textContent = entry.rank === MAX_RANK ? 'MAX' : numerals[entry.rank];
    const name = document.createElement('span');
    name.className = 'slot-name';
    name.textContent = entry.name;
    slot.append(rank, name);
    if (risen && risen === (entry.basic ? 'basic' : entry.spell.id)) slot.dataset.risen = '';
    return {slot, entry};
  });
  risen = null;
  el('spellbar').replaceChildren(...slots.map(({slot}) => slot));
}

function updateHud(now) {
  const {gate} = run;
  el('gate').toggleAttribute('data-low', gate.hp <= gate.max * 0.3);
  el('gate-meter').max = gate.max;
  el('gate-meter').value = gate.hp;
  setText(el('gate-value'), Math.ceil(gate.hp) + ' / ' + gate.max);
  setText(el('wave'), run.wave ? String(run.wave).padStart(2, '0') : '—');
  setText(el('time'), formatTime(run.time));
  setText(el('kills'), String(run.kills));
  setText(el('level'), 'Level ' + run.level + ' · ' + wizardTitle(run.level));
  setText(el('xp-value'), Math.floor(run.xp) + ' / ' + run.xpNeed);
  el('xp-fill').style.width = Math.min(100, 100 * run.xp / run.xpNeed) + '%';

  syncSpellbar();
  metaPanel.sync(run);
  for (const {slot, entry} of slots) {
    const cooling = entry.basic ? Math.max(0, run.basic.timer) / basicInterval(run) :
      entry.spell.timer / Math.max(0.01, entry.spell.cooldown);
    slot.style.setProperty('--cool', Math.min(1, cooling).toFixed(3));
    slot.toggleAttribute('data-ready', !entry.basic && entry.spell.timer <= 0);
  }

  const next = mode === 'ready' || mode === 'finished' ? assignedPlayer() : controller;
  const status = !next ? 'Assign a controller to a player in the Arcade lobby first.' :
    untracked(next, now) ? next.player + ' is waiting for magnet tracking. Check the connection and background.' :
      hostFailed ? 'The Arcade host is not answering, so the mouse is in use.' :
        next.player + ' · ' + inputNames[next.transport];
  setText(el('input-status'), status);
  el('play').disabled = !view || untracked(next, now);

  const boss = run.monsters.find(monster => KINDS[monster.kind].boss);
  el('boss').hidden = !boss || mode === 'ready';
  if (boss) {
    const calls = {
      inhale: 'Drawing breath. Strike it now to knock it from the sky!',
      breath: 'Its fire is on the gate!',
      downed: 'Downed! It takes extra damage.',
      prowl: boss.enraged ? 'Enraged. Shoot down its firebolts!' : 'Grounded. Shoot down its firebolts!',
      soar: boss.enraged ? 'Enraged and circling.' : 'Circling overhead.',
    };
    setText(el('boss-name'), KINDS[boss.kind].name);
    setText(el('boss-call'), calls[boss.state] ?? 'Marching on the gate.');
    el('boss').dataset.state = boss.state ?? 'march';
    el('boss-fill').style.width = Math.max(0, 100 * boss.hp / boss.maxHp) + '%';
    el('boss-stagger').style.width = (boss.state === 'inhale' ? Math.min(100, 100 * boss.stagger / (boss.maxHp * STAGGER_SHARE)) : 0) + '%';
  }

  if (herald && (now > herald.until || (mode !== 'playing' && mode !== 'paused'))) {
    herald = null;
    el('herald').hidden = true;
  }
  const live = !herald && announcement && announcement.until > run.time ? announcement : null;
  const call = el('announcement');
  call.hidden = mode !== 'playing' || !live;
  if (live) {
    setText(call, live.label);
    call.toggleAttribute('data-alert', Boolean(live.alert));
  }
}

function pause(reason = 'The monsters wait while you rest.') {
  if (mode !== 'playing') return;
  mode = 'paused';
  pauseMessage = reason;
  keys.clear();
  accumulator = 0;
  syncMenu();
  updateHud(performance.now());
}

function endRun() {
  mode = 'finished';
  keys.clear();
  // A run in meta mode is not a defence of the gate, so it sets no record.
  if (!run.lab && (!best || run.time > best.time)) {
    best = {time: run.time, level: run.level, wave: run.wave};
    try {
      localStorage.setItem(BEST_KEY, JSON.stringify(best));
    } catch {
      // The record still stands for this visit.
    }
  }
  const rows = [['Held for', formatTime(run.time)], ['Wave', String(run.wave)], ['Level', String(run.level)],
    ['Slain', String(run.kills)], ['Score', run.score.toLocaleString('en')], ['Best', best ? formatTime(best.time) : '—']];
  el('results').replaceChildren(...rows.map(([label, value]) => {
    const group = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.textContent = value;
    group.append(term, detail);
    return group;
  }));
  syncMenu();
  updateHud(performance.now());
}

function enterRun(reset) {
  const now = performance.now();
  let player = reset ? assignedPlayer() : controller;
  // Meta mode is worked with the mouse, so it never waits for a controller.
  if (meta.active && untracked(player, now)) player = localMouse;
  if (!view || untracked(player, now)) return false;
  controller = player;
  if (reset) {
    newRun();
    mouseAim = {x: 0, d: 48};
    announcement = null;
    herald = null;
    el('herald').hidden = true;
    hush = 0;
    slotKey = '';
    slots = [];
    view.reset();
  }
  mode = 'playing';
  accumulator = 0;
  last = now;
  keys.clear();
  syncMenu();
  updateHud(now);
  unlockSound();
  return true;
}

function stopDwell() {
  if (!dwell) return;
  clearTimeout(dwell.timer);
  dwell.card.removeAttribute('data-dwell');
  dwell = null;
}

function pick(index) {
  if (mode !== 'levelup' || !choices[index]) return;
  stopDwell();
  const option = choices[index];
  const {grade} = choose(run, option);
  risen = option.spell ?? (option.kind === 'basic' ? 'basic' : null);
  slotKey = '';
  if (run.pending) {
    openLevelUp();
    return;
  }
  proclaim(option, grade);
  hush = HUSH_SECONDS[grade];
  mode = 'playing';
  accumulator = 0;
  last = performance.now();
  syncMenu();
}

// The boon is named across the sky in letters as large as it is great.
function proclaim(option, grade) {
  const banner = el('herald'), tint = option.color ?? cardTints[option.kind];
  herald = {until: performance.now() + HERALD_SECONDS[grade] * 1000};
  banner.dataset.grade = String(grade);
  banner.style.setProperty('--tint', tint);
  banner.style.setProperty('--span', HERALD_SECONDS[grade] + 's');
  el('herald-icon').innerHTML = iconMarkup(option.icon);
  setText(el('herald-label'), option.label);
  setText(el('herald-title'), option.title);
  setText(el('herald-line'), option.lines[0] ?? '');
  const vignette = el('vignette');
  vignette.style.setProperty('--boon', tint);
  for (const element of [banner, vignette]) {
    element.classList.remove('boon');
    element.hidden = false;
    void element.offsetWidth;
    element.classList.add('boon');
  }
}

function openLevelUp() {
  mode = 'levelup';
  keys.clear();
  stopDwell();
  choices = rollChoices(run);
  shownAt = performance.now();
  mouseArmed = false;
  setText(el('levelup-level'), 'Level ' + (run.level - run.pending + 1) + ' · ' + wizardTitle(run.level - run.pending + 1));
  setText(el('levelup-hint'), controller.transport === 'mouse' ?
    'Hold the pointer over a card to choose it. You can also click it or press 1, 2 or 3.' :
    'Hold the magnet pointer over a card to choose it.');
  el('choices').replaceChildren(...choices.map((option, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card';
    card.dataset.kind = option.kind;
    if (option.evolve) card.dataset.evolve = '';
    card.setAttribute('data-pad-menu', '');
    card.style.setProperty('--tint', option.color ?? cardTints[option.kind]);
    const label = document.createElement('span');
    label.className = 'card-label';
    label.textContent = option.label;
    const icon = document.createElement('span');
    icon.className = 'card-icon';
    icon.innerHTML = iconMarkup(option.icon);
    const title = document.createElement('strong');
    title.className = 'card-title';
    title.textContent = option.title;
    const text = document.createElement('span');
    text.className = 'card-text';
    text.replaceChildren(...option.lines.map(line => {
      const row = document.createElement('span');
      row.textContent = line;
      return row;
    }));
    card.append(label, icon, title, text);
    card.onclick = () => pick(index);
    // A mouse chooses by resting on a card, the same way the magnet pointer does.
    card.onpointermove = event => {
      if (event.pointerType !== 'mouse' || !mouseArmed || dwell?.card === card) return;
      stopDwell();
      card.setAttribute('data-dwell', '');
      dwell = {card, timer: setTimeout(() => pick(index), DWELL_MS)};
    };
    card.onpointerleave = () => { if (dwell?.card === card) stopDwell(); };
    return card;
  }));
  syncMenu();
}

el('play').onclick = () => {
  if (mode === 'ready' || mode === 'finished') enterRun(true);
  else if (mode === 'paused') enterRun(false);
};
function toMenu() {
  mode = 'ready';
  newRun();
  announcement = null;
  herald = null;
  el('herald').hidden = true;
  hush = 0;
  slotKey = '';
  view?.reset();
  syncMenu();
  updateHud(performance.now());
}
el('restart').onclick = () => {
  if (!enterRun(true)) toMenu();
};

// Every meta action needs a battle under way: it starts one from the menu and resumes a paused one.
function metaReady() {
  if (!meta.active || !view) return false;
  if (mode === 'ready' || mode === 'finished') return enterRun(true);
  if (mode === 'paused') return enterRun(false);
  return mode === 'playing';
}

function metaRank(id, rank) {
  const index = run.spells.findIndex(spell => spell.id === id);
  const known = run.spells[index];
  const before = known?.rank ?? 0;
  if (rank === before) {
    if (known) known.timer = 0;
    return;
  }
  slotKey = '';
  if (!rank) {
    run.spells.splice(index, 1);
    return;
  }
  const spell = known ?? {id, rank, timer: 0, cooldown: 1};
  if (!known) run.spells.push(spell);
  spell.rank = rank;
  spell.timer = 0;
  if (!meta.moment) return;
  // The same proclamation as taking the card: a new spell, a new form, or a plain rank.
  const grade = !known ? 2 : formOf(rank) > formOf(before) ? 2 + formOf(rank) : 1;
  run.events.push({type: 'chosen', kind: known ? 'rank' : 'learn', spell: id, evolve: grade > 2, tier: formOf(rank), grade});
  risen = id;
  proclaim({icon: SPELLS[id].icon, color: SPELLS[id].color, title: spellName(id, rank),
    label: !known ? 'New spell' : grade > 2 ? 'New form · Rank ' + rank : 'Rank ' + rank,
    lines: [SPELLS[id].perks?.[rank] ?? (known ? '' : SPELLS[id].learn)]}, grade);
  hush = HUSH_SECONDS[grade];
  spell.timer = 0.3;
}

function toggleMeta() {
  if (meta.active) {
    meta.open = !meta.open;
  } else {
    meta.active = meta.open = true;
    // A battle already under way becomes the practice field; otherwise one begins.
    if (mode === 'playing' || mode === 'paused' || mode === 'levelup') {
      run.lab = labOf();
      run.pending = 0;
      run.monsters = [];
      if (mode === 'levelup') {
        stopDwell();
        mode = 'playing';
        syncMenu();
      }
    }
    metaReady();
  }
  updateHud(performance.now());
}

const metaPanel = createMeta(el('meta'), meta, {
  toggle: toggleMeta,
  rank: (id, rank) => { if (metaReady()) metaRank(id, rank); },
  all: rank => { if (metaReady()) for (const id of Object.keys(SPELLS)) metaRank(id, rank); },
  cast: id => {
    const spell = metaReady() && run.spells.find(known => known.id === id);
    if (spell) spell.timer = 0;
  },
  option: (key, value) => {
    meta[key] = value;
    if (!metaReady()) return;
    // Swapping between the practice field and the real horde starts from an empty field.
    // Any other option keeps the practice monsters that are already standing.
    if (key === 'field') run.monsters = [];
    run.lab = {...labOf(), slots: key === 'field' ? undefined : run.lab?.slots};
  },
  speed: value => { meta.speed = value; },
  summon: kind => {
    if (!metaReady()) return;
    spawn(run, kind, 0);
    run.events.push({type: 'boss', wave: run.wave, name: KINDS[kind].name});
  },
  clear: () => { if (metaReady()) run.monsters = []; },
  leave: () => {
    meta.active = meta.open = false;
    meta.speed = 1;
    toMenu();
  },
});
el('pause').onclick = () => pause();
el('sound').onclick = event => {
  const enabled = sound.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(enabled));
  if (enabled) unlockSound();
};
if (lobby) installLobbyMenu(lobby, () => mode !== 'playing');
window.addEventListener('pointerdown', unlockSound, {once: true});
window.addEventListener('keydown', unlockSound, {once: true});

stage.addEventListener('pointermove', event => {
  // Cards ignore the pointer until it moves, so one cannot be chosen by a pointer that was already there.
  if (mode === 'levelup' && event.pointerType === 'mouse' && performance.now() - shownAt > 350) mouseArmed = true;
  if (mode !== 'playing' || controller?.transport !== 'mouse' || !view) return;
  // The aim stays where it was while the pointer works the meta panel.
  if (event.target.closest?.('#meta')) return;
  keys.clear();
  mouseAim = view.aimAt(event.clientX, event.clientY);
});
window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (mode === 'playing') pause();
    else if (mode === 'paused') enterRun(false);
    return;
  }
  if (event.code === 'KeyM' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && view) {
    toggleMeta();
    return;
  }
  if (mode === 'levelup' && /^(Digit|Numpad)[123]$/.test(event.code)) {
    pick(Number(event.code.slice(-1)) - 1);
    return;
  }
  if (mode !== 'playing' || !arrows.has(event.code) || controller?.transport !== 'mouse') return;
  event.preventDefault();
  keys.add(event.code);
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => pause());
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

function sampleAim(now, dt) {
  if (controller.transport !== 'mouse') {
    const pad = controller.controlPosition(now);
    return aimFromPad(pad.x, pad.y);
  }
  if (keys.size) {
    const across = Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'));
    const along = Number(keys.has('ArrowUp')) - Number(keys.has('ArrowDown'));
    mouseAim = clampAim(mouseAim.x + across * 34 * dt, mouseAim.d + along * 42 * dt);
  }
  return mouseAim;
}

function announce(events) {
  for (const event of events) {
    if (event.type === 'wave') announcement = {label: 'Wave ' + event.wave, until: run.time + 2};
    else if (event.type === 'boss') announcement = {label: 'Wave ' + event.wave + ' · The ' + event.name + ' comes', alert: true, until: run.time + 3.5};
    else if (event.type === 'stagger') announcement = {label: 'Staggered!', until: run.time + 1.8};
    else if (event.type === 'wingbreak') announcement = {label: 'Its wings are torn!', until: run.time + 2.2};
    else if (event.type === 'roar') announcement = {label: 'It is enraged', alert: true, until: run.time + 2.2};
    else if (event.type === 'kill' && KINDS[event.kind].boss) announcement = {label: KINDS[event.kind].name + ' slain · Gate repaired', until: run.time + 3};
    else if (event.type === 'gate') {
      const vignette = el('vignette');
      vignette.classList.remove('struck');
      void vignette.offsetWidth;
      vignette.classList.add('struck');
    }
  }
}

function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  const pace = mode === 'playing' && hush > 0 ? 1 - 0.86 * Math.min(1, hush / 0.45) : 1;
  // Meta mode can slow the whole battle, effects and all, to look at a spell closely.
  const speed = meta.active ? meta.speed : 1;
  if (mode === 'playing') {
    if (untracked(controller, now)) {
      pause('Tracking was lost. Put the magnet back on the pad or reconnect it, then return.');
    } else {
      const aim = sampleAim(now, dt);
      // The battle slows to a crawl while a great boon is proclaimed, then gathers speed again.
      accumulator += dt * pace * speed;
      hush = Math.max(0, hush - dt);
      // Stop stepping the moment a level is gained so the choice opens on that exact frame.
      while (accumulator >= FIELD.step && !run.finished && !run.pending) {
        step(run, aim);
        accumulator -= FIELD.step;
      }
    }
  }
  const events = run.events.splice(0);
  view.handle(events);
  sound.play(events);
  announce(events);
  if (mode === 'playing') {
    if (run.finished) endRun();
    else if (run.pending) openLevelUp();
  }
  view.render(run, mode === 'paused' ? 0 : dt * speed, mode === 'playing', pace);
  if (now >= nextHud) {
    updateHud(now);
    nextHud = now + 33;
  }
  requestAnimationFrame(frame);
}

if (new URLSearchParams(location.search).has('debug')) {
  // Handles for trying spells and level-ups from the browser console.
  window.rampart = {
    get run() { return run; },
    get mode() { return mode; },
    get view() { return view; },
    aim: (x, d) => { mouseAim = clampAim(x, d); },
    advance: seconds => { for (let t = 0; t < seconds && !run.finished && !run.pending; t += FIELD.step) step(run, mouseAim); },
    learn: id => choose(run, {kind: 'learn', spell: id, title: SPELLS[id].name}),
    levelUp: () => { run.level++; run.pending++; },
    // Takes a boon as if its card had been chosen, banner and all.
    take: option => {
      const {grade} = choose(run, option);
      risen = option.spell ?? null;
      slotKey = '';
      proclaim({label: '', lines: [], icon: SPELLS[option.spell]?.icon ?? 'spark', color: SPELLS[option.spell]?.color, ...option}, grade);
      hush = HUSH_SECONDS[grade];
    },
    spawn: (kind, lane = 0, d) => spawn(run, kind, lane, d),
  };
}

syncMenu();
updateHud(last);
createView(el('view'), el('labels'), {
  // Thunder follows its lightning by a moment, as it would from that far away.
  onThunder: () => setTimeout(() => sound.play([{type: 'thunder'}]), 900),
  onProgress: share => {
    loading = share;
    syncMenu();
  },
}).then(created => {
  view = created;
  last = performance.now();
  syncMenu();
  requestAnimationFrame(frame);
  if (new URLSearchParams(location.search).has('meta')) toggleMeta();
}, error => {
  console.error(error);
  loading = null;
  syncMenu();
});
