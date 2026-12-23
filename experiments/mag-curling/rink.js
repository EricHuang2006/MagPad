import {CPU_DRAW, PHYSICS, PLAYERS, RULES, SHEET, STONE, SWEEP, clamp} from './config.js';

const releaseZ = SHEET.launch.hogLine + 0.04;
const drawSpeed = Math.sqrt(2 * PHYSICS.baseDecel * (SHEET.house.z - releaseZ));
let nextStoneUid = 1;

export function createSweepTracker() {
  return {
    lastX: null,
    lastZ: null,
    power: 0,
    steerBias: 0,
    oscillation: 0,
  };
}

export function updateSweepTracker(tracker, x, z, dt, referenceX = 0) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || dt <= 0) {
    tracker.power = Math.max(0, tracker.power - SWEEP.decayRate * Math.max(0, dt) * tracker.power);
    return tracker;
  }

  if (tracker.lastX === null || tracker.lastZ === null) {
    tracker.lastX = x;
    tracker.lastZ = z;
    return tracker;
  }

  const dx = x - tracker.lastX;
  const dz = z - tracker.lastZ;
  tracker.lastX = x;
  tracker.lastZ = z;

  const speed = Math.hypot(dx, dz) / dt;
  const rawPower = clamp((speed - SWEEP.deadzoneSpeed) / (SWEEP.fullMotionSpeed - SWEEP.deadzoneSpeed), 0, 1);
  const rate = rawPower > tracker.power ? SWEEP.riseRate : SWEEP.decayRate;
  const alpha = 1 - Math.exp(-rate * dt);
  tracker.power = clamp(tracker.power + (rawPower - tracker.power) * alpha, 0, 1);

  const diff = x - referenceX;
  const rawBias = Math.abs(diff) <= SWEEP.steerDeadzone
    ? 0
    : clamp((diff - Math.sign(diff) * SWEEP.steerDeadzone) / SWEEP.steerSpan, -1, 1);
  const steerAlpha = 1 - Math.exp(-SWEEP.steerSmoothRate * dt);
  tracker.steerBias += (rawBias - tracker.steerBias) * steerAlpha;
  tracker.oscillation += dt * (4 + tracker.power * SWEEP.oscillationSpeed);
  return tracker;
}

export function padToLaunchTarget(padX, padY) {
  const nx = (padX + SHEET.padRange) / (2 * SHEET.padRange);
  const nz = (padY + SHEET.padRange) / (2 * SHEET.padRange);
  return {
    x: clamp(SHEET.launch.minX + nx * (SHEET.launch.maxX - SHEET.launch.minX), SHEET.launch.minX, SHEET.launch.maxX),
    z: clamp(SHEET.launch.minZ + nz * (SHEET.launch.maxReachZ - SHEET.launch.minZ), SHEET.launch.minZ, SHEET.launch.maxReachZ),
  };
}

export function padToSweepCoords(padX, padY) {
  const nx = (padX + SHEET.padRange) / (2 * SHEET.padRange);
  const nz = (padY + SHEET.padRange) / (2 * SHEET.padRange);
  return {
    x: -SHEET.halfWidth + nx * SHEET.width,
    z: SHEET.launch.minZ + nz * (SHEET.launch.maxReachZ - SHEET.launch.minZ),
  };
}

export function isOutOfBounds(stone) {
  const margin = STONE.radius * 0.45;
  return (
    stone.z > SHEET.backLine + STONE.radius ||
    stone.z < 0.2 ||
    Math.abs(stone.x) > SHEET.halfWidth - margin
  );
}

export function computeEndScoring(stones) {
  const inHouse = [];
  for (const stone of stones) {
    if (!stone.active) continue;
    const dist = Math.hypot(stone.x - SHEET.house.x, stone.z - SHEET.house.z);
    if (dist <= SHEET.house.outerRadius + STONE.radius) {
      inHouse.push({stone, dist});
    }
  }
  inHouse.sort((a, b) => a.dist - b.dist);
  if (!inHouse.length) {
    return {winner: null, points: 0, scoringStoneIds: [], closestByOwner: {}};
  }

  const closestByOwner = {};
  for (const entry of inHouse) {
    if (!(entry.stone.owner in closestByOwner)) {
      closestByOwner[entry.stone.owner] = entry.dist;
    }
  }

  const leader = inHouse[0].stone.owner;
  let nearestOpponentDist = Infinity;
  for (const entry of inHouse) {
    if (entry.stone.owner !== leader) {
      nearestOpponentDist = entry.dist;
      break;
    }
  }

  if (Math.abs(inHouse[0].dist - nearestOpponentDist) < 0.001) {
    return {winner: null, points: 0, scoringStoneIds: [], closestByOwner};
  }

  const scoringStoneIds = [];
  for (const entry of inHouse) {
    if (entry.stone.owner === leader && entry.dist < nearestOpponentDist) {
      scoringStoneIds.push(entry.stone.uid);
    } else if (entry.stone.owner !== leader) {
      break;
    }
  }

  return {
    winner: leader,
    points: scoringStoneIds.length,
    scoringStoneIds,
    closestByOwner,
  };
}

function makeParticipant(id) {
  const meta = PLAYERS[id] ?? PLAYERS.P1;
  return {
    id,
    label: meta.label,
    color: meta.color,
    rim: meta.rim,
    glow: meta.glow,
    isCpu: id === 'CPU',
    score: 0,
    endsWon: 0,
    takeouts: 0,
    bestButton: Infinity,
  };
}

function buildEndQueue(order, stonesEach) {
  const queue = [];
  for (let round = 0; round < stonesEach; round++) {
    for (const id of order) queue.push(id);
  }
  return queue;
}

function createStone(owner) {
  return {
    uid: nextStoneUid++,
    owner,
    x: SHEET.launch.restX,
    z: SHEET.launch.restZ,
    vx: 0,
    vz: 0,
    spin: 0,
    spinAngle: 0,
    active: true,
    inPlay: false,
    lastHitBy: null,
  };
}

function setupEnd(match, order, stonesEach) {
  match.stones = [];
  match.polishMarks = [];
  match.turnOrder = [...order];
  match.turnQueue = buildEndQueue(order, stonesEach);
  match.turnIndex = 0;
  match.activeStone = createStone(match.turnQueue[0]);
  match.phase = 'dock';
  match.sweepPower = 0;
  match.steerBias = 0;
  match.sweepOscillation = 0;
  match.sweepGrace = 0;
  match.slideTimer = 0;
  match.endSummaryTimer = 0;
  match.lastEndResult = null;
  match.aimHistory = [];
  match.aimAngle = 0;
  match.cpuPlan = null;
  match.cpuTimer = 0;
  match.lastSweepEmit = -Infinity;
}

export function createMatch(playerIds = ['P1']) {
  const cleanIds = playerIds.length ? playerIds.slice(0, 3) : ['P1'];
  const isCpuMatch = cleanIds.length === 1;
  const participantIds = isCpuMatch ? [cleanIds[0], 'CPU'] : cleanIds;
  const players = participantIds.map(makeParticipant);
  const stonesPerPlayer = participantIds.length === 3 ? RULES.stones3P : RULES.stones1P;

  const match = {
    players,
    isCpuMatch,
    stonesPerPlayer,
    totalEnds: RULES.ends,
    end: 1,
    suddenDeath: false,
    time: 0,
    phase: 'dock',
    stones: [],
    polishMarks: [],
    turnOrder: [...participantIds],
    turnQueue: [],
    turnIndex: 0,
    activeStone: null,
    sweepPower: 0,
    steerBias: 0,
    sweepOscillation: 0,
    sweepGrace: 0,
    slideTimer: 0,
    endSummaryTimer: 0,
    lastEndResult: null,
    endHistory: [],
    winnerIds: [],
    aimHistory: [],
    aimAngle: 0,
    cpuPlan: null,
    cpuTimer: 0,
    lastSweepEmit: -Infinity,
    events: [],
  };

  setupEnd(match, participantIds, stonesPerPlayer);
  return match;
}

export function currentTurnOwner(match) {
  if (match.turnIndex >= match.turnQueue.length) return null;
  return match.turnQueue[match.turnIndex];
}

export function remainingStonesByPlayer(match) {
  const counts = {};
  for (const player of match.players) counts[player.id] = 0;
  const firstUnthrown = match.turnIndex + (match.phase === 'sliding' ? 1 : 0);
  for (let i = firstUnthrown; i < match.turnQueue.length; i++) {
    const id = match.turnQueue[i];
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

function getParticipant(match, id) {
  return match.players.find(p => p.id === id);
}

function releaseStone(match, stone, speed, angle) {
  const clampedSpeed = clamp(speed, PHYSICS.minSpeed, PHYSICS.maxSpeed);
  const clampedAngle = clamp(angle, -PHYSICS.maxAngle, PHYSICS.maxAngle);
  stone.x = clamp(stone.x, SHEET.launch.minX, SHEET.launch.maxX);
  stone.z = releaseZ;
  stone.vx = Math.sin(clampedAngle) * clampedSpeed;
  stone.vz = Math.cos(clampedAngle) * clampedSpeed;
  stone.spin = Math.sin(clampedAngle) * 2.0 + (clampedAngle >= 0 ? 1.0 : -1.0);
  stone.inPlay = true;
  stone.lastHitBy = null;
  match.stones.push(stone);
  match.phase = 'sliding';
  match.sweepGrace = PHYSICS.sweepGrace;
  match.slideTimer = 0;
  match.sweepPower = 0;
  match.steerBias = 0;
  match.aimHistory = [];
  match.aimAngle = 0;
  match.events.push({
    type: 'release',
    owner: stone.owner,
    x: stone.x,
    z: stone.z,
    speed: clampedSpeed,
  });
}

function chooseCpuShot(match, cpuId) {
  const scoring = computeEndScoring(match.stones);
  const opponentStones = match.stones
    .filter(s => s.active && s.owner !== cpuId)
    .map(s => ({stone: s, dist: Math.hypot(s.x - SHEET.house.x, s.z - SHEET.house.z)}))
    .sort((a, b) => a.dist - b.dist);

  const threat = opponentStones[0];
  const wantsTakeout = Boolean(
    threat &&
    threat.dist <= 1.55 &&
    (scoring.winner !== cpuId || Math.random() < 0.55)
  );

  let targetX = SHEET.house.x + (Math.random() - 0.5) * 0.34;
  let targetZ = SHEET.house.z + (Math.random() - 0.5) * 0.45;

  if (wantsTakeout) {
    targetX = threat.stone.x + (Math.random() - 0.5) * 0.12;
    targetZ = threat.stone.z;
  } else {
    const blocker = match.stones.find(
      s => s.active && s.z > SHEET.launch.hogLine + 0.8 && s.z < SHEET.house.z - 0.4 && Math.abs(s.x - SHEET.house.x) < 0.55
    );
    if (blocker) {
      targetX = SHEET.house.x + (blocker.x >= SHEET.house.x ? -0.68 : 0.68);
    }
  }

  const startX = clamp(SHEET.launch.restX + (targetX - SHEET.house.x) * 0.42, SHEET.launch.minX + 0.35, SHEET.launch.maxX - 0.35);
  const dx = targetX - startX;
  const dz = Math.max(2.0, targetZ - releaseZ);
  const angle = clamp(Math.atan2(dx, dz), -PHYSICS.maxAngle, PHYSICS.maxAngle);
  const coastSpeed = Math.sqrt(2 * PHYSICS.baseDecel * Math.hypot(dx, dz));
  // Leave room for sweeping on draw shots. Takeouts need speed at impact.
  const desiredSpeed = wantsTakeout ? Math.hypot(coastSpeed, 3.8 + Math.random() * 0.8) :
    coastSpeed - CPU_DRAW.speedReserve + (Math.random() - 0.5) * CPU_DRAW.speedJitter;

  return {
    startX,
    targetX,
    targetZ,
    angle,
    speed: clamp(desiredSpeed, PHYSICS.minSpeed, PHYSICS.maxSpeed),
    wantsTakeout,
  };
}

function median(values) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2;
}

function estimateLaunchAim(history, now) {
  // Take the median slope of forward-moving sample pairs, leaving out the short tail at release.
  const stable = history.filter(sample => now - sample.t >= PHYSICS.aimIgnoreTail);
  const slopes = [];
  for (let i = 0; i < stable.length - 1; i++) {
    for (let j = i + 1; j < stable.length; j++) {
      const dz = stable[j].z - stable[i].z;
      if (dz >= PHYSICS.aimMinForward) slopes.push((stable[j].x - stable[i].x) / dz);
    }
  }
  const heading = slopes.length >= 3 ? Math.atan(median(slopes)) : 0;
  const angle = Math.abs(heading) <= PHYSICS.aimDeadzone ? 0 : clamp(heading, -PHYSICS.maxAngle, PHYSICS.maxAngle);
  const slope = Math.tan(angle);
  const originSamples = stable.length ? stable.slice(Math.floor(stable.length / 2)) : [history[0]];
  const x = median(originSamples.map(sample => sample.x + slope * (releaseZ - sample.z)));
  return {angle, x};
}

function handleHumanLaunch(match, input, dt) {
  const stone = match.activeStone;
  if (!stone) return;

  if (input?.keyboardLaunch) {
    const kl = input.keyboardLaunch;
    if (match.phase === 'dock') {
      match.phase = 'aiming';
      match.events.push({type: 'grip', owner: stone.owner, x: stone.x, z: stone.z});
    }
    match.aimAngle = 0;
    if (typeof kl.x === 'number') {
      stone.x = clamp(kl.x, SHEET.launch.minX, SHEET.launch.maxX);
    }
    if (typeof kl.z === 'number') {
      stone.z = clamp(kl.z, SHEET.launch.minZ, SHEET.launch.hogLine - 0.08);
    }
    if (kl.fire) {
      releaseStone(match, stone, kl.speed ?? drawSpeed, kl.angle ?? 0);
    }
    return;
  }

  const target = input?.target;
  if (!target || !Number.isFinite(target.x) || !Number.isFinite(target.z)) return;

  const clampedX = clamp(target.x, SHEET.launch.minX, SHEET.launch.maxX);

  if (match.phase === 'dock') {
    if (target.z <= SHEET.launch.dockZ && target.z >= SHEET.launch.minZ) {
      match.phase = 'aiming';
      stone.x = clampedX;
      stone.z = clamp(target.z, SHEET.launch.minZ, SHEET.launch.hogLine - 0.08);
      match.aimHistory = [{x: stone.x, z: stone.z, t: match.time}];
      match.aimAngle = 0;
      match.events.push({type: 'grip', owner: stone.owner, x: stone.x, z: stone.z});
    }
    return;
  }

  if (match.phase === 'aiming') {
    const rawZ = clamp(target.z, SHEET.launch.minZ, SHEET.launch.maxReachZ);
    const prevSample = match.aimHistory[match.aimHistory.length - 1];
    match.aimHistory.push({x: clampedX, z: rawZ, t: match.time});
    const cutoff = match.time - PHYSICS.aimWindow;
    while (match.aimHistory.length > 2 && match.aimHistory[0].t < cutoff) {
      match.aimHistory.shift();
    }

    const aim = estimateLaunchAim(match.aimHistory, match.time);
    match.aimAngle = aim.angle;

    const speedCutoff = match.time - PHYSICS.historyWindow;
    const earliest = match.aimHistory.find(sample => sample.t >= speedCutoff && sample.t < match.time);
    const oldest = earliest ?? prevSample ?? match.aimHistory[0];
    const span = Math.max(dt, match.time - oldest.t);
    const vzWindow = (rawZ - oldest.z) / span;
    const instantVz = prevSample && dt > 0 ? (rawZ - prevSample.z) / dt : 0;
    const forwardVz = Math.max(vzWindow, instantVz * 0.72);

    if (rawZ >= SHEET.launch.hogLine) {
      if (forwardVz >= PHYSICS.minTriggerVz) {
        const speed = clamp(forwardVz * PHYSICS.launchGain + PHYSICS.launchBase, PHYSICS.minSpeed, PHYSICS.maxSpeed);
        stone.x = aim.x;
        releaseStone(match, stone, speed, aim.angle);
        return;
      }
      stone.x = clampedX;
      stone.z = SHEET.launch.hogLine - 0.08;
      return;
    }

    stone.x = clampedX;
    stone.z = rawZ;
  }
}

function handleCpuLaunch(match, dt) {
  const stone = match.activeStone;
  if (!stone) return;
  const owner = stone.owner;

  if (match.phase === 'dock') {
    match.cpuPlan = chooseCpuShot(match, owner);
    match.cpuTimer = 0;
    match.phase = 'aiming';
    match.events.push({type: 'grip', owner, x: stone.x, z: stone.z});
  }

  if (match.phase === 'aiming') {
    match.cpuTimer += dt;
    const t = clamp(match.cpuTimer / RULES.cpuAimDuration, 0, 1);
    const plan = match.cpuPlan;
    if (t < 0.72) {
      const pull = t / 0.72;
      stone.z = SHEET.launch.restZ - Math.sin(pull * Math.PI * 0.5) * 0.55;
      stone.x = SHEET.launch.restX + (plan.startX - SHEET.launch.restX) * pull;
    } else {
      const push = (t - 0.72) / 0.28;
      stone.z = (SHEET.launch.restZ - 0.55) + push * (SHEET.launch.hogLine - (SHEET.launch.restZ - 0.55));
      stone.x = plan.startX;
    }

    if (t >= 1) {
      releaseStone(match, stone, plan.speed, plan.angle);
    }
  }
}

function resolveCollisions(match) {
  const stones = match.stones;
  const minDist = STONE.radius * 2;

  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < stones.length; i++) {
      const a = stones[i];
      if (!a.active) continue;
      for (let j = i + 1; j < stones.length; j++) {
        const b = stones[j];
        if (!b.active) continue;

        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        if (dist >= minDist) continue;

        const nx = dist > 1e-4 ? dx / dist : 0;
        const nz = dist > 1e-4 ? dz / dist : 1;
        const overlap = minDist - dist;
        a.x -= nx * overlap * 0.5;
        a.z -= nz * overlap * 0.5;
        b.x += nx * overlap * 0.5;
        b.z += nz * overlap * 0.5;

        const rvx = b.vx - a.vx;
        const rvz = b.vz - a.vz;
        const velAlongNormal = rvx * nx + rvz * nz;
        if (velAlongNormal > 0) continue;

        const preSpeedA = Math.hypot(a.vx, a.vz);
        const preSpeedB = Math.hypot(b.vx, b.vz);
        const jImpulse = -(1 + STONE.restitution) * velAlongNormal * 0.5;
        a.vx -= jImpulse * nx;
        a.vz -= jImpulse * nz;
        b.vx += jImpulse * nx;
        b.vz += jImpulse * nz;

        if (pass === 0 && -velAlongNormal > 0.25) {
          if (a.owner !== b.owner) {
            if (preSpeedA >= preSpeedB) b.lastHitBy = a.owner;
            if (preSpeedB >= preSpeedA) a.lastHitBy = b.owner;
          }
          match.events.push({
            type: 'clack',
            strength: -velAlongNormal,
            x: (a.x + b.x) * 0.5,
            z: (a.z + b.z) * 0.5,
          });
        }
      }
    }
  }
}

function advanceTurnOrEnd(match) {
  for (const stone of match.stones) {
    if (!stone.active) continue;
    const dist = Math.hypot(stone.x - SHEET.house.x, stone.z - SHEET.house.z);
    const p = getParticipant(match, stone.owner);
    if (p && dist < p.bestButton) p.bestButton = dist;
    if (stone === match.activeStone && dist <= SHEET.house.buttonRadius) {
      match.events.push({type: 'button-hit', owner: stone.owner, x: stone.x, z: stone.z});
    }
  }

  match.turnIndex++;
  if (match.turnIndex < match.turnQueue.length) {
    match.activeStone = createStone(match.turnQueue[match.turnIndex]);
    match.phase = 'dock';
    match.sweepPower = 0;
    match.steerBias = 0;
    match.cpuPlan = null;
    match.cpuTimer = 0;
    return;
  }

  const result = computeEndScoring(match.stones);
  match.lastEndResult = result;
  if (result.winner && result.points > 0) {
    const winner = getParticipant(match, result.winner);
    if (winner) {
      winner.score += result.points;
      winner.endsWon += 1;
    }
  }
  match.endHistory.push({
    end: match.end,
    suddenDeath: match.suddenDeath,
    winner: result.winner,
    points: result.points,
  });
  match.activeStone = null;
  match.sweepPower = 0;
  match.steerBias = 0;
  match.phase = 'end-summary';
  match.endSummaryTimer = 0;
  match.events.push({
    type: 'end-score',
    winner: result.winner,
    points: result.points,
  });
}

export function advanceEnd(match) {
  if (match.phase !== 'end-summary') return;

  const sorted = [...match.players].sort((a, b) => b.score - a.score);
  const topScore = sorted[0].score;
  const leaders = sorted.filter(p => p.score === topScore);

  const pastRegulation = match.end >= match.totalEnds;
  if (pastRegulation && leaders.length === 1) {
    match.phase = 'finished';
    match.winnerIds = [leaders[0].id];
    match.events.push({type: 'match-end', winners: match.winnerIds});
    return;
  }

  if (pastRegulation && leaders.length > 1) {
    match.end += 1;
    match.suddenDeath = true;
    const order = leaders.map(p => p.id);
    setupEnd(match, order, 1);
    return;
  }

  match.end += 1;
  let nextOrder = [...match.turnOrder];
  if (match.players.length === 2) {
    const prevWinner = match.lastEndResult?.winner;
    if (prevWinner) {
      const other = match.players.find(p => p.id !== prevWinner)?.id;
      if (other) nextOrder = [prevWinner, other];
    }
  } else {
    nextOrder.push(nextOrder.shift());
  }
  setupEnd(match, nextOrder, match.stonesPerPlayer);
}

export function stepMatch(match, input = {}, dt = PHYSICS.step) {
  match.time += dt;

  if (match.phase === 'finished') return match;

  if (match.phase === 'end-summary') {
    match.endSummaryTimer += dt;
    if (match.endSummaryTimer >= RULES.endSummaryHold) {
      advanceEnd(match);
    }
    return match;
  }

  const owner = currentTurnOwner(match);
  const ownerPlayer = owner ? getParticipant(match, owner) : null;

  if (match.phase === 'dock' || match.phase === 'aiming') {
    if (ownerPlayer?.isCpu) {
      handleCpuLaunch(match, dt);
    } else {
      handleHumanLaunch(match, input, dt);
    }
    return match;
  }

  if (match.phase === 'sliding') {
    match.slideTimer += dt;
    if (match.sweepGrace > 0) match.sweepGrace = Math.max(0, match.sweepGrace - dt);

    const active = match.activeStone;
    let activeSweepPower = 0;
    let activeSteerBias = 0;

    if (active && active.active && match.sweepGrace <= 0) {
      const activeSpeed = Math.hypot(active.vx, active.vz);
      if (activeSpeed > STONE.stopSpeed) {
        if (ownerPlayer?.isCpu) {
          const plan = match.cpuPlan;
          if (plan && !plan.wantsTakeout && active.vz > STONE.settleThreshold &&
              plan.targetZ - active.z > CPU_DRAW.stopSweepingDistance) {
            const stopFactor = activeSpeed / (2 * PHYSICS.baseDecel);
            const shortfall = plan.targetZ - (active.z + active.vz * stopFactor);
            const lineError = plan.targetX - (active.x + active.vx * stopFactor);
            activeSweepPower = clamp((shortfall - CPU_DRAW.sweepTolerance) / CPU_DRAW.sweepRange, 0, CPU_DRAW.maxSweepPower);
            activeSteerBias = clamp(lineError / 0.9, -0.55, 0.55);
          }
        } else {
          activeSweepPower = clamp(input?.sweepPower ?? 0, 0, 1);
          activeSteerBias = clamp(input?.steerBias ?? 0, -1, 1);
        }
      }
    }

    match.sweepPower = activeSweepPower;
    match.steerBias = activeSteerBias;
    if (activeSweepPower > 0.05) {
      match.sweepOscillation += dt * (4 + activeSweepPower * SWEEP.oscillationSpeed);
    }

    if (active && active.active && activeSweepPower > 0.15 && Math.hypot(active.vx, active.vz) > 0.2) {
      const speed = Math.hypot(active.vx, active.vz);
      const ux = active.vx / speed;
      const uz = active.vz / speed;
      const mx = active.x + ux * (STONE.radius + 0.34) + activeSteerBias * 0.14;
      const mz = active.z + uz * (STONE.radius + 0.34);
      const lastMark = match.polishMarks[match.polishMarks.length - 1];
      if (!lastMark || Math.hypot(mx - lastMark.x, mz - lastMark.z) >= 0.16) {
        match.polishMarks.push({x: mx, z: mz, alpha: 0.3 + activeSweepPower * 0.5, width: 0.22 + activeSweepPower * 0.14});
        if (match.polishMarks.length > 200) match.polishMarks.shift();
      }
      if (match.time - match.lastSweepEmit >= 0.08) {
        match.lastSweepEmit = match.time;
        match.events.push({type: 'sweep', power: activeSweepPower, steer: activeSteerBias, x: mx, z: mz});
      }
    }

    for (const stone of match.stones) {
      if (!stone.active) continue;
      const speed = Math.hypot(stone.vx, stone.vz);
      if (speed <= 0) continue;

      const isSweptStone = stone === active && activeSweepPower > 0;
      const frictionScale = isSweptStone
        ? 1 - activeSweepPower * (1 - PHYSICS.sweepFrictionMin)
        : 1;
      let decel = PHYSICS.baseDecel * frictionScale;
      if (speed < STONE.settleThreshold) decel += STONE.settleBonus;

      const nextSpeed = Math.max(0, speed - decel * dt);
      const ux = stone.vx / speed;
      const uz = stone.vz / speed;
      stone.vx = ux * nextSpeed;
      stone.vz = uz * nextSpeed;

      if (isSweptStone && activeSweepPower > 0.05 && Math.abs(activeSteerBias) > 0.05) {
        const curlFactor = clamp(speed / 1.8, 0, 1);
        const lateralAccel = PHYSICS.sweepCurlAccel * activeSweepPower * activeSteerBias * curlFactor;
        // Rightward perpendicular to forward motion (+z) is (uz, -ux)
        stone.vx += uz * lateralAccel * dt;
        stone.vz += -ux * lateralAccel * dt;
      }

      stone.x += stone.vx * dt;
      stone.z += stone.vz * dt;
      stone.spinAngle += stone.spin * (speed / 3.0) * dt;
    }

    resolveCollisions(match);

    let anyMoving = false;
    for (const stone of match.stones) {
      if (!stone.active) continue;
      if (isOutOfBounds(stone)) {
        stone.active = false;
        stone.vx = 0;
        stone.vz = 0;
        const takeout = Boolean(stone.lastHitBy && stone.lastHitBy !== stone.owner);
        if (takeout) {
          const hitter = getParticipant(match, stone.lastHitBy);
          if (hitter) hitter.takeouts += 1;
        }
        match.events.push({
          type: 'out',
          owner: stone.owner,
          by: stone.lastHitBy,
          takeout,
          x: clamp(stone.x, -SHEET.halfWidth + 0.35, SHEET.halfWidth - 0.35),
          z: clamp(stone.z, 0.4, SHEET.backLine),
        });
        continue;
      }
      if (Math.hypot(stone.vx, stone.vz) > STONE.stopSpeed) {
        anyMoving = true;
      }
    }

    if (!anyMoving || match.slideTimer >= STONE.maxSlideTime) {
      for (const stone of match.stones) {
        stone.vx = 0;
        stone.vz = 0;
      }
      advanceTurnOrEnd(match);
    }
  }

  return match;
}
