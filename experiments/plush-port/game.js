import {findHostLobby, installLobbyMenu, PAD_SELECT} from '../shared/host-pad.js';
import {createLiftGesture} from '../shared/lift-gesture.js';
import {createMachine} from './machine.js';

import {createPhysics,step,duration,chute,reach} from './physics.js';

const el = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const play = el('play');
play.disabled = true;
const lobby = await findHostLobby();
const machine = await createMachine(canvas).catch(error => {
  el('hint').textContent = '娃娃模型載入失敗，請重新整理頁面。';
  throw error;
});
const lift = createLiftGesture();
const names = ['焦糖熊','奶油兔','青蘋果蛙','橘子貓','冰藍企鵝','蜜桃豬'];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
let game, won, aim, target, pad, grab, locked, downAt;
let mode = 'ready';

function refill() {
  game = createPhysics();
  won = [];
  aim = {x:0,z:0};
  target = {...aim};
  grab = null;
  updateScore();
}

function updateScore() {
  // Show the latest prizes in one row, while the counter includes every win.
  el('collection').replaceChildren(...won.slice(-4).map(type => {
    const icon = document.createElement('span');
    icon.title = names[type];
    icon.style.backgroundPosition = (type%3)*50 + '% ' + Math.floor(type/3)*100 + '%';
    return icon;
  }));
  el('score').textContent = String(won.length).padStart(2,'0');
}

function menu(next, message, label) {
  mode = next;
  lift.reset();
  locked = false;
  downAt = null;
  canvas.classList.toggle('active', mode === 'playing');
  el('hint').textContent = message;
  el('pause').disabled = mode !== 'playing';
  el('reset').hidden = mode !== 'paused';
  play.hidden = mode === 'playing';
  play.textContent = label;
  if (mode === 'paused' && pad) play.dataset.padPlayer = pad.player;
  else delete play.dataset.padPlayer;
}

function instructions() {
  el('hint').textContent = pad ? pad.player + ' · 移動瞄準，抬起鎖定，放下抓取' : '移動滑鼠瞄準，左鍵或空白鍵抓取';
}

function start(player) {
  if (mode === 'playing') return;
  if (mode === 'paused') {
    if (player && player !== pad?.player) return;
    if (pad && !pad.tracking(performance.now())) return;
  } else {
    pad = player ? lobby?.players.find(item => item.player === player) : null;
    if (player && !pad?.tracking(performance.now())) return;
    if (mode === 'done') refill();
  }
  menu('playing','','');
  instructions();
}

function pause(message = '遊戲暫停') {
  if (mode === 'playing') menu('paused',message,'繼續');
}

function closeClaw() {
  if (grab || mode !== 'playing') return;
  grab = {time:0, count:won.length};
  locked = false;
  lift.reset();
  el('hint').textContent = '夾爪定位中…';
}

function simulate() {
  if (grab && (grab.time || Math.hypot(game.trolley.x-aim.x,game.trolley.z-aim.z)<.001)) {
    if (!grab.time) el('hint').textContent = '夾爪下降中…';
    grab.time += step;
  }
  for (const type of game.tick(aim,grab?.time)) {
    won.push(type);
    updateScore();
    el('hint').textContent = '收到了' + names[type] + '！';
  }
  if (won.length === game.toys.length && (!grab || grab.time >= duration)) {
    menu('done','全部夾完了！共 ' + won.length + ' 隻，' + new Set(won).size + ' 種娃娃','再玩一次');
    return;
  }
  if (!grab) return;
  if (grab.time > 1 && grab.time < 1+step) el('hint').textContent = '夾爪閉合中…';
  if (grab.time > 2.4 && grab.time < 2.4+step) el('hint').textContent = '移往取物口…';
  if (grab.time < duration) return;
  if (won.length === grab.count) el('hint').textContent = '這次沒夾到，再試一次！';
  aim = {...chute};
  grab = null;
}

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  const hit = machine.point(game,(event.clientX-bounds.left)/bounds.width,(event.clientY-bounds.top)/bounds.height);
  target = {x:clamp(hit.x,-reach.x,reach.x), z:clamp(hit.z,-reach.back,reach.front)};
}
canvas.onpointermove = event => { if (!pad && mode === 'playing') point(event); };
canvas.onpointerdown = event => {
  if (mode !== 'playing' || pad || grab || event.button !== 0) return;
  point(event);
  aim = {...target};
  closeClaw();
};
window.addEventListener('keydown', event => {
  if (event.code === 'Escape') pause();
  if (event.code === 'Space' && !pad && mode === 'playing') {
    event.preventDefault();
    if (!event.repeat) closeClaw();
  }
});
window.addEventListener('blur', () => pause());
el('pause').onclick = () => pause();
el('reset').onclick = () => {
  pad = null;
  refill();
  menu('ready','移動磁鐵瞄準，抬起再放下。滑鼠點一下也能抓。','開始遊戲');
};
play.onclick = () => start();
play.addEventListener(PAD_SELECT,event => start(event.detail));
if (lobby) installLobbyMenu(lobby, () => mode !== 'playing');

function move(now,dt) {
  if (pad) {
    if (!pad.tracking(now)) {
      lift.reset();
      if (locked) instructions();
      locked = false;
      downAt = null;
      return;
    }
    if (lift.update(pad,now)) {
      locked = true;
      downAt = null;
      el('hint').textContent = '已鎖定 · 放下磁鐵抓取';
    }
    if (pad.lifted(now)) {
      downAt = null;
      return;
    }
    if (locked) {
      downAt ??= now;
      if (now-downAt >= 90) closeClaw();
      return;
    }
    const position = pad.controlPosition(now);
    const z = clamp(-position.y/30,-1,1);
    target = {x:clamp(position.x/30,-1,1)*reach.x,z:z*(z<0 ? reach.back : reach.front)};
  }
  const ease = 1-Math.exp(-22*dt);
  aim.x += (target.x-aim.x)*ease;
  aim.z += (target.z-aim.z)*ease;
}

refill();
play.disabled = false;
let accumulator = 0;
let last = performance.now();
function frame(now) {
  const dt = Math.min(.06,(now-last)/1000);
  last = now;
  if (mode === 'playing') {
    if (!grab) move(now,dt);
    accumulator += dt;
    while (accumulator >= step && mode === 'playing') {
      simulate();
      accumulator -= step;
    }
  }
  machine.draw(game,aim,locked,grab,mode);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
