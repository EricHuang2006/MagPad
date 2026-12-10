import * as T from '../../river-run/vendor/three/three.module.min.js';
import {canvasOf, createNoise} from './textures.js';
import {pieces} from './assets.js';

// Everything a spell looks like: fire and smoke that billow, sparks, marks left on the ground,
// spikes of ice and stone, beams, and the staging of each spell in each of its three forms.
// Bright parts are drawn brighter than white so that the glow pass makes them shine.
const TAU = Math.PI * 2;
const HUE = {
  bolt: [0.45, 0.8, 1], surge: [0.8, 0.62, 1], fireball: [1, 0.42, 0.1], cinder: [1, 0.45, 0.12], meteor: [1, 0.33, 0.12],
  firebolt: [1, 0.5, 0.14], frost: [0.5, 0.82, 1], chain: [1, 0.86, 0.45], lance: [0.7, 0.48, 1], shockwave: [0.42, 1, 0.74],
};
const FLAME = {from: [2.3, 1.05, 0.26], to: [0.85, 0.1, 0.015], alpha: 0.75};
const SMOKE = {from: [0.24, 0.19, 0.16], to: [0.1, 0.1, 0.11]};
const DUST = {from: [0.5, 0.42, 0.32], to: [0.36, 0.31, 0.25]};
const MIST = {from: [0.75, 0.9, 1], to: [0.55, 0.75, 0.95]};
const VIOLET = {from: [1.5, 0.75, 2.6], to: [0.3, 0.08, 0.75], alpha: 0.7};
const JADE = {from: [0.7, 2.2, 1.5], to: [0.08, 0.5, 0.3], alpha: 0.6};

// Four soft, ragged cloud shapes on one sheet; each puff of fire or smoke shows one of them.
function puffSheet() {
  const size = 256, half = size / 2, data = new Uint8Array(size * size * 4), noise = createNoise(977);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const cx = x % half / half, cy = y % half / half, cell = (x >= half ? 1 : 0) + (y >= half ? 2 : 0);
    const soft = Math.max(0, 1 - Math.hypot(cx * 2 - 1, cy * 2 - 1));
    const cloud = noise.fbm(cx * 3.2 + cell * 7.3, cy * 3.2 + cell * 3.1, 4);
    const alpha = Math.min(1, Math.max(0, (cloud - 0.42 + soft * 0.55) * 3.2)) * Math.min(1, soft * 3);
    data.set([255, 255, 255, alpha * 255], (y * size + x) * 4);
  }
  const texture = new T.DataTexture(data, size, size);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

// Billowing sprites. Each one drifts, turns, swells and shifts colour over its short life.
function createPuffs(scene, map, additive, capacity) {
  const position = new Float32Array(capacity * 3), look = new Float32Array(capacity * 4), tint = new Float32Array(capacity * 4);
  const velocity = new Float32Array(capacity * 3), life = new Float32Array(capacity), span = new Float32Array(capacity);
  const sizes = new Float32Array(capacity * 2), spin = new Float32Array(capacity), lift = new Float32Array(capacity), drag = new Float32Array(capacity);
  const hues = new Float32Array(capacity * 6), peak = new Float32Array(capacity);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(position, 3));
  geometry.setAttribute('look', new T.BufferAttribute(look, 4));
  geometry.setAttribute('tint', new T.BufferAttribute(tint, 4));
  const material = new T.ShaderMaterial({
    uniforms: {map: {value: map}, scale: {value: 500}, shade: {value: 1}},
    vertexShader: `attribute vec4 look; attribute vec4 tint; varying vec4 vTint; varying vec2 vTurn; uniform float scale;
      void main() { vTint = tint; vTurn = look.yz; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = min(460.0, look.x * scale / -mv.z); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D map; uniform float shade; varying vec4 vTint; varying vec2 vTurn;
      void main() { vec2 p = gl_PointCoord - 0.5; float c = cos(vTurn.x), s = sin(vTurn.x);
        p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
        if (max(abs(p.x), abs(p.y)) > 0.5) discard;
        float a = texture2D(map, (p + 0.5 + vec2(mod(vTurn.y, 2.0), floor(vTurn.y * 0.5))) * 0.5).a * vTint.a;
        gl_FragColor = ${additive ? 'vec4(vTint.rgb * a, 1.0)' : 'vec4(vTint.rgb * shade, a)'}; }`,
    blending: additive ? T.AdditiveBlending : T.NormalBlending, depthWrite: false, transparent: true,
  });
  const points = new T.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = additive ? 9 : 8;
  scene.add(points);
  let cursor = 0;
  return {
    material,
    emit(x, y, z, count, {from, to, speed = 2, rise = 0, spread = 0.5, size = [1, 3], life: seconds = 1, alpha = 1, buoyancy = 0, slow = 1.5, drift = null}) {
      for (let n = 0; n < count; n++) {
        const i = cursor;
        cursor = (cursor + 1) % capacity;
        const turn = Math.random() * TAU, up = Math.random() * 2 - 1, flat = Math.sqrt(1 - up * up), pace = speed * (0.3 + 0.7 * Math.random());
        position.set([x + (Math.random() - 0.5) * spread, y + (Math.random() - 0.5) * spread * 0.5, z + (Math.random() - 0.5) * spread], i * 3);
        velocity.set([Math.cos(turn) * flat * pace + (drift?.x ?? 0), Math.abs(up) * pace * 0.6 + rise + (drift?.y ?? 0), Math.sin(turn) * flat * pace + (drift?.z ?? 0)], i * 3);
        life[i] = span[i] = seconds * (0.65 + 0.35 * Math.random());
        sizes.set([size[0] * (0.7 + 0.3 * Math.random()), size[1] * (0.7 + 0.3 * Math.random())], i * 2);
        look[i * 4 + 1] = Math.random() * TAU;
        look[i * 4 + 2] = Math.floor(Math.random() * 4);
        spin[i] = (Math.random() - 0.5) * 1.6;
        lift[i] = buoyancy;
        drag[i] = slow;
        peak[i] = alpha;
        hues.set([...from, ...to], i * 6);
      }
    },
    update(dt) {
      for (let i = 0; i < capacity; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        if (life[i] <= 0) {
          look[i * 4] = tint[i * 4 + 3] = 0;
          continue;
        }
        const age = 1 - life[i] / span[i], settle = Math.exp(-drag[i] * dt);
        velocity[i * 3] *= settle;
        velocity[i * 3 + 1] = velocity[i * 3 + 1] * settle + lift[i] * dt;
        velocity[i * 3 + 2] *= settle;
        for (let axis = 0; axis < 3; axis++) position[i * 3 + axis] += velocity[i * 3 + axis] * dt;
        look[i * 4] = sizes[i * 2] + (sizes[i * 2 + 1] - sizes[i * 2]) * (1 - (1 - age) ** 2);
        look[i * 4 + 1] += spin[i] * dt;
        for (let c = 0; c < 3; c++) tint[i * 4 + c] = hues[i * 6 + c] + (hues[i * 6 + 3 + c] - hues[i * 6 + c]) * Math.min(1, age * 1.6);
        tint[i * 4 + 3] = peak[i] * Math.min(1, age * 9) * (1 - age) ** 1.3;
      }
      for (const name of ['position', 'look', 'tint']) geometry.attributes[name].needsUpdate = true;
    },
  };
}

// Sparks and flying grit: short bright streaks that arc and fall.
function createSparks(scene, capacity = 1400) {
  const position = new Float32Array(capacity * 6), colour = new Float32Array(capacity * 6);
  const at = new Float32Array(capacity * 3), velocity = new Float32Array(capacity * 3), hue = new Float32Array(capacity * 3);
  const life = new Float32Array(capacity), span = new Float32Array(capacity), weight = new Float32Array(capacity), tail = new Float32Array(capacity);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(position, 3));
  geometry.setAttribute('color', new T.BufferAttribute(colour, 3));
  const lines = new T.LineSegments(geometry, new T.LineBasicMaterial({vertexColors: true, blending: T.AdditiveBlending, transparent: true, depthWrite: false, fog: false}));
  lines.frustumCulled = false;
  scene.add(lines);
  let cursor = 0;
  return {
    emit(x, y, z, count, {color, speed = 10, rise = 4, spread = 0.4, life: seconds = 0.6, pull = 16, streak = 0.05, flat = 0}) {
      for (let n = 0; n < count; n++) {
        const i = cursor;
        cursor = (cursor + 1) % capacity;
        const turn = Math.random() * TAU, up = Math.random() * (1 - flat), level = Math.sqrt(1 - up * up), pace = speed * (0.35 + 0.65 * Math.random());
        at.set([x + (Math.random() - 0.5) * spread, y, z + (Math.random() - 0.5) * spread], i * 3);
        velocity.set([Math.cos(turn) * level * pace, up * pace + rise, Math.sin(turn) * level * pace], i * 3);
        hue.set(color, i * 3);
        life[i] = span[i] = seconds * (0.5 + 0.5 * Math.random());
        weight[i] = pull;
        tail[i] = streak;
      }
    },
    update(dt) {
      for (let i = 0; i < capacity; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        const glow = life[i] > 0 ? Math.min(1, life[i] / span[i] * 2) * 3 : 0;
        velocity[i * 3 + 1] -= weight[i] * dt;
        for (let axis = 0; axis < 3; axis++) {
          at[i * 3 + axis] += velocity[i * 3 + axis] * dt;
          position[i * 6 + axis] = at[i * 3 + axis];
          position[i * 6 + 3 + axis] = at[i * 3 + axis] - velocity[i * 3 + axis] * tail[i];
          colour[i * 6 + axis] = hue[i * 3 + axis] * glow;
          colour[i * 6 + 3 + axis] = 0;
        }
        // Grit that lands stays where it fell.
        if (at[i * 3 + 1] < 0.05 && velocity[i * 3 + 1] < 0) life[i] = Math.min(life[i], 0.05);
      }
      geometry.attributes.position.needsUpdate = geometry.attributes.color.needsUpdate = true;
    },
  };
}

function runeSheet() {
  const canvas = canvasOf(512), c = canvas.getContext('2d');
  c.translate(256, 256);
  c.strokeStyle = c.fillStyle = '#fff';
  for (const [radius, width] of [[246, 7], [228, 2], [176, 5], [166, 2], [92, 4]]) {
    c.lineWidth = width;
    c.beginPath();
    c.arc(0, 0, radius, 0, TAU);
    c.stroke();
  }
  // Two interlocked triangles, and a ring of marks between the outer circles.
  c.lineWidth = 4;
  for (const turn of [0, Math.PI]) {
    c.beginPath();
    for (let i = 0; i <= 3; i++) c.lineTo(Math.sin(turn + i * TAU / 3) * 166, -Math.cos(turn + i * TAU / 3) * 166);
    c.stroke();
  }
  for (let i = 0; i < 24; i++) {
    c.save();
    c.rotate(i * TAU / 24);
    c.translate(0, -202);
    c.lineWidth = 3;
    c.beginPath();
    const kind = i % 4;
    if (kind === 0) { c.moveTo(-8, 10); c.lineTo(0, -12); c.lineTo(8, 10); c.moveTo(-5, 2); c.lineTo(5, 2); }
    else if (kind === 1) { c.arc(0, 0, 9, 0.4, TAU - 0.4); c.moveTo(0, -12); c.lineTo(0, 12); }
    else if (kind === 2) { c.moveTo(-8, -10); c.lineTo(8, -10); c.lineTo(-8, 10); c.lineTo(8, 10); }
    else { c.moveTo(0, -12); c.lineTo(0, 12); c.moveTo(-8, -4); c.lineTo(8, 4); c.moveTo(-8, 4); c.lineTo(8, -4); }
    c.stroke();
    c.restore();
  }
  for (let i = 0; i < 6; i++) {
    c.beginPath();
    c.arc(Math.sin(i * TAU / 6) * 129, -Math.cos(i * TAU / 6) * 129, 13, 0, TAU);
    c.lineWidth = 3;
    c.stroke();
  }
  return new T.CanvasTexture(canvas);
}

function crackSheet() {
  const canvas = canvasOf(512), c = canvas.getContext('2d');
  c.strokeStyle = '#fff';
  c.lineCap = 'round';
  let seed = 31;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const crack = (x, y, angle, length, width) => {
    while (length > 0 && width > 0.4) {
      const stride = 10 + random() * 16;
      const nx = x + Math.cos(angle) * stride, ny = y + Math.sin(angle) * stride;
      c.lineWidth = width;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(nx, ny);
      c.stroke();
      if (random() < 0.22) crack(nx, ny, angle + (random() < 0.5 ? -1 : 1) * (0.5 + random() * 0.5), length * 0.5, width * 0.6);
      [x, y] = [nx, ny];
      angle += (random() - 0.5) * 0.7;
      length -= stride;
      width *= 0.93;
    }
  };
  for (let i = 0; i < 11; i++) crack(256, 256, i * TAU / 11 + random() * 0.4, 190 + random() * 55, 7);
  return new T.CanvasTexture(canvas);
}

const MARK = {wave: 0, scorch: 1, frost: 2, rune: 3, cracks: 4, target: 5};

// Marks on the ground: rolling waves, burnt and frozen earth, circles of runes, cracks.
function createMarks(scene, grain, count = 110) {
  const rune = runeSheet(), cracks = crackSheet();
  const plane = new T.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const pool = [];
  for (let i = 0; i < count; i++) {
    const material = new T.ShaderMaterial({
      uniforms: {grain: {value: grain}, rune: {value: rune}, cracks: {value: cracks}, kind: {value: 0}, tint: {value: new T.Color()},
        age: {value: 0}, seed: {value: 0}, spin: {value: 0}, cool: {value: 1}, power: {value: 1}},
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D grain, rune, cracks; uniform int kind; uniform vec3 tint; uniform float age, seed, spin, cool, power; varying vec2 vUv;
        void main() {
          vec2 p = vUv * 2.0 - 1.0; float r = length(p);
          if (r > 1.0) discard;
          float n = texture2D(grain, p * 0.45 + seed).r, fine = texture2D(grain, p * 1.4 - seed).r;
          vec3 col = vec3(0.0); float a = 0.0, solid = 0.0;
          if (kind == 0) {
            float crest = smoothstep(cool, 0.9, r + (n - 0.5) * (0.9 - cool) * 0.75) * (1.0 - smoothstep(0.93, 1.0, r));
            a = crest * pow(1.0 - age, 1.4); col = tint * (0.9 + 1.8 * fine);
          } else if (kind == 1) {
            float burn = 1.0 - smoothstep(0.25, 1.0, r + (n - 0.5) * 0.7);
            float vein = smoothstep(0.05, 0.0, abs(fine - 0.5)) * burn;
            col = mix(vec3(0.016, 0.012, 0.01), tint * 5.0, vein * max(0.0, 1.0 - age * cool));
            a = burn * 0.85 * (1.0 - smoothstep(0.7, 1.0, age)); solid = 1.0;
          } else if (kind == 2) {
            float sheet = 1.0 - smoothstep(0.7, 1.0, r + (n - 0.5) * 0.35);
            float glint = smoothstep(0.86, 1.0, texture2D(grain, p * 3.5 + seed).r);
            col = mix(vec3(0.4, 0.66, 0.88), vec3(0.88, 0.96, 1.0), abs(fine - 0.5) * 2.0) + glint * 1.6;
            a = sheet * 0.62 * min(1.0, age * 10.0) * (1.0 - smoothstep(0.75, 1.0, age)); solid = 1.0;
          } else if (kind == 3) {
            float c = cos(spin), s = sin(spin);
            a = texture2D(rune, vec2(c * p.x - s * p.y, s * p.x + c * p.y) * 0.5 + 0.5).a * min(1.0, age * 7.0) * (1.0 - smoothstep(0.6, 1.0, age));
            col = tint * 3.2;
          } else if (kind == 4) {
            float ink = texture2D(cracks, vUv).a * step(r, age * 3.5 + 0.1) * (1.0 - smoothstep(0.7, 1.0, age));
            float heat = max(0.0, 1.0 - age * 2.2);
            col = mix(vec3(0.01), tint * 1.8, heat); a = ink; solid = 1.0 - heat * 0.7;
          } else {
            float ring = smoothstep(0.84, 0.9, r) * (1.0 - smoothstep(0.95, 1.0, r));
            a = (ring + 0.22 * (1.0 - r) * (0.5 + 0.5 * sin(age * 44.0))) * min(1.0, age * 12.0); col = tint * 2.6;
          }
          a *= power;
          gl_FragColor = vec4(col * a, a * solid);
        }`,
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor,
    });
    const mesh = new T.Mesh(plane, material);
    mesh.visible = false;
    mesh.renderOrder = 2;
    scene.add(mesh);
    pool.push({mesh, time: 0});
  }
  let cursor = 0;
  return {
    // cool: how fast a scorch stops glowing; for a wave, where inside the ring its crest begins.
    spawn(kind, x, d, {from, to = from, time = 1, color = [1, 1, 1], turn = 0, cool = kind === 'wave' ? 0.5 : 1, power = 1, grow = 3}) {
      const mark = pool[cursor];
      cursor = (cursor + 1) % count;
      Object.assign(mark, {time, span: time, from, to, turn, grow});
      const {uniforms} = mark.mesh.material;
      uniforms.kind.value = MARK[kind];
      uniforms.tint.value.setRGB(...color);
      uniforms.seed.value = Math.random() * 10;
      uniforms.cool.value = cool;
      uniforms.power.value = power;
      uniforms.age.value = uniforms.spin.value = 0;
      mark.mesh.position.set(x, 0.16 + (kind === 'scorch' ? 0 : 0.02) + cursor * 0.0004, -d);
      mark.mesh.scale.setScalar(from);
      mark.mesh.rotation.y = Math.random() * TAU;
      mark.mesh.visible = true;
      return mark;
    },
    update(dt) {
      for (const mark of pool) {
        if (mark.time <= 0) continue;
        mark.time -= dt;
        if (mark.time <= 0) {
          mark.mesh.visible = false;
          continue;
        }
        const age = 1 - mark.time / mark.span, {uniforms} = mark.mesh.material;
        uniforms.age.value = age;
        uniforms.spin.value += mark.turn * dt;
        mark.mesh.scale.setScalar(mark.from + (mark.to - mark.from) * (1 - (1 - age) ** mark.grow));
      }
    },
    clear() {
      for (const mark of pool) {
        mark.time = 0;
        mark.mesh.visible = false;
      }
    },
  };
}

// Spikes that burst out of the ground, stand a while, then crumble: ice or rock.
function createSpikes(scene, material, capacity = 280) {
  const mesh = new T.InstancedMesh(new T.ConeGeometry(0.5, 1, 5).translate(0, 0.5, 0), material, capacity);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  scene.add(mesh);
  const dummy = new T.Object3D();
  let live = [];
  return {
    raise(x, z, {height, width, tilt = 0.35, wait = 0, stand = 1}) {
      if (live.length >= capacity) return;
      live.push({x, z, height, width, wait, stand, age: 0, tiltX: (Math.random() - 0.5) * 2 * tilt, tiltZ: (Math.random() - 0.5) * 2 * tilt, turn: Math.random() * TAU});
    },
    update(dt) {
      live = live.filter(spike => (spike.wait -= dt) > 0 || (spike.age += dt) < spike.stand + 0.5);
      let shown = 0;
      for (const spike of live) {
        if (spike.wait > 0) continue;
        const up = Math.min(1, spike.age / 0.12), down = Math.max(0, (spike.age - spike.stand) / 0.5);
        dummy.position.set(spike.x, -0.2, spike.z);
        dummy.rotation.set(spike.tiltX, spike.turn, spike.tiltZ);
        dummy.scale.set(spike.width, spike.height * (1 - (1 - up) ** 3) * (1 - down * down), spike.width);
        dummy.updateMatrix();
        mesh.setMatrixAt(shown++, dummy.matrix);
      }
      mesh.count = shown;
      mesh.instanceMatrix.needsUpdate = true;
    },
    clear() { live = []; mesh.count = 0; },
  };
}

// A beam: a hot core inside a sleeve of light that can carry spiralling bands and running rings.
function createBeams(scene, grain, count = 4) {
  const tube = new T.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0);
  const shader = sleeve => new T.ShaderMaterial({
    uniforms: {grain: {value: grain}, tint: {value: new T.Color()}, clock: {value: 0}, fade: {value: 1}, reach: {value: 100}, bands: {value: 0}, rings: {value: 0}, heat: {value: 1}},
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() { vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform sampler2D grain; uniform vec3 tint; uniform float clock, fade, reach, bands, rings, heat; varying vec2 vUv; varying vec3 vN; varying vec3 vV;
      void main() {
        float facing = abs(dot(normalize(vN), normalize(vV)));
        float along = vUv.y * reach;
        float flow = texture2D(grain, vec2(vUv.x * 2.0, along * 0.03 - clock * 2.4)).r;
        float ends = smoothstep(0.0, 0.03, vUv.y) * (1.0 - smoothstep(0.9, 1.0, vUv.y));
        ${sleeve ? `float spiral = smoothstep(0.55, 1.0, sin(vUv.x * 12.566 + along * 0.33 - clock * 16.0)) * bands;
        float ring = smoothstep(0.9, 1.0, sin(along * 0.22 - clock * 22.0)) * rings;
        vec3 col = tint * (spiral * 2.6 + ring * 3.4 + (0.25 + 0.5 * flow) * (1.0 - facing) * 1.4);`
    : 'vec3 col = tint * (1.6 + 3.4 * flow) * facing + vec3(1.0, 0.9, 1.0) * pow(facing, 5.0) * 1.6 * heat;'}
        gl_FragColor = vec4(col * ends * fade, 1.0);
      }`,
    blending: T.AdditiveBlending, transparent: true, depthWrite: false, side: T.DoubleSide,
  });
  const up = new T.Vector3(0, 1, 0), along = new T.Vector3();
  const pool = [];
  for (let i = 0; i < count; i++) {
    const core = new T.Mesh(tube, shader(false)), sleeve = new T.Mesh(tube, shader(true));
    core.visible = sleeve.visible = false;
    core.frustumCulled = sleeve.frustumCulled = false;
    core.renderOrder = sleeve.renderOrder = 10;
    scene.add(core, sleeve);
    pool.push({core, sleeve, time: 0});
  }
  let cursor = 0;
  return {
    // `heat` is how white the heart of it burns: 1 for a beam of pure light, less for one of fire.
    fire(a, b, width, time, color, {bands = 0, rings = 0, heat = 1} = {}) {
      const beam = pool[cursor];
      cursor = (cursor + 1) % count;
      Object.assign(beam, {time, span: time, width});
      const length = along.subVectors(b, a).length();
      for (const [mesh, wide] of [[beam.core, 0.5], [beam.sleeve, 1.1]]) {
        mesh.position.copy(a);
        mesh.quaternion.setFromUnitVectors(up, along.clone().divideScalar(length));
        mesh.scale.set(width * wide, length, width * wide);
        mesh.material.uniforms.tint.value.setRGB(...color);
        mesh.material.uniforms.reach.value = length;
        mesh.material.uniforms.bands.value = bands;
        mesh.material.uniforms.rings.value = rings;
        mesh.material.uniforms.heat.value = heat;
        mesh.visible = true;
      }
    },
    update(dt, clock) {
      for (const beam of pool) {
        if (beam.time <= 0) continue;
        beam.time -= dt;
        const left = Math.max(0, beam.time / beam.span);
        // It snaps open, holds, and thins away.
        const girth = beam.width * Math.min(1, (1 - left) * 12) * Math.min(1, left * 2.2);
        for (const [mesh, wide] of [[beam.core, 0.5], [beam.sleeve, 1.1]]) {
          mesh.scale.x = mesh.scale.z = Math.max(0.001, girth * wide);
          mesh.material.uniforms.clock.value = clock;
          mesh.material.uniforms.fade.value = Math.min(1, left * 3);
          if (beam.time <= 0) mesh.visible = false;
        }
      }
    },
    clear() {
      for (const beam of pool) {
        beam.time = 0;
        beam.core.visible = beam.sleeve.visible = false;
      }
    },
  };
}

export function createEffects({scene, assets, particles, arcs, glow, light, jolt, glare, strobe, tipOf}) {
  const grainCanvas = canvasOf(256), grainContext = grainCanvas.getContext('2d'), grainNoise = createNoise(55);
  const grainPixels = grainContext.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    // Tiling cloud: the noise is sampled round a torus so opposite edges meet.
    const u = (i % 256) / 256 * TAU, v = Math.floor(i / 256) / 256 * TAU;
    const value = grainNoise.fbm(Math.cos(u) * 1.3 + 5, Math.sin(u) * 1.3 + Math.cos(v) * 1.3 + 9, 4) * 0.5 + grainNoise.fbm(Math.sin(v) * 1.3 + 3, Math.cos(u + v) * 1.3 + 7, 4) * 0.5;
    grainPixels.data.set([value * 255, value * 255, value * 255, 255], i * 4);
  }
  grainContext.putImageData(grainPixels, 0, 0);
  const grain = new T.CanvasTexture(grainCanvas);
  grain.wrapS = grain.wrapT = T.RepeatWrapping;

  const sheet = puffSheet();
  const fire = createPuffs(scene, sheet, true, 1500), haze = createPuffs(scene, sheet, false, 900);
  const sparks = createSparks(scene);
  const marks = createMarks(scene, grain);
  const beams = createBeams(scene, grain);
  // Pillars of light for the moment a boon is taken, kept apart so no spell's beam is cut short.
  const rays = createBeams(scene, grain, 16);
  const ice = createSpikes(scene, new T.MeshStandardMaterial({color: 0xbfe4ff, roughness: 0.08, metalness: 0.1, emissive: 0x4f9fd8, emissiveIntensity: 0.9, transparent: true, opacity: 0.9}));
  const rock = createSpikes(scene, new T.MeshStandardMaterial({map: assets.surface.rock.map, normalMap: assets.surface.rock.normalMap, color: 0x8d8478, roughness: 0.95}));

  // Things that fly: bolts, fireballs, cinders and meteors.
  const hot = new T.MeshBasicMaterial({color: new T.Color(5, 2.6, 0.7)});
  const ball = new T.SphereGeometry(1, 14, 10);
  // The scanned boulder, centred and brought to a radius of one, is what falls from the sky.
  const [boulder] = pieces(assets.models.boulder_01, true);
  const stone = boulder.geometry.clone().applyMatrix4(boulder.matrix).center();
  stone.computeBoundingSphere();
  stone.scale(1 / stone.boundingSphere.radius, 1 / stone.boundingSphere.radius, 1 / stone.boundingSphere.radius);
  const freeGlows = [], freeBalls = [], freeRocks = [];
  let shots = [], later = [], clock = 0;
  const after = (delay, run) => later.push({delay, run});
  const ground = (x, d, y = 0) => new T.Vector3(x, y, -d);

  function glowSprite(color, size) {
    const sprite = freeGlows.pop() ?? new T.Sprite(new T.SpriteMaterial({map: glow, blending: T.AdditiveBlending, depthWrite: false, fog: false}));
    sprite.material.color.setRGB(color[0] * 1.6, color[1] * 1.6, color[2] * 1.6);
    sprite.scale.setScalar(size);
    sprite.visible = false;
    scene.add(sprite);
    return sprite;
  }

  // A flash of light that swells and is gone: the first instant of anything that explodes.
  let flares = [];
  function flare(x, y, z, size, time, color) {
    const sprite = glowSprite(color, size * 0.4);
    sprite.position.set(x, y, z);
    sprite.visible = true;
    flares.push({sprite, size, time, span: time, color});
  }

  function embers(x, y, z, count, color, speed, life = 1.1, size = 0.7) {
    particles.emit(x, y, z, count, {color, speed, rise: speed * 0.5, spread: 1, size, life, pull: 14});
    sparks.emit(x, y, z, count, {color, speed: speed * 1.5, rise: speed * 0.5, spread: 1, life: life * 0.8, streak: 0.09});
  }

  function fireburst(x, d, radius, power) {
    // A ball of flame that rolls up into a column of smoke, embers thrown wide, and the earth left burnt.
    flare(x, radius * 0.4, -d, radius * 4 * Math.sqrt(power), 0.24, [1, 0.72, 0.4]);
    fire.emit(x, radius * 0.3, -d, Math.round(18 * power), {...FLAME, speed: radius * 1.9, rise: 3, spread: radius * 0.6, size: [radius * 0.6, radius * 1.4], life: 0.8, slow: 3, buoyancy: 9});
    fire.emit(x, radius * 0.25, -d, Math.round(8 * power), {from: [3, 2, 0.8], to: [1.4, 0.4, 0.06], alpha: 0.8, speed: radius * 0.7, spread: radius * 0.4, size: [radius * 0.7, radius * 1.1], life: 0.36, slow: 4});
    // The fire climbs, and smoke follows it up.
    after(0.12, () => fire.emit(x, radius * 0.7, -d, Math.round(9 * power), {...FLAME, speed: radius * 0.5, rise: radius * 1.6, spread: radius * 0.6, size: [radius * 0.6, radius * 1.2], life: 0.8, slow: 2, buoyancy: 6}));
    after(0.2, () => haze.emit(x, radius * 0.6, -d, Math.round(12 * power), {...SMOKE, speed: radius * 0.5, rise: radius * 0.9, spread: radius * 0.8, size: [radius * 0.8, radius * 2.2], life: 2.8, alpha: 0.55, buoyancy: 2.4, slow: 1.3}));
    embers(x, 1, -d, Math.round(30 * power), [1, 0.55, 0.16], radius * 2.3);
    marks.spawn('wave', x, d, {from: radius * 0.2, to: radius * 1.15, time: 0.5, color: [1, 0.55, 0.2]});
    marks.spawn('scorch', x, d, {from: radius * 0.92, time: 11, color: [1, 0.4, 0.08], cool: 5});
  }

  function pillar(x, d, radius, height, hue) {
    // A column of fire thrown straight up.
    for (let i = 0; i < 9; i++) {
      after(i * 0.03, () => fire.emit(x, 1 + i * height / 12, -d, 5, {from: [hue[0] * 2.2 + 0.2, hue[1] * 2.2 + 0.3, hue[2] * 2.2 + 0.1], to: [hue[0] * 0.9, hue[1] * 0.4, hue[2] * 0.3], alpha: 0.7,
        speed: radius * 0.25, rise: height * 1.3, spread: radius * 0.5, size: [radius * 0.5, radius * 0.9], life: 0.8, slow: 2.4}));
    }
  }

  function strike(a, b, hue, width, forks) {
    // Lightning never holds still: it is redrawn three times in a quarter of a second, with side
    // forks that reach out and die.
    for (const [delay, girth] of [[0, 1], [0.07, 0.7], [0.14, 0.45]]) {
      after(delay, () => {
        const span = a.distanceTo(b);
        arcs.jagged(a, b, width * girth, 0.11, [hue[0] * 2.4, hue[1] * 2.4, hue[2] * 2.4], 0.9 + span * 0.012, 2.4);
        arcs.jagged(a, b, width * girth * 0.4, 0.14, [4, 4, 4], 0.7 + span * 0.01, 2.4);
        for (let i = 0; i < forks; i++) {
          const from = a.clone().lerp(b, 0.15 + Math.random() * 0.75);
          const to = from.clone().add(new T.Vector3(Math.random() - 0.5, Math.random() * 0.5 - 0.35, Math.random() - 0.5).multiplyScalar(span * 0.3 + 3));
          to.y = Math.max(0.3, to.y);
          arcs.jagged(from, to, width * girth * 0.4, 0.09, [hue[0] * 1.8, hue[1] * 1.8, hue[2] * 1.8], 0.8, 2);
        }
      });
    }
  }

  // A fire that stands: flame keeps climbing the column for as long as it burns.
  function column(x, d, radius, height, time, flame = FLAME) {
    for (let t = 0; t < time; t += 0.05) {
      after(t, () => {
        const up = Math.random(), turn = Math.random() * TAU, out = radius * (0.2 + 0.5 * (1 - up));
        fire.emit(x + Math.cos(turn) * out, 0.6 + up * height * 0.5, -d + Math.sin(turn) * out, 3,
          {...flame, speed: radius * 0.3, rise: height * 0.8, spread: radius * 0.4, size: [radius * 0.8, radius * 1.4], life: 0.75, slow: 1.5, buoyancy: 4});
      });
    }
  }

  // Runs a job at each of a ring of points, one after another.
  function around(count, x, d, radius, each, stagger = 0, twist = 0) {
    for (let i = 0; i < count; i++) {
      const turn = twist + i / count * TAU;
      after(i * stagger, () => each(x + Math.cos(turn) * radius, d + Math.sin(turn) * radius, i));
    }
  }

  // A lesser blast of its own, for the rings of them that the greater spells throw out.
  function pop(x, d, radius, hue, flame = FLAME) {
    flare(x, radius * 0.5, -d, radius * 3.4, 0.22, hue);
    fire.emit(x, radius * 0.4, -d, 7, {...flame, speed: radius * 1.6, rise: 3, spread: radius * 0.5, size: [radius * 0.6, radius * 1.3], life: 0.6, slow: 3, buoyancy: 7});
    sparks.emit(x, 0.6, -d, 10, {color: hue, speed: radius * 3, rise: 6, life: 0.7, pull: 14});
    marks.spawn('wave', x, d, {from: radius * 0.3, to: radius * 1.5, time: 0.45, color: hue, power: 0.8});
  }

  // A bolt out of the sky: redrawn as it flickers, with a white-hot core at the higher forms.
  function skybolt(x, d, y, hue, width, core) {
    const to = ground(x, d, y), from = to.clone().add(new T.Vector3((Math.random() - 0.5) * 34, 130, -18 - Math.random() * 16));
    for (const [delay, girth] of [[0, 1], [0.07, 0.65], [0.15, 0.4]]) {
      after(delay, () => {
        arcs.jagged(from, to, width * girth, 0.12, [hue[0] * 2.4, hue[1] * 2.4, hue[2] * 2.4], 2.4, 5.5);
        arcs.jagged(from, to, width * girth * 0.4, 0.15, [4, 4, 4], 2, 5.5);
      });
    }
    if (core) rays.fire(ground(x, d), ground(x, d, 80), core, 0.32, [hue[0] * 0.9, hue[1] * 0.8, hue[2] * 0.55]);
  }

  // Meteor Shower: the whole sky comes down. Shooting stars rain over the field all round the
  // meteors proper, each one a streak of fire that ends in a spark on the ground.
  let showered = -9;
  function shower(tier) {
    const hue = [1, 0.62, 0.25];
    strobe(0.3);
    for (let i = 0; i < 16 + tier * 10; i++) {
      const x = (Math.random() - 0.5) * 78, d = 24 + Math.random() * 86, wait = Math.random() * (1.3 + tier * 0.5);
      shots.push({tag: 'star', tier, hue, size: 4.5, big: false, sprite: glowSprite(hue, 4.5), to: ground(x, d, 0.4), wait, time: 0, flight: 0.5,
        from: new T.Vector3(x + 26 + Math.random() * 10, 90, -d - 36), arc: 0, spinX: 0, spinZ: 0});
      after(wait + 0.5, () => {
        flare(x, 0.8, -d, 8, 0.2, hue);
        sparks.emit(x, 0.4, -d, 7, {color: [1, 0.7, 0.3], speed: 7, rise: 7, life: 0.6, pull: 16});
      });
    }
  }

  const stage = {
    cast(event) {
      const {tag, tier = 0} = event, hue = HUE[event.surge ? 'surge' : tag] ?? HUE.bolt;
      const meteor = tag === 'meteor', cinder = tag === 'cinder', big = Boolean(event.big);
      const size = meteor ? (big ? 42 : [11, 21, 25][tier]) : tag === 'fireball' ? [7, 12.5, 17][tier] : cinder ? 4 : event.surge ? 3.8 : 2.4;
      const tip = tipOf();
      const shot = {tag, tier, hue, size, big, sprite: glowSprite(hue, size), to: ground(event.x, event.d, 0.8), wait: event.delay, time: 0, flight: event.flight,
        from: meteor ? new T.Vector3(event.x + (big ? 60 : 30), big ? 190 : 95, -event.d - (big ? 80 : 40)) : cinder ? ground(event.from.x, event.from.d, 2) : tip,
        arc: meteor ? 0 : cinder ? 7 : 1.5 + event.d * 0.04, spinX: Math.random() * 4, spinZ: Math.random() * 4};
      if (tag === 'fireball' || cinder) {
        shot.body = freeBalls.pop() ?? new T.Mesh(ball, hot);
        shot.body.scale.setScalar(size * 0.2);
      } else if (meteor) {
        shot.body = freeRocks.pop() ?? new T.Mesh(stone, Object.assign(boulder.material.clone(), {emissive: new T.Color(1, 0.28, 0.05), emissiveIntensity: 1.1}));
        // A meteor of the higher forms is twice the rock and burns far hotter.
        shot.body.scale.setScalar(big ? 11 : [2.5, 4.8, 5.8][tier]);
        shot.body.material.emissiveIntensity = big ? 2.4 : 1.1 + tier * 0.9;
        // Where it will land is marked on the ground for as long as it falls.
        marks.spawn('target', event.x, event.d, {from: event.radius, time: event.delay + event.flight, color: [1, 0.25, 0.1]});
        // At the higher forms the sky tears open where each one comes through.
        if (tier >= 1 || big) after(event.delay, () => flare(shot.from.x, shot.from.y, shot.from.z, big ? 150 : 52 + tier * 12, big ? 1.3 : 0.7, [1, 0.42, 0.14]));
        if (tier >= 1 && !big && Math.abs(clock - showered) > 1.2) {
          showered = clock;
          shower(tier);
        }
        if (big) {
          // The last and greatest: a doom written on the ground under it while the sky burns.
          marks.spawn('rune', event.x, event.d, {from: event.radius * 0.6, to: event.radius * 1.5, time: event.delay + event.flight + 0.4, color: [1, 0.3, 0.1], turn: 1.6});
          marks.spawn('rune', event.x, event.d, {from: event.radius * 0.3, to: event.radius * 0.8, time: event.delay + event.flight + 0.4, color: [1, 0.6, 0.25], turn: -3});
          after(event.delay, () => {
            strobe(1);
            glare(0.4);
          });
        }
      }
      if (shot.body) {
        shot.body.visible = false;
        scene.add(shot.body);
      }
      shots.push(shot);
      if (tag === 'fireball' && tier >= 1) marks.spawn('rune', event.x, event.d, {from: event.radius * 0.4, to: event.radius * (tier === 2 ? 1.1 : 0.8), time: event.flight + 0.5, color: HUE.fireball, turn: 2});
      if (tag === 'fireball' && tier === 2) marks.spawn('rune', event.x, event.d, {from: event.radius * 0.2, to: event.radius * 0.55, time: event.flight + 0.5, color: [1, 0.7, 0.3], turn: -3.4});
    },

    burst(event) {
      const {tag, x, d, radius, tier = 0} = event, hue = HUE[event.surge ? 'surge' : tag] ?? HUE.bolt;
      if (tag === 'bolt') {
        marks.spawn('wave', x, d, {from: radius * 0.25, to: radius, time: 0.4, color: hue, power: 0.9});
        particles.emit(x, 0.8, -d, event.surge ? 30 : 14, {color: hue, speed: 7, spread: radius * 0.3, size: 1.2, life: 0.5, pull: 7});
        sparks.emit(x, 0.5, -d, event.surge ? 26 : 10, {color: [hue[0] + 0.3, hue[1] + 0.2, hue[2]], speed: radius * 2.6, rise: 4, life: 0.5, streak: 0.09});
        flare(x, 1.5, -d, radius * (event.surge ? 4 : 2.8), 0.2, hue);
        light(hue, x, 4, -d, event.surge ? 900 : 420);
        return;
      }
      const big = Boolean(event.big), minor = tag === 'cinder' || tag === 'firebolt', fiery = [1, 0.55, 0.18];
      const power = minor ? 0.5 : big ? 3 : tag === 'meteor' ? [1, 1.7, 2][tier] : [1, 1.8, 2.2][tier];
      fireburst(x, d, radius, power);
      light(hue, x, 5, -d, 1400 * power);
      jolt(tag === 'cinder' ? 0.08 : big ? 1 : 0.2 + tier * 0.12);
      if (minor) return;
      glare(big ? 1 : 0.25 + tier * 0.2);

      if (tag === 'fireball' && tier >= 1) {
        // Pyroclasm: the blast stands up into a pillar of flame and throws a ring of lesser blasts.
        marks.spawn('wave', x, d, {from: radius * 0.3, to: radius * 2.3, time: 0.8, color: [1, 0.4, 0.12], power: 0.8});
        embers(x, 1, -d, 60, [1, 0.75, 0.3], radius * 3.6, 1.4, 0.8);
        column(x, d, radius * 0.55, 22, 1);
        flare(x, 10, -d, radius * 4.5, 0.4, [1, 0.5, 0.16]);
        around(8, x, d, radius * 1.05, (px, pd, i) => {
          pop(px, pd, radius * 0.36, fiery);
          if (i % 2 === 0) pillar(px, pd, radius * 0.2, 9, HUE.fireball);
        }, 0.05, Math.random() * TAU);
        after(0.3, () => haze.emit(x, 14, -d, 12, {...SMOKE, speed: radius * 0.6, rise: 8, spread: radius * 0.7, size: [radius, radius * 2.4], life: 3.2, alpha: 0.5, buoyancy: 2, slow: 1}));
        jolt(0.3);
      }
      if (tag === 'fireball' && tier === 2) {
        // Hellfire: a tower of fire to the clouds, the ground split and glowing, and a second,
        // wider ring of eruptions rolling out from it.
        rays.fire(ground(x, d), ground(x, d, 110), radius * 0.42, 1.2, [0.8, 0.2, 0.03], {rings: 1, bands: 1, heat: 0.3});
        column(x, d, radius * 0.6, 34, 1.5);
        flare(x, 40, -d, radius * 5, 0.6, [1, 0.4, 0.12]);
        marks.spawn('cracks', x, d, {from: radius * 1.7, time: 9, color: [1, 0.4, 0.1]});
        after(0.12, () => marks.spawn('wave', x, d, {from: radius * 0.4, to: radius * 2.8, time: 1, color: [1, 0.3, 0.1], power: 0.8}));
        after(0.3, () => around(10, x, d, radius * 1.45, (px, pd, i) => {
          pop(px, pd, radius * 0.34, fiery);
          if (i % 2) pillar(px, pd, radius * 0.22, 12, HUE.fireball);
        }, 0.035, Math.random() * TAU));
        sparks.emit(x, 2, -d, 70, {color: [1, 0.6, 0.2], speed: 22, rise: 22, life: 1.8, pull: 20, streak: 0.1});
        after(0.5, () => haze.emit(x, 22, -d, 14, {...SMOKE, speed: radius * 0.8, rise: 6, spread: radius, size: [radius * 1.2, radius * 2.8], life: 3.6, alpha: 0.5, buoyancy: 1.6, slow: 1}));
        strobe(0.7);
        jolt(0.55);
      }

      if (tag === 'meteor') {
        // Rock and dirt thrown out of the crater.
        embers(x, 1, -d, big ? 140 : 20 + tier * 14, [1, 0.5, 0.15], radius * 3, 1.4, 0.9);
        haze.emit(x, 1, -d, big ? 30 : 8 + tier * 3, {...DUST, speed: radius * 1.1, rise: 1.5, spread: radius, size: [radius * 0.5, radius * 1.4], life: 2.4, alpha: 0.55, slow: 1.8});
        marks.spawn('cracks', x, d, {from: radius * (big ? 2.5 : 1.1 + tier * 0.25), time: big ? 12 : 9, color: [1, 0.4, 0.1]});
        if (tier >= 1 && !big) {
          // Meteor Shower: each strike throws up a spout of fire and a wall of rock round its crater.
          column(x, d, radius * 0.55, 18 + tier * 5, 0.75);
          flare(x, 8, -d, radius * 5.5, 0.35, [1, 0.5, 0.18]);
          around(8 + tier * 2, x, d, radius * 0.9, (px, pd) => rock.raise(px, -pd, {height: 3 + Math.random() * 4 + tier, width: 1.6 + Math.random() * 1.5, tilt: 0.7, stand: 1.8}), 0.015, Math.random() * TAU);
          around(5, x, d, radius * 1.35, (px, pd) => pop(px, pd, radius * 0.3, fiery), 0.04, Math.random() * TAU);
          marks.spawn('wave', x, d, {from: radius * 0.3, to: radius * 2.5, time: 0.7, color: [1, 0.4, 0.12], power: 0.8});
          after(0.3, () => haze.emit(x, 11, -d, 6, {...SMOKE, speed: radius * 0.5, rise: 7, spread: radius * 0.6, size: [radius * 0.9, radius * 2.2], life: 2.8, alpha: 0.5, buoyancy: 2, slow: 1}));
          jolt(0.3);
        }
      }
      if (big) {
        // Cataclysm: the fall of the great meteor is the end of the world in small. Fire to the
        // clouds, the earth thrown up round the crater, and ring after ring of eruptions that
        // roll out across the field.
        strobe(1);
        rays.fire(ground(x, d), ground(x, d, 200), radius * 0.7, 1.5, [0.7, 0.16, 0.02], {rings: 1, bands: 1, heat: 0.25});
        column(x, d, radius * 0.8, 46, 2);
        flare(x, 30, -d, radius * 9, 0.7, [1, 0.5, 0.2]);
        marks.spawn('wave', x, d, {from: radius * 0.4, to: radius * 3, time: 0.9, color: [1, 0.45, 0.14]});
        marks.spawn('wave', x, d, {from: radius, to: 135, time: 1.7, color: [1, 0.35, 0.1], power: 0.6, grow: 1.6, cool: 0.82});
        sparks.emit(x, 2, -d, 110, {color: [1, 0.6, 0.2], speed: 30, rise: 32, life: 2.2, pull: 22, streak: 0.12});
        around(16, x, d, radius * 1.05, (px, pd) => rock.raise(px, -pd, {height: 4 + Math.random() * 5, width: 2 + Math.random() * 2, tilt: 0.8, stand: 2.6}), 0.012, Math.random() * TAU);
        [[8, 1.1, 0.1], [12, 2, 0.4], [16, 2.9, 0.75]].forEach(([count, out, wait]) => after(wait, () => {
          around(count, x, d, radius * out, (px, pd, i) => {
            pop(px, pd, radius * 0.38, fiery);
            if (i % 2 === 0) pillar(px, pd, radius * 0.24, 14, HUE.fireball);
          }, 0.025, Math.random() * TAU);
          jolt(0.4);
        }));
        // The smoke of it climbs and spreads into a cap high over the field.
        for (let t = 0.2; t < 1.5; t += 0.1) after(t, () => haze.emit(x, 6 + t * 22, -d, 3, {...SMOKE, speed: radius * 0.3, rise: 9, spread: radius * 0.5, size: [radius * 0.8, radius * 1.8], life: 3.4, alpha: 0.55, buoyancy: 1.5, slow: 1}));
        after(1.1, () => haze.emit(x, 44, -d, 18, {...SMOKE, speed: radius * 1.6, rise: 2, spread: radius * 1.2, size: [radius * 1.4, radius * 3.2], life: 4.2, alpha: 0.5, slow: 1.2}));
        light(hue, x, 12, -d, 5200);
      }
    },

    zone(event) {
      const {x, d, radius, time} = event;
      if (event.kind === 'frost') {
        marks.spawn('frost', x, d, {from: radius, time: time + 0.6});
        // Snow keeps swirling over the frozen ground.
        for (let t = 0; t < time; t += 0.2) {
          after(t, () => haze.emit(x + (Math.random() - 0.5) * radius * 1.4, 0.8, -d + (Math.random() - 0.5) * radius * 1.4, 1,
            {...MIST, speed: 2, rise: 0.4, spread: 2, size: [1.5, 4], life: 1.4, alpha: 0.3, slow: 1}));
        }
        return;
      }
      // Burning ground: flames keep licking up from it until it dies down.
      for (let t = 0; t < time; t += 0.1) {
        after(t, () => {
          const turn = Math.random() * TAU, out = Math.sqrt(Math.random()) * radius * 0.9;
          fire.emit(x + Math.cos(turn) * out, 0.5, -d + Math.sin(turn) * out, 1, {...FLAME, speed: 0.6, rise: 3.5, spread: 0.8, size: [1.6, 2.8], life: 0.7, slow: 1});
          if (Math.random() < 0.3) sparks.emit(x + Math.cos(turn) * out, 0.4, -d + Math.sin(turn) * out, 1, {color: [1, 0.6, 0.2], speed: 2, rise: 7, life: 0.9, pull: 5});
        });
      }
      light(HUE.fireball, x, 3, -d, 500);
    },

    chain(event, pointOf) {
      const tier = event.tier ?? 0, hue = HUE.chain, width = 0.34 + tier * 0.16, white = [1, 0.95, 0.7];
      let from = tipOf();
      if (tier === 2) {
        // Tempest: the storm itself comes down, one bolt for every monster struck.
        strobe(1);
        glare(0.7);
        jolt(0.45);
      }
      event.points.forEach((point, index) => {
        const to = pointOf(point), start = from, first = index === 0;
        after(index * 0.045, () => {
          if (first && tier < 2) {
            // The bolt leaves the staff close to the eye, so it starts as a thin straight thread
            // and only grows wild once it is clear of the wall.
            const clear = start.clone().lerp(to, 0.3);
            arcs.jagged(start, clear, 0.08, 0.13, [hue[0] * 2.4, hue[1] * 2.4, hue[2] * 2.4], 0.1, 2.4);
            arcs.jagged(start, clear, 0.04, 0.16, [4, 4, 4], 0.08, 2.4);
            strike(clear, to, hue, width, tier + 1);
          } else if (!first) strike(start, to, hue, width, tier);
          embers(to.x, to.y, to.z, 10 + tier * 8, white, 11 + tier * 3, 0.5, 0.6);
          flare(to.x, to.y, to.z, 7 + tier * 4, 0.2, hue);
          if (tier >= 1) {
            // Forked Lightning: every leap is doubled, and a fork from the sky answers each strike.
            const aside = new T.Vector3((Math.random() - 0.5) * 5, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 5);
            if (!first) strike(start.clone().add(aside), to, hue, width * 0.6, 1);
            marks.spawn('wave', point.x, point.d, {from: 0.8, to: 5 + tier * 2.5, time: 0.45, color: hue, power: 0.8});
            skybolt(point.x, point.d, to.y, hue, tier === 2 ? (first ? width * 2.6 : width * 1.5) : width * 0.8, tier === 2 ? (first ? 1.6 : 0.8) : 0);
            sparks.emit(to.x, 0.5, to.z, 12 + tier * 8, {color: white, speed: 12, rise: 9, life: 0.7, pull: 16, streak: 0.1});
          }
          if (tier === 2) {
            // The ground is left alive with it: a burnt mark, and charge crawling over all it struck.
            marks.spawn('scorch', point.x, point.d, {from: first ? 6 : 3.4, time: 5, color: [1, 0.8, 0.3], cool: 2.5});
            if (first) {
              marks.spawn('rune', point.x, point.d, {from: 3, to: 9, time: 1.2, color: hue, turn: 5});
              flare(to.x, to.y + 2, to.z, 22, 0.35, white);
              light(hue, to.x, 6, to.z, 2600);
            }
            for (let t = 0.12; t < 0.9; t += 0.1) {
              after(t, () => arcs.jagged(to.clone().add(new T.Vector3(Math.random() * 6 - 3, 3, Math.random() * 6 - 3)), ground(point.x + Math.random() * 8 - 4, point.d + Math.random() * 8 - 4, 0.2),
                0.1, 0.1, [2.2, 2, 1.4], 0.7, 1.4));
            }
          }
        });
        from = to;
      });
      light(hue, from.x, 5, from.z, 800 + tier * 600);
    },

    frost(event) {
      const {x, d, radius, tier = 0} = event, hue = HUE.frost, stand = (event.freeze || 1.2) + 0.6;
      marks.spawn('wave', x, d, {from: radius * 0.15, to: radius * 1.05, time: 0.6, color: [0.8, 0.95, 1]});
      marks.spawn('frost', x, d, {from: radius * 0.2, to: radius, time: 4.5 + tier, grow: 6});
      haze.emit(x, 0.7, -d, 16 + tier * 10, {...MIST, speed: radius * 1.5, rise: 0.3, spread: radius * 0.4, size: [2, radius * 0.7], life: 1.5, alpha: 0.42, slow: 2.6});
      particles.emit(x, 0.6, -d, 50, {color: hue, speed: radius * 1.2, rise: 2, spread: 1, size: 1.1, life: 0.9, pull: 4});
      embers(x, 1, -d, 24 + tier * 16, [0.8, 0.95, 1], radius * 1.6, 0.9, 0.6);
      light(hue, x, 5, -d, 1100 + tier * 700);
      flare(x, 2, -d, radius * (3 + tier * 1.5), 0.3, [0.7, 0.9, 1]);
      // Rings of ice burst out of the ground one after another, each taller than the last.
      const rings = tier === 0 ? [] : tier === 1 ? [[0.45, 10, 4], [0.9, 18, 7]] : [[0.35, 10, 6], [0.7, 16, 9], [1.05, 24, 12]];
      rings.forEach(([out, count, height], ring) => around(count, x, d, radius * out, (px, pd) =>
        ice.raise(px + (Math.random() - 0.5) * 1.5, -pd + (Math.random() - 0.5) * 1.5, {height: height * (0.7 + Math.random() * 0.6), width: 1.3 + Math.random() * 1.5 + tier * 0.4, tilt: 0.3, wait: ring * 0.11, stand}), 0, Math.random() * TAU));
      if (tier >= 1) {
        // Glacial Nova: shards of ice are flung up and a white wind rolls out past the rim.
        sparks.emit(x, 1, -d, 50 + tier * 30, {color: [0.85, 0.95, 1], speed: radius * 1.8, rise: 12, life: 1.1, pull: 18, streak: 0.07});
        after(0.15, () => marks.spawn('wave', x, d, {from: radius * 0.5, to: radius * 1.7, time: 0.8, color: [0.7, 0.9, 1], power: 0.6}));
        glare(0.25);
        jolt(0.15);
      }
      if (tier === 2) {
        // Absolute Zero: a mountain of ice at the heart of it, a shaft of cold light to the sky,
        // and a blizzard that goes on turning round it.
        for (let i = 0; i < 12; i++) ice.raise(x + (Math.random() - 0.5) * 5, -d + (Math.random() - 0.5) * 5, {height: 14 + Math.random() * 14, width: 2.6 + Math.random() * 2.6, tilt: 0.42, wait: 0.05, stand: stand + 0.8});
        rays.fire(ground(x, d), ground(x, d, 150), radius * 0.3, 1.3, [0.4, 0.72, 1.1], {rings: 1, bands: 1});
        marks.spawn('rune', x, d, {from: radius * 0.6, to: radius * 1.1, time: 2.8, color: hue, turn: -1.5});
        marks.spawn('rune', x, d, {from: radius * 0.3, to: radius * 0.6, time: 2.8, color: [0.85, 0.95, 1], turn: 3});
        marks.spawn('wave', x, d, {from: radius * 0.6, to: radius * 2.6, time: 1.1, color: [0.75, 0.92, 1], power: 0.6, cool: 0.75});
        for (let t = 0; t < 1.8; t += 0.05) {
          after(t, () => {
            const turn = t * 9, out = radius * (0.5 + 0.5 * Math.random());
            haze.emit(x + Math.cos(turn) * out, 1 + Math.random() * 9, -d + Math.sin(turn) * out, 1,
              {...MIST, speed: 2, rise: 1, spread: 2, size: [2.5, 6], life: 1.1, alpha: 0.34, slow: 1, drift: {x: -Math.sin(turn) * radius * 1.6, y: 0, z: Math.cos(turn) * radius * 1.6}});
            sparks.emit(x + Math.cos(turn + 2) * out, 14 + Math.random() * 10, -d + Math.sin(turn + 2) * out, 3, {color: [0.85, 0.95, 1], speed: 4, rise: -16, life: 0.9, pull: 4, streak: 0.06});
          });
        }
        flare(x, 30, -d, radius * 4, 0.6, [0.7, 0.9, 1]);
        jolt(0.4);
        glare(0.7);
      }
    },

    lance(event) {
      const {tier = 0, width} = event, hue = HUE.lance, tip = tipOf(), echo = Boolean(event.echo);
      const at = (along, y = 2.2) => ground(event.x * along, event.d * along, y), tint = [hue[0] * 0.8, hue[1] * 0.55, hue[2] * 1.1];
      const start = at(19), end = at(150);
      flare(tip.x, tip.y, tip.z, 0.9 + tier * 0.4, 0.4, hue);
      beams.fire(start, end, width * (0.42 + tier * 0.24), 0.55 + tier * 0.18, tint, {rings: tier >= 1 ? 1 : 0, bands: tier === 2 ? 1 : 0});
      for (let along = 22; along < 115; along += 5) {
        particles.emit(event.x * along, 2, -event.d * along, 2 + tier, {color: hue, speed: 3, spread: width, size: 1.2, life: 0.7, pull: -1});
        if (tier >= 1) sparks.emit(event.x * along, 1, -event.d * along, 3 + tier * 3, {color: [0.9, 0.7, 1], speed: 9, rise: 5, life: 0.7, pull: 8});
      }
      light(hue, event.x * 40, 5, -event.d * 40, 900 + tier * 800);
      jolt(0.14 + tier * 0.16);
      glare(0.15 + tier * 0.25);
      if (tier >= 1) {
        // Arcane Ray: a circle of runes at the mouth of it, the ground along its path set alight
        // with violet fire, and an afterglow that hangs in the air once the beam has gone.
        marks.spawn('rune', event.x * 21, event.d * 21, {from: 2.5, to: 6 + tier * 2, time: 1.1, color: hue, turn: 5});
        rays.fire(start, end, width * 0.16, 1.3 + tier * 0.4, [tint[0] * 0.6, tint[1] * 0.6, tint[2] * 0.6]);
        for (let along = 24; along < 118; along += 6) {
          after((along - 24) * 0.003, () => fire.emit(event.x * along, 0.8, -event.d * along, 2, {...VIOLET, speed: 1, rise: 4, spread: width * 0.6, size: [1.8, 3.4], life: 0.8 + tier * 0.3, slow: 1.2, buoyancy: 3}));
        }
        flare(event.x * 118, 3, -event.d * 118, 16 + tier * 8, 0.4, hue);
        marks.spawn('wave', event.x * 21, event.d * 21, {from: 1, to: 9 + tier * 4, time: 0.5, color: hue, power: 0.8});
      }
      if (tier === 2) {
        // Annihilation: a beam as wide as a road. It scores the ground, and everything along it
        // goes up in a line of blasts that runs away to the horizon.
        rays.fire(start, end, width * 1.5, 0.5, [tint[0] * 0.35, tint[1] * 0.35, tint[2] * 0.35], {bands: 1});
        marks.spawn('rune', event.x * 21, event.d * 21, {from: 5, to: 13, time: 1.3, color: [0.9, 0.75, 1], turn: -3});
        for (let along = 26; along < 122; along += echo ? 16 : 8) {
          after(0.1 + (along - 26) * 0.005, () => {
            pop(event.x * along + (Math.random() - 0.5) * width, event.d * along, 3.2, [0.85, 0.6, 1], VIOLET);
            marks.spawn('scorch', event.x * along, event.d * along, {from: width * 0.9, time: 6, color: [0.7, 0.4, 1], cool: 3});
            if (along % 16 === 10) pillar(event.x * along, event.d * along, 1.6, 13, hue);
          });
        }
        flare(tip.x, tip.y, tip.z, 2.2, 0.5, [0.9, 0.75, 1]);
        if (!echo) strobe(0.5);
      }
    },

    shockwave(event) {
      const tier = event.tier ?? 0, hue = HUE.shockwave, echo = Boolean(event.echo);
      marks.spawn('wave', 0, 16, {from: 6, to: 120, time: 1.1, color: hue, grow: 1.6, cool: 0.8});
      marks.spawn('wave', 0, 16, {from: 3, to: 108, time: 1.25, color: hue, power: 0.5, grow: 1.6, cool: 0.84});
      if (tier >= 1) marks.spawn('wave', 0, 16, {from: 2, to: 96, time: 1.45, color: [0.75, 1, 0.9], power: 0.5, grow: 1.6, cool: 0.86});
      // Dust is thrown up along the front as it rolls out, and at the higher forms the ground
      // itself rears up in a wall of rock that travels with it.
      for (let step = 0; step < 14; step++) {
        after(step * 0.06, () => {
          const reach = 8 + step * 7.2;
          for (let i = 0; i < 7 + tier * 2; i++) {
            const turn = -Math.PI / 2 + (Math.random() - 0.5) * 2.1, px = Math.sin(turn + Math.PI / 2) * reach, pd = 16 + Math.cos(turn + Math.PI / 2) * reach;
            if (pd < 20 || pd > 112 || Math.abs(px) > 62) continue;
            haze.emit(px, 0.8, -pd, 1, {...DUST, speed: 2, rise: 2.5 + tier, spread: 3, size: [2.5 + tier, 6 + tier * 2], life: 1.3, alpha: 0.4, slow: 1.4});
            sparks.emit(px, 0.3, -pd, 3 + tier * 2, {color: tier ? [0.5, 0.42, 0.32] : hue, speed: 6, rise: 9 + tier * 4, life: 0.8, pull: 22});
            if (tier >= 1 && Math.random() < 0.7) rock.raise(px, -pd, {height: (tier === 2 ? 5 : 2.2) + Math.random() * (tier === 2 ? 6 : 2.6), width: 1.4 + Math.random() * 1.6 + tier * 0.6, tilt: 0.6, stand: 0.7 + tier * 0.2});
          }
        });
      }
      if (tier >= 1 && !echo) marks.spawn('cracks', 0, 30, {from: 34 + tier * 16, time: 7, color: hue});
      if (tier === 2 && !echo) {
        // Worldbreaker: the field splits. Fissures run out from the gate, each one a line of
        // rock teeth with green fire and shafts of light breaking out of it.
        [-0.85, -0.42, 0, 0.42, 0.85].forEach((bearing, line) => {
          const lean = bearing + (Math.random() - 0.5) * 0.16;
          for (let reach = 10; reach < 96; reach += 6.5) {
            after(reach * 0.007, () => {
              const px = Math.sin(lean) * reach + (Math.random() - 0.5) * 2.4, pd = 18 + Math.cos(lean) * reach;
              if (Math.abs(px) > 60) return;
              rock.raise(px, -pd, {height: 5 + Math.random() * 7, width: 2.2 + Math.random() * 2.2, tilt: 0.5, stand: 1.5});
              fire.emit(px, 1, -pd, 3, {...JADE, speed: 2, rise: 9, spread: 1.5, size: [2.4, 4.6], life: 0.8, slow: 1.4, buoyancy: 4});
              marks.spawn('scorch', px, pd, {from: 4.5, time: 5, color: [0.3, 1, 0.6], cool: 2.5});
              sparks.emit(px, 0.6, -pd, 6, {color: [0.6, 1, 0.8], speed: 8, rise: 14, life: 0.9, pull: 20});
            });
          }
          for (const reach of [30, 62]) {
            after(reach * 0.007, () => rays.fire(ground(Math.sin(lean) * reach, 18 + Math.cos(lean) * reach), ground(Math.sin(lean) * reach, 18 + Math.cos(lean) * reach, 42), 1.1, 0.7, [0.1, 0.5, 0.28], {rings: 1, heat: 0.15}));
          }
          after(0.1 + line * 0.03, () => flare(Math.sin(lean) * 24, 3, -18 - Math.cos(lean) * 24, 16, 0.3, hue));
        });
        strobe(0.6);
      }
      light(hue, 0, 6, -30, 900 + tier * 700);
      jolt(0.32 + tier * 0.2);
      glare(0.1 + tier * 0.2);
    },

    // Every boon is answered on the field, and the greater it is the more the field answers: a
    // rank is a seal and a shaft of light under the aim, a new spell a pillar before the gate,
    // and a new form a storm of it.
    chosen(event, aim) {
      const grade = event.grade ?? 0, tip = tipOf();
      if (!event.spell) {
        marks.spawn('wave', 0, 16, {from: 5, to: 64, time: 1, color: [1, 0.78, 0.36], power: 0.5, grow: 1.6, cool: 0.8});
        particles.emit(tip.x, tip.y, tip.z, 22, {color: [1, 0.8, 0.4], speed: 0.5, spread: 0.08, size: 0.035, life: 0.9, pull: -0.4});
        return;
      }
      const spell = event.spell, hue = HUE[spell === 'starfall' ? 'meteor' : spell], bright = hue.map(part => part * 0.6 + 0.5), shaft = hue.map(part => part * 0.8);
      // The crystal is an arm's length from the eye, so these are motes, not clouds.
      particles.emit(tip.x, tip.y, tip.z, 30 + grade * 12, {color: hue, speed: 0.5 + grade * 0.15, spread: 0.08, size: 0.035, life: 0.9 + grade * 0.15, pull: -0.4});
      if (grade < 2) {
        marks.spawn('rune', aim.x, aim.d, {from: 3, to: 13, time: 2, color: hue, turn: 2.4});
        marks.spawn('wave', aim.x, aim.d, {from: 1, to: 18, time: 0.8, color: hue, power: 0.8});
        after(0.18, () => {
          rays.fire(ground(aim.x, aim.d), ground(aim.x, aim.d, 70), 1.3, 0.6, shaft, {rings: 1});
          flare(aim.x, 2, -aim.d, 14, 0.3, hue);
          sparks.emit(aim.x, 0.6, -aim.d, 40, {color: bright, speed: 9, rise: 14, life: 1, pull: 10});
          light(hue, aim.x, 5, -aim.d, 900);
        });
        return;
      }

      // A great seal draws itself before the gate, the light of the field runs into it, and then
      // it is answered from the sky.
      // It lies clear of the wall, so that all of it can be seen from the battlements.
      const reach = 16 + grade * 5, x = 0, d = 30 + reach, wait = grade === 2 ? 0.5 : 0.8, grand = grade - 2;
      marks.spawn('rune', x, d, {from: reach * 0.3, to: reach, time: wait + 2.6 + grand * 0.4, color: hue, turn: 1.3, grow: 5});
      marks.spawn('rune', x, d, {from: reach * 0.15, to: reach * 0.52, time: wait + 2.2 + grand * 0.4, color: bright, turn: -2.6, grow: 5});
      marks.spawn('wave', x, d, {from: reach * 1.7, to: reach * 0.25, time: wait + 0.1, color: hue, power: 0.6, grow: 1});
      for (let t = 0; t < wait; t += 0.04) {
        after(t, () => {
          const turn = Math.random() * TAU, out = reach * (1 - 0.6 * t / wait);
          sparks.emit(x + Math.cos(turn) * out, 0.4, -d - Math.sin(turn) * out, 3, {color: bright, speed: 2, rise: 10 + grand * 4, life: 0.8, pull: -4});
        });
      }
      light(hue, x, 6, -d, 700);
      after(wait, () => {
        rays.fire(ground(x, d), ground(x, d, 190), reach * 0.17, 1 + grand * 0.25, shaft, {rings: 1, bands: grand ? 1 : 0});
        flare(x, 3, -d, reach * 3.2, 0.4, bright);
        flare(x, 60, -d, reach * 2, 0.5, hue);
        pillar(x, d, reach * 0.22, 26 + grand * 8, hue);
        marks.spawn('wave', x, d, {from: reach * 0.2, to: reach * 2.3, time: 0.9, color: hue, power: 0.7, cool: 0.7});
        embers(x, 1.5, -d, 50 + grand * 30, bright, reach * 0.9, 1.5, 0.8);
        light(hue, x, 9, -d, 2400 + grand * 900);
        jolt(0.22 + grand * 0.16);
        glare(0.5 + grand * 0.25);
        flourish(spell, x, d, reach, grade);
        if (!grand) return;
        // A new form: the sky itself answers, with a crown of bolts round the seal and a wave
        // that crosses the whole field.
        strobe(1);
        marks.spawn('wave', x, d, {from: reach * 0.4, to: 125, time: 1.5, color: hue, power: 0.6, grow: 1.6, cool: 0.82});
        const bolts = grade === 3 ? 6 : 10;
        for (let i = 0; i < bolts; i++) {
          after(0.12 + i * 0.07, () => {
            const turn = i / bolts * TAU + 0.4, px = x + Math.cos(turn) * reach * 1.15, pd = d + Math.sin(turn) * reach * 1.15;
            const from = new T.Vector3(px + (Math.random() - 0.5) * 30, 120, -pd - 20), to = ground(px, pd, 0.3);
            for (const [delay, girth] of [[0, 1], [0.07, 0.6]]) {
              after(delay, () => {
                arcs.jagged(from, to, 0.55 * girth, 0.11, [hue[0] * 2.4, hue[1] * 2.4, hue[2] * 2.4], 2.2, 6);
                arcs.jagged(from, to, 0.22 * girth, 0.14, [4, 4, 4], 1.8, 6);
              });
            }
            flare(px, 1.5, -pd, 10, 0.22, bright);
            marks.spawn('wave', px, pd, {from: 0.8, to: 7, time: 0.45, color: hue, power: 0.8});
            sparks.emit(px, 0.5, -pd, 10, {color: bright, speed: 9, rise: 8, life: 0.6, pull: 14});
          });
        }
        if (grade < 4) return;
        // The last form breaks the ground and strikes a second time.
        marks.spawn('cracks', x, d, {from: reach * 1.5, time: 8, color: hue});
        after(0.75, () => {
          rays.fire(ground(x, d), ground(x, d, 190), reach * 0.3, 0.8, shaft, {rings: 1, bands: 1});
          flare(x, 3, -d, reach * 4.2, 0.45, bright);
          marks.spawn('wave', x, d, {from: reach * 0.3, to: reach * 3, time: 1, color: hue, power: 0.6, cool: 0.78});
          embers(x, 1.5, -d, 90, bright, reach * 1.2, 1.7, 0.9);
          light(hue, x, 9, -d, 3600);
          jolt(0.5);
          glare(0.7);
          strobe(1);
        });
      });
      // Motes keep rising out of the seal while it fades.
      for (let t = wait + 0.3; t < wait + 2.2 + grand * 0.5; t += 0.07) {
        after(t, () => {
          const turn = Math.random() * TAU, out = Math.sqrt(Math.random()) * reach;
          particles.emit(x + Math.cos(turn) * out, 0.5, -d - Math.sin(turn) * out, 1, {color: hue, speed: 0.6, rise: 5, size: 0.8, life: 1.6, pull: -3});
        });
      }
    },
  };

  // Each spell signs its arrival in its own hand, round the rim of the seal.
  function flourish(spell, x, d, reach, grade) {
    const count = 8 + grade * 3, rim = i => [x + Math.cos(i / count * TAU) * reach * 0.82, d + Math.sin(i / count * TAU) * reach * 0.82];
    for (let i = 0; i < count; i++) {
      const [px, pd] = rim(i);
      after(i * 0.03, () => {
        if (spell === 'fireball') {
          fire.emit(px, 0.8, -pd, 4, {...FLAME, speed: 1.5, rise: 9, spread: 1.2, size: [2.4, 4.5], life: 0.9, slow: 1.4, buoyancy: 5});
          sparks.emit(px, 0.5, -pd, 4, {color: [1, 0.6, 0.2], speed: 5, rise: 12, life: 0.9, pull: 8});
        } else if (spell === 'chain') {
          // A star of lightning drawn from point to point across the seal.
          const [qx, qd] = rim(i + Math.floor(count * 0.4));
          arcs.jagged(ground(px, pd, 1.2), ground(qx, qd, 1.2), 0.2, 0.18, [2.4, 2.1, 1.1], 1.2, 3.4);
        } else if (spell === 'frost') {
          ice.raise(px, -pd, {height: 5 + Math.random() * 5 + grade, width: 1.4 + Math.random() * 1.2, tilt: 0.3, stand: 1.6});
        } else if (spell === 'lance') {
          if (i % 2 === 0) rays.fire(ground(px, pd), ground(px, pd, 60), 0.9, 0.7, [0.56, 0.27, 1.1], {rings: 1});
        } else if (spell === 'starfall') {
          sparks.emit(px + 5, 36, -pd - 7, 6, {color: [1, 0.7, 0.3], speed: 2, rise: -70, life: 0.5, pull: 0, streak: 0.16});
          after(0.45, () => {
            flare(px, 1, -pd, 6, 0.25, HUE.meteor);
            fire.emit(px, 1, -pd, 3, {...FLAME, speed: 3, rise: 3, spread: 1, size: [2, 3.5], life: 0.5});
          });
        } else {
          rock.raise(px, -pd, {height: 4 + Math.random() * 4, width: 1.8 + Math.random() * 1.4, tilt: 0.55, stand: 1.3});
          haze.emit(px, 0.8, -pd, 2, {...DUST, speed: 2, rise: 2.5, spread: 2, size: [2.5, 5], life: 1.3, alpha: 0.4, slow: 1.4});
        }
      });
    }
    if (spell === 'fireball') marks.spawn('scorch', x, d, {from: reach * 0.9, time: 8, color: [1, 0.4, 0.08], cool: 4});
    else if (spell === 'frost') marks.spawn('frost', x, d, {from: reach * 0.3, to: reach, time: 2.6, grow: 6});
    else if (spell === 'starfall' || spell === 'shockwave') marks.spawn('cracks', x, d, {from: reach * 1.1, time: 7, color: HUE[spell === 'starfall' ? 'meteor' : spell]});
  }

  return {
    ...stage,
    mark: (kind, x, d, options) => marks.spawn(kind, x, d, options),
    sizeTo(scale) { fire.material.uniforms.scale.value = haze.material.uniforms.scale.value = scale; },
    // Smoke and dust have no light of their own: they are only as bright as the day.
    daylight(level) { haze.material.uniforms.shade.value = level; },
    // pace: how fast the battle itself is running, which slows while a great boon is taken.
    update(dt, pace = 1) {
      clock += dt;
      const flown = dt * pace;
      // Jobs may schedule further jobs while they run, so the list is swapped out first.
      const due = later;
      later = [];
      for (const job of due) {
        if ((job.delay -= dt) > 0) later.push(job);
        else job.run();
      }
      shots = shots.filter(shot => {
        if (shot.wait > 0) {
          shot.wait -= flown;
          return true;
        }
        shot.time += flown;
        const done = shot.time / shot.flight;
        if (done >= 1) {
          scene.remove(shot.sprite);
          freeGlows.push(shot.sprite);
          if (shot.body) {
            scene.remove(shot.body);
            (shot.tag === 'meteor' ? freeRocks : freeBalls).push(shot.body);
          }
          return false;
        }
        const at = shot.sprite.position.lerpVectors(shot.from, shot.to, done);
        at.y += Math.sin(done * Math.PI) * shot.arc;
        shot.sprite.visible = true;
        // A bolt leaves the staff as a spark and swells in flight, so it never blots out the view.
        const swell = Math.min(1, 0.12 + done * 2.2);
        shot.sprite.scale.setScalar(shot.size * swell);
        if (shot.body) {
          shot.body.visible = true;
          shot.body.position.copy(at);
          shot.body.rotation.set(clock * shot.spinX, 0, clock * shot.spinZ);
        }
        if (shot.tag === 'bolt') {
          particles.emit(at.x, at.y, at.z, 1, {color: shot.hue, speed: 0.6, spread: 0.2, size: shot.size * 0.45, life: 0.32, pull: 0});
        } else if (shot.tag === 'star') {
          // A shooting star is a thin streak: a few flames strung out behind it and no smoke.
          const last = shot.last ?? at;
          for (let i = 0; i < 5 && flown > 0; i++) {
            fire.emit(last.x + (at.x - last.x) * i / 5, last.y + (at.y - last.y) * i / 5, last.z + (at.z - last.z) * i / 5, 1, {...FLAME, speed: 0.2, spread: 0.2, size: [2.1, 0.7], life: 0.24, slow: 1});
          }
          shot.last = (shot.last ?? new T.Vector3()).copy(at);
        } else if (flown > 0) {
          // Fire streams back from anything burning; the heavier the missile, the thicker its smoke.
          const girth = shot.size * swell * (shot.tag === 'meteor' ? 0.36 : 0.26);
          const last = shot.last ?? at, gap = last.distanceTo(at), puffs = Math.min(8, Math.max(2, Math.ceil(gap / (girth * 0.5))));
          for (let i = 0; i < puffs; i++) {
            const px = last.x + (at.x - last.x) * i / puffs, py = last.y + (at.y - last.y) * i / puffs, pz = last.z + (at.z - last.z) * i / puffs;
            fire.emit(px, py, pz, 1, {...FLAME, speed: girth * 0.4, spread: girth * 0.5, size: [girth * 1.3, girth * 0.7], life: shot.tag === 'meteor' ? 0.55 + shot.tier * 0.22 : 0.34, slow: 1});
          }
          shot.last = (shot.last ?? new T.Vector3()).copy(at);
          if (Math.random() < (shot.tag === 'cinder' ? 0.25 : 0.6)) haze.emit(at.x, at.y, at.z, 1, {...SMOKE, speed: 0.5, spread: girth, size: [girth, girth * 2.6], life: 1.3, alpha: 0.4, buoyancy: 1});
          if (shot.tier >= 1 || shot.tag === 'meteor') sparks.emit(at.x, at.y, at.z, 1 + shot.tier * 2, {color: [1, 0.6, 0.2], speed: 4 + shot.tier * 3, rise: 0, life: 0.5 + shot.tier * 0.2, pull: 9});
        }
        return true;
      });
      flares = flares.filter(item => {
        item.time -= dt;
        if (item.time <= 0) {
          scene.remove(item.sprite);
          freeGlows.push(item.sprite);
          return false;
        }
        const left = item.time / item.span;
        item.sprite.scale.setScalar(item.size * (1 - left * 0.6));
        item.sprite.material.color.setRGB(item.color[0] * 1.7 * left, item.color[1] * 1.7 * left, item.color[2] * 1.7 * left);
        return true;
      });
      fire.update(dt);
      haze.update(dt);
      sparks.update(dt);
      marks.update(dt);
      beams.update(dt, clock);
      rays.update(dt, clock);
      ice.update(dt);
      rock.update(dt);
    },
    clear() {
      for (const shot of shots) {
        scene.remove(shot.sprite);
        freeGlows.push(shot.sprite);
        if (shot.body) scene.remove(shot.body);
      }
      for (const item of flares) {
        scene.remove(item.sprite);
        freeGlows.push(item.sprite);
      }
      shots = [];
      later = [];
      flares = [];
      marks.clear();
      beams.clear();
      rays.clear();
      ice.clear();
      rock.clear();
    },
  };
}
