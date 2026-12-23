import {findHostLobby, installLobbyMenu, PAD_SELECT} from '../shared/host-pad.js';
import {createLiftGesture} from '../shared/lift-gesture.js';
import {createRun, remainingEnemies, requestDash, step, targetOnField} from './arena.js';
import {CORE, FIELD, GUARD, ROLES} from './config.js';
import {createLiftAim} from './lift-aim.js';
import {createPainter} from './paint.js';
import {createSound} from './sound.js';

const el = id => document.getElementById(id);
const canvas = el('arena');
const painter = createPainter(canvas);
const sound = createSound();
const localMouse = {player: 'P1', transport: 'mouse'};
const inputNames = {usb: 'USB', ble: '藍牙 BLE', mouse: '滑鼠'};
const arrows = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const keys = new Set();
const roles = new Map([['P1', 'shield'], ['P2', 'gunner'], ['P3', 'assassin']]);
let lobby;
let hostFailed = false;
try {
  lobby = await findHostLobby();
} catch (error) {
  hostFailed = true;
  console.warn('Core Defense could not read the Arcade lobby.', error);
}

function availablePlayers() {
  return lobby ? lobby.players.filter(player => player.transport) : [localMouse];
}

function missingInput(players, now) {
  return players.find(player => player.transport !== 'mouse' &&
    (!player.transport || !player.tracking(now)));
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  return String(minutes).padStart(2, '0') + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function unlockSound() {
  void sound.unlock().catch(error => console.warn('Core Defense audio could not start.', error));
}

let mode = 'ready';
let roster = availablePlayers();
let run = runFor(roster);
let mouseTarget;
let pauseMessage = '';
let announcement;
let accumulator = 0;
let lifts = [];
let last = performance.now();
let nextHud = 0;
const cards = new Map();
let rolePlayers = '';

function runFor(players) {
  return createRun(players.map(({player: id}) => ({id, role: roles.get(id)})));
}

function syncRolePicker(players) {
  const key = players.map(({player, transport}) => `${player}:${transport}`).join(',');
  el('role-picker').hidden = !players.length;
  if (key === rolePlayers) return;
  rolePlayers = key;

  el('role-players').replaceChildren(...players.map(({player, transport}) => {
    const row = document.createElement('div');
    row.className = 'role-row';
    row.dataset.player = player;
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', player + ' 職業');
    const name = document.createElement('span');
    name.className = 'player-tag';
    name.textContent = player;
    row.append(name);
    const options = Object.entries(ROLES).map(([role, label]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.padMenu = '';
      button.dataset.padPlayer = player;
      button.tabIndex = transport === 'mouse' ? 0 : -1;
      button.textContent = label;
      button.setAttribute('aria-pressed', String(roles.get(player) === role));
      const choose = () => {
        if (mode !== 'ready' && mode !== 'finished') return;
        roles.set(player, role);
        for (const option of options) option.setAttribute('aria-pressed', String(option === button));
        if (mode === 'ready') run = runFor(roster);
        updateHud(performance.now());
      };
      button.onclick = () => {
        const mouse = lobby ? lobby.mouse : localMouse;
        if (mouse?.player === player) choose();
      };
      button.addEventListener(PAD_SELECT, event => {
        if (event.detail === player) choose();
      });
      return button;
    });
    row.append(...options);
    return row;
  }));
}

function syncCards(players) {
  for (const [id, card] of cards) {
    if (!players.some(player => player.player === id)) {
      card.element.remove();
      cards.delete(id);
    }
  }
  for (const player of players) {
    const id = player.player;
    if (!cards.has(id)) {
      const card = el('player-card').content.firstElementChild.cloneNode(true);
      card.dataset.player = id;
      card.querySelector('.player-tag').textContent = id;
      const meter = card.querySelector('meter');
      meter.max = GUARD.health;
      meter.setAttribute('aria-label', id + ' 生命值');
      cards.set(id, {element: card, meter, input: card.querySelector('.player-input'),
        health: card.querySelector('.player-health')});
    }
    const card = cards.get(id);
    el('players').append(card.element);
  }
}

function refreshRoster() {
  if (mode !== 'ready') return;
  const players = availablePlayers();
  if (players.length === roster.length && players.every((player, index) => player === roster[index])) return;
  roster = players;
  run = runFor(roster);
  syncCards(roster);
}

function updateHud(now) {
  refreshRoster();
  const {hp} = run.core;
  const critical = hp <= CORE.health * CORE.lowFraction;
  el('integrity').toggleAttribute('data-low', critical);
  setText(el('core-value'), hp + ' / ' + CORE.health);
  el('core-meter').value = hp;
  setText(el('wave'), String(run.wave).padStart(2, '0'));
  setText(el('enemies'), String(remainingEnemies(run)).padStart(2, '0'));
  setText(el('time'), formatTime(run.time));
  setText(el('score'), String(run.score).padStart(4, '0'));
  roster.forEach((player, index) => {
    const card = cards.get(player.player);
    const guard = run.guards[index];
    card.meter.value = guard.hp;
    card.element.toggleAttribute('data-low', guard.hp <= GUARD.health * GUARD.lowFraction);
    setText(card.input, ROLES[guard.role] + ' · ' + (inputNames[player.transport] ?? '已斷線'));
    setText(card.health, guard.hp > 0 ? String(guard.hp) + ' HP' : '重生 ' + Math.ceil(guard.respawn) + ' 秒');
  });
  const nextPlayers = mode === 'finished' ? availablePlayers() : roster;
  if (mode === 'ready' || mode === 'finished') syncRolePicker(nextPlayers);
  const missing = missingInput(nextPlayers, now);
  const status = !nextPlayers.length ? '請先在遊戲大廳分配至少一位玩家。' :
    missing ? missing.player + ' 等待磁鐵追蹤。請確認連線與背景測量。' :
      hostFailed ? '主機暫時無法連線，目前使用本機滑鼠。' :
        nextPlayers.map(player => player.player + ' · ' + inputNames[player.transport]).join('　');
  setText(el('input-status'), status);
  el('play').disabled = !nextPlayers.length || Boolean(missing);
  const call = el('announcement');
  const event = announcement?.until > run.time ? announcement : null;
  const countdown = run.rest === null ? 0 : Math.ceil(run.rest);
  const showCountdown = !event && countdown > 0;
  const callText = event?.label ?? (showCountdown ?
    (run.wave ? '下一波倒數' : '防守開始') : critical ? '核心生命偏低' : '');
  call.hidden = mode !== 'playing' || !callText;
  call.dataset.kind = event?.kind ?? (showCountdown ? 'countdown' : 'low');
  setText(el('announcement-label'), callText);
  const countEl = el('announcement-count');
  countEl.hidden = !showCountdown;
  if (showCountdown) setText(countEl, String(countdown).padStart(2, '0'));
}

function syncMenu() {
  const playing = mode === 'playing';
  canvas.toggleAttribute('data-playing', playing);
  el('overlay').hidden = playing;
  el('pause').disabled = !playing;
  el('restart').hidden = mode !== 'paused';
  el('results').hidden = mode !== 'finished';
  el('role-picker').hidden = mode !== 'ready' && mode !== 'finished';
  const menus = {
    ready: ['守住能量核心', '用自己的滑鼠或 MagPad 選擇職業。', '開始防守'],
    paused: ['防守暫停', pauseMessage, '繼續防守'],
    finished: ['核心失守', '本場防守結束。', '再玩一次'],
  };
  if (playing) return;
  const [title, hint, action] = menus[mode];
  setText(el('menu-title'), title);
  setText(el('menu-hint'), hint);
  el('play').firstChild.textContent = action + ' ';
}

function pause(reason = '準備好後繼續防守。') {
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
  const team = [
    ['抵達波次', String(run.wave)], ['守住波次', String(run.cleared)],
    ['存活時間', formatTime(run.time)], ['團隊分數', run.score.toLocaleString('zh-TW')],
    ['核心受損', String(run.coreDamage)],
  ];
  el('team-results').replaceChildren(...team.map(([label, value]) => {
    const group = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = value;
    group.append(dt, dd);
    return group;
  }));
  el('player-results').replaceChildren(...run.guards.map(({id, role, stats}) => {
    const row = document.createElement('tr');
    row.dataset.player = id;
    const name = document.createElement('th');
    name.scope = 'row';
    name.textContent = id + ' ' + ROLES[role];
    row.append(name);
    for (const number of [stats.blocks, stats.kills, stats.bashKills, stats.attackKills, stats.healing, stats.damage]) {
      row.insertCell().textContent = String(number);
    }
    return row;
  }));
  syncMenu();
  updateHud(performance.now());
}

function enterRun(reset) {
  const players = reset ? availablePlayers() : roster;
  const now = performance.now();
  if (!players.length || missingInput(players, now)) return false;
  if (reset) {
    roster = players;
    run = runFor(roster);
    mouseTarget = undefined;
    announcement = null;
    painter.reset();
    syncCards(roster);
  }
  mode = 'playing';
  accumulator = 0;
  lifts = roster.map(() => ({gesture: createLiftGesture(), aim: createLiftAim()}));
  last = now;
  keys.clear();
  syncMenu();
  updateHud(now);
  unlockSound();
  return true;
}

el('play').onclick = () => {
  if (mode !== 'playing') enterRun(mode !== 'paused');
};
el('restart').onclick = () => {
  mode = 'ready';
  roster = availablePlayers();
  syncCards(roster);
  run = runFor(roster);
  announcement = null;
  painter.reset();
  syncMenu();
  updateHud(performance.now());
};
el('pause').onclick = () => pause();
el('sound').onclick = event => {
  const enabled = sound.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(enabled));
  if (enabled) unlockSound();
};
if (lobby) installLobbyMenu(lobby, () => mode !== 'playing');
window.addEventListener('pointerdown', unlockSound, {once: true});
window.addEventListener('keydown', unlockSound, {once: true});

function dashWithMouse() {
  if (mode === 'playing') requestDash(run, roster.findIndex(player => player.transport === 'mouse'));
}

function dashWithLift(targets, now) {
  roster.forEach((player, index) => {
    if (player.transport === 'mouse') return;
    const {gesture, aim} = lifts[index];
    const angle = aim(targets[index], player.lifted(now), now);
    if (gesture.update(player, now)) requestDash(run, index, angle);
  });
}

function point(event) {
  if (mode !== 'playing' || !roster.some(player => player.transport === 'mouse')) return;
  const bounds = canvas.getBoundingClientRect();
  mouseTarget = targetOnField((event.clientX - bounds.left) / bounds.width * FIELD.width,
    (event.clientY - bounds.top) / bounds.height * FIELD.height);
}
canvas.addEventListener('pointermove', point);
canvas.addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch') canvas.setPointerCapture(event.pointerId);
  point(event);
  if (event.button === 0) dashWithMouse();
});
window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (mode === 'playing') pause();
    else if (mode === 'paused') enterRun(false);
    return;
  }
  if (event.code === 'Space' && mode === 'playing' && !event.target.closest?.('button')) {
    event.preventDefault();
    if (!event.repeat) dashWithMouse();
    return;
  }
  if (mode !== 'playing' || !arrows.has(event.code) || !roster.some(player => player.transport === 'mouse')) return;
  event.preventDefault();
  keys.add(event.code);
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => pause());
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

function sampleTargets(now, dt) {
  return roster.map((player, index) => {
    if (player.transport === 'mouse') {
      if (keys.size) {
        const x = Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'));
        const y = Number(keys.has('ArrowDown')) - Number(keys.has('ArrowUp'));
        const speed = GUARD.speed * dt / (Math.hypot(x, y) || 1);
        const from = mouseTarget ?? run.guards[index];
        mouseTarget = targetOnField(from.x + x * speed, from.y + y * speed);
      }
      return mouseTarget;
    }
    const pad = player.controlPosition(now);
    return targetOnField((1 + pad.x / FIELD.padRange) * FIELD.width / 2,
      (1 - pad.y / FIELD.padRange) * FIELD.height / 2);
  });
}

function announce(events) {
  const names = {
    wave: '第 ' + run.wave + ' 波',
    'boss-wave': '第 ' + run.wave + ' 波 · Boss 進場',
    clear: '波次完成 · 核心修復',
  };
  for (const {type} of events) {
    if (names[type]) announcement = {label: names[type], kind: type, until: run.time + 1.8};
  }
}

function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;
  if (mode === 'playing') {
    const missing = missingInput(roster, now);
    if (missing) {
      pause(missing.player + ' 追蹤中斷。重新連線或放回磁鐵後可以繼續。');
    } else {
      const targets = sampleTargets(now, dt);
      dashWithLift(targets, now);
      accumulator += dt;
      while (accumulator >= FIELD.step && !run.finished) {
        step(run, targets);
        accumulator -= FIELD.step;
      }
    }
  }
  const events = run.events.splice(0);
  announce(events);
  sound.play(events);
  if (run.finished && mode === 'playing') endRun();
  const active = mode === 'playing';
  painter.draw(run, active ? accumulator / FIELD.step : 1, mode === 'ready' ? now / 1000 : run.time,
    active || run.finished ? dt : 0, events);
  if (now >= nextHud) {
    updateHud(now);
    nextHud = now + 80;
  }
  requestAnimationFrame(frame);
}

el('core-meter').max = CORE.health;
syncCards(roster);
syncMenu();
updateHud(last);
requestAnimationFrame(frame);
