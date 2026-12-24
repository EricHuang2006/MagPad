import {MagPad} from '../river-run/src/magpad.js';
import {findHostLobby, hostRequest, installLobbyMenu} from '../shared/host-pad.js';
import {motionSensitivity, motionSmoothingEnabled, setMotionSensitivity, setMotionSmoothing} from '../shared/pad-motion.js';

// The grid comes from the selected profile, or from the host's layout for a new recording.
let grid = {size: 5, spacing: 15, halfRange: 30, axis: [-30, -15, 0, 15, 30], validationAxis: [-22.5, -7.5, 7.5, 22.5]};
let GRID_X = grid.axis;
let GRID_Y = grid.axis.slice().reverse();
let VAL_X = grid.validationAxis;
let VAL_Y = grid.validationAxis.slice().reverse();
const DEFAULT_NEW_GRID_SIZE = 8;
const PLAY_HALF_RANGE_MM = 30;
const NEAR_LIMIT_MG = 3800;
const FULL_SCALE_MG = 4000;
const HIGH_BG_MG = 1000;
const TRAIL_SAMPLE_MS = 30;
const TRAIL_MIN_MOVEMENT_MM = 0.1;
// Lets motion smoothing reach the landing spot before a new line starts.
const TRAIL_LANDING_MS = 150;
const SOURCE_TEXT = {builtin: '韌體內建', saved: '已存入快閃記憶體', ram: '未存檔'};

const lobby = await findHostLobby();
// Show a lifted magnet where the host estimates it is, when the profile has 懸空定位 on.
if (lobby) for (const player of lobby.players) player.followHover = true;
let pad = lobby ? (lobby.players.find(player => player.port) ?? lobby.players[0]) : new MagPad();
const supportsSerial = Boolean(lobby) || 'serial' in navigator;
let range = PLAY_HALF_RANGE_MM; // half-width of the drawn plot, in mm
const states = [
  ['idle', '等待背景測量', '移開磁鐵後，按「測量背景」。'],
  ['wait', '正在測量背景', '請保持磁鐵遠離感測器。'],
  ['idle', '未偵測到磁鐵', '背景已備妥。將磁鐵放回校正區內。'],
  ['live', '追蹤中', ''],
  ['error', '感測器錯誤', '請檢查板子上的磁力計。'],
  ['wait', '磁鐵已抬起', '游標停在原位。放回板面即可繼續。'],
];

const el = id => document.getElementById(id);
const connect = el('connect');
const measure = el('measure');
const status = el('status');
const state = el('state');
const detail = el('detail');
const x = el('x');
const y = el('y');
const fieldStatus = el('field-status');
const fieldChannels = Array.from(el('field-levels').children, channel => ({
  channel,
  fill: channel.querySelector('.field-fill'),
  value: channel.querySelector('.field-value'),
}));
const marker = el('marker');
const computeLocation = el('compute-location');
const liftReading = el('lift-reading');
const plotEl = document.querySelector('.plot');
const trailOptions = el('trail-options');
const trailEnabled = el('trail-enabled');
const trailDuration = el('trail-duration');
const trailPath = el('trail-path');
const mapTabs = el('map-tabs');
const tabLive = el('tab-live');
const tabCal = el('tab-cal');
const tabVal = el('tab-val');
const plotVector = el('plot-vector');
const plotNodes = el('plot-nodes');
const stageShortcut = el('stage-shortcut');
const inspectorLive = el('inspector-live');
const inspectorStudio = el('inspector-studio');
const smoothing = el('motion-smoothing');
const sensitivity = el('motion-sensitivity');
const sensitivityValue = el('sensitivity-value');
const playerSelect = el('player');
const calibrationPanel = el('calibration-panel');
const openStudioBtn = el('open-studio-btn');
const profileSelect = el('calibration-profile');
const studioProfileSelect = el('studio-profile-select');
const studioProfileTitle = el('studio-profile-title');
const profilePlayer = el('calibration-player');
const profileFlipped = el('calibration-flipped');
const profileDipole = el('calibration-dipole');
const profileDipoleHelp = el('calibration-dipole-help');
const profileHover = el('calibration-hover');
const profileHoverHelp = el('calibration-hover-help');
const hoverReading = el('hover-reading');
const calibrationMode = el('calibration-mode');
const profileForm = el('calibration-form');
const profileSubmit = el('calibration-submit');
const profileName = el('calibration-name');
const profileFile = el('calibration-csv');
const profileMessage = el('calibration-message');

// Studio inspector controls
const studioValidationRow = el('studio-validation-row');
const studioValidation = el('studio-validation');
const useBg2Btn = el('studio-use-bg2');
const cellCoord = el('cell-coord');
const studioProgress = el('studio-progress');
const autoAdvance = el('auto-advance');
const captureCellBtn = el('capture-cell');
const cellBx = el('cell-bx');
const cellBy = el('cell-by');
const cellBz = el('cell-bz');
const cellDelta = el('cell-delta');
const cellEstimate = el('cell-estimate');
const cellSatWarn = el('cell-sat-warn');
const captureHint = el('capture-hint');
const bgCardTitle = el('bg-card-title');
const captureBgBtn = el('capture-bg');
const bgBx = el('bg-bx');
const bgBy = el('bg-by');
const bgBz = el('bg-bz');
const bgWarning = el('bg-warning');
const studioName = el('studio-name');
const studioSaveBtn = el('studio-save');
const modeNewBtn = el('mode-new');
const studioExportBtn = el('studio-export');
const clearValBtn = el('clear-val');
const studioDeleteBtn = el('studio-delete');
const studioMessage = el('studio-message');
const gridConfig = el('grid-config');
const gridSizeSelect = el('grid-size');
const gridHalfRange = el('grid-half-range');
const gridSpacing = el('grid-spacing');
const axisLabels = {xMin: el('axis-x-min'), xMax: el('axis-x-max'), yMin: el('axis-y-min'), yMax: el('axis-y-max')};
const gridUnit = el('grid-unit');

let pending = false;
let profileBusy = false;
let studioBusy = false;
let notice = null;
let evalSeq = 0;
let evalTimer = null;
const trailSegments = [];
let trailPad = null;
let trailAnchor = null;
let trailLiftedAt = -Infinity;

document.addEventListener('visibilitychange', () => { trailAnchor = null; });

const cellKey = (cx, cy) => `${cx},${cy}`;
const fmtCoord = v => (v > 0 ? `+${v}` : String(v));
const calCount = () => GRID_X.length * GRID_Y.length;
const valCount = () => VAL_X.length * VAL_Y.length;
const gridLabel = () => `${GRID_X.length}×${GRID_Y.length}`;
const valLabel = () => `${VAL_X.length}×${VAL_Y.length}`;

function setGrid(next) {
  grid = next;
  GRID_X = next.axis.slice();
  GRID_Y = next.axis.slice().reverse();
  VAL_X = next.validationAxis.slice();
  VAL_Y = next.validationAxis.slice().reverse();
  // Draw at least the play area, widened in 10 mm steps for grids that reach past it.
  range = Math.max(PLAY_HALF_RANGE_MM, Math.ceil(Math.max(...next.axis.map(Math.abs)) / 10) * 10);
  plotEl.style.setProperty('--plot-divisions', String(2 * range / 10));
  setText(axisLabels.xMin, `−${range}`);
  setText(axisLabels.xMax, `+${range}`);
  setText(axisLabels.yMin, `−${range}`);
  setText(axisLabels.yMax, `+${range}`);
  setText(gridUnit, `±${range} mm · 每格 10 mm`);
  tabCal.textContent = `${gridLabel()} 校正`;
  tabVal.textContent = `${valLabel()} 驗證`;
}

function firstKey(isVal) {
  return isVal ? cellKey(VAL_X[0], VAL_Y[0]) : cellKey(GRID_X[0], GRID_Y[0]);
}

async function fetchLayout(size, halfRange) {
  return hostRequest(`calibrations/layout?size=${encodeURIComponent(size)}&halfRange=${encodeURIComponent(halfRange)}`);
}

function emptyValCells() {
  const map = new Map();
  for (const cy of VAL_Y) {
    for (const cx of VAL_X) {
      map.set(cellKey(cx, cy), {
        x: cx,
        y: cy,
        raw: [0, 0, 0],
        recorded: false,
        edited: false,
        estX: null,
        estY: null,
        errorMm: null,
      });
    }
  }
  return map;
}

const studioState = {
  tab: 'live', // 'live' | 'cal' | 'val'
  mode: 'edit', // 'edit' | 'new'
  profileId: null,
  editable: false,
  flipped: false,
  interpolation: 'mesh', // 'mesh' | 'dipole'
  background: [0, 0, 0],
  bgRecorded: false,
  pass2Background: null,
  valBackground: [0, 0, 0],
  valBgRecorded: false,
  valCleared: false,
  validation: null,
  csv: '',
  cells: new Map(),
  valCells: emptyValCells(),
  selectedKey: cellKey(-30, 30),
  selectedValKey: cellKey(-22.5, 22.5),
  dirty: false,
};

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

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function setProfileMessage(message, error = false) {
  setText(profileMessage, message);
  profileMessage.toggleAttribute('data-error', error);
  profileMessage.hidden = false;
}

function setStudioMessage(message, error = false) {
  if (!message) {
    studioMessage.hidden = true;
    return;
  }
  setText(studioMessage, message);
  studioMessage.dataset.error = error ? 'true' : 'false';
  studioMessage.hidden = false;
}

function buildCsvClient(background, cells, valBackground, valCells, valCleared) {
  const lines = ['pass,position,x_mm,y_mm,time_ms,Bx_mG,By_mG,Bz_mG'];
  const bg = background.map(v => Math.round(Number(v) || 0));
  let t = 1000;
  for (let i = 0; i < 20; i++) {
    lines.push(`1,background,,,${t + i * 13},${bg[0]},${bg[1]},${bg[2]}`);
  }
  t += 10000;
  for (const cy of GRID_Y) {
    for (const cx of GRID_X) {
      const cell = cells.get(cellKey(cx, cy));
      const raw = (cell?.raw ?? [0, 0, 0]).map(v => Math.round(Number(v) || 0));
      for (let i = 0; i < 20; i++) {
        lines.push(`1,calibration,${cx},${cy},${t + i * 13},${raw[0]},${raw[1]},${raw[2]}`);
      }
      t += 2000;
    }
  }
  const recordedVal = !valCleared && valCells
    ? VAL_Y.flatMap(cy => VAL_X.map(cx => valCells.get(cellKey(cx, cy)))).filter(c => c?.recorded)
    : [];
  if (recordedVal.length > 0) {
    const bg2 = (valBackground ?? bg).map(v => Math.round(Number(v) || 0));
    for (let i = 0; i < 20; i++) {
      lines.push(`2,background,,,${t + i * 13},${bg2[0]},${bg2[1]},${bg2[2]}`);
    }
    t += 2000;
    for (const cell of recordedVal) {
      const raw = cell.raw.map(v => Math.round(Number(v) || 0));
      for (let i = 0; i < 20; i++) {
        lines.push(`2,validation,${cell.x},${cell.y},${t + i * 13},${raw[0]},${raw[1]},${raw[2]}`);
      }
      t += 2000;
    }
  }
  return lines.join('\n') + '\n';
}

function applyDetailToStudio(detailData) {
  if (detailData.grid) setGrid(detailData.grid);
  studioState.mode = 'edit';
  studioState.profileId = detailData.id;
  studioState.editable = Boolean(detailData.editable);
  studioState.flipped = Boolean(detailData.flipped);
  studioState.interpolation = detailData.interpolation === 'dipole' ? 'dipole' : 'mesh';
  studioState.background = detailData.background.map(v => Math.round(v));
  studioState.bgRecorded = true;
  studioState.pass2Background = detailData.pass2Background ? detailData.pass2Background.map(v => Math.round(v)) : null;
  studioState.valBackground = detailData.pass2Background
    ? detailData.pass2Background.map(v => Math.round(v))
    : studioState.background.slice();
  studioState.valBgRecorded = Boolean(detailData.pass2Background);
  studioState.valCleared = false;
  studioState.validation = detailData.validation ?? null;
  studioState.csv = detailData.csv ?? '';
  studioState.cells = new Map();
  for (const pt of detailData.points) {
    studioState.cells.set(cellKey(pt.x, pt.y), {
      x: pt.x,
      y: pt.y,
      raw: pt.raw.map(v => Math.round(v)),
      recorded: pt.count > 0,
      edited: false,
    });
  }
  studioState.valCells = emptyValCells();
  for (const pt of detailData.validationPoints ?? []) {
    studioState.valCells.set(cellKey(pt.x, pt.y), {
      x: pt.x,
      y: pt.y,
      raw: pt.raw.map(v => Math.round(v)),
      recorded: Boolean(pt.recorded),
      edited: false,
      estX: pt.estX ?? null,
      estY: pt.estY ?? null,
      errorMm: pt.errorMm ?? null,
    });
  }
  if (!studioState.cells.has(studioState.selectedKey)) studioState.selectedKey = firstKey(false);
  if (!studioState.valCells.has(studioState.selectedValKey)) studioState.selectedValKey = firstKey(true);
  studioState.dirty = false;
  studioName.value = detailData.name;
  if (studioProfileSelect.value !== detailData.id) studioProfileSelect.value = detailData.id;
  renderStudio();
}

function resetNewCells() {
  studioState.cells = new Map();
  for (const cy of GRID_Y) {
    for (const cx of GRID_X) {
      studioState.cells.set(cellKey(cx, cy), {x: cx, y: cy, raw: [0, 0, 0], recorded: false, edited: false});
    }
  }
  studioState.valCells = emptyValCells();
  studioState.selectedKey = firstKey(false);
  studioState.selectedValKey = firstKey(true);
  studioState.validation = null;
}

async function applyNewGridSettings() {
  const size = Number(gridSizeSelect.value);
  const halfRange = Number(gridHalfRange.value);
  setGrid(await fetchLayout(size, halfRange));
  resetNewCells();
  setStudioMessage(`移開磁鐵實測背景後，點選網格圓點依序錄製 ${calCount()} 點。`);
  renderStudio();
}

async function initNewStudio() {
  studioState.mode = 'new';
  studioState.tab = 'cal';
  studioState.profileId = null;
  studioState.editable = true;
  studioState.flipped = false;
  studioState.interpolation = 'mesh';
  studioState.background = [0, 0, 0];
  studioState.bgRecorded = false;
  studioState.pass2Background = null;
  studioState.valBackground = [0, 0, 0];
  studioState.valBgRecorded = false;
  studioState.valCleared = false;
  studioState.validation = null;
  studioState.csv = '';
  studioState.dirty = false;
  studioName.value = '';
  await applyNewGridSettings();
}

async function loadStudioProfile(profileId) {
  if (!lobby || !profileId) return;
  try {
    const detailData = await hostRequest(`calibrations/${encodeURIComponent(profileId)}`);
    applyDetailToStudio(detailData);
  } catch (error) {
    setStudioMessage(error.message, true);
  }
}

function toSvgPct(val, invert = false) {
  const clamped = Math.max(-range * 1.1, Math.min(range * 1.1, val));
  return invert ? (range - clamped) * 100 / (2 * range) : (clamped + range) * 100 / (2 * range);
}

function renderPlotOverlay() {
  const showOverlay = Boolean(lobby && (studioState.tab === 'cal' || studioState.tab === 'val'));
  plotNodes.hidden = !showOverlay;
  plotEl.dataset.hasNodes = showOverlay ? 'true' : 'false';
  if (!showOverlay) {
    plotVector.toggleAttribute('hidden', true);
    plotVector.replaceChildren();
    return;
  }

  const isVal = studioState.tab === 'val';
  const ys = isVal ? VAL_Y : GRID_Y;
  const xs = isVal ? VAL_X : GRID_X;
  const cellMap = isVal ? studioState.valCells : studioState.cells;
  const activeKey = isVal ? studioState.selectedValKey : studioState.selectedKey;

  const buttons = [];
  for (const cy of ys) {
    for (const cx of xs) {
      const key = cellKey(cx, cy);
      const cell = cellMap.get(key);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'plot-node';
      btn.style.left = `${toSvgPct(cx)}%`;
      btn.style.top = `${toSvgPct(cy, true)}%`;
      btn.dataset.key = key;
      btn.dataset.selected = String(key === activeKey);
      btn.dataset.recorded = String(Boolean(cell?.recorded));
      btn.dataset.edited = String(Boolean(cell?.edited));
      const saturated = Boolean(cell?.recorded && cell.raw.some(v => Math.abs(v) >= NEAR_LIMIT_MG));
      btn.dataset.saturated = String(saturated);
      if (isVal && cell?.recorded && cell.errorMm != null) {
        btn.dataset.errorLevel = cell.errorMm <= 5 ? 'ok' : cell.errorMm <= 8 ? 'mid' : 'high';
      }
      btn.setAttribute('aria-label', `(${cx}, ${cy}) mm`);

      const dot = document.createElement('span');
      dot.className = 'node-dot';
      btn.appendChild(dot);

      if (isVal && cell?.recorded && cell.errorMm != null) {
        const valSpan = document.createElement('span');
        valSpan.className = 'node-val';
        valSpan.textContent = `${cell.errorMm.toFixed(1)}`;
        btn.appendChild(valSpan);
      }

      btn.onclick = () => {
        if (isVal) studioState.selectedValKey = key;
        else studioState.selectedKey = key;
        renderStudio();
      };
      buttons.push(btn);
    }
  }
  plotNodes.replaceChildren(...buttons);

  const selectedVal = isVal ? studioState.valCells.get(studioState.selectedValKey) : null;
  if (isVal && selectedVal?.recorded && selectedVal.errorMm != null && selectedVal.estX != null && selectedVal.estY != null) {
    const x1 = toSvgPct(selectedVal.x, false);
    const y1 = toSvgPct(selectedVal.y, true);
    const x2 = toSvgPct(selectedVal.estX, false);
    const y2 = toSvgPct(selectedVal.estY, true);
    const stroke = selectedVal.errorMm <= 5 ? '#a6f1d8' : selectedVal.errorMm <= 8 ? '#e2c574' : '#ffb089';
    const ns = 'http://www.w3.org/2000/svg';
    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', String(x1));
    line.setAttribute('y1', String(y1));
    line.setAttribute('x2', String(x2));
    line.setAttribute('y2', String(y2));
    line.setAttribute('stroke', stroke);
    line.setAttribute('stroke-width', '0.9');
    line.setAttribute('stroke-dasharray', '2 1.6');
    line.setAttribute('opacity', '0.9');
    const ring = document.createElementNS(ns, 'circle');
    ring.setAttribute('cx', String(x2));
    ring.setAttribute('cy', String(y2));
    ring.setAttribute('r', '1.9');
    ring.setAttribute('fill', 'none');
    ring.setAttribute('stroke', stroke);
    ring.setAttribute('stroke-width', '0.95');
    plotVector.replaceChildren(line, ring);
    plotVector.toggleAttribute('hidden', false);
  } else {
    plotVector.toggleAttribute('hidden', true);
    plotVector.replaceChildren();
  }
}

function updateCaptureAvailability() {
  if (!lobby) return;
  const canCapture = Boolean(pad.port && pad.snapshot?.fresh && pad.snapshot?.rawAvailable && !studioBusy);
  if (captureBgBtn.disabled !== !canCapture) {
    captureBgBtn.disabled = !canCapture;
    captureCellBtn.disabled = !canCapture;
  }
  captureHint.hidden = Boolean(pad.port && pad.snapshot?.rawAvailable);
}

function renderStudio() {
  if (!lobby) return;
  mapTabs.hidden = false;
  tabLive.setAttribute('aria-selected', String(studioState.tab === 'live'));
  tabCal.setAttribute('aria-selected', String(studioState.tab === 'cal'));
  tabVal.setAttribute('aria-selected', String(studioState.tab === 'val'));

  const isStudioTab = studioState.tab === 'cal' || studioState.tab === 'val';
  trailOptions.hidden = isStudioTab;
  inspectorLive.hidden = isStudioTab;
  inspectorStudio.hidden = !isStudioTab;
  calibrationMode.hidden = isStudioTab;
  stageShortcut.hidden = !isStudioTab;
  renderPlotOverlay();

  if (!isStudioTab) {
    studioValidationRow.hidden = true;
    return;
  }

  const isNew = studioState.mode === 'new';
  const isVal = studioState.tab === 'val';
  setText(modeNewBtn, isNew ? '返回現有' : '新建網格');
  setText(studioProfileTitle, isNew ? '新建校正檔' : '目前校正檔');
  studioProfileSelect.hidden = isNew;
  studioProfileSelect.disabled = isNew || studioBusy;

  const recordedCount = Array.from(studioState.cells.values()).filter(c => c.recorded).length;
  const valRecordedCount = Array.from(studioState.valCells.values()).filter(c => c.recorded).length;
  setText(studioProgress, isVal ? `(${valRecordedCount}/${valCount()})` : `(${recordedCount}/${calCount()})`);
  gridConfig.hidden = !isNew;
  // The grid can change until the first point is recorded.
  const gridLocked = studioBusy || recordedCount > 0 || valRecordedCount > 0;
  gridSizeSelect.disabled = gridLocked;
  gridHalfRange.disabled = gridLocked;
  setText(gridSpacing, `間距 ${grid.spacing} mm`);
  clearValBtn.hidden = !isVal || (valRecordedCount === 0 && !studioState.valBgRecorded);

  studioSaveBtn.textContent = isNew
    ? `建立 (${recordedCount}/${calCount()})`
    : studioState.editable
      ? '儲存變更'
      : '另存新檔';

  updateCaptureAvailability();
  studioSaveBtn.disabled = studioBusy || (isNew && (recordedCount < calCount() || !studioState.bgRecorded));
  studioExportBtn.disabled = studioBusy || (isNew && recordedCount < calCount());
  studioDeleteBtn.hidden = isNew || !studioState.editable;
  studioDeleteBtn.disabled = studioBusy;

  // Background section
  const activeBg = isVal ? studioState.valBackground : studioState.background;
  const activeBgRec = isVal ? studioState.valBgRecorded : studioState.bgRecorded;
  setText(bgCardTitle, isVal ? 'Pass 2 驗證背景' : '無磁鐵背景');
  const [bgx, bgy, bgz] = activeBg;
  if (document.activeElement !== bgBx) bgBx.value = String(bgx);
  if (document.activeElement !== bgBy) bgBy.value = String(bgy);
  if (document.activeElement !== bgBz) bgBz.value = String(bgz);
  bgWarning.hidden = !activeBgRec || Math.hypot(bgx, bgy, bgz) <= HIGH_BG_MG;

  // Validation summary strip in stage footer
  const v = studioState.validation;
  const p2 = studioState.pass2Background;
  const bg2Diff = p2 ? Math.hypot(p2[0] - studioState.background[0], p2[1] - studioState.background[1], p2[2] - studioState.background[2]) : 0;
  useBg2Btn.hidden = !(!isNew && !isVal && studioState.editable && Boolean(p2) && bg2Diff >= 200);

  if (v) {
    let text = `${valLabel()} 驗證 (${v.count} 點) · 中位 ${v.medianMm} mm · P90 ${v.p90Mm} mm · 最大 ${v.maxMm} mm`;
    let warn = v.medianMm > 5 || v.p90Mm > 10;
    if (v.flippedMedianMm < v.medianMm * 0.5 && v.flippedMedianMm < 10) {
      text += ` · 翻正後 ${v.flippedMedianMm} mm`;
      warn = true;
    } else if (v.bg2MedianMm < v.medianMm * 0.5 && v.bg2MedianMm < 10) {
      text += ` · 換用 Pass 2 背景可降至 ${v.bg2MedianMm} mm`;
      warn = true;
    }
    setText(studioValidation, text);
    studioValidationRow.dataset.warn = warn ? 'true' : 'false';
    studioValidationRow.hidden = false;
  } else {
    studioValidationRow.hidden = true;
  }

  // Selected point section
  const cell = isVal
    ? studioState.valCells.get(studioState.selectedValKey)
    : studioState.cells.get(studioState.selectedKey);
  if (cell) {
    setText(cellCoord, `(${fmtCoord(cell.x)}, ${fmtCoord(cell.y)})`);
    const [cx, cy, cz] = cell.raw;
    if (document.activeElement !== cellBx) cellBx.value = String(cx);
    if (document.activeElement !== cellBy) cellBy.value = String(cy);
    if (document.activeElement !== cellBz) cellBz.value = String(cz);
    if (cell.recorded) {
      setText(cellDelta, `ΔB：(${Math.round(cx - bgx)}, ${Math.round(cy - bgy)}, ${Math.round(cz - bgz)}) mG`);
    } else {
      setText(cellDelta, 'ΔB：尚未錄製');
    }
    if (isVal && cell.recorded && cell.errorMm != null) {
      setText(cellEstimate, `估測 (${cell.estX.toFixed(1)}, ${cell.estY.toFixed(1)}) mm · 誤差 ${cell.errorMm.toFixed(2)} mm`);
      cellEstimate.hidden = false;
    } else {
      cellEstimate.hidden = true;
    }
    cellSatWarn.hidden = !cell.recorded || !cell.raw.some(val => Math.abs(val) >= NEAR_LIMIT_MG);
  }
}

async function refreshProfileDropdown(selectedId) {
  const profiles = await hostRequest('calibrations');
  profileSelect.replaceChildren(...profiles.map(p => new Option(p.name, p.id)));
  studioProfileSelect.replaceChildren(...profiles.map(p => new Option(p.name, p.id)));
  if (selectedId) {
    profileSelect.value = selectedId;
    studioProfileSelect.value = selectedId;
  }
}

async function studioAction(work) {
  if (!lobby || studioBusy) return;
  studioBusy = true;
  setStudioMessage('');
  renderStudio();
  try {
    const msg = await work();
    if (msg) setStudioMessage(msg);
  } catch (error) {
    setStudioMessage(error.message, true);
  } finally {
    studioBusy = false;
    renderStudio();
  }
}

async function evaluateValidationLive() {
  const mySeq = ++evalSeq;
  const calList = Array.from(studioState.cells.values());
  const valRecorded = Array.from(studioState.valCells.values()).filter(c => c.recorded);
  if (calList.filter(c => c.recorded).length < calCount() || valRecorded.length === 0) {
    studioState.validation = null;
    for (const c of studioState.valCells.values()) {
      c.estX = null;
      c.estY = null;
      c.errorMm = null;
    }
    renderStudio();
    return;
  }
  try {
    const result = await hostRequest('calibrations/evaluate', {
      background: studioState.background,
      points: calList.map(c => ({x: c.x, y: c.y, raw: c.raw})),
      validationBackground: studioState.valBackground,
      validationPoints: valRecorded.map(c => ({x: c.x, y: c.y, raw: c.raw})),
      interpolation: studioState.interpolation,
    });
    if (mySeq !== evalSeq) return;
    studioState.validation = result;
    const byKey = new Map(result.perPoint.map(p => [cellKey(p.x, p.y), p]));
    for (const c of studioState.valCells.values()) {
      const m = byKey.get(cellKey(c.x, c.y));
      c.estX = m ? m.estX : null;
      c.estY = m ? m.estY : null;
      c.errorMm = m ? m.errorMm : null;
    }
    renderStudio();
  } catch (error) {
    if (mySeq === evalSeq) setStudioMessage(error.message, true);
  }
}

function scheduleEvaluateValidation() {
  if (evalTimer !== null) clearTimeout(evalTimer);
  evalTimer = setTimeout(() => {
    evalTimer = null;
    void evaluateValidationLive();
  }, 120);
}

function stepNextCell() {
  const isVal = studioState.tab === 'val';
  const ys = isVal ? VAL_Y : GRID_Y;
  const xs = isVal ? VAL_X : GRID_X;
  const cellMap = isVal ? studioState.valCells : studioState.cells;
  const currentKey = isVal ? studioState.selectedValKey : studioState.selectedKey;
  const keys = [];
  for (const cy of ys) {
    for (const cx of xs) keys.push(cellKey(cx, cy));
  }
  const idx = keys.indexOf(currentKey);
  let nextKey = keys[(idx + 1) % keys.length];
  for (let offset = 1; offset <= keys.length; offset++) {
    const candidate = keys[(idx + offset) % keys.length];
    if (!cellMap.get(candidate)?.recorded) {
      nextKey = candidate;
      break;
    }
  }
  if (isVal) studioState.selectedValKey = nextKey;
  else studioState.selectedKey = nextKey;
}

function moveSelection(dx, dy) {
  const isVal = studioState.tab === 'val';
  const ys = isVal ? VAL_Y : GRID_Y;
  const xs = isVal ? VAL_X : GRID_X;
  const cellMap = isVal ? studioState.valCells : studioState.cells;
  const current = cellMap.get(isVal ? studioState.selectedValKey : studioState.selectedKey);
  if (!current) return;
  const ix = Math.max(0, Math.min(xs.length - 1, xs.indexOf(current.x) + dx));
  const iy = Math.max(0, Math.min(ys.length - 1, ys.indexOf(current.y) + dy));
  const nextKey = cellKey(xs[ix], ys[iy]);
  if (isVal) studioState.selectedValKey = nextKey;
  else studioState.selectedKey = nextKey;
  renderStudio();
}

async function captureIntoBackground() {
  await studioAction(async () => {
    const isVal = studioState.tab === 'val';
    const res = await hostRequest(`players/${pad.player}/capture`, {count: 20});
    const mean = res.mean.map(v => Math.round(v));
    if (isVal) {
      studioState.valBackground = mean;
      studioState.valBgRecorded = true;
      studioState.valCleared = false;
    } else {
      studioState.background = mean;
      studioState.bgRecorded = true;
    }
    studioState.dirty = true;
    await evaluateValidationLive();
    const mag = Math.hypot(...mean);
    const label = isVal ? 'Pass 2 背景' : '背景';
    return mag > HIGH_BG_MG
      ? `${label} (${mean.join(', ')}) 偏強，請將磁鐵遠離感測器。`
      : `已錄得${label} (${mean.join(', ')}) mG。`;
  });
}

async function captureIntoSelectedCell() {
  const isVal = studioState.tab === 'val';
  const cell = isVal
    ? studioState.valCells.get(studioState.selectedValKey)
    : studioState.cells.get(studioState.selectedKey);
  if (!cell) return;
  await studioAction(async () => {
    const res = await hostRequest(`players/${pad.player}/capture`, {count: 20});
    cell.raw = res.mean.map(v => Math.round(v));
    cell.recorded = true;
    cell.edited = true;
    if (isVal) studioState.valCleared = false;
    studioState.dirty = true;
    await evaluateValidationLive();
    const errSuffix = isVal && cell.errorMm != null ? `（誤差 ${cell.errorMm.toFixed(2)} mm）` : '';
    const doneMsg = `已錄製 (${fmtCoord(cell.x)}, ${fmtCoord(cell.y)}) → (${cell.raw.join(', ')}) mG${errSuffix}。`;
    if (autoAdvance.checked) stepNextCell();
    return doneMsg;
  });
}

function selectMapTab(tab) {
  studioState.tab = tab;
  if (tab === 'val' && !studioState.valBgRecorded && studioState.bgRecorded) {
    studioState.valBackground = studioState.background.slice();
  }
  renderStudio();
}

tabLive.onclick = () => selectMapTab('live');
tabCal.onclick = () => selectMapTab('cal');
tabVal.onclick = () => selectMapTab('val');
openStudioBtn.onclick = () => selectMapTab('cal');

studioProfileSelect.addEventListener('change', () => {
  void profileAction(() => selectProfile(studioProfileSelect.value));
});

modeNewBtn.onclick = () => {
  if (studioState.mode === 'new') {
    setStudioMessage('');
    void loadStudioProfile(pad.snapshot?.profileId || 'default');
  } else {
    void initNewStudio().catch(error => setStudioMessage(error.message, true));
  }
};

for (let size = 3; size <= 12; size++) gridSizeSelect.add(new Option(`${size} × ${size}`, String(size)));
gridSizeSelect.value = String(DEFAULT_NEW_GRID_SIZE);
gridSizeSelect.addEventListener('change', () => void applyNewGridSettings().catch(error => setStudioMessage(error.message, true)));
gridHalfRange.addEventListener('change', () => {
  const value = Number(gridHalfRange.value);
  if (!Number.isFinite(value) || value < 1 || value > 100) {
    gridHalfRange.value = String(PLAY_HALF_RANGE_MM);
  }
  void applyNewGridSettings().catch(error => setStudioMessage(error.message, true));
});

clearValBtn.onclick = () => {
  studioState.valCells = emptyValCells();
  studioState.valBgRecorded = false;
  studioState.pass2Background = null;
  studioState.validation = null;
  studioState.valCleared = true;
  studioState.dirty = true;
  setStudioMessage('已清空驗證點（按「儲存變更」套用）。');
  renderStudio();
};

captureBgBtn.onclick = () => void captureIntoBackground();
captureCellBtn.onclick = () => void captureIntoSelectedCell();

useBg2Btn.onclick = () => {
  if (!studioState.pass2Background) return;
  void studioAction(async () => {
    const updated = await hostRequestRaw('PUT', `calibrations/${encodeURIComponent(studioState.profileId)}`, {
      usePass2Bg: true,
    });
    lobby.update(await hostRequest('controller'));
    applyDetailToStudio(updated);
    return '已改用 Pass 2 正常背景並重算誤差。';
  });
};

async function hostRequestRaw(method, path, body) {
  const response = await fetch(`/api/${path}`, {
    method,
    cache: 'no-store',
    headers: {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const error = response.headers.get('content-type')?.includes('application/json') ? await response.json() : {};
    throw new Error(typeof error.detail === 'string' ? error.detail : `主機請求失敗 (${response.status})`);
  }
  return response.json();
}

for (const [idx, input] of [[0, bgBx], [1, bgBy], [2, bgBz]]) {
  input.addEventListener('input', () => {
    const val = Number(input.value);
    if (!Number.isFinite(val)) return;
    if (studioState.tab === 'val') {
      studioState.valBackground[idx] = Math.round(val);
      studioState.valBgRecorded = true;
      studioState.valCleared = false;
    } else {
      studioState.background[idx] = Math.round(val);
      studioState.bgRecorded = true;
    }
    studioState.dirty = true;
    renderStudio();
    scheduleEvaluateValidation();
  });
}

for (const [idx, input] of [[0, cellBx], [1, cellBy], [2, cellBz]]) {
  input.addEventListener('input', () => {
    const val = Number(input.value);
    const isVal = studioState.tab === 'val';
    const cell = isVal
      ? studioState.valCells.get(studioState.selectedValKey)
      : studioState.cells.get(studioState.selectedKey);
    if (!cell || !Number.isFinite(val)) return;
    cell.raw[idx] = Math.round(val);
    cell.recorded = true;
    cell.edited = true;
    if (isVal) studioState.valCleared = false;
    studioState.dirty = true;
    renderStudio();
    scheduleEvaluateValidation();
  });
}

studioSaveBtn.onclick = () => {
  void studioAction(async () => {
    const name = studioName.value.trim();
    if (!name) throw new Error('請輸入校正檔名稱。');
    const points = Array.from(studioState.cells.values()).map(c => ({
      x: c.x,
      y: c.y,
      raw: c.raw,
    }));
    const recordedVal = Array.from(studioState.valCells.values()).filter(c => c.recorded);
    const valPayload = recordedVal.length > 0
      ? {
          validationBackground: studioState.valBackground,
          validationPoints: recordedVal.map(c => ({x: c.x, y: c.y, raw: c.raw})),
        }
      : {};

    if (studioState.mode === 'new' || !studioState.editable) {
      const created = await hostRequest('calibrations/grid', {
        name,
        flipped: studioState.flipped,
        interpolation: studioState.interpolation,
        background: studioState.background,
        points,
        ...valPayload,
      });
      await refreshProfileDropdown(created.id);
      await hostRequest(`players/${pad.player}/calibration`, {profileId: created.id});
      lobby.update(await hostRequest('controller'));
      applyDetailToStudio(created);
      return `已建立並為 ${pad.player} 套用「${created.name}」。`;
    }

    const updated = await hostRequestRaw('PUT', `calibrations/${encodeURIComponent(studioState.profileId)}`, {
      name,
      background: studioState.background,
      points,
      ...valPayload,
      clearValidation: studioState.valCleared && recordedVal.length === 0,
    });
    await refreshProfileDropdown(updated.id);
    lobby.update(await hostRequest('controller'));
    applyDetailToStudio(updated);
    return `已儲存「${updated.name}」。`;
  });
};

studioExportBtn.onclick = () => {
  const name = (studioName.value.trim() || `magpad-${GRID_X.length}x${GRID_Y.length}`).replace(/[\\/:*?"<>|]/g, '_');
  const csvText = (!studioState.dirty && studioState.csv)
    ? studioState.csv
    : buildCsvClient(
        studioState.background,
        studioState.cells,
        studioState.valBackground,
        studioState.valCells,
        studioState.valCleared,
      );
  const blob = new Blob([csvText], {type: 'text/csv;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(url);
};

studioDeleteBtn.onclick = () => {
  if (!studioState.editable || !studioState.profileId) return;
  const targetName = studioName.value.trim() || '此校正檔';
  if (!confirm(`確定要刪除校正檔「${targetName}」嗎？`)) return;
  void studioAction(async () => {
    await hostRequestRaw('DELETE', `calibrations/${encodeURIComponent(studioState.profileId)}`);
    await refreshProfileDropdown();
    lobby.update(await hostRequest('controller'));
    await loadStudioProfile(pad.snapshot?.profileId || 'default');
    return `已刪除「${targetName}」。`;
  });
};

plotNodes.addEventListener('keydown', event => {
  if (event.code === 'ArrowLeft') { event.preventDefault(); moveSelection(-1, 0); return; }
  if (event.code === 'ArrowRight') { event.preventDefault(); moveSelection(1, 0); return; }
  if (event.code === 'ArrowUp') { event.preventDefault(); moveSelection(0, -1); return; }
  if (event.code === 'ArrowDown') { event.preventDefault(); moveSelection(0, 1); return; }
  if (event.code !== 'Space' && event.code !== 'Enter') return;
  if (captureCellBtn.disabled) return;
  event.preventDefault();
  void captureIntoSelectedCell();
});

if (lobby) {
  connect.hidden = true;
  calibrationPanel.hidden = false;
  mapTabs.hidden = false;
  playerSelect.replaceChildren(...lobby.players.map(player => new Option(player.player, player.player)));
  playerSelect.value = pad.player;
  playerSelect.closest('label').hidden = false;
  playerSelect.onchange = () => {
    pad = lobby.players.find(player => player.player === playerSelect.value);
    notice = null;
    profileMessage.hidden = true;
    if (studioState.mode === 'edit') {
      void loadStudioProfile(pad.snapshot?.profileId || 'default');
    } else {
      renderStudio();
    }
  };
  el('controller-usage').textContent = '在大廳管理 USB／BLE。測量背景前先移開磁鐵。';
  installLobbyMenu(lobby, () => studioState.tab === 'live');
  void profileAction(async () => {
    await refreshProfileDropdown(pad.snapshot?.profileId || 'default');
    await loadStudioProfile(pad.snapshot?.profileId || 'default');
  });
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

async function selectProfile(id) {
  const profile = await hostRequest(`players/${pad.player}/calibration`, {profileId: id});
  lobby.update(await hostRequest('controller'));
  if (studioState.mode === 'edit') {
    await loadStudioProfile(profile.id);
  }
  return `已為 ${pad.player} 選擇「${profile.name}」。`;
}

profileSelect.addEventListener('change', () => void profileAction(() => selectProfile(profileSelect.value)));
profileFlipped.addEventListener('change', () => {
  const flipped = profileFlipped.checked;
  void profileAction(async () => {
    const id = encodeURIComponent(pad.snapshot.profileId);
    const profile = await hostRequest(`calibrations/${id}/orientation`, {flipped});
    lobby.update(await hostRequest('controller'));
    if (studioState.mode === 'edit' && studioState.profileId === profile.id) {
      studioState.flipped = Boolean(profile.flipped);
    }
    return `「${profile.name}」的磁鐵翻面已${profile.flipped ? '啟用' : '關閉'}。`;
  });
});
profileDipole.addEventListener('change', () => {
  const interpolation = profileDipole.checked ? 'dipole' : 'mesh';
  void profileAction(async () => {
    const id = encodeURIComponent(pad.snapshot.profileId);
    const profile = await hostRequest(`calibrations/${id}/interpolation`, {interpolation});
    lobby.update(await hostRequest('controller'));
    if (studioState.mode === 'edit' && studioState.profileId === profile.id) {
      studioState.interpolation = profile.interpolation;
      void evaluateValidationLive();
    }
    if (profile.interpolation !== 'dipole') return `「${profile.name}」改用網格內插。`;
    if (!profile.dipole) throw new Error(`「${profile.name}」的磁場和偶極模型差太多，仍使用網格內插。`);
    return `「${profile.name}」改用偶極模型內插。`;
  });
});
profileHover.addEventListener('change', () => {
  const hover = profileHover.checked;
  void profileAction(async () => {
    const id = encodeURIComponent(pad.snapshot.profileId);
    const profile = await hostRequest(`calibrations/${id}/hover`, {hover});
    lobby.update(await hostRequest('controller'));
    if (!profile.hover) return `「${profile.name}」的懸空定位已關閉。`;
    if (!profile.hoverModel) throw new Error(`「${profile.name}」的磁場和偶極模型差太多，無法估計懸空位置。`);
    return `「${profile.name}」的懸空定位已啟用。`;
  });
});
profileForm.addEventListener('submit', event => {
  event.preventDefault();
  void profileAction(async () => {
    const file = profileFile.files[0];
    if (!file) throw new Error('請選擇校正 CSV。');
    if (file.size > 262144) throw new Error('請選擇小於 256 KB 的校正 CSV。');
    const profile = await hostRequest('calibrations', {name: profileName.value, csv: await file.text()});
    profileForm.reset();
    await refreshProfileDropdown(profile.id);
    return selectProfile(profile.id);
  });
});

function renderProfiles() {
  profileSelect.disabled = profileBusy || !profileSelect.options.length;
  profileSubmit.disabled = profileBusy;
  setText(profilePlayer, pad.player + ' 使用的校正檔');
  if (!profileBusy && profileSelect.value !== pad.snapshot.profileId) {
    profileSelect.value = pad.snapshot.profileId;
    if (studioState.mode === 'edit' && studioState.profileId !== pad.snapshot.profileId) {
      void loadStudioProfile(pad.snapshot.profileId);
    }
  }
  profileFlipped.disabled = profileBusy || !profileSelect.value;
  if (!profileBusy) profileFlipped.checked = Boolean(pad.snapshot.profileFlipped);
  const dipoleOn = pad.snapshot.profileInterpolation === 'dipole';
  const dipole = pad.snapshot.profileDipole;
  profileDipole.disabled = profileBusy || !profileSelect.value;
  if (!profileBusy) profileDipole.checked = dipoleOn;
  setText(profileDipoleHelp,
    !dipoleOn ? '用磁偶極模型補出校正點之間的磁場，再以 12×12 網格定位。'
    : dipole ? `模型：感測器在 (${dipole.sensorX}, ${dipole.sensorY}) mm，磁鐵高 ${dipole.heightMm} mm，和校正點差 ${dipole.residualPercent}%。`
    : '這份校正的磁場和偶極模型差太多，仍使用網格內插。');
  profileDipoleHelp.dataset.tone = dipoleOn && !dipole ? 'warn' : '';
  const hoverOn = Boolean(pad.snapshot.profileHover);
  const hoverModel = pad.snapshot.profileHoverModel;
  profileHover.disabled = profileBusy || !profileSelect.value;
  if (!profileBusy) profileHover.checked = hoverOn;
  setText(profileHoverHelp,
    !hoverOn ? '磁鐵抬起時，用磁偶極模型估計它在板子上方的位置和高度（在電腦上計算）。'
    : hoverModel ? `抬起時請讓磁鐵保持水平。模型和校正點差 ${hoverModel.residualPercent}%。`
    : '這份校正檔的磁場和偶極模型差超過 8%，無法估計懸空位置。');
  profileHoverHelp.dataset.tone = hoverOn && !hoverModel ? 'warn' : '';
  const mode = pad.snapshot.firmwareMode;
  setText(calibrationMode,
    !pad.port ? '尚未連接 MagPad，可先預覽、管理或編輯校正與驗證點。' :
    mode === 'unified' ? '已連上整合韌體，遊玩與校正錄製共用。' :
    mode === 'raw' ? '已連上原始磁場 USB，切換後立即使用所選校正檔。' :
    mode === 'live' ? '目前為舊版 Live 韌體，改用整合韌體可同時切換與錄製。' :
      '等待手把回傳韌體資訊。');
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
      ? '請確認板子正在執行 MagPad BLE 韌體。' : '請確認選擇了 ST-LINK 序列埠，且板子執行 MagPad 韌體。'];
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

function plotCoordinate(value) {
  return Math.max(0, Math.min(100, (value + range) * 100 / (2 * range)));
}

function trailCoordinates({x, y}) {
  return `${plotCoordinate(x).toFixed(2)} ${plotCoordinate(-y).toFixed(2)}`;
}

function renderTrail(now, position, lifted) {
  const activePad = trailEnabled.checked && studioState.tab === 'live' ? pad : null;
  if (activePad !== trailPad) {
    trailPad = activePad;
    trailAnchor = null;
    trailSegments.length = 0;
    trailPath.removeAttribute('d');
  }
  if (!activePad) return;

  if (lifted) trailLiftedAt = now;

  let changed = false;
  const cutoff = now - Number(trailDuration.value) * 1000;
  while (trailSegments.length && trailSegments[0].at <= cutoff) {
    trailSegments.shift();
    changed = true;
  }

  if (!position || now - trailLiftedAt < TRAIL_LANDING_MS) {
    trailAnchor = null;
  } else if (!trailAnchor) {
    trailAnchor = {...position, at: now};
  } else if (now - trailAnchor.at >= TRAIL_SAMPLE_MS &&
      Math.hypot(position.x - trailAnchor.x, position.y - trailAnchor.y) >= TRAIL_MIN_MOVEMENT_MM) {
    trailSegments.push({at: now, path: `M${trailCoordinates(trailAnchor)}L${trailCoordinates(position)}`});
    trailAnchor = {...position, at: now};
    changed = true;
  }

  if (changed) trailPath.setAttribute('d', trailSegments.map(segment => segment.path).join(''));
}

function fieldRange(magnitude) {
  if (magnitude >= FULL_SCALE_MG) return 'limit';
  if (magnitude >= NEAR_LIMIT_MG) return 'near';
  return 'normal';
}

function renderFieldMonitor(now) {
  const receiving = pad.port && pad.receiving(now) && pad.state !== 4;
  let raw = pad.rawField;
  if (lobby) {
    const {rawAvailable, rawBx, rawBy, rawBz} = pad.snapshot;
    raw = rawAvailable ? [rawBx, rawBy, rawBz] : null;
  }
  const hasRaw = receiving && raw?.every(Number.isFinite);
  let peak = 0;
  for (const [index, {channel, fill, value}] of fieldChannels.entries()) {
    const reading = hasRaw ? raw[index] : null;
    const magnitude = Math.abs(reading ?? 0);
    peak = Math.max(peak, magnitude);
    const label = reading === null ? '—' : fmtCoord(reading);
    if (value.textContent === label) continue;
    value.textContent = label;
    channel.dataset.range = fieldRange(magnitude);
    fill.style.setProperty('--field-level', Math.min(magnitude / FULL_SCALE_MG, 1));
  }

  const level = fieldRange(peak);
  if (fieldStatus.dataset.range !== level) fieldStatus.dataset.range = level;
  let message = `量程 ±${FULL_SCALE_MG} mG`;
  if (!hasRaw) message = receiving ? '韌體未回傳原始磁場' : '等待原始磁場資料';
  else if (level === 'limit') message = `已達量程 ±${FULL_SCALE_MG} mG`;
  else if (level === 'near') message = `接近飽和 · ≥${NEAR_LIMIT_MG} mG`;
  setText(fieldStatus, message);
}

function renderBoardInfo(now) {
  const snap = pad.snapshot;
  const where = pad.port ? snap.calibrationOn : null;
  computeLocation.hidden = !where;
  liftReading.hidden = !where;
  if (where) {
    const board = snap.boardCalibration;
    const text = where === 'board'
      ? `定位運算：STM32${board ? `（${board.size}×${board.size}，${SOURCE_TEXT[board.source] ?? board.source}）` : ''}`
      : where === 'syncing' ? '定位運算：電腦（正在上傳校正檔到板子…）'
      : board ? '定位運算：電腦（板子未接受此校正檔）'
      : snap.firmwareMode === 'raw' ? '定位運算：電腦（原始磁場韌體）' : '定位運算：電腦（韌體不支援上傳校正）';
    setText(computeLocation, text);
    computeLocation.dataset.tone = where === 'board' ? '' : 'warn';
    const lift = pad.receiving(now) ? snap.lift : null;
    const hasLift = Number.isFinite(lift);
    setText(liftReading, hasLift ? `離板指標 ${lift.toFixed(2)} · 抬起門檻 ${snap.liftThreshold.toFixed(2)}` : '');
    liftReading.dataset.tone = hasLift && snap.lifted ? 'warn' : '';
  }
  const hover = where && snap.profileHoverModel ? pad.hover(now) : null;
  hoverReading.hidden = !(where && snap.profileHoverModel);
  setText(hoverReading, hover ? `懸空 X ${hover.x.toFixed(1)} · Y ${hover.y.toFixed(1)} · 高 ${hover.height.toFixed(1)} mm`
    : pad.lifted(now) ? '懸空位置無法估計' : '');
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

  renderFieldMonitor(now);
  const lifted = Boolean(lobby && pad.snapshot.lifted);
  renderTrail(now, position, lifted);

  marker.hidden = !tracking;
  marker.dataset.lifted = String(lifted);
  if (lobby) renderBoardInfo(now);
  if (position) {
    marker.style.left = `${plotCoordinate(position.x)}%`;
    marker.style.top = `${plotCoordinate(-position.y)}%`;
  }

  if (lobby) {
    renderProfiles();
    updateCaptureAvailability();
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
