import {advance, center, clamp, finish, newRun, reach, startJump} from './course.js';
import {createScene} from './scene.js';
import {MagPad} from './magpad.js';
import {findHostLobby, installLobbyMenu, PAD_SELECT} from '../../shared/host-pad.js';
import {createLiftGesture} from '../../shared/lift-gesture.js';

const el = id => document.getElementById(id);
const river = el('river');
const launchButton = el('launch');
const briefing = el('message').textContent;
const lobby = await findHostLobby();
// Steer by where the lifted magnet is during a jump, so the boat does not snap sideways when it lands.
if (lobby) for (const player of lobby.players) player.followHover = true;
let pad = lobby ? null : new MagPad();
let driver = null;
const keys = new Set();
const liftGesture = createLiftGesture();
const splashes = [];
let run = newRun(), phase = 'ready', keyboardX = 0, usingPad = false, working = false;
let mouse = null;
const step = 1/120;
let accumulator = 0, previous = {...run}, pose = {...run};
let nextHud = 0;
let best;
try { best = Number(localStorage.getItem('alder-narrows-best')); } catch { best = 0; }
function timeLabel(seconds) {
  const tenths = Math.floor(seconds * 10);
  return Math.floor(tenths / 600) + ':' + String(Math.floor(tenths / 10) % 60).padStart(2, '0') + '.' + tenths % 10;
}
const trackable = () => !usingPad || pad.tracking(performance.now());
function syncLaunch() {
  // A missing driver can block resuming their race but cannot block the next player from starting one.
  launchButton.disabled = (!lobby || phase === 'paused') && !trackable();
}
function status(message) {
  if (el('status').textContent !== message) el('status').textContent = message;
}

function panel(next, title, message, action) {
  phase = next; nextHud = 0;
  river.removeAttribute('data-playing');
  el('panel').hidden = false;
  el('title').textContent = title;
  el('message').textContent = message;
  launchButton.firstChild.textContent = action + ' ';
  if (next === 'paused' && driver) launchButton.dataset.padPlayer = driver;
  else delete launchButton.dataset.padPlayer;
  el('restart').hidden = !lobby || next !== 'paused';
  el('pause').hidden = true;
}

function pause(message = 'Resume when you’re ready to head downstream.') {
  keys.clear();
  liftGesture.reset();
  if (phase === 'running') panel('paused','Run paused',message,'Resume');
}

function splash(landing) {
  splashes.push({x: center(run.d) + run.lateral, d: run.d, landing});
}

function jump() {
  if (startJump(run) && run.jumps === 1) splash(false);
}

function launch(player = null) {
  if (phase === 'running' || phase === 'error') return;
  if (phase === 'paused') {
    if ((player && player !== driver) || !trackable()) return;
  } else {
    if (lobby) {
      const selected = player && lobby.players.find(candidate => candidate.player === player);
      if (player && (!selected?.port || !selected.tracking(performance.now()))) return;
      pad = selected || null;
      driver = pad?.player ?? lobby.mouse?.player ?? null;
      inputMode(Boolean(pad));
      status(pad?.status ?? 'Mouse and keyboard ready.');
    }
    if (!trackable()) return;
    run = newRun();
  }
  keyboardX = run.lateral;
  mouse = null;
  Object.assign(previous,run); accumulator = 0; last = performance.now();
  keys.clear();
  liftGesture.reset();
  phase = 'running'; nextHud = 0;
  river.setAttribute('data-playing', '');
  launchButton.blur();
  el('panel').hidden = true;
  el('pause').hidden = false;
}

function end(result) {
  if (result === 'crash') {
    const at = Math.floor(run.d) + ' m. ';
    if (run.hit === 'jam') panel(result,'Ran aground', 'You hit a log jam at ' + at + 'Jump again in mid-air to clear it.', 'Try again');
    else panel(result,'Ran aground', 'You hit a rock at ' + at + 'Steer earlier or pull back to slow down.', 'Try again');
  } else {
    if (!best || run.time < best) {
      best = run.time;
      try { localStorage.setItem('alder-narrows-best', String(best)); } catch { /* Session best still works. */ }
    }
    panel(result,'Finish line!', 'Your time ' + timeLabel(run.time) + ' · Best ' + timeLabel(best), 'Race again');
  }
}

function inputMode(board) {
  usingPad = board;
  keys.clear(); keyboardX = run.lateral; mouse = null;
  el('connect').hidden = Boolean(lobby);
  el('connect').textContent = board ? 'Disconnect' : 'Connect MagPad';
  el('baseline').hidden = Boolean(lobby) || !board;
  el('baseline').disabled = board && pad.seenToken === null;
  syncLaunch();
  const input = board ? (pad.transport === 'ble' ? 'MagPad BLE' : 'MagPad USB') : 'Mouse / keyboard';
  el('source').lastChild.textContent = driver ? ` ${driver} · ${input}` : ' ' + input;
  el('mode').textContent = board ? 'Magnet controls' : 'Mouse / keyboard';
  if (board) el('instructions').textContent = 'Slide to steer · Push forward for speed · Lift to jump, twice to double jump';
  else el('instructions').textContent = 'Pointer or arrows to steer · Space or click to jump, twice to double jump';
}

function readyMessage() {
  const selection = lobby ? ' Use your controller or the mouse to select Launch boat.' : '';
  return briefing + selection + (best > 0 ? ' Best ' + timeLabel(best) + '.' : '');
}

el('connect').onclick = async () => {
  if (lobby || working) return;
  pause();
  working = true; el('connect').disabled = true;
  try {
    if (usingPad) {
      await pad.close(); inputMode(false); status('Mouse and keyboard ready.');
    } else {
      await pad.connect(); inputMode(true);
    }
  } catch (error) {
    status(error.name === 'NotFoundError' ? 'Port selection canceled.' : 'Connection failed. ' + error.message);
  } finally {
    working = false; el('connect').disabled = false;
  }
};
el('baseline').onclick = async () => {
  if (lobby) return;
  pause('Background measurement paused the run. Return the magnet to the pad to resume.');
  try { await pad.measure(); } catch (error) { pad.status = 'Background command failed. ' + error.message; }
};
launchButton.onclick = () => launch();
launchButton.addEventListener(PAD_SELECT, event => launch(event.detail));
el('pause').onclick = () => pause();
el('restart').onclick = () => {
  if (!lobby || phase !== 'paused') return;
  pad = null;
  driver = null;
  run = newRun();
  Object.assign(previous, run);
  inputMode(false);
  panel('ready', 'Alder Narrows', readyMessage(), 'Launch boat');
  status('Ready to launch.');
};
inputMode(false);
if (lobby) {
  installLobbyMenu(lobby, () => phase !== 'running');
} else if (!('serial' in navigator)) {
  el('connect').disabled = true;
  status('Mouse and keyboard ready. Open in desktop Chrome or Chromium for MagPad USB.');
}
el('message').textContent = readyMessage();

const arrows = ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'];
window.addEventListener('keydown', event => {
  if (event.code === 'Escape') { pause(); return; }
  if (phase === 'running' && !usingPad && event.code === 'Space') {
    event.preventDefault();
    if (!event.repeat) jump();
    return;
  }
  if (phase === 'running' && !usingPad && arrows.includes(event.code)) {
    event.preventDefault(); mouse = null; keys.add(event.code);
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => pause());
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
river.addEventListener('pointermove', event => {
  if (usingPad || phase !== 'running') return;
  const rect = river.getBoundingClientRect();
  mouse = {
    x: reach * (2 * (event.clientX - rect.left) / rect.width - 1),
    throttle: 1 - 2 * (event.clientY - rect.top) / rect.height,
  };
  keys.clear();
});
river.addEventListener('pointerleave', () => { mouse = null; });
river.addEventListener('pointerdown', event => {
  if (phase === 'running' && !usingPad && event.button === 0) jump();
});

let draw;
try { draw = createScene(river); }
catch (error) {
  panel('error','Graphics unavailable','Enable WebGL 2 or hardware acceleration in your browser, then reload.','Launch boat');
  el('launch').hidden = true; console.error(error);
}
let last = performance.now();
function frame(now) {
  const dt = Math.max(0,(now-last)/1000); last = now;
  if (!lobby && usingPad && !pad.port && !working) {
    inputMode(false); status('MagPad disconnected. Mouse and keyboard ready.');
  }
  if (usingPad) {
    el('baseline').disabled = pad.seenToken === null || working;
    const stale = pad.state === 3 && !pad.tracking(now);
    status(!lobby && stale ? 'Waiting for fresh positions from the board.' : pad.status);
  }
  syncLaunch();
  if (phase === 'running') {
    // Use small physics steps even if a render frame misses its deadline.
    accumulator += Math.min(dt,.25);
    if (usingPad && liftGesture.update(pad, now)) jump();
    const steering = Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'));
    const magnet = usingPad && pad.tracking(now) ? pad.controlPosition(now) : null;
    const throttle = magnet ? magnet.y/30 : mouse?.throttle ?? (Number(keys.has('ArrowUp')) - Number(keys.has('ArrowDown')));
    // Hold the boat's lane while the controller has no position.
    const target = usingPad ? (magnet ? reach*magnet.x/30 : run.lateral) : null;
    while (accumulator >= step && phase === 'running') {
      Object.assign(previous,run);
      keyboardX = mouse?.x ?? clamp(keyboardX + steering*14*step,-reach,reach);
      const airborne = run.jumps > 0;
      const result = advance(run,step,target ?? keyboardX,throttle);
      if (airborne && run.jumps === 0) splash(true);
      accumulator -= step;
      if (result !== 'running') end(result);
    }
  }
  const alpha = phase==='running' ? accumulator/step : 1;
  for (const key of ['d','lateral','turn','speed','height']) {
    pose[key]=previous[key]+(run[key]-previous[key])*alpha;
  }
  if (now>=nextHud) {
    el('distance').textContent = String(Math.floor(run.d)).padStart(3,'0');
    el('speed').textContent = phase==='ready' ? '0' : Math.round(run.speed);
    el('timer').textContent = timeLabel(run.time);
    el('progress').style.width = (100*run.d/finish)+'%';
    nextHud = phase==='running' ? now+85 : Infinity;
  }
  draw(pose,now/1000,dt,splashes);
  splashes.length = 0;
  requestAnimationFrame(frame);
}
if (draw) requestAnimationFrame(frame);
