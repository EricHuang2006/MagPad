import {findHostLobby, installLobbyMenu, PAD_SELECT} from '../shared/host-pad.js';
import {createLiftGesture} from '../shared/lift-gesture.js';
import {createPond, water} from './pond.js';

const el = id => document.getElementById(id);
const canvas = el('pond');
const play = el('play');
const pauseButton = el('pause');
const hint = el('hint');
const draw = createPond(canvas);
const lobby = await findHostLobby();
const lift = createLiftGesture();
const roundSeconds = 60;
const biteSeconds = .95;
const fishHomes = [[206,224], [340,332], [457,235], [587,384], [692,262], [776,356]];
const movementKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);
const keys = new Set();
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const normal = (value, from, to) => from + (to - from) * clamp(value, 0, 1);
const float = {x: 485, y: 302};
let pad = null;
let phase = 'ready';
let time = 0;
let catches = 0;
let fish = makeFish();
let bite = null;
let interested = null;
let interest = 0;
let retryAt = 0;
let catchEffect = null;
let message = null;
let messageUntil = 0;

function makeFish() {
  return fishHomes.map(([x,y], i) => ({homeX:x, homeY:y, x, y, phase:i*2.3, size:.75+(i%3)*.12, readyAt:0, facing:1}));
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

function setFloat(x,y) {
  float.x = clamp(x,water.left,water.right);
  float.y = clamp(y,water.top,water.bottom);
}

function showMenu(title, detail, button, next) {
  phase = next;
  keys.clear();
  lift.reset();
  el('overlay').hidden = false;
  el('restart').hidden = phase !== 'paused';
  pauseButton.disabled = true;
  if (phase === 'paused' && pad) play.dataset.padPlayer = pad.player;
  else delete play.dataset.padPlayer;
  setText(el('title'),title);
  setText(el('summary'),detail);
  setText(play,button);
}

function pause(detail = '準備好後，回到池塘繼續釣魚。') {
  if (phase === 'playing') showMenu('釣魚暫停',detail,'繼續釣魚','paused');
}

function start(player = null) {
  if (phase === 'playing') return;
  if (phase === 'paused') {
    if (player && player !== pad?.player) return;
    if (pad && !pad.tracking(performance.now())) return;
  } else {
    pad = player ? lobby?.players.find(candidate => candidate.player === player) ?? null : null;
    if (player && !pad?.tracking(performance.now())) return;
    time = catches = interest = retryAt = messageUntil = 0;
    bite = interested = catchEffect = message = null;
    fish = makeFish();
    setFloat(485,302);
  }
  lift.reset();
  phase = 'playing';
  el('overlay').hidden = true;
  pauseButton.disabled = false;
  play.blur();
}

function feedback(text) {
  message = text;
  messageUntil = time + 1.3;
}

function hook() {
  if (phase !== 'playing' || time < retryAt) return;
  if (bite) {
    catches++;
    catchEffect = {x:float.x,y:float.y,at:time};
    bite.fish.readyAt = time + 3;
    bite.fish.phase += 2.7;
    feedback('釣到了！把浮標移到下一條魚旁邊。');
  } else {
    feedback('魚還沒咬鉤。等浮標沉下再揚竿。');
  }
  bite = interested = null;
  interest = 0;
  retryAt = time + .7;
}

function moveFish(dt) {
  for (const swimmer of fish) {
    if (swimmer === bite?.fish) continue;
    const w = time * .65 + swimmer.phase;
    swimmer.x = swimmer.homeX + Math.sin(w)*55;
    swimmer.y = swimmer.homeY + Math.cos(w*.87)*31;
    swimmer.facing = Math.cos(w) < 0 ? -1 : 1;
  }
  if (bite && (time >= bite.until || Math.hypot(float.x-bite.x,float.y-bite.y) > 29)) {
    bite.fish.readyAt = time + 1.4;
    feedback('魚游走了。找下一個魚影。');
    bite = interested = null;
    interest = 0;
    retryAt = time + .22;
  }
  if (bite || time < retryAt) return;

  const candidate = fish.find(swimmer => swimmer.readyAt <= time && Math.hypot(swimmer.x-float.x,swimmer.y-float.y) < 35);
  if (candidate !== interested) {
    interested = candidate;
    interest = 0;
  }
  if (!candidate) return;
  interest += dt;
  if (interest >= .38) bite = {fish:candidate, x:float.x, y:float.y, until:time+biteSeconds};
}

play.onclick = () => start();
play.addEventListener(PAD_SELECT, event => start(event.detail));
pauseButton.onclick = () => pause();
el('restart').onclick = () => {
  const player = pad?.player ?? null;
  phase = 'ready';
  start(player);
  if (phase === 'ready') showMenu('池畔釣魚','把浮標移到魚影附近。等浮標沉下再揚竿。','開始釣魚','ready');
};
if (lobby) installLobbyMenu(lobby, () => phase !== 'playing');

function pointerPosition(event) {
  const rect = canvas.getBoundingClientRect();
  setFloat((event.clientX-rect.left)*canvas.width/rect.width, (event.clientY-rect.top)*canvas.height/rect.height);
}

canvas.addEventListener('pointermove', event => {
  if (phase === 'playing' && !pad) pointerPosition(event);
});
canvas.addEventListener('pointerdown', event => {
  if (phase !== 'playing' || pad || event.button !== 0) return;
  if (!bite) pointerPosition(event);
  hook();
});
window.addEventListener('keydown', event => {
  if (event.code === 'Escape') { pause(); return; }
  if (phase !== 'playing' || pad) return;
  if (movementKeys.has(event.code)) {
    event.preventDefault();
    keys.add(event.code);
  } else if (event.code === 'Space') {
    event.preventDefault();
    if (!event.repeat) hook();
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', () => pause());
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

let last = performance.now();
function frame(now) {
  const dt = Math.min(.05, (now-last)/1000);
  last = now;
  if (phase === 'playing' && pad && !pad.tracking(now)) pause('手把暫時失去追蹤。放回磁鐵或重新連線後繼續。');
  if (phase === 'playing') {
    time = Math.min(roundSeconds,time+dt);
    if (pad) {
      if (!pad.lifted(now)) {
        const point = pad.controlPosition(now);
        setFloat(normal((point.x+30)/60,water.left,water.right),normal((30-point.y)/60,water.top,water.bottom));
      }
      if (lift.update(pad,now)) hook();
    } else {
      const dx = Number(keys.has('ArrowRight')) - Number(keys.has('ArrowLeft'));
      const dy = Number(keys.has('ArrowDown')) - Number(keys.has('ArrowUp'));
      setFloat(float.x + dx*220*dt,float.y + dy*220*dt);
    }
    moveFish(dt);
    if (time >= roundSeconds) showMenu('收竿了',`這一輪釣到 ${catches} 條魚。`,'再玩一次','finished');
  }
  setText(el('clock'),String(Math.ceil(roundSeconds-time)));
  setText(el('caught'),String(catches));
  const biting = phase === 'playing' && Boolean(bite);
  hint.dataset.bite = String(biting);
  setText(hint,biting ? (pad ? '咬鉤了！抬起磁鐵揚竿。' : '咬鉤了！點一下或按空白鍵揚竿。') :
    phase === 'playing' && time < messageUntil ? message :
    pad ? `${pad.player} · 移動磁鐵調整浮標 · 魚咬鉤時抬起磁鐵` : '移動滑鼠或方向鍵調整浮標 · 左鍵或空白鍵揚竿');
  draw({fish:fish.filter(swimmer => swimmer.readyAt <= time),float,time,bite,catchEffect});
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
