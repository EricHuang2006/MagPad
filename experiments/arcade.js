import {findHostLobby, hostRequest, installLobbyMenu} from './shared/host-pad.js';
import {startBackdrop} from './arcade-backdrop.js';

const shelf = document.querySelector('#game-shelf');
const playerSlots = document.querySelector('#player-slots');
const slotTemplate = document.querySelector('#player-slot');
let mousePosition = null;
const padPositions = new Map();

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function padStatus(pad, now) {
  const connection = pad.transport === 'ble' ? pad.label + ' · BLE' : pad.label + ' · USB';
  if (!pad.snapshot.hasFrame) return [connection + ' · 等待資料', '請確認板子正在送出 MagPad 韌體資料。'];
  if (!pad.receiving(now)) return [connection + ' · 資料中斷', '請檢查手把連接。'];
  if (pad.snapshot.calibrating) return [connection + ' · 測量背景中', '請保持磁鐵遠離感測器。'];
  const labels = ['需要測量背景', '測量背景中', '等待磁鐵', '可使用', '感測器錯誤', '磁鐵已抬起'];
  const hints = ['移開磁鐵，再按「測量背景」。', '請保持磁鐵遠離感測器。', '請把磁鐵放回校正區。',
    '移動磁鐵操作游標，停在封面上即可選取。', '請檢查板子上的磁力計。', '把磁鐵放回板面即可繼續操作。'];
  return [connection + ' · ' + labels[pad.state], hints[pad.state]];
}

function createSlot(player) {
  const card = slotTemplate.content.firstElementChild.cloneNode(true);
  card.dataset.player = player;
  card.querySelector('.seat-icon').textContent = player;
  playerSlots.append(card);
  return card;
}

function setupPlayer(pad, lobby) {
  const card = createSlot(pad.player);
  const get = selector => card.querySelector(selector);
  const transportField = get('.transport-field');
  const transport = get('.transport');
  const portField = get('.port-field');
  const deviceLabel = get('.device-label');
  const devices = get('.devices');
  const refresh = get('.refresh');
  const actions = get('.seat-actions');
  const connect = get('.connect');
  const measure = get('.measure');
  const status = get('.seat-status');
  const hint = get('.seat-hint');
  const message = get('.error');
  const path = 'players/' + pad.player;
  let busy = false;
  let error = '';
  transport.value = pad.transport ?? '';
  devices.id = 'devices-' + pad.player;
  deviceLabel.htmlFor = devices.id;

  function render(now) {
    const hardware = Boolean(pad.port);
    const mouse = pad.transport === 'mouse';
    const mode = transport.value;
    const pickingDevice = !hardware && (mode === 'ble' || mode === 'usb');
    const otherMouse = lobby.mouse?.player;
    const [label, detail] = hardware ? padStatus(pad, now) : [
      mouse ? '滑鼠 · 可使用' : '尚未加入',
      mode === 'ble' ? '開啟電腦的藍牙，再掃描已上電的 MagPad。' :
        mode === 'mouse' && otherMouse && !mouse ? '滑鼠目前由 ' + otherMouse + ' 使用。' :
        mouse ? '也可以用方向鍵操作。' : '選擇這位玩家的輸入方式。',
    ];
    text(status, label);
    text(hint, detail);
    const failure = error || pad.snapshot.error || '';
    message.hidden = !failure;
    text(message, failure);
    transportField.hidden = hardware;
    transport.disabled = busy;
    portField.hidden = !pickingDevice;
    devices.disabled = busy || devices.options.length <= 1;
    refresh.disabled = busy;
    actions.hidden = !hardware && !mode;
    measure.hidden = !hardware;
    measure.disabled = busy || !pad.receiving(now) || pad.snapshot.calibrating;
    connect.disabled = busy || (pickingDevice && (!devices.value || devices.selectedOptions[0]?.disabled));
    text(connect, hardware ? '中斷連線' : mode !== 'mouse' ? '連接手把' :
      mouse ? '取消滑鼠' : otherMouse ? '將滑鼠移到 ' + pad.player : '使用滑鼠');
    connect.classList.toggle('outline', hardware || (mode === 'mouse' && mouse));
    for (const option of devices.options) {
      option.disabled = Boolean(option.value && lobby.players.some(
        other => other !== pad && other.port?.toLowerCase() === option.value.toLowerCase()));
    }
  }

  async function action(work) {
    busy = true;
    error = '';
    render(performance.now());
    try {
      await work();
      lobby.update(await hostRequest('controller'));
    } catch (failure) {
      error = failure.message;
    } finally {
      busy = false;
      render(performance.now());
    }
  }

  async function listDevices() {
    const bluetooth = transport.value === 'ble';
    const previous = devices.value;
    devices.replaceChildren(new Option(bluetooth ? '正在掃描 MagPad…' : '正在讀取序列埠…', ''));
    const results = await (bluetooth ? hostRequest('ble/scan', {}) : hostRequest('ports')).catch(failure => {
      devices.replaceChildren(new Option('找不到可用裝置', ''));
      throw failure;
    });
    const entries = results.map(device => bluetooth ?
      {id: device.address, label: device.label + ' · ' + device.address} :
      {id: device.device, label: device.device + ' · ' + (device.preferred ? 'ST-LINK' : device.label)});
    devices.replaceChildren(new Option(entries.length ? '選擇手把' : '找不到手把', ''), ...entries.map(
      entry => new Option(entry.label, entry.id)));
    const available = entries.filter(entry => !lobby.players.some(
      other => other !== pad && other.port?.toLowerCase() === entry.id.toLowerCase()));
    if (available.some(entry => entry.id === previous)) devices.value = previous;
    else if (bluetooth && available.length === 1) devices.value = available[0].id;
    else if (!bluetooth) devices.value = results.find(device =>
      device.preferred && available.some(entry => entry.id === device.device))?.device ?? '';
  }

  function changeTransport() {
    const bluetooth = transport.value === 'ble';
    error = '';
    text(deviceLabel, bluetooth ? '藍牙手把' : 'USB 序列埠');
    text(refresh, bluetooth ? '掃描' : '重整');
    devices.replaceChildren(new Option(bluetooth ? '按掃描搜尋手把' : '選擇序列埠', ''));
    if (transport.value === 'usb' && !pad.port) void action(listDevices);
    else render(performance.now());
  }

  transport.onchange = changeTransport;
  refresh.onclick = () => action(listDevices);
  connect.onclick = () => action(() => {
    if (pad.port || (transport.value === 'mouse' && pad.transport === 'mouse')) {
      return hostRequest(path + '/disconnect', {});
    }
    return hostRequest(path + '/connect', {transport: transport.value, device: devices.value || null});
  });
  measure.onclick = () => action(() => pad.measure());
  devices.onchange = () => render(performance.now());
  changeTransport();
  return render;
}

function shelfSpeed(position) {
  if (!position) return 0;
  const bounds = shelf.getBoundingClientRect();
  if (position.y < bounds.top || position.y >= bounds.bottom) return 0;
  const edge = Math.min(100, bounds.width * .14);
  const left = (bounds.left + edge - position.x) / edge;
  const right = (position.x - bounds.right + edge) / edge;
  if (left > 0 && shelf.scrollLeft > 0) return -(120 + 550 * Math.min(1, left));
  if (right > 0 && shelf.scrollLeft < shelf.scrollWidth - shelf.clientWidth) return 120 + 550 * Math.min(1, right);
  return 0;
}

function setupShelf() {
  window.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') mousePosition = {x: event.clientX, y: event.clientY};
  });
  const clearMouse = () => { mousePosition = null; };
  document.documentElement.addEventListener('pointerleave', clearMouse);
  window.addEventListener('blur', clearMouse);
  shelf.addEventListener('keydown', clearMouse);

  let last = performance.now();
  let remainder = 0;
  function scroll(now) {
    const elapsed = Math.max(0, Math.min(now - last, 40)) / 1000;
    last = now;
    const speed = shelfSpeed(mousePosition) || Array.from(padPositions.values(), shelfSpeed).find(Boolean);
    if (speed) {
      const distance = speed * elapsed + remainder;
      const pixels = Math.trunc(distance);
      if (pixels) shelf.scrollLeft += pixels;
      remainder = distance - pixels;
    } else {
      remainder = 0;
    }
    requestAnimationFrame(scroll);
  }
  requestAnimationFrame(scroll);
}

async function start() {
  const hint = document.querySelector('#controller-hint');
  let lobby;
  try {
    lobby = await findHostLobby();
  } catch (failure) {
    hint.textContent = failure.message;
  }
  if (!lobby) {
    if (hint.textContent === '正在檢查主機') hint.textContent = '啟動 MagPad 主機後即可分配手把。';
    for (const player of ['P1', 'P2', 'P3']) {
      createSlot(player).querySelector('.seat-status').textContent = player === 'P1' ? '滑鼠模式' : '尚未加入';
    }
    return;
  }
  hint.textContent = '滑鼠可分配給一位玩家。';
  const renderPlayers = lobby.players.map(pad => setupPlayer(pad, lobby));
  installLobbyMenu(lobby, undefined, (player, position) => {
    if (position) padPositions.set(player, position);
    else padPositions.delete(player);
    return Boolean(shelfSpeed(mousePosition) || shelfSpeed(position));
  });
  function update(now) {
    for (const render of renderPlayers) render(now);
    requestAnimationFrame(update);
  }
  requestAnimationFrame(update);
}

setupShelf();
void startBackdrop();
await start();
