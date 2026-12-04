import {findHostLobby, installLobbyMenu} from '../shared/host-pad.js';
import {COLORS, RULES, createRun, inputAxis, step, turnAxis} from './maze.js';
import {createScene} from './scene.js';

const el = id => document.getElementById(id);
const stage = el('stage');
const viewsElement = el('views');
const viewTemplate = el('view-template');
const localPlayer = {player: 'P1', transport: 'mouse'};
const movementKeys = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyS', 'KeyA', 'KeyD']);
const keys = new Set();
const views = new Map();
let lobby;
try {
  lobby = await findHostLobby();
} catch (error) {
  console.warn('Lantern Maze could not read the Arcade lobby.', error);
}

function playersInLobby() {
  return lobby ? lobby.players.filter(player => player.transport) : [localPlayer];
}

let roster = playersInLobby();
let ghostId = roster[0]?.player ?? localPlayer.player;
let run = makeRun();
let mode = 'ready';
let pauseReason = '';
let drag = null;
let accumulator = 0;
let last = performance.now();
let nextHud = 0;
let draw;

function makeRun() {
  return createRun(roster.length ? roster.map(({player}) => player) : [localPlayer.player], ghostId);
}

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function syncViews() {
  views.clear();
  for (const actor of run.actors) {
    if (actor.bot) continue;
    const view = viewTemplate.content.firstElementChild.cloneNode(true);
    view.dataset.player = actor.id;
    view.toggleAttribute('data-ghost', actor.ghost);
    view.style.setProperty('--player-color', COLORS[actor.id]);
    view.querySelector('strong').textContent = actor.id;
    view.querySelector('.view-label span').textContent = actor.ghost ? '鬼' : '跑者';
    views.set(actor.id, view);
  }
  viewsElement.dataset.count = String(views.size);
  viewsElement.replaceChildren(...views.values());
}

function refreshRoster() {
  if (mode !== 'ready') return;
  const players = playersInLobby();
  if (players.length === roster.length && players.every((player, i) => player === roster[i])) return;
  roster = players;
  if (!players.some(player => player.player === ghostId)) ghostId = players[0]?.player ?? localPlayer.player;
  run = makeRun();
  syncViews();
}

function waitingFor(players, now, running = false) {
  return players.find(player => player.transport !== 'mouse' &&
    (!running || !run.actors.find(actor => actor.id === player.player)?.caught) &&
    (!player.transport || !player.tracking(now)));
}

function timeLabel(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function updateHud(now) {
  refreshRoster();
  const runners = run.runners.filter(runner => !runner.caught);
  const seconds = Math.max(0, Math.ceil(RULES.time - run.time));
  text(el('clock'), timeLabel(seconds));
  el('clock').parentElement.toggleAttribute('data-low', seconds <= 10);
  text(el('ghost-id'), ghostId);
  text(el('left'), `${runners.length} / ${run.runners.length}`);
  for (const actor of run.actors) {
    const view = views.get(actor.id);
    if (!view) continue;
    view.toggleAttribute('data-caught', actor.caught);
    const status = view.querySelector('.view-status');
    status.dataset.effect = actor.effect ?? '';
    const opponents = actor.ghost ? runners : [run.ghost];
    const distance = Math.min(...opponents.map(other => Math.hypot(actor.x - other.x, actor.z - other.z)));
    const proximity = Number.isFinite(distance) ? `${actor.ghost ? '最近跑者' : '鬼'} ${Math.round(distance)} m` : '已抓到所有跑者';
    const effect = actor.effect === 'boost' ? '加速中' : actor.effect === 'slow' ? '減速中' : proximity;
    text(status, actor.caught ? '已被抓到' : actor.swing > 0 ? `抓到 ${run.lastCaught}` : effect);
  }

  const selection = mode === 'finished' ? playersInLobby() : roster;
  const missing = waitingFor(selection, now, mode === 'paused');
  const status = !selection.length ? '請回遊戲大廳分配手把或滑鼠。' : missing ? `${missing.player} 等待磁鐵追蹤。` :
    selection.length === 1 ? `${selection[0].player} 當鬼 · 電腦當跑者` : `${ghostId} 當鬼 · 其他玩家當跑者`;
  text(el('input-status'), status);
  el('play').disabled = !draw || !selection.length || Boolean(missing);
  el('switch-ghost').hidden = mode !== 'ready' || roster.length < 2;
}

function syncMenu() {
  const playing = mode === 'playing';
  stage.toggleAttribute('data-playing', playing);
  el('pause').disabled = !playing;
  el('overlay').hidden = playing;
  el('restart').hidden = mode !== 'paused';
  if (playing) return;

  const menus = {
    ready: ['迷宮鬼抓人', '鬼接近並面向跑者就會自動揮砍。鬼要在 60 秒內抓到所有跑者。', '開始追逐'],
    paused: ['追逐暫停', pauseReason, '繼續追逐'],
    finished: [run.winner === 'ghost' ? '鬼抓到了所有跑者' : '跑者撐到了時間結束',
      `本局抓到 ${run.runners.filter(runner => runner.caught).length} / ${run.runners.length} 位跑者。`, '再玩一次'],
    error: ['無法顯示 3D 迷宮', '請在支援 WebGL 2 的瀏覽器開啟遊戲。', '開始追逐'],
  };
  const [title, hint, action] = menus[mode];
  text(el('menu-title'), title);
  text(el('menu-hint'), hint);
  text(el('play'), action);
}

function play(reset) {
  const now = performance.now();
  const players = reset ? playersInLobby() : roster;
  if (!draw || !players.length || waitingFor(players, now, !reset)) return;
  if (reset) {
    const oldGhost = players.findIndex(player => player.player === ghostId);
    if (mode === 'finished' || oldGhost < 0) ghostId = players[(oldGhost + 1) % players.length].player;
    roster = players;
    run = makeRun();
    syncViews();
  }
  keys.clear();
  drag = null;
  accumulator = 0;
  last = now;
  mode = 'playing';
  el('play').blur();
  syncMenu();
  updateHud(now);
}

function pause(reason = '準備好後繼續追逐。') {
  if (mode !== 'playing') return;
  keys.clear();
  drag = null;
  pauseReason = reason;
  mode = 'paused';
  syncMenu();
  updateHud(performance.now());
}

el('play').onclick = () => { if (mode !== 'playing') play(mode !== 'paused'); };
el('pause').onclick = () => pause();
el('restart').onclick = () => play(true);
el('switch-ghost').onclick = () => {
  if (mode !== 'ready' || roster.length < 2) return;
  const current = roster.findIndex(player => player.player === ghostId);
  ghostId = roster[(current + 1) % roster.length].player;
  run = makeRun();
  syncViews();
  updateHud(performance.now());
};

stage.addEventListener('pointerdown', event => {
  if (mode !== 'playing' || event.button !== 0 || drag) return;
  const mouse = roster.find(player => player.transport === 'mouse');
  const bounds = mouse && views.get(mouse.player)?.getBoundingClientRect();
  if (!bounds || event.clientX < bounds.left || event.clientX > bounds.right ||
      event.clientY < bounds.top || event.clientY > bounds.bottom) return;
  drag = {id: event.pointerId, x: event.clientX, y: event.clientY, turn: 0, drive: 0};
  stage.setPointerCapture(event.pointerId);
});
stage.addEventListener('pointermove', event => {
  if (drag?.id !== event.pointerId) return;
  drag.turn = turnAxis((event.clientX - drag.x) / 68);
  drag.drive = inputAxis((drag.y - event.clientY) / 68);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  stage.addEventListener(type, event => { if (drag?.id === event.pointerId) drag = null; });
}

window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (mode === 'playing') pause();
    else if (mode === 'paused') play(false);
    return;
  }
  if (mode !== 'playing' || !movementKeys.has(event.code) || !roster.some(player => player.transport === 'mouse')) return;
  event.preventDefault();
  keys.add(event.code);
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => pause());
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

function sampleControls(now) {
  const controls = {};
  const pressed = (arrow, letter) => Number(keys.has(arrow) || keys.has(letter));
  for (const player of roster) {
    if (player.transport === 'mouse') {
      controls[player.player] = keys.size ? {
        turn: pressed('ArrowRight', 'KeyD') - pressed('ArrowLeft', 'KeyA'),
        drive: pressed('ArrowUp', 'KeyW') - pressed('ArrowDown', 'KeyS'),
      } : drag;
    } else {
      const {x, y} = player.controlPosition(now);
      controls[player.player] = {
        turn: turnAxis(x / RULES.padRange, player.snapshot.x / RULES.padRange),
        drive: inputAxis(y / RULES.padRange),
      };
    }
  }
  return controls;
}

function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - last) / 1000));
  last = now;
  if (mode === 'playing') {
    const missing = waitingFor(roster, now, true);
    if (missing) pause(`${missing.player} 追蹤中斷。磁鐵放回後可以繼續。`);
    else {
      const controls = sampleControls(now);
      accumulator += dt;
      while (accumulator >= RULES.step && !run.winner) {
        step(run, controls);
        accumulator -= RULES.step;
      }
      if (run.winner) {
        mode = 'finished';
        keys.clear();
        drag = null;
        syncMenu();
        updateHud(now);
      }
    }
  }
  views.get(ghostId)?.toggleAttribute('data-swing', run.ghost.swing > 0);
  draw(run, views, now / 1000);
  if (now >= nextHud) {
    updateHud(now);
    nextHud = now + 85;
  }
  requestAnimationFrame(frame);
}

try {
  draw = createScene(el('maze'));
} catch (error) {
  mode = 'error';
  console.error('Lantern Maze needs WebGL 2.', error);
}
if (lobby) installLobbyMenu(lobby, () => mode !== 'playing');
syncViews();
syncMenu();
updateHud(last);
if (draw) requestAnimationFrame(frame);
