import {W,H,BAT,STEP,DEFAULT_PUCK_RADIUS,match,step,targetOnSide} from './match.js';
import {MagPad} from '../river-run/src/magpad.js';
import {renderer} from './paint.js';
import {findHostLobby, installLobbyMenu} from '../shared/host-pad.js';

const el = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const draw = renderer(canvas);
const lobby = await findHostLobby();
const pad = lobby ? null : new MagPad();
const settings = el('settings-dialog');
const puckSizeSlider = el('puck-size');
const puckSizeKey = 'brick-rink-puck-size';
try {
  const savedSize = localStorage.getItem(puckSizeKey);
  if (savedSize !== null && Number.isInteger(Number(savedSize))) puckSizeSlider.value = savedSize;
} catch (error) {
  console.warn('Could not read the saved puck size.', error);
}
let puckSize = puckSizeSlider.valueAsNumber;
const puckRadius = () => DEFAULT_PUCK_RADIUS * puckSize / 100;
let game = match(puckRadius()), mode = 'ready', usingPad = false, busy = false;
let destinations = game.bats.map(bat => ({...bat}));
let roster = null;
let last = performance.now(), carry = 0;
const keys = new Set();
const teams = [el('home-player'), el('away-player')];

function show(id,value) {
  if (el(id).textContent !== value) el(id).textContent = value;
}

function pause(reason='Take a breather. The match clock is paused.') {
  if (mode !== 'play') return;
  mode = 'paused'; keys.clear(); carry = 0;
  show('title','Time out'); show('hint',reason); show('play','Resume');
  sync(performance.now());
}

function availablePlayers() {
  return lobby.players.filter(player => player.transport).slice(0, 2);
}

function playersReady(players, now) {
  return players.length > 0 && players.every(player => player.transport === 'mouse' || player.tracking(now));
}

function mouseSide() {
  return lobby ? roster?.findIndex(player => player.transport === 'mouse') ?? -1 : usingPad ? -1 : 0;
}

function syncPlayers(now) {
  const players = mode === 'ready' ? availablePlayers() : roster;
  teams.forEach((name, side) => {
    const player = players[side]?.player ?? '';
    show(name.id, player || (side === 0 ? '—' : 'CPU'));
    const team = name.parentElement;
    if (team.dataset.player !== player) team.dataset.player = player;
  });
  const types = {mouse: 'Mouse', usb: 'USB', ble: 'BLE'};
  show('input', players.length ? players.map(player => player.player + ' · ' +
    (types[player.transport] ?? 'Disconnected')).join(' / ') : 'No players assigned');
  const waiting = players.find(player => player.transport !== 'mouse' && !player.tracking(now));
  show('status', waiting ? waiting.player + ' · ' + waiting.status :
    'Assign players and measure the background in Arcade.');
  el('play').disabled = !playersReady(mode === 'finished' ? availablePlayers() : players, now);
}

function sync(now) {
  canvas.toggleAttribute('data-playing', mode === 'play');
  el('overlay').hidden = mode === 'play';
  el('pause').disabled = mode !== 'play';
  show('home',String(game.score[0]).padStart(2,'0'));
  show('away',String(game.score[1]).padStart(2,'0'));
  const sec = Math.ceil(game.time);
  show('time',game.overtime ? 'OT' : Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0'));
  show('period',game.overtime ? 'Sudden death' : 'Match clock');
  el('call').hidden = mode !== 'play' || game.serve <= 0;
  if (!el('call').hidden) show('call', game.message);
  if (lobby) {
    syncPlayers(now);
    return;
  }
  el('play').disabled = busy || (usingPad && !pad.tracking(now));
  show('input',usingPad ? 'MagPad USB' : 'Pointer / arrow keys');
  show('connect', usingPad ? 'Disconnect' : 'Connect MagPad');
  el('connect').disabled = busy || !navigator.serial;
  el('measure').hidden = !usingPad;
  el('measure').disabled = busy || pad.seenToken === null;
  if (usingPad) show('status',pad.state === 3 && !pad.tracking(now)
    ? 'Tracking interrupted. Check the board and magnet.' : pad.status);
}

function previewPuckSize() {
  const size = puckSizeSlider.valueAsNumber;
  const label = `${size}%`;
  show('puck-size-value', label);
  puckSizeSlider.setAttribute('aria-valuetext', label);
  el('puck-preview').style.setProperty('--preview-diameter', `${36 * size / 100}px`);
}

el('settings').onclick = () => {
  pause();
  puckSizeSlider.value = String(puckSize);
  previewPuckSize();
  settings.showModal();
};
el('cancel-settings').onclick = () => settings.close();
puckSizeSlider.addEventListener('input', previewPuckSize);
settings.querySelector('form').addEventListener('submit', () => {
  puckSize = puckSizeSlider.valueAsNumber;
  if (mode === 'ready') game.puckRadius = puckRadius();
  try {
    localStorage.setItem(puckSizeKey, String(puckSize));
  } catch (error) {
    console.warn('Could not save the puck size for future visits.', error);
  }
});

el('play').onclick = () => {
  const now = performance.now();
  if (mode === 'play' || busy || (usingPad && !pad.tracking(now))) return;
  const nextRoster = lobby ? (mode === 'paused' ? roster : availablePlayers()) : null;
  if (lobby && !playersReady(nextRoster, now)) return;
  if (mode === 'finished') {
    game = match(puckRadius());
    destinations = game.bats.map(bat => ({...bat}));
  }
  roster = nextRoster;
  if (roster) {
    game.playerNames = [roster[0].player, roster[1]?.player ?? 'CPU'];
    const colors = {P1: ['#117e73', '#86e3c4'], P2: ['#ab4e30', '#ffaf92'], P3: ['#5c50a2', '#c4bcff']};
    game.strikerColors = roster.map(player => colors[player.player]);
  }
  mode = 'play'; carry = 0; last = now;
  sync(last);
};
el('pause').onclick = () => pause();
el('connect').onclick = async () => {
  if (lobby || busy) return;
  pause(); busy = true; sync(performance.now());
  try {
    if (usingPad) {
      await pad.close(); usingPad = false; show('status','MagPad disconnected. Pointer and arrow keys are ready.');
    } else {
      await pad.connect(); usingPad = true;
    }
  } catch (err) {
    show('status',err.name === 'NotFoundError' ? 'No port selected. Pointer and arrow keys are ready.' : 'USB connection failed. '+err.message);
  } finally { busy = false; sync(performance.now()); }
};
el('measure').onclick = async () => {
  if (lobby || !usingPad || busy) return;
  pause('Measuring background. Resume when the magnet is tracking.'); busy = true;
  try { await pad.measure(); } catch(err) { pad.status = 'Background measurement failed. '+err.message; }
  finally { busy = false; sync(performance.now()); }
};
if (lobby) {
  el('connect').hidden = true;
  installLobbyMenu(lobby, () => mode !== 'play' && !settings.open);
} else if (!navigator.serial) show('status','For USB, open this game in desktop Chromium. Pointer and arrow keys are ready.');

function point(e) {
  const side = mouseSide();
  if (side < 0 || mode !== 'play') return;
  const r=canvas.getBoundingClientRect();
  destinations[side]=targetOnSide((e.clientX-r.left)/r.width*W,(e.clientY-r.top)/r.height*H,side);
}
canvas.onpointerdown = e => {canvas.setPointerCapture(e.pointerId); point(e);};
canvas.onpointermove = point;
window.addEventListener('keydown', e => {
  if (settings.open) return;
  if (e.key==='Escape') {pause();return;}
  if (mouseSide() >= 0 && mode==='play' && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
    e.preventDefault();keys.add(e.key);
  }
});
window.addEventListener('keyup',e=>keys.delete(e.key));
window.addEventListener('blur',()=>pause());
document.addEventListener('visibilitychange',()=>{if(document.hidden) pause();});

function magnetTarget(player, side, now) {
  const position = player.controlPosition(now);
  const minX = side === 0 ? 35 : W/2 + BAT;
  const maxX = side === 0 ? W/2 - BAT : W - 35;
  const x = minX + (position.x/30 + 1)/2 * (maxX - minX);
  const y = BAT+2 + (1-position.y/30)/2*(H-2*(BAT+2));
  return targetOnSide(x, y, side);
}

function tick(now) {
  const dt=Math.min(.05,Math.max(0,(now-last)/1000)); last=now;
  if (usingPad && !busy && !pad.port) {
    pause('USB disconnected. Resume with the pointer or reconnect the board.');
    usingPad=false; show('status','USB disconnected. Pointer and arrow keys are ready.');
    destinations[0]={...game.bats[0]};
  }
  if (usingPad && !pad.tracking(now)) pause('Tracking paused. Restore the magnet signal, then resume.');
  if (lobby && mode === 'play' && !playersReady(roster, now)) {
    pause('Player input interrupted. Restore the connection or magnet signal to resume.');
  }
  if (mode==='play') {
    if (usingPad) destinations[0] = magnetTarget(pad, 0, now);
    roster?.forEach((player, side) => {
      if (player.transport !== 'mouse') destinations[side] = magnetTarget(player, side, now);
    });
    const side = mouseSide();
    if (side >= 0 && keys.size) {
      const dx=Number(keys.has('ArrowRight'))-Number(keys.has('ArrowLeft'));
      const dy=Number(keys.has('ArrowDown'))-Number(keys.has('ArrowUp'));
      const travel=810*dt/(Math.hypot(dx,dy)||1);
      const dest = destinations[side];
      destinations[side]=targetOnSide(dest.x+dx*travel,dest.y+dy*travel,side);
    }
    carry+=dt;
    const opponent = roster?.length === 2 ? destinations[1] : null;
    while(carry>=STEP){step(game,destinations[0],STEP,opponent);carry-=STEP;}
    if(game.winner!==null){
      mode='finished';keys.clear();
      show('title',game.playerNames ? game.playerNames[game.winner] + ' wins!' : game.winner===0?'You win!':'CPU wins');
      show('hint',(game.overtime?'Sudden death':'Full time')+' · '+game.score.join(' – '));
      show('play','Play again');
    }
  }
  draw(game,game.events.splice(0),dt,mode==='play');sync(now);requestAnimationFrame(tick);
}
sync(last);requestAnimationFrame(tick);
