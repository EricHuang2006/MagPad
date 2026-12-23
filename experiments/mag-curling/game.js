import {findHostLobby, installLobbyMenu} from '../shared/host-pad.js';
import {PHYSICS, PLAYERS, SHEET, clamp} from './config.js';
import {createMinimap} from './minimap.js';
import {
  advanceEnd,
  computeEndScoring,
  createMatch,
  createSweepTracker,
  currentTurnOwner,
  padToLaunchTarget,
  padToSweepCoords,
  remainingStonesByPlayer,
  stepMatch,
  updateSweepTracker,
} from './rink.js';
import {createScene} from './scene.js';
import {createSound} from './sound.js';

const el = id => document.getElementById(id);
const canvas = el('rink');
const minimap = createMinimap(el('minimap'));
const sound = createSound();
const localMouse = {player: 'P1', transport: 'mouse'};
const inputNames = {usb: 'USB', ble: '藍牙 BLE', mouse: '滑鼠'};
const keys = new Set();

let scene = null;
let webglFailed = false;
try {
  scene = createScene(canvas);
  canvas.__projectToNdc = scene.projectToNdc;
} catch (error) {
  webglFailed = true;
  console.warn('Mag Curling could not initialize 3D WebGL.', error);
}

let lobby = null;
let hostFailed = false;
try {
  lobby = await findHostLobby();
} catch (error) {
  hostFailed = true;
  console.warn('Mag Curling could not read the Arcade lobby.', error);
}

function availablePlayers() {
  return lobby ? lobby.players.filter(p => p.transport) : [localMouse];
}

function activePlayerObj(players, ownerId) {
  return players.find(p => p.player === ownerId) ?? null;
}

function missingTrackingPlayer(players, ownerId, now) {
  const hw = players.find(p => p.transport !== 'mouse' && (!p.transport || !p.tracking(now)));
  if (hw) return hw;
  const active = activePlayerObj(players, ownerId);
  if (active && active.transport !== 'mouse' && !active.tracking(now)) return active;
  return null;
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function unlockSound() {
  void sound.unlock().catch(error => console.warn('Mag Curling audio could not start.', error));
}

let mode = 'ready'; // 'ready' | 'playing' | 'paused' | 'finished'
let roster = availablePlayers();
let match = makeMatch(roster);
let pauseMessage = '';
let announcement = null;
let accumulator = 0;
let last = performance.now();
let nextHud = 0;
let scoreboardKey = '';

let mouseSheetPos = null;
let lastPadSweepPos = null;
let sweepTracker = createSweepTracker();
let keyAimX = SHEET.launch.restX;
let keyCharging = false;
let keyChargeStart = 0;
let lastOwner = null;
let lastPhase = null;
let sweepLocked = false;
let exitingLockProgrammatically = false;
let lastLockPauseAt = -Infinity;

function isHumanSweeping() {
  return mode === 'playing' && match.phase === 'sliding' && currentTurnOwner(match) !== 'CPU';
}

function requestCanvasPointerLock() {
  if (!canvas.requestPointerLock) return;
  try {
    const result = canvas.requestPointerLock();
    if (result && typeof result.catch === 'function') {
      result.catch(() => {});
    }
  } catch {
    // Browser may decline Pointer Lock without fresh user activation; CSS + window lock still holds.
  }
}

function engageSweepLock(tryPointerLock = false) {
  if (!sweepLocked) {
    sweepLocked = true;
    document.documentElement.dataset.sweeping = 'true';
  }
  if (!tryPointerLock || document.pointerLockElement === canvas) return;
  const active = activePlayerObj(roster, currentTurnOwner(match));
  if (active?.transport === 'mouse') {
    requestCanvasPointerLock();
  }
}

function releaseSweepLock() {
  sweepLocked = false;
  delete document.documentElement.dataset.sweeping;
  if (document.pointerLockElement === canvas) {
    exitingLockProgrammatically = true;
    try {
      document.exitPointerLock?.();
    } catch {
      exitingLockProgrammatically = false;
    }
  }
}

function makeMatch(players) {
  const ids = players.length ? players.map(p => p.player) : ['P1'];
  return createMatch(ids);
}

function resetTurnInput() {
  sweepTracker = createSweepTracker();
  lastPadSweepPos = null;
  keyAimX = SHEET.launch.restX;
  keyCharging = false;
}

function refreshRoster() {
  if (mode !== 'ready') return;
  const players = availablePlayers();
  if (players.length === roster.length && players.every((p, i) => p === roster[i])) return;
  roster = players;
  match = makeMatch(roster);
}

function syncScoreboard() {
  const owner = mode === 'playing' || mode === 'paused' ? currentTurnOwner(match) : null;
  const remaining = remainingStonesByPlayer(match);
  const total = match.suddenDeath ? 1 : match.stonesPerPlayer;
  const key = JSON.stringify([owner, total, match.players.map(player => [player.id, player.score, remaining[player.id]])]);
  if (key === scoreboardKey) return;
  scoreboardKey = key;

  el('scoreboard').replaceChildren(...match.players.map(player => {
    const active = player.id === owner;
    const pill = document.createElement('div');
    pill.className = 'score-pill';
    pill.dataset.player = player.id;
    pill.dataset.active = String(active);
    pill.setAttribute('role', 'group');
    pill.setAttribute('aria-label', active ? `目前輪到 ${player.label}` : player.label);
    const name = document.createElement('span');
    name.className = 'pill-name score-label';
    name.textContent = player.id;
    const score = document.createElement('span');
    score.className = 'pill-score score-number';
    score.textContent = String(player.score).padStart(2, '0');
    const pips = document.createElement('div');
    pips.className = 'stone-pips';
    pips.setAttribute('role', 'img');
    pips.setAttribute('aria-label', `剩餘 ${remaining[player.id]} 顆冰壺，共 ${total} 顆`);
    for (let i = 0; i < total; i++) {
      const pip = document.createElement('span');
      pip.className = 'stone-pip';
      pip.classList.toggle('spent', i >= remaining[player.id]);
      pips.append(pip);
    }
    pill.append(name, score, pips);
    return pill;
  }));
}

function updatePhaseHint(ownerId) {
  const meta = PLAYERS[ownerId] ?? PLAYERS.P1;
  if (mode === 'ready') {
    setText(el('phase-hint'), roster.length <= 1
      ? '單人模式將與電腦輪流推壺，點擊「開始比賽」即可開局。'
      : `共 ${roster.length} 位玩家輪流推壺與刷冰，點擊「開始比賽」即可開局。`);
    return;
  }
  if (mode === 'paused') {
    setText(el('phase-hint'), pauseMessage || '比賽暫停中。');
    return;
  }
  if (match.phase === 'end-summary') {
    const res = match.lastEndResult;
    setText(el('phase-hint'), res?.winner
      ? `本局結束：${(PLAYERS[res.winner] ?? PLAYERS.P1).label} 拿下 ${res.points} 分！`
      : '本局雙方平手，無人得分。');
    return;
  }
  if (match.phase === 'finished') {
    const names = match.winnerIds.map(id => (PLAYERS[id] ?? PLAYERS.P1).label).join('、');
    setText(el('phase-hint'), `比賽結束！冠軍：${names}`);
    return;
  }
  if (ownerId === 'CPU') {
    const slidingHint = match.sweepPower > 0.15 ? '電腦刷冰中…' : '電腦冰壺滑行中…';
    setText(el('phase-hint'), match.phase === 'sliding' ? slidingHint : '電腦正在瞄準與推壺…');
    return;
  }
  if (match.phase === 'dock') {
    setText(el('phase-hint'), `${meta.label} 請把游標／磁鐵移到下方起點區握住冰壺。`);
  } else if (match.phase === 'aiming') {
    setText(el('phase-hint'), `${meta.label} 已握住冰壺！往前推過紅線（HOG）發射。`);
  } else if (match.phase === 'sliding') {
    setText(el('phase-hint'), `${meta.label} 滑行刷冰中：快速左右來回刷冰延長距離，偏左／右刷可轉彎（按 ESC 可跳脫）。`);
  }
}

function updateHud(now) {
  refreshRoster();

  const endText = match.suddenDeath ? 'OT' :
    `${String(match.end).padStart(2, '0')} / ${String(match.totalEnds).padStart(2, '0')}`;
  setText(el('end-label'), endText);

  const ownerId = currentTurnOwner(match) ?? match.players[0].id;

  const scoring = computeEndScoring(match.stones);
  if (scoring.winner && scoring.points > 0) {
    setText(el('house-status'), `${scoring.winner} +${scoring.points}`);
  } else {
    setText(el('house-status'), Object.keys(scoring.closestByOwner).length ? 'TIED' : 'OPEN');
  }

  syncScoreboard();
  el('sweep-meter').value = match.phase === 'sliding' ? match.sweepPower : 0;
  updatePhaseHint(ownerId);

  const nextPlayers = mode === 'finished' ? availablePlayers() : roster;
  const missing = missingTrackingPlayer(nextPlayers, ownerId, now);
  const status = webglFailed
    ? '瀏覽器無法啟動 3D WebGL 畫面。'
    : !nextPlayers.length
      ? '請先在遊戲大廳分配至少一位玩家。'
      : missing
        ? `${missing.player} 等待磁鐵追蹤，請確認連線與背景測量。`
        : hostFailed
          ? '主機未連線，目前使用本機滑鼠與鍵盤（對戰電腦）。'
          : nextPlayers.length === 1
            ? `${nextPlayers[0].player} · ${inputNames[nextPlayers[0].transport]}　vs　電腦`
            : nextPlayers.map(p => `${p.player} · ${inputNames[p.transport]}`).join('　');
  setText(el('input-status'), status);
  el('play').disabled = webglFailed || !nextPlayers.length || Boolean(missing);

  const call = el('announcement');
  const activeCall = announcement && announcement.until > match.time ? announcement : null;
  setText(call, activeCall?.label ?? '');
  call.hidden = mode !== 'playing' || !activeCall;
}

function syncMenu() {
  const showEndSummary = mode === 'playing' && match.phase === 'end-summary';
  const menuVisible = mode !== 'playing' || showEndSummary;
  canvas.toggleAttribute('data-playing', mode === 'playing' && !showEndSummary);
  el('overlay').hidden = !menuVisible;
  el('pause').disabled = mode !== 'playing';
  el('restart').hidden = mode !== 'paused';
  el('results').hidden = mode !== 'finished';
  el('control-guide').hidden = mode !== 'ready';

  if (!menuVisible) return;

  if (showEndSummary) {
    const res = match.lastEndResult;
    const summaryTitle = res?.winner
      ? `第 ${match.end} 局結束 · ${(PLAYERS[res.winner] ?? PLAYERS.P1).label} 得 ${res.points} 分`
      : `第 ${match.end} 局結束 · 雙方平手`;
    const scoreLine = match.players.map(p => `${p.label} ${p.score}`).join(' ： ');
    setText(el('menu-title'), summaryTitle);
    setText(el('menu-hint'), `目前比數 ${scoreLine}`);
    el('play').firstChild.textContent = '下一局 ';
    return;
  }

  if (mode === 'finished') {
    const winners = match.winnerIds.map(id => (PLAYERS[id] ?? PLAYERS.P1).label).join('、');
    setText(el('menu-title'), `比賽結束 · ${winners} 獲勝！`);
    setText(el('menu-hint'), '最終戰績統計如下。');
    el('play').firstChild.textContent = '再玩一次 ';
    el('player-results').replaceChildren(...match.players.map(player => {
      const row = document.createElement('tr');
      row.dataset.player = player.id;
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = player.label;
      row.append(th);
      const best = Number.isFinite(player.bestButton) ? `${Math.round(player.bestButton * 100)} cm` : '—';
      for (const value of [player.score, player.endsWon, player.takeouts, best]) {
        row.insertCell().textContent = String(value);
      }
      return row;
    }));
    return;
  }

  const menus = {
    ready: ['3D 磁力冰壺刷冰大賽', '移到下方起點握住冰壺，往前推過紅線即緩慢滑出！', '開始比賽'],
    paused: ['比賽暫停', pauseMessage || '準備好後繼續推壺。', '繼續比賽'],
  };
  const [title, hint, action] = menus[mode];
  setText(el('menu-title'), title);
  setText(el('menu-hint'), hint);
  el('play').firstChild.textContent = action + ' ';
}

function pause(reason = '準備好後繼續比賽。') {
  if (mode !== 'playing') return;
  mode = 'paused';
  pauseMessage = reason;
  keys.clear();
  keyCharging = false;
  accumulator = 0;
  releaseSweepLock();
  sound.setSweep(0);
  syncMenu();
  updateHud(performance.now());
}

function enterPlay(reset) {
  if (webglFailed) return false;
  if (mode === 'playing' && match.phase === 'end-summary') {
    advanceEnd(match);
    resetTurnInput();
    syncMenu();
    updateHud(performance.now());
    return true;
  }
  const players = reset ? availablePlayers() : roster;
  const now = performance.now();
  const ownerId = currentTurnOwner(match) ?? players[0]?.player;
  if (!players.length || missingTrackingPlayer(players, ownerId, now)) return false;
  if (reset) {
    roster = players;
    match = makeMatch(roster);
    announcement = null;
    scene?.reset();
    resetTurnInput();
  }
  mode = 'playing';
  accumulator = 0;
  last = now;
  keys.clear();
  keyCharging = false;
  syncMenu();
  updateHud(now);
  unlockSound();
  return true;
}

el('play').onclick = () => {
  if (mode !== 'playing' || match.phase === 'end-summary') enterPlay(mode !== 'paused' && mode !== 'playing');
};
el('restart').onclick = () => {
  mode = 'ready';
  roster = availablePlayers();
  match = makeMatch(roster);
  announcement = null;
  scene?.reset();
  resetTurnInput();
  releaseSweepLock();
  sound.setSweep(0);
  syncMenu();
  updateHud(performance.now());
};
el('pause').onclick = () => pause();
el('sound').onclick = event => {
  const enabled = sound.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(enabled));
  if (enabled) unlockSound();
};

if (lobby) {
  installLobbyMenu(lobby, () => mode !== 'playing' || match.phase === 'end-summary');
}
window.addEventListener('pointerdown', unlockSound, {once: true});
window.addEventListener('keydown', unlockSound, {once: true});

function canvasToSheet(clientX, clientY) {
  const bounds = canvas.getBoundingClientRect();
  const nx = clamp((clientX - bounds.left) / bounds.width, 0, 1);
  const ny = clamp((clientY - bounds.top) / bounds.height, 0, 1);
  const nz = clamp((0.95 - ny) / (0.95 - 0.30), 0, 1);
  return {
    x: SHEET.launch.minX + nx * (SHEET.launch.maxX - SHEET.launch.minX),
    z: SHEET.launch.minZ + nz * (SHEET.launch.maxReachZ - SHEET.launch.minZ),
  };
}

window.addEventListener('pointermove', event => {
  if (document.pointerLockElement === canvas) {
    const bounds = canvas.getBoundingClientRect();
    const w = Math.max(1, bounds.width);
    const h = Math.max(1, bounds.height);
    const base = mouseSheetPos ?? {x: match.activeStone?.x ?? 0, z: SHEET.launch.restZ};
    mouseSheetPos = {
      x: clamp(base.x + (event.movementX / w) * (SHEET.launch.maxX - SHEET.launch.minX), SHEET.launch.minX, SHEET.launch.maxX),
      z: clamp(base.z - (event.movementY / h) * (SHEET.launch.maxReachZ - SHEET.launch.minZ) * 1.5, SHEET.launch.minZ, SHEET.launch.maxReachZ),
    };
    return;
  }
  if (isHumanSweeping() || canvas.contains(event.target)) {
    mouseSheetPos = canvasToSheet(event.clientX, event.clientY);
  }
});

canvas.addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch') canvas.setPointerCapture(event.pointerId);
  mouseSheetPos = canvasToSheet(event.clientX, event.clientY);
  if (isHumanSweeping()) engageSweepLock(true);
});

for (const eventName of ['pointerdown', 'click']) {
  window.addEventListener(eventName, event => {
    if (!isHumanSweeping() || canvas.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, {capture: true});
}

document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === canvas) return;
  const programmatic = exitingLockProgrammatically;
  exitingLockProgrammatically = false;
  if (!programmatic && isHumanSweeping()) {
    lastLockPauseAt = performance.now();
    releaseSweepLock();
    pause('已按 ESC 跳脫刷冰，比賽已暫停。');
  }
});

const controlKeys = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'Enter',
]);

window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (performance.now() - lastLockPauseAt < 400) return;
    if (isHumanSweeping()) {
      lastLockPauseAt = performance.now();
      releaseSweepLock();
      pause('已按 ESC 跳脫刷冰，比賽已暫停。');
    } else if (mode === 'playing') {
      pause();
    } else if (mode === 'paused') {
      enterPlay(false);
    }
    return;
  }
  if (mode !== 'playing' || !controlKeys.has(event.code)) return;
  const owner = currentTurnOwner(match);
  const active = activePlayerObj(roster, owner);
  if (!active || active.transport !== 'mouse') return;

  event.preventDefault();
  if ((event.code === 'Space' || event.code === 'Enter') && !keyCharging &&
      (match.phase === 'dock' || match.phase === 'aiming')) {
    keyCharging = true;
    keyChargeStart = performance.now();
  }
  keys.add(event.code);
});

window.addEventListener('keyup', event => {
  if (event.code === 'Space' || event.code === 'Enter') {
    if (keyCharging && mode === 'playing' && (match.phase === 'dock' || match.phase === 'aiming')) {
      const heldSec = clamp((performance.now() - keyChargeStart) / 1000, 0.08, 1.5);
      const speed = PHYSICS.minSpeed + (heldSec / 1.5) * (PHYSICS.maxSpeed - PHYSICS.minSpeed);
      stepMatch(match, {
        keyboardLaunch: {x: keyAimX, z: SHEET.launch.restZ, speed, angle: 0, fire: true},
      }, PHYSICS.step);
    }
    keyCharging = false;
  }
  keys.delete(event.code);
});

window.addEventListener('blur', () => pause('視窗切換，比賽已暫停。'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause('分頁隱藏，比賽已暫停。');
});

function sampleActiveInput(now, dt) {
  const ownerId = currentTurnOwner(match);
  if (!ownerId || ownerId === 'CPU') return {input: {}, preview: null};

  const controller = activePlayerObj(roster, ownerId);
  if (!controller) return {input: {}, preview: null};

  const refX = match.activeStone?.x ?? 0;

  if (controller.transport === 'mouse') {
    const left = keys.has('ArrowLeft') || keys.has('KeyA');
    const right = keys.has('ArrowRight') || keys.has('KeyD');
    const up = keys.has('ArrowUp') || keys.has('KeyW');
    const down = keys.has('ArrowDown') || keys.has('KeyS');
    const horizontal = Number(right) - Number(left);

    if (match.phase === 'dock' || match.phase === 'aiming') {
      if (keyCharging || horizontal !== 0) {
        keyAimX = clamp(keyAimX + horizontal * 2.4 * dt, SHEET.launch.minX, SHEET.launch.maxX);
        const heldSec = keyCharging ? clamp((now - keyChargeStart) / 1000, 0, 1.5) : 0;
        const pullbackZ = SHEET.launch.restZ - (heldSec / 1.5) * 0.8;
        return {
          input: {keyboardLaunch: {x: keyAimX, z: pullbackZ, fire: false}},
          preview: {x: keyAimX, z: pullbackZ},
        };
      }
      if (mouseSheetPos) {
        return {input: {target: mouseSheetPos}, preview: mouseSheetPos};
      }
      return {input: {}, preview: null};
    }

    if (match.phase === 'sliding') {
      if (keys.has('Space') || left || right || up || down) {
        const keySweep = (keys.has('Space') || up || down) ? 0.9 : 0.65;
        return {
          input: {sweepPower: keySweep, steerBias: horizontal * 0.85},
          preview: null,
        };
      }
      if (mouseSheetPos && dt > 0) {
        updateSweepTracker(sweepTracker, mouseSheetPos.x, mouseSheetPos.z, dt, refX);
        return {
          input: {sweepPower: sweepTracker.power, steerBias: sweepTracker.steerBias},
          preview: null,
        };
      }
    }
    return {input: {}, preview: null};
  }

  // MagPad hardware input (isolated to the active thrower only)
  if (!controller.tracking(now)) {
    // Clear motion history so the first recovered sample cannot throw or sweep.
    match.aimHistory.length = 0;
    match.aimAngle = 0;
    if (lastPadSweepPos) {
      lastPadSweepPos = null;
      sweepTracker = createSweepTracker();
    }
    return {input: {}, preview: null};
  }
  const pad = controller.controlPosition(now);
  const launchTarget = padToLaunchTarget(pad.x, pad.y);
  const sweepCoords = padToSweepCoords(pad.x, pad.y);

  if (match.phase === 'dock' || match.phase === 'aiming') {
    lastPadSweepPos = sweepCoords;
    return {input: {target: launchTarget}, preview: launchTarget};
  }

  if (match.phase === 'sliding' && dt > 0) {
    if (!lastPadSweepPos) {
      sweepTracker.lastX = sweepCoords.x;
      sweepTracker.lastZ = sweepCoords.z;
      lastPadSweepPos = sweepCoords;
    } else {
      updateSweepTracker(sweepTracker, sweepCoords.x, sweepCoords.z, dt, refX);
    }
    return {
      input: {sweepPower: sweepTracker.power, steerBias: sweepTracker.steerBias},
      preview: null,
    };
  }

  return {input: {}, preview: null};
}

function handleEvents(events) {
  for (const ev of events) {
    if (ev.type === 'end-score') {
      const text = ev.winner
        ? `${(PLAYERS[ev.winner] ?? PLAYERS.P1).label} 拿下 ${ev.points} 分`
        : '平手 · 雙方 0 分';
      announcement = {label: text, until: match.time + 2.2};
    } else if (ev.type === 'button-hit') {
      announcement = {label: '正中紅心！', until: match.time + 1.5};
    } else if (ev.type === 'out' && ev.takeout) {
      announcement = {label: '撞飛對手！', until: match.time + 1.3};
    }
  }
}

function frame(now) {
  const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
  last = now;

  let previewCursor = null;

  if (mode === 'playing') {
    const ownerId = currentTurnOwner(match);
    if (ownerId !== lastOwner || (match.phase === 'dock' && lastPhase !== 'dock')) {
      resetTurnInput();
    }
    lastOwner = ownerId;
    lastPhase = match.phase;

    const sampled = sampleActiveInput(now, dt);
    previewCursor = sampled.preview;
    accumulator += dt * (match.phase === 'sliding' ? PHYSICS.slideTimeScale : 1);
    while (accumulator >= PHYSICS.step && mode === 'playing') {
      stepMatch(match, sampled.input, PHYSICS.step);
      accumulator -= PHYSICS.step;
      if (match.phase === 'finished') break;
    }

    if (match.phase === 'end-summary') {
      releaseSweepLock();
      sound.setSweep(0);
      syncMenu();
    } else if (match.phase === 'finished') {
      mode = 'finished';
      releaseSweepLock();
      sound.setSweep(0);
      syncMenu();
      updateHud(now);
    } else {
      if (isHumanSweeping()) {
        if (!sweepLocked) engageSweepLock(true);
      } else if (sweepLocked) {
        releaseSweepLock();
      }
      sound.setSweep(match.phase === 'sliding' ? match.sweepPower : 0);
      if (!el('overlay').hidden) syncMenu();
    }
  } else {
    if (sweepLocked) releaseSweepLock();
    sound.setSweep(0);
  }

  const events = match.events.splice(0);
  handleEvents(events);
  sound.play(events);

  const active = mode === 'playing';
  scene?.draw(
    match,
    active ? match.time : now / 1000,
    active || mode === 'finished' ? dt : 0,
    events,
    previewCursor,
  );
  minimap.draw(match);

  if (now >= nextHud) {
    updateHud(now);
    nextHud = now + 80;
  }
  requestAnimationFrame(frame);
}

syncMenu();
updateHud(last);
requestAnimationFrame(frame);
