import {PadMotion} from './pad-motion.js';

const INPUT_TIMEOUT = 350;
const DWELL_TIME = 1100;
export const PAD_SELECT = 'magpad-select';

export async function hostRequest(path, body) {
  const options = body === undefined ? {} : {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(body),
  };
  const response = await fetch(`/api/${path}`, {cache: 'no-store', ...options});
  if (!response.ok) {
    const error = response.headers.get('content-type')?.includes('application/json') ? await response.json() : {};
    throw new Error(typeof error.detail === 'string' ? error.detail : `主機請求失敗 (${response.status})`);
  }
  return response.json();
}

export async function findHostLobby() {
  let initial;
  try {
    initial = await hostRequest('controller');
  } catch (error) {
    // Static game servers do not expose the host API.
    if (error instanceof TypeError || error.message.endsWith('(404)')) return null;
    throw error;
  }
  return initial?.version === 1 ? new HostLobby(initial) : null;
}

class HostLobby {
  constructor(initial) {
    this.players = (initial.players ?? [initial]).map(snapshot => new HostPad(snapshot));
    this.connectStream();
  }

  get mouse() { return this.players.find(pad => pad.transport === 'mouse'); }

  update(snapshot) {
    const players = snapshot.players ?? [snapshot];
    players.forEach((state, index) => this.players[index]?.update(state));
  }

  connectStream() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${location.host}/api/controller/stream`);
    socket.onmessage = event => this.update(JSON.parse(event.data));
    socket.onclose = () => {
      for (const pad of this.players) {
        pad.updatedAt = -Infinity;
        pad.motion.reset();
      }
      setTimeout(() => this.connectStream(), 750);
    };
  }
}

class HostPad {
  constructor(initial) {
    this.player = initial.player ?? 'P1';
    this.motion = new PadMotion();
    // While the magnet is lifted, the host holds x and y at the spot it left. A page sets followHover to have
    // position() follow the host's estimate of where the magnet is in the air, when the profile gives one.
    this.followHover = false;
    this.air = null;
    this.update(initial);
  }

  update(snapshot) {
    const tracked = snapshot.fresh && snapshot.tracking;
    const changedProfile = snapshot.firmwareMode === 'raw' &&
      (snapshot.profileId !== this.snapshot?.profileId || snapshot.profileFlipped !== this.snapshot?.profileFlipped);
    if (!tracked || snapshot.port !== this.port || changedProfile) this.motion.reset();
    this.snapshot = snapshot;
    this.updatedAt = performance.now();
    // Keep the last estimate through a reading the host could not solve, so the position does not snap back.
    this.air = tracked && snapshot.lifted ? snapshot.hover ?? this.air : null;
    const spot = this.followHover && this.air ? this.air : snapshot;
    if (tracked) this.motion.update(spot.x, spot.y, this.updatedAt);
  }

  get port() { return this.snapshot?.port ?? null; }
  get transport() { return this.snapshot.transport ?? (this.port ? 'usb' : null); }
  get label() { return this.snapshot.label ?? this.port; }
  position(now) { return this.motion.position(now); }
  controlPosition(now) { return this.motion.controlPosition(now); }
  get state() { return this.snapshot.state; }
  get seenToken() { return this.snapshot.hasFrame ? 0 : null; }
  get token() { return this.snapshot.calibrating ? 1 : null; }
  get lastFrame() { return this.snapshot.calibrating ? -Infinity : this.updatedAt; }

  receiving(now) { return this.snapshot.fresh && now - this.updatedAt < INPUT_TIMEOUT; }
  tracking(now) { return this.receiving(now) && this.snapshot.tracking; }
  lifted(now) { return this.tracking(now) && Boolean(this.snapshot.lifted); }
  // {x, y, height} in mm for a lifted magnet, or null when it is on the pad or the host cannot tell.
  hover(now) { return this.lifted(now) ? this.snapshot.hover ?? null : null; }

  get status() {
    const now = performance.now();
    if (this.transport === 'mouse') return 'Mouse and arrow keys are ready.';
    if (!this.port) return this.snapshot.error || 'MagPad is disconnected.';
    if (!this.snapshot.hasFrame) return 'Waiting for live firmware frames.';
    if (!this.receiving(now)) return 'Waiting for fresh positions from the board.';
    if (this.snapshot.calibrating) return 'Measuring background. Keep the magnet away.';
    return ['Measure background in the arcade.', 'Measuring background.', 'Place the magnet on the pad.',
      'Magnet tracking.', 'Sensor error. Check the board.', 'Magnet lifted. Put it back on the pad.'][this.state];
  }

  measure() { return hostRequest(`players/${this.player}/measure`, {}); }
}

function screenPosition(value, span) {
  const inset = 15;
  return Math.max(inset, Math.min(span - inset, (value + 30) * span / 60));
}

const hoverOwners = new WeakMap();

function installPadMenu(pad, menuOpen, onPointer, allowMouse) {
  const pointer = document.createElement('div');
  pointer.className = 'pad-pointer';
  pointer.dataset.player = pad.player;
  pointer.hidden = true;
  pointer.setAttribute('aria-hidden', 'true');
  const player = document.createElement('span');
  player.className = 'pad-player';
  player.textContent = pad.player;
  pointer.append(player);
  document.body.append(pointer);

  let startPosition = null;
  let moved = false;
  let target = null;
  let started = 0;
  let mouseAt = -Infinity;
  window.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') mouseAt = performance.now();
  });

  function selectTarget(next, now) {
    if (target === next) return;
    if (target) {
      const owners = hoverOwners.get(target);
      owners.delete(pointer);
      if (!owners.size) target.removeAttribute('data-pad-hover');
    }
    target = next;
    if (target) {
      if (!hoverOwners.has(target)) hoverOwners.set(target, new Set());
      hoverOwners.get(target).add(pointer);
      target.setAttribute('data-pad-hover', '');
    }
    started = now;
  }

  function update(now) {
    requestAnimationFrame(update);
    if (!menuOpen() || !pad.tracking(now)) {
      startPosition = null;
      moved = false;
      pointer.hidden = true;
      onPointer?.(null);
      selectTarget(null, now);
      return;
    }

    const position = pad.position(now);
    startPosition ??= position;
    moved ||= Math.hypot(position.x - startPosition.x, position.y - startPosition.y) >= 2;
    const {x: magnetX, y: magnetY} = pad.controlPosition(now);
    const x = screenPosition(magnetX, innerWidth);
    const y = screenPosition(-magnetY, innerHeight);
    const scrolling = onPointer?.(moved ? {x, y} : null);
    const mouseActive = !allowMouse() && now - mouseAt < 650;
    const hit = moved && !scrolling && !mouseActive && !pad.lifted(now) ? document.elementFromPoint(x, y)?.closest('[data-pad-menu]') ?? null : null;
    const owner = hit?.dataset.padPlayer;
    pointer.hidden = false;
    pointer.style.translate = `${x}px ${y}px`;
    pointer.classList.toggle('pad-pointer-right', x > innerWidth - 65);
    selectTarget(hit && (!owner || owner === pad.player) && !hit.matches(':disabled') ? hit : null, now);
    const progress = target ? Math.min(1, (now - started) / DWELL_TIME) : 0;
    pointer.style.setProperty('--dwell', `${progress * 360}deg`);
    if (progress === 1) {
      const action = target;
      selectTarget(null, now);
      startPosition = position;
      moved = false;
      if (action.dataset.padPlayer || action.hasAttribute('data-pad-select')) {
        action.dispatchEvent(new CustomEvent(PAD_SELECT, {detail: pad.player}));
      } else {
        action.click();
      }
    }
  }
  requestAnimationFrame(update);
}

export function installLobbyMenu(lobby, menuOpen = () => true, onPointer = null) {
  for (const pad of lobby.players) {
    installPadMenu(pad, menuOpen, position => onPointer?.(pad.player, position), () => Boolean(lobby.mouse));
  }

  const pointer = document.createElement('div');
  pointer.className = 'mouse-pointer';
  pointer.hidden = true;
  pointer.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.className = 'pad-player';
  pointer.append(label);
  document.body.append(pointer);

  let position;
  window.addEventListener('pointermove', event => {
    if (event.pointerType === 'mouse') position = {x: event.clientX, y: event.clientY};
  });
  const clearPosition = () => { position = null; };
  document.documentElement.addEventListener('pointerleave', clearPosition);
  window.addEventListener('blur', clearPosition);
  function update() {
    requestAnimationFrame(update);
    const mouse = lobby.mouse;
    pointer.hidden = !mouse || !position || !menuOpen();
    if (pointer.hidden) return;
    const {x, y} = position;
    if (pointer.dataset.player !== mouse.player) {
      pointer.dataset.player = mouse.player;
      label.textContent = mouse.player;
    }
    pointer.style.translate = `${x}px ${Math.max(10, Math.min(innerHeight - 10, y))}px`;
    pointer.classList.toggle('pad-pointer-right', x > innerWidth - 50);
  }
  requestAnimationFrame(update);
}
