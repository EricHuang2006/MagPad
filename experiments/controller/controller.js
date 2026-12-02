import {MagPad} from '../river-run/src/magpad.js';
import {findHostLobby, installLobbyMenu} from '../shared/host-pad.js';
import {motionSmoothingEnabled, setMotionSmoothing} from '../shared/pad-motion.js';

const lobby = await findHostLobby();
let pad = lobby ? (lobby.players.find(player => player.port) ?? lobby.players[0]) : new MagPad();
const supportsSerial = Boolean(lobby) || 'serial' in navigator;
const range = 30;
const states = [
  ['idle', '等待背景測量', '移開磁鐵後，按「測量背景」。'],
  ['wait', '正在測量背景', '請保持磁鐵遠離感測器。'],
  ['idle', '未偵測到磁鐵', '背景已備妥。將磁鐵放回校正區內。'],
  ['live', '追蹤中', ''],
  ['error', '感測器錯誤', '請檢查板子上的磁力計。'],
];

const connect = document.getElementById('connect');
const measure = document.getElementById('measure');
const status = document.getElementById('status');
const state = document.getElementById('state');
const detail = document.getElementById('detail');
const x = document.getElementById('x');
const y = document.getElementById('y');
const marker = document.getElementById('marker');
const smoothing = document.getElementById('motion-smoothing');
const playerSelect = document.getElementById('player');
let pending = false;
let notice = null;

smoothing.checked = motionSmoothingEnabled();
smoothing.addEventListener('change', () => setMotionSmoothing(smoothing.checked));
window.addEventListener('storage', () => { smoothing.checked = motionSmoothingEnabled(); });

if (lobby) {
  connect.hidden = true;
  playerSelect.replaceChildren(...lobby.players.map(player => new Option(player.player, player.player)));
  playerSelect.value = pad.player;
  playerSelect.closest('label').hidden = false;
  playerSelect.onchange = () => {
    pad = lobby.players.find(player => player.player === playerSelect.value);
    notice = null;
  };
  document.getElementById('controller-usage').textContent = '在 Arcade 首頁管理 USB 或 BLE 連線。測量背景前請先移開磁鐵。';
  installLobbyMenu(lobby);
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function connectionStatus(now) {
  if (!supportsSerial) return ['error', '瀏覽器不支援 USB 連線', '請使用桌面版 Chrome 開啟此頁。'];
  if (notice) return notice;
  if (lobby && pad.snapshot.error) return ['error', '控制器錯誤', pad.snapshot.error];
  if (lobby && pad.transport === 'mouse') return ['idle', '使用滑鼠', '可在 Arcade 首頁切換到 MagPad。'];
  if (!pad.port) {
    if (pending) return ['wait', '正在連線', '請在瀏覽器的選單選擇 ST-LINK 序列埠。'];
    return ['idle', '未連線', lobby ? '請回到 Arcade 首頁連接 MagPad。' : '連接 MagPad 後，選擇 ST-LINK 序列埠。'];
  }
  if (pad.seenToken === null) {
    return ['wait', '等待韌體資料', lobby && pad.transport === 'ble'
      ? '請確認板子正在執行 MagPad BLE 韌體。' : '請確認選擇了 ST-LINK 序列埠，且板子執行 MagPad Live 韌體。'];
  }
  if (!pad.receiving(now)) return ['error', '資料中斷', '請檢查手把和電腦的連線。'];
  if (lobby && pad.snapshot.calibrating) return states[1];
  if (pad.token !== null && pad.lastFrame === -Infinity) {
    return ['wait', '等待板子回應', '請保持磁鐵遠離感測器。'];
  }
  if (pad.state === 3 && !pad.tracking(now)) {
    return ['error', '追蹤中斷', '請重新測量背景。'];
  }
  return states[pad.state];
}

function plotPercent(value) {
  return `${Math.max(0, Math.min(100, (value + range) * 100 / (2 * range)))}%`;
}

function render(now) {
  const [tone, label, message] = connectionStatus(now);
  const tracking = pad.tracking(now);
  if (status.dataset.tone !== tone) status.dataset.tone = tone;
  setText(state, label);
  setText(detail, message);
  setText(connect, pad.port ? '中斷連線' : '連接 MagPad');
  connect.disabled = !supportsSerial || pending;
  playerSelect.disabled = pending;
  measure.disabled = pending || !pad.receiving(now) || Boolean(lobby && pad.snapshot.calibrating);
  const position = tracking ? pad.position(now) : null;
  setText(x, position ? position.x.toFixed(2) : '—');
  setText(y, position ? position.y.toFixed(2) : '—');
  marker.hidden = !tracking;
  if (position) {
    marker.style.left = plotPercent(position.x);
    marker.style.top = plotPercent(-position.y);
  }
}

function update(now) {
  render(now);
  requestAnimationFrame(update);
}

connect.addEventListener('click', async () => {
  const disconnecting = Boolean(pad.port);
  pending = true;
  notice = null;
  render(performance.now());
  try {
    if (disconnecting) await pad.close();
    else await pad.connect({useExistingBackground: true});
  } catch (error) {
    notice = !disconnecting && error.name === 'NotFoundError'
      ? ['idle', '未選擇序列埠', '按「連接 MagPad」可以重新選擇。']
      : ['error', disconnecting ? '中斷連線失敗' : '連線失敗', error.message];
  } finally {
    pending = false;
    render(performance.now());
  }
});

measure.addEventListener('click', async () => {
  pending = true;
  notice = null;
  render(performance.now());
  try {
    await pad.measure();
  } catch (error) {
    notice = ['error', '測量背景失敗', error.message];
  } finally {
    pending = false;
    render(performance.now());
  }
});

requestAnimationFrame(update);
