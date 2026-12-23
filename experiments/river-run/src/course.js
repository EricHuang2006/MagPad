// World units are metres. Travel increases downstream, while the camera looks along -Z.
export const finish = 600;
export const reach = 8;
export const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export const center = d => 3.8 * Math.sin(d / 35) + 2.3 * Math.sin(d / 19);
export const bank = (d, side) => center(d) + side * (11.8 + 0.7 * Math.sin(d / 7 + side));
const jumpDuration = .88;
const jumpPeak = 2.15;
const jumpCooldown = .36;
const gravity = 8 * jumpPeak / jumpDuration ** 2;
const jumpSpeed = gravity * jumpDuration / 2;

// Fixed gates make timed runs comparable. Every pair leaves a boat-width route.
const layouts = [[0], [-5, 3], [4], [-2, 6], [-6], [-4, 2], [0, 6], [-6, 1]];
export const rocks = [];
// Log jams span the river just above the peak of one jump, so they take a second jump in mid-air.
export const jams = [];
export const jamHeight = 2.3;
const jamRows = [10, 19, 26];
const jamHalfDepth = 1.5;
for (let i = 0, d = 34; d < finish - 10; i++, d += 17 + (i % 4)) {
  if (jamRows.includes(i)) {
    jams.push({d});
    continue;
  }
  for (const [j, offset] of layouts[i % layouts.length].entries()) {
    rocks.push({d, x: center(d) + offset, r: 1.15 + ((i + j) % 3) * 0.13});
  }
}

export function newRun() {
  return {d: 0, lateral: 0, speed: 9, time: 0, turn: 0, height: 0, climb: 0, jumps: 0, jumpReadyAt: 0, hit: null};
}

export function startJump(run) {
  if (run.jumps === 0 ? run.time < run.jumpReadyAt : run.jumps >= 2) return false;
  run.jumps++;
  run.climb = jumpSpeed;
  return true;
}

export function advance(run, dt, lateralTarget, throttle) {
  // Exact critically damped spring for a held target. Reversing input preserves hull velocity.
  const target = clamp(lateralTarget, -reach, reach);
  const offset = run.lateral - target;
  const response = 25;
  const decay = Math.exp(-response * dt);
  const impulse = (run.turn + response * offset) * dt;
  run.lateral = target + (offset + impulse) * decay;
  run.turn = (run.turn - response * impulse) * decay;
  run.speed += (10 + 6 * clamp(throttle, -1, 1) - run.speed) * (1 - Math.exp(-3 * dt));
  run.d = Math.min(finish, run.d + run.speed * dt);
  run.time += dt;
  if (run.jumps) {
    run.height += run.climb * dt - gravity * dt * dt / 2;
    run.climb -= gravity * dt;
    if (run.height <= 0) {
      run.height = run.climb = run.jumps = 0;
      run.jumpReadyAt = run.time + jumpCooldown;
    }
  }
  if (run.height < jamHeight && jams.some(jam => Math.abs(run.d - jam.d) < jamHalfDepth)) {
    run.hit = 'jam';
    return 'crash';
  }
  const worldX = center(run.d) + run.lateral;
  for (const rock of rocks) {
    if (Math.abs(run.d - rock.d) > 3 || run.height >= rock.r * .68) continue;
    // Ellipse approximates the longer hull along the direction of travel.
    if (((worldX - rock.x) / (rock.r + 0.65)) ** 2 +
        ((run.d - rock.d) / (rock.r + 1.35)) ** 2 < 1) {
      run.hit = 'rock';
      return 'crash';
    }
  }
  return run.d >= finish ? 'finish' : 'running';
}
