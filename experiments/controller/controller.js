import {MagPad} from '../river-run/src/magpad.js';
import {findHostLobby, hostRequest, installLobbyMenu} from '../shared/host-pad.js';
import {motionSensitivity, motionSmoothingEnabled, setMotionSensitivity, setMotionSmoothing} from '../shared/pad-motion.js';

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
const sensitivity = document.getElementById('motion-sensitivity');
const sensitivityValue = document.getElementById('sensitivity-value');
const playerSelect = document.getElementById('player');
const profileSelect = document.getElementById('calibration-profile');
const profilePlayer = document.getElementById('calibration-player');
const profileFlipped = document.getElementById('calibration-flipped');
const calibrationMode = document.getElementById('calibration-mode');
const profileForm = document.getElementById('calibration-form');
const profileSubmit = document.getElementById('calibration-submit');
const profileName = document.getElementById('calibration-name');
const profileFile = document.getElementById('calibration-csv');
const profileMessage = document.getElementById('calibration-message');
let pending = false;
let profileBusy = false;
let notice = null;

function syncMotionSettings() {
  smoothing.checked = motionSmoothingEnabled();
  sensitivity.value = String(motionSensitivity());
  const percentage = sensitivity.value + '%';
  sensitivityValue.value = percentage;
  sensitivity.setAttribute('aria-valuetext', percentage);
}

syncMotionSettings();
smoothing.addEventListener('change', () => setMotionSmoothing(smoothing.checked));
sensitivity.addEventListener('input', () => {
  setMotionSensitivity(sensitivity.valueAsNumber);
  syncMotionSettings();
});
window.addEventListener('storage', syncMotionSettings);

if (lobby) {
  connect.hidden = true;
  document.getElementById('calibration-panel').hidden = false;
  playerSelect.replaceChildren(...lobby.players.map(player => new Option(player.player, player.player)));
  playerSelect.value = pad.player;
  playerSelect.closest('label').hidden = false;
  playerSelect.onchange = () => {
    pad = lobby.players.find(player => player.player === playerSelect.value);
    notice = null;
    profileMessage.hidden = true;
  };
  document.getElementById('controller-usage').textContent = '在 Arcade 首頁管理 USB 或 BLE 連線。測量背景前請先移開磁鐵。';
  installLobbyMenu(lobby);
  void profileAction(async () => {
    const profiles = await hostRequest('calibrations');
    profileSelect.replaceChildren(...profiles.map(profile => new Option(profile.name, profile.id)));
  });
}

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

async function profileAction(work) {
  if (!lobby || profileBusy) return;
  profileBusy = true;
  profileMessage.hidden = true;
  render(performance.now());
  try {
    const message = await work();
    if (message) setProfileMessage(message);
  } catch (error) {
    setProfileMessage(error.message, true);
  } finally {
    profileBusy = false;
    render(performance.now());
  }
}

function setProfileMessage(message, error = false) {
  setText(profileMessage, message);
  profileMessage.toggleAttribute('data-error', error);
  profileMessage.hidden = false;
}

async function selectProfile(id) {
  const profile = await hostRequest(`players/${pad.player}/calibration`, {profileId: id});
  lobby.update(await hostRequest('controller'));
  return `已為 ${pad.player} 選擇「${profile.name}」。`;
}

profileSelect.addEventListener('change', () => void profileAction(() => selectProfile(profileSelect.value)));
profileFlipped.addEventListener('change', () => {
  const flipped = profileFlipped.checked;
  void profileAction(async () => {
    const id = encodeURIComponent(pad.snapshot.profileId);
    const profile = await hostRequest(`calibrations/${id}/orientation`, {flipped});
    lobby.update(await hostRequest('controller'));
    return `「${profile.name}」的磁鐵翻面已${profile.flipped ? '啟用' : '關閉'}。`;
  });
});
profileForm.addEventListener('submit', event => {
  event.preventDefault();
  void profileAction(async () => {
    const file = profileFile.files[0];
    if (!file) throw new Error('請選擇 5×5 校正 CSV。');
    if (file.size > 262144) throw new Error('請選擇小於 256 KB 的校正 CSV。');
    const profile = await hostRequest('calibrations', {name: profileName.value.trim(), csv: await file.text()});
    profileSelect.add(new Option(profile.name, profile.id));
    profileForm.reset();
    return selectProfile(profile.id);
  });
});

function renderProfiles() {
  profileSelect.disabled = profileBusy || !profileSelect.options.length;
  profileSubmit.disabled = profileBusy;
  setText(profilePlayer, pad.player + ' 使用的校正檔');
  if (!profileBusy && profileSelect.value !== pad.snapshot.profileId) profileSelect.value = pad.snapshot.profileId;
  profileFlipped.disabled = profileBusy || !profileSelect.value;
  if (!profileBusy) profileFlipped.checked = Boolean(pad.snapshot.profileFlipped);
  const mode = pad.snapshot.firmwareMode;
  setText(calibrationMode, mode === 'raw' ? '已連上原始磁場 USB，切換後立即使用所選校正檔。' :
    mode === 'live' ? '目前使用韌體內建校正。連上原始磁場 USB 手把後會套用此選擇。' :
      '連上原始磁場 USB 手把後會套用此選擇。');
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
  playerSelect.disabled = pending || profileBusy;
  measure.disabled = pending || !pad.receiving(now) || Boolean(lobby && pad.snapshot.calibrating);
  const position = tracking ? pad.position(now) : null;
  setText(x, position ? position.x.toFixed(2) : '—');
  setText(y, position ? position.y.toFixed(2) : '—');
  marker.hidden = !tracking;
  if (position) {
    marker.style.left = plotPercent(position.x);
    marker.style.top = plotPercent(-position.y);
  }
  if (lobby) renderProfiles();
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
