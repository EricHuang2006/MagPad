import * as T from '../../river-run/vendor/three/three.module.min.js';
import {FIELD, halfWidth} from './world.js';
import {blotTexture, createNoise, cutout, paintSoldier} from './textures.js';
import {pieces} from './assets.js';
import {surfaceMaterial, terrainMaterial} from './materials.js';
import {growTrees} from './flora.js';

// The land beyond the wall: a valley battlefield, the enemy's camp, a river, forested hills and
// the mountains behind them. Positions are (x, d) as in world.js, drawn at (x, height, -d).
const TAU = Math.PI * 2;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const smooth = value => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};

// The afternoon sun stands to the left. The blood moon of the storm hangs low over the enemy's land.
export const SUN = new T.Vector3(-150, 112, 18).normalize();
const MOON = new T.Vector3(-0.371, 0.13, -0.919).normalize();
const CITADEL = {x: 95, d: 375};
const riverAt = x => 172 + 22 * Math.sin(x / 70 + 1);
const flatHalf = d => halfWidth(clamp(d, FIELD.near, FIELD.far)) + 7 + clamp((d - FIELD.far) * 2, 0, 42);

function createHeights(noise) {
  return function height(x, d) {
    const ax = Math.abs(x);
    // The lanes, the apron before the castle and the enemy's mustering ground stay level.
    const apron = 52 - Math.max(0, d - 24) * 1.4;
    const outside = Math.max(0, ax - Math.max(flatHalf(d), apron));
    let h = smooth(outside / 75) * (3 + 22 * noise.fbm(x * 0.011 + 3, d * 0.011)) + (noise.noise(x * 0.3, d * 0.3) - 0.5) * 0.12;
    const river = riverAt(x);
    const beyond = d - river;
    if (beyond > 0) h += smooth((beyond - 10) / 90) * (2 + 13 * noise.fbm(x * 0.008 + 5, d * 0.008));
    const offset = Math.abs(beyond);
    if (offset < 17) h += (-2.8 - h) * (1 - smooth((offset - 6) / 11));
    const range = Math.hypot(x, d);
    h += smooth((range - 340) / 330) * (26 + 190 * noise.ridged(x * 0.0036 + 9, d * 0.0036 + 2)) * (0.4 + 0.75 * noise.fbm(x * 0.0016, d * 0.0016 + 7));
    // The crag the enemy's citadel stands on.
    h += 46 * Math.exp(-((x - CITADEL.x) ** 2 + (d - CITADEL.d) ** 2) / (2 * 36 * 36));
    return h;
  };
}

const TONES = {
  grassA: new T.Color(0x3a5224), grassB: new T.Color(0x586c2e), dry: new T.Color(0x7f7a48), mud: new T.Color(0x5c4a36),
  road: new T.Color(0x86704f), rock: new T.Color(0x6d675f), bank: new T.Color(0x6f6347), forest: new T.Color(0x2f4226),
  snow: new T.Color(0xe9eef4), scree: new T.Color(0x77726c),
};
// Where the woods stand, shared by the trees and by the ground beneath them.
const woodsAt = (noise, x, d) => noise.fbm(x * 0.013 + 20, d * 0.013 + 9);

// One rule for the ground everywhere, so that the near and far meshes agree: the colour the land
// should lean toward, and how much of it is mud, forest floor, bare rock and snow.
function landAt(noise, x, d, h, steep, tone, mix) {
  const patch = noise.fbm(x * 0.045, d * 0.045 + 4);
  tone.copy(TONES.grassA).lerp(TONES.grassB, patch);
  tone.lerp(TONES.dry, smooth((noise.fbm(x * 0.02 + 8, d * 0.02) - 0.5) * 5));
  mix.mud = mix.floor = mix.rock = mix.snow = 0;
  const river = riverAt(x);
  const inLanes = Math.abs(x) < halfWidth(clamp(d, FIELD.near, FIELD.far)) + 2 && d > 16 && d < river - 14;
  if (inLanes) {
    // Thousands of feet have churned the middle of the field to mud.
    const churn = clamp(0.35 + 0.5 * noise.fbm(x * 0.09 + 2, d * 0.09) + (d < 36 ? 0.25 : 0) + (d > FIELD.far ? 0.2 : 0), 0, 0.9);
    tone.lerp(TONES.mud, churn);
    mix.mud = churn;
  }
  const road = 1 - Math.abs(x + Math.sin(d * 0.03) * 3) / (3.2 + d * 0.012);
  if (road > 0 && d > 18 && d < 330) {
    const worn = smooth(road * 2.2) * 0.85;
    tone.lerp(TONES.road, worn);
    mix.mud = Math.max(mix.mud, worn);
  }
  if (Math.abs(d - river) < 10) {
    const bank = 1 - smooth((Math.abs(d - river) - 5) / 5);
    tone.lerp(TONES.bank, bank);
    mix.mud = Math.max(mix.mud, bank * 0.7);
  }
  const wooded = d > 30 && Math.abs(d - river) > 12 && (d > river || Math.abs(x) > flatHalf(d) + 2) ? smooth((woodsAt(noise, x, d) - 0.42) / 0.07) : 0;
  const upland = h > 26 ? smooth((h - 26) / 16) * 0.8 : 0;
  mix.floor = Math.max(wooded * 0.75, upland);
  tone.lerp(TONES.forest, Math.max(wooded * 0.55, upland));
  mix.rock = smooth((steep - 0.42) / 0.3);
  tone.lerp(TONES.rock, mix.rock);
  if (h > 70) {
    const scree = smooth((h - 70) / 16);
    tone.lerp(TONES.scree, scree);
    mix.rock = Math.max(mix.rock, scree);
  }
  if (h > 96) {
    mix.snow = smooth((h - 96 + (patch - 0.5) * 30 - steep * 16) / 14);
    tone.lerp(TONES.snow, mix.snow);
  }
  tone.multiplyScalar(0.86 + 0.28 * noise.noise(x * 0.6, d * 0.6));
}

function buildGround(scene, noise, height, surface) {
  const layer = (name, tile, rough) => ({map: surface[name].map, normalMap: surface[name].normalMap, mean: surface[name].mean, tile, rough});
  const grass = layer('grass', 15, 0.96), mud = layer('mud', 7, 0.86), floor = layer('floor', 9, 0.97), rock = layer('rock', 16, 0.9), snow = layer('snow', 40, 0.62);
  const tone = new T.Color(), mix = {};

  function mesh(points, columns, rows, material, weights) {
    const positions = [], tones = [], splats = [], indices = [];
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const [x, d, drop] = points(column, row);
        const h = height(x, d);
        const steep = Math.hypot(height(x + 1.5, d) - height(x - 1.5, d), height(x, d + 1.5) - height(x, d - 1.5)) / 3;
        positions.push(x, h - drop, -d);
        landAt(noise, x, d, h, steep, tone, mix);
        tones.push(tone.r, tone.g, tone.b);
        splats.push(...weights(mix, Math.max(0, 1 - mix.mud - mix.floor - mix.rock - mix.snow)));
        if (row && column) {
          const a = (row - 1) * columns + column - 1, b = a + 1, c = a + columns, e = c + 1;
          indices.push(a, b, c, b, e, c);
        }
      }
    }
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('tone', new T.Float32BufferAttribute(tones, 3));
    geometry.setAttribute('splat', new T.Float32BufferAttribute(splats, 4));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const land = new T.Mesh(geometry, material);
    land.receiveShadow = true;
    land.frustumCulled = false;
    scene.add(land);
  }

  // Fine ground around the battlefield, where shadows fall and every metre is looked at.
  mesh((column, row) => [-170 + column * 1.7, -14 + row * 1.7, 0], 201, 191, terrainMaterial([grass, mud, floor, rock]),
    (m, rest) => [rest, m.mud, m.floor, m.rock + m.snow]);
  // Coarse ground out to the mountains, laid in rings so that detail thins with distance.
  mesh((column, row) => {
    const turn = -2.35 + 4.7 * column / 219;
    const range = 225 + 880 * (row / 43) ** 1.5;
    const x = Math.sin(turn) * range, d = Math.cos(turn) * range;
    // Tuck the inner rings under the fine mesh where the two overlap.
    return [x, d, Math.abs(x) < 168 && d < 307 && d > -12 ? 3 : 0];
  }, 220, 44, terrainMaterial([grass, floor, rock, snow], {far: true}), (m, rest) => [rest + m.mud, m.floor, m.rock, m.snow]);
}

function crossedPlanes(count) {
  // Upright cards through one axis. Every normal points up so the whole card takes the same light.
  const positions = [], normals = [], uvs = [], indices = [];
  for (let i = 0; i < count; i++) {
    const turn = Math.PI * i / count, x = Math.cos(turn) * 0.5, z = Math.sin(turn) * 0.5;
    const base = positions.length / 3;
    positions.push(-x, 0, -z, x, 0, z, x, 1, z, -x, 1, -z);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    for (let n = 0; n < 4; n++) normals.push(0, 1, 0);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3, base + 2, base + 1, base, base + 3, base + 2, base);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}

// Upright pictures: [x, y, z, width, height, turn, [r, g, b]]. With `eye`, each card turns to face it.
function cards(scene, geometry, map, entries, {alphaTest = 0.35, eye = null} = {}) {
  if (!entries.length) return;
  const material = new T.MeshStandardMaterial({map, alphaTest, alphaToCoverage: true, roughness: 1, metalness: 0});
  const batch = new T.InstancedMesh(geometry, material, entries.length);
  const dummy = new T.Object3D();
  const colour = new T.Color();
  entries.forEach(([x, y, z, width, tall, turn, tint], index) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, eye ? Math.atan2(eye.x - x, eye.z - z) : turn, 0);
    dummy.scale.set(width, tall, Math.abs(width));
    dummy.updateMatrix();
    batch.setMatrixAt(index, dummy.matrix);
    batch.setColorAt(index, colour.setRGB(...tint));
  });
  batch.frustumCulled = false;
  batch.castShadow = true;
  batch.customDepthMaterial = new T.MeshDepthMaterial({depthPacking: T.RGBADepthPacking, map, alphaTest: 0.5});
  scene.add(batch);
}

function buildForests(scene, noise, height, random, trees, eye) {
  const stands = {firs: trees.firs.map(() => []), broadleaves: trees.broadleaves.map(() => []), snags: trees.snags.map(() => [])};
  const stumps = [];
  const pick = list => list[Math.floor(random() * list.length)];
  const flat = (x, d) => Math.abs(x) < Math.max(flatHalf(d) + 2, 54 - Math.max(0, d - 24) * 1.4);
  const place = (x, d, crowd) => {
    const river = riverAt(x);
    if (d < 30 || Math.abs(d - river) < 15 || (d < river && flat(x, d))) return;
    const h = height(x, d);
    if (h > 70) return;
    // Woods gather in drifts and leave clearings between them.
    if (woodsAt(noise, x, d) < crowd) return;
    const edge = d < river && Math.abs(x) < halfWidth(clamp(d, FIELD.near, FIELD.far)) + 34;
    const roll = random();
    // Each tree is a little lighter, darker, yellower or bluer than its neighbour, and may be mirrored.
    const shade = 0.72 + random() * 0.4, mirror = random() < 0.5 ? -1 : 1;
    const tint = [shade * (0.94 + random() * 0.14), shade, shade * (0.88 + random() * 0.16)];
    if (edge && roll < 0.3) {
      // The enemy has been felling the nearest trees for its engines.
      if (roll < 0.14) stumps.push([x, h, d]);
      else pick(stands.snags).push([x, h - 0.3, -d, (8 + random() * 7) * 0.9 * mirror, 8 + random() * 7, 0, [shade, shade, shade]]);
    } else if (roll < 0.7 || h > 30) {
      const tall = 14 + random() * 14;
      pick(stands.firs).push([x, h - 0.5, -d, tall * 0.5 * mirror, tall, 0, tint]);
    } else {
      const tall = 11 + random() * 8;
      pick(stands.broadleaves).push([x, h - 0.4, -d, tall * 0.9 * mirror, tall, 0, tint]);
    }
  };
  for (let i = 0; i < 9000; i++) place((random() - 0.5) * 420, 30 + random() * 300, 0.47);
  for (let i = 0; i < 6000; i++) {
    const turn = (random() - 0.5) * 4.2, range = 300 + random() * 330;
    place(Math.sin(turn) * range, Math.cos(turn) * range, 0.4);
  }
  // The picture faces the wizard; a second card across it is seen edge-on but gives the tree a shadow.
  const cross = crossedPlanes(2);
  for (const kind of ['firs', 'broadleaves', 'snags']) {
    trees[kind].forEach(([map], index) => cards(scene, cross, map, stands[kind][index], {alphaTest: 0.3, eye}));
  }
  return stumps;
}

const dummy = new T.Object3D();
const placed = (x, y, z, scale = 1, turn = 0, tiltX = 0, tiltZ = 0) => {
  dummy.position.set(x, y, z);
  dummy.rotation.set(tiltX, turn, tiltZ, 'YXZ');
  dummy.scale.setScalar(scale);
  dummy.updateMatrix();
  return dummy.matrix.clone();
};

// Draw scanned props many times over. A placement is {matrix, tint, part}; without `part` every
// piece of the model is drawn there, with it only that one piece is.
export function scatter(scene, parts, placements, cast = true) {
  const colour = new T.Color(), matrix = new T.Matrix4();
  parts.forEach((part, number) => {
    const here = placements.filter(placement => placement.part === undefined || placement.part === number);
    if (!here.length) return;
    const batch = new T.InstancedMesh(part.geometry, part.material, here.length);
    here.forEach((placement, index) => {
      batch.setMatrixAt(index, matrix.multiplyMatrices(placement.matrix, part.matrix));
      batch.setColorAt(index, colour.setHex(placement.tint ?? 0xffffff));
    });
    batch.frustumCulled = false;
    batch.castShadow = batch.receiveShadow = cast;
    scene.add(batch);
  });
}

// Repeated plain shapes are batched into one draw call per shape.
export function instances(scene, geometry, material, entries, cast = false) {
  if (!entries.length) return null;
  const batch = new T.InstancedMesh(geometry, material, entries.length);
  const colour = new T.Color();
  entries.forEach(([x, y, z, sx, sy, sz, turn, tint, tilt = 0], index) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, turn, tilt, 'XYZ');
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    batch.setMatrixAt(index, dummy.matrix);
    batch.setColorAt(index, colour.setHex(tint));
  });
  batch.frustumCulled = false;
  batch.castShadow = cast;
  batch.receiveShadow = cast;
  scene.add(batch);
  return batch;
}

// Columns of dark smoke. Each is a handful of soft puffs that rise, swell, lean with the wind and fade.
function createSmoke(scene, map) {
  const puffs = [];
  const day = new T.Color(0x5d5852), doom = new T.Color(0x1d1517), tint = new T.Color();
  return {
    add(x, y, z, size, tall, count = 8) {
      for (let i = 0; i < count; i++) {
        const sprite = new T.Sprite(new T.SpriteMaterial({map, transparent: true, depthWrite: false}));
        scene.add(sprite);
        puffs.push({sprite, x, y, z, size, tall, phase: i / count + x * 0.013, pace: 0.035 + size * 0.001});
      }
    },
    update(clock, mood) {
      tint.copy(day).lerp(doom, mood);
      for (const puff of puffs) {
        const t = ((clock * puff.pace + puff.phase) % 1 + 1) % 1;
        puff.sprite.position.set(puff.x + t * t * puff.tall * 0.45, puff.y + t * puff.tall, puff.z + t * puff.tall * 0.12);
        puff.sprite.scale.setScalar(puff.size * (1 + 4.5 * t));
        puff.sprite.material.opacity = Math.sin(Math.PI * t ** 0.6) * (0.5 + 0.25 * mood);
        puff.sprite.material.color.copy(tint);
        puff.sprite.material.rotation = puff.phase * 9 + t * 1.2;
      }
    },
  };
}

function buildWarCamp(scene, {random, height, fires, smoke, assets, stumps}) {
  const {models, surface} = assets;
  const cloth = new T.MeshStandardMaterial({roughness: 1});
  const timber = surfaceMaterial(surface.planks, {tile: 2.4, wash: 1});
  const masonry = surfaceMaterial(surface.rubble, {tile: 4, wash: 0.75});
  const stakes = [], craters = [], tents = [], poles = [], flags = [], beams = [], stones = [], ranks = [];
  const rocks = [], boulders = [], crags = [], logs = [], stumpsPlaced = [], shields = [], pits = [];
  const any = () => random() * TAU;

  // Sharpened stakes mark the edges of the field, which are also the limits of the wizard's aim.
  for (const side of [-1, 1]) {
    for (let d = FIELD.near + 4; d < FIELD.far; d += 4.2) {
      const x = side * (halfWidth(d) + 2.2);
      stakes.push([x, 1, -d, 0.17, 2.6, 0.17, 0, 0xcfc2b4, -side * 0.55]);
      stakes.push([x + side * 0.8, 0.85, -d - 1.4, 0.15, 2.2, 0.15, 0, 0xb5a898, -side * 0.85]);
    }
  }
  // A hedge of stakes before the outer wall, which is where the horde piles up.
  for (let x = -15; x <= 15; x += 1.1) {
    if (Math.abs(x) < 3.2) continue;
    stakes.push([x, 0.75, -20.3 - random() * 0.8, 0.14, 2, 0.14, Math.PI / 2, 0xcfc2b4, 0.75]);
  }

  // Scanned rocks lie about the field and its edges; a few great boulders stand at the foot of the hills.
  const rockParts = [...pieces(models.rock_moss_set_01, true), ...pieces(models.rock_moss_set_02, true)];
  for (let i = 0; i < 120; i++) {
    const x = (random() - 0.5) * 250, d = 24 + random() * 130;
    const inField = Math.abs(x) < halfWidth(clamp(d, FIELD.near, FIELD.far));
    const size = inField ? 0.25 + random() * 0.4 : 0.5 + random() ** 2 * 1.6;
    rocks.push({matrix: placed(x, height(x, d) + 0.1 * size, -d, size, any(), (random() - 0.5) * 0.3), part: Math.floor(random() * rockParts.length),
      tint: random() < 0.5 ? 0xffffff : 0xd9d4cc});
  }
  for (let i = 0; i < 16; i++) {
    const d = 30 + random() * 120, side = random() < 0.5 ? -1 : 1;
    const x = side * (flatHalf(d) + 6 + random() * 40), size = 1.6 + random() * 2.6;
    boulders.push({matrix: placed(x, height(x, d) + 0.25 * size, -d, size, any(), (random() - 0.5) * 0.5, (random() - 0.5) * 0.5)});
  }
  // Bare rock breaks out of the side hills and holds up the citadel.
  for (const [x, d, size, turn] of [[-118, 96, 3.4, 0.5], [126, 118, 3, -0.7], [-142, 150, 4.2, 0.3], [150, 74, 2.6, -0.4], [-96, 62, 2.2, 0.8], [104, 58, 2, -0.9],
    [CITADEL.x - 26, CITADEL.d - 30, 5.5, 0.2], [CITADEL.x + 22, CITADEL.d - 26, 6, -0.25], [CITADEL.x - 2, CITADEL.d - 38, 4.6, 0]]) {
    crags.push({matrix: placed(x, height(x, d) - size * 2.2, -d, size, turn)});
  }
  // Felled trunks and the stumps they were cut from, along the edge of the woods.
  for (const [x, h, d] of stumps.slice(0, 60)) {
    stumpsPlaced.push({matrix: placed(x, h + 0.15, -d, 0.9 + random() * 0.7, any())});
    if (random() < 0.3) logs.push({matrix: placed(x + (random() - 0.5) * 6, h + 0.55, -d - 2 - random() * 3, 1.6 + random() * 1.2, any(), 0, (random() - 0.5) * 0.12)});
  }

  // Burnt ground where earlier assaults were broken.
  const scorch = new T.MeshBasicMaterial({map: blotTexture(random), color: 0x1a130e, transparent: true, opacity: 0.5,
    depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6});
  const blot = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  for (let i = 0; i < 12; i++) {
    const d = 26 + random() * 86, x = (random() - 0.5) * halfWidth(d) * 1.9;
    craters.push([x, d, 5 + random() * 7]);
  }
  for (const [x, d, size] of craters) {
    const mark = new T.Mesh(blot, scorch);
    mark.position.set(x, 0.12, -d);
    mark.rotation.y = any();
    mark.scale.setScalar(size);
    mark.renderOrder = 1;
    scene.add(mark);
  }

  // The litter of earlier assaults: broken timber, dropped shields and spears standing where they fell.
  for (let i = 0; i < 260; i++) {
    const d = 23 + random() * 84, x = (random() - 0.5) * halfWidth(d) * 2.3, roll = random();
    if (roll < 0.4) beams.push([x, 0.06, -d, 0.9 + random() * 1.6, 0.07, 0.16, any(), 0xe0d6c8]);
    else if (roll < 0.62) shields.push({matrix: placed(x, 0.09, -d, 1.5, any(), -Math.PI / 2 + (random() - 0.5) * 0.25, 0), tint: random() < 0.5 ? 0xffffff : 0x9a9aa6});
    else poles.push([x, 0.85, -d, 0.035, 1.9, 0.035, any(), 0x2b2119, (random() - 0.5) * 0.7]);
  }

  // Wreckage still burning beside the field.
  for (const [x, d] of [[-35, 52], [45, 74], [-52, 94]]) {
    for (let i = 0; i < 6; i++) {
      beams.push([x + (random() - 0.5) * 4, 0.5 + random(), -d + (random() - 0.5) * 4, 0.6 + random() * 3.4, 0.35 + random() * 0.4, 0.4 + random() * 0.8,
        any(), 0x8c8278, (random() - 0.5) * 1.2]);
    }
    // Only the nearest wreck carries a real light; every light costs every pixel a little.
    fires.add(x, 1.5, -d, 2.2, d < 60 ? 420 : 0);
    smoke.add(x, 3, -d, 4, 46);
  }

  // The camp: tents, standards and cooking fires under a pall of smoke.
  for (const [cx, cd] of [[-72, 122], [-50, 142], [66, 126], [86, 146], [40, 148], [-96, 150]]) {
    for (let i = 0; i < 8; i++) {
      const x = cx + (random() - 0.5) * 26, d = cd + (random() - 0.5) * 16, size = 2 + random() * 1.4;
      tents.push([x, height(x, d) + size * 0.62, -d, size, size * 1.25, size, any(), random() < 0.3 ? 0x6e2a20 : random() < 0.5 ? 0x9a8c72 : 0x7d7260]);
    }
    poles.push([cx, 4.5, -cd, 0.12, 9, 0.12, 0, 0x2b2119]);
    flags.push([cx + 1.3, 7.9, -cd, 2.6, 1.7, 0.06, 0, 0x8f1d15]);
    pits.push({matrix: placed(cx + 4, height(cx + 4, cd + 3) + 0.3, -cd - 3, 2.2, any())});
    fires.add(cx + 4, 1, -cd - 3, 1.5);
    smoke.add(cx + 4, 2, -cd - 3, 5, 70);
  }

  // Ranks of the host still waiting their turn, each company under its standard.
  for (const [cx, cd] of [[-46, 116], [-27, 124], [-64, 134], [24, 118], [44, 128], [-12, 136], [14, 140], [62, 112], [-84, 116], [30, 152]]) {
    for (let row = 0; row < 6; row++) {
      for (let column = 0; column < 9; column++) {
        const shade = 0.7 + random() * 0.5;
        ranks.push([cx + (column - 4) * 1.5 + (random() - 0.5) * 0.5, 0, -(cd + row * 1.9 + (random() - 0.5) * 0.5),
          1.25, 2.5 + random() * 0.4, 0, [shade, shade, shade]]);
      }
    }
    poles.push([cx, 3.6, -cd + 1, 0.1, 7.2, 0.1, 0, 0x2b2119]);
    flags.push([cx + 1, 6.4, -cd + 1, 2, 1.3, 0.05, 0, 0x8f1d15]);
  }

  // Siege towers and trebuchets drawn up behind the ranks.
  for (const side of [-1, 1]) {
    const x = side * 33, d = 128, lean = 0.12 * side;
    beams.push([x, 8.5, -d, 6, 17, 6, lean, 0xffffff], [x, 17.6, -d, 7.6, 0.8, 7.6, lean, 0xfff4e4],
      [x, 20.3, -d + 3.2, 7, 4.6, 0.5, lean, 0xffffff], [x, 1, -d, 7.4, 2, 7.4, lean, 0xc9beb2]);
  }
  for (const [x, d] of [[-54, 137], [52, 140], [-18, 146]]) {
    for (const side of [-1, 1]) {
      beams.push([x + side * 1.7, 0.3, -d, 0.5, 0.5, 8, 0, 0xffffff], [x + side * 1.7, 3.2, -d, 0.45, 6.4, 0.45, 0, 0xffffff],
        [x + side * 1.7, 2.6, -d + 2, 0.4, 6, 0.4, Math.PI / 2, 0xe2d8cc, 0.6], [x + side * 1.7, 2.6, -d - 2, 0.4, 6, 0.4, Math.PI / 2, 0xe2d8cc, -0.6]);
    }
    beams.push([x, 6.4, -d, 4.2, 0.4, 0.4, 0, 0xc9beb2], [x, 7.6, -d - 1.6, 11.5, 0.42, 0.42, Math.PI / 2, 0xffffff, 0.5]);
    stones.push([x, 4.4, -d + 3.2, 1.7, 1.9, 1.7, 0, 0x8d8a88]);
  }

  // The bridge that carries the road over the river.
  const span = riverAt(0);
  stones.push([0, 0.2, -span, 7.5, 1.1, 30, 0, 0xffffff], [-3.6, 1.2, -span, 0.6, 1, 30, 0, 0xe6e2dc], [3.6, 1.2, -span, 0.6, 1, 30, 0, 0xe6e2dc]);
  for (const offset of [-8, 0, 8]) stones.push([0, -1.6, -span + offset, 7.5, 3, 2.4, 0, 0xd0ccc6]);

  instances(scene, new T.ConeGeometry(1, 1, 6), timber, stakes, true);
  instances(scene, new T.ConeGeometry(1, 1, 7), cloth, tents);
  instances(scene, new T.CylinderGeometry(1, 1, 1, 5), cloth, poles);
  instances(scene, new T.BoxGeometry(1, 1, 1), cloth, flags);
  instances(scene, new T.BoxGeometry(1, 1, 1), timber, beams, true);
  instances(scene, new T.BoxGeometry(1, 1, 1), masonry, stones, true);
  scatter(scene, rockParts, rocks);
  scatter(scene, pieces(models.boulder_01), boulders);
  scatter(scene, pieces(models.mountainside), crags);
  scatter(scene, pieces(models.tree_stump_01), stumpsPlaced);
  scatter(scene, pieces(models.dead_tree_trunk_02), logs);
  scatter(scene, pieces(models.kite_shield), shields, false);
  scatter(scene, pieces(models.stone_fire_pit), pits, false);
  const soldier = new T.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  soldier.attributes.normal.array.fill(0);
  for (let i = 1; i < soldier.attributes.normal.array.length; i += 3) soldier.attributes.normal.array[i] = 1;
  cards(scene, soldier, cutout(paintSoldier(random), [40, 40, 44]), ranks, {alphaTest: 0.5});
}

function buildCitadel(scene, height, random, surface) {
  const stone = surfaceMaterial(surface.rubble, {tile: 11, tint: 0x5d5964, wash: 0.35});
  const base = height(CITADEL.x, CITADEL.d) - 4;
  // Its windows only burn once a boss has woken the place.
  const lit = new T.MeshBasicMaterial({color: 0x000000});
  for (const [dx, tall, width] of [[0, 62, 9], [-16, 44, 7], [15, 50, 8], [-30, 30, 11], [31, 34, 10], [6, 38, 15], [-9, 28, 24], [48, 22, 8], [-48, 20, 9]]) {
    const keep = new T.Mesh(new T.BoxGeometry(width, tall, width), stone);
    keep.position.set(CITADEL.x + dx, base + tall / 2, -CITADEL.d);
    const spire = new T.Mesh(new T.ConeGeometry(width * 0.72, tall * 0.3, 4), stone);
    spire.position.set(CITADEL.x + dx, base + tall * 1.15, -CITADEL.d);
    spire.rotation.y = Math.PI / 4;
    scene.add(keep, spire);
    for (let i = 0; i < 3; i++) {
      const window = new T.Mesh(new T.BoxGeometry(0.9, 2.2, 0.3), lit);
      window.position.set(CITADEL.x + dx + (random() - 0.5) * width * 0.6, base + tall * (0.45 + random() * 0.5), -CITADEL.d + width / 2 + 0.2);
      scene.add(window);
    }
  }
  return lit;
}

// Which way a direction points in a panorama, shared by the backdrop and the lighting copy of the sky.
const SKY_COMMON = `
uniform float mood, turn;
varying vec3 vDir;
vec2 panorama(vec3 d) { return vec2(atan(d.z, d.x) / 6.2831853 + 0.5 - turn, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5); }
float luma(vec3 c) { return dot(c, vec3(0.3, 0.59, 0.11)); }`;
const SKY_VERTEX = 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
// The backdrop: a photographed afternoon by default, and a photographed overcast regraded to
// embers and soot for as long as a boss is on the field.
const SKY_FRAGMENT = SKY_COMMON + `
uniform sampler2D dayMap, stormMap;
uniform float time, flash;
uniform vec2 band;
uniform vec3 moon, haze;
void main() {
  vec3 d = normalize(vDir);
  vec2 uv = panorama(d);
  uv.y = (degrees(asin(clamp(d.y, -1.0, 1.0))) - band.x) / (band.y - band.x);
  vec3 day = texture2D(dayMap, uv).rgb;
  day *= 1.0 + 1.5 * luma(day) * luma(day);
  vec3 cloud = texture2D(stormMap, uv + vec2(time * 0.0005, 0.0)).rgb;
  float weight = smoothstep(0.05, 0.5, luma(cloud));
  float low = pow(1.0 - clamp(d.y, 0.0, 1.0), 6.0);
  vec3 storm = mix(vec3(0.012, 0.01, 0.02), vec3(0.7, 0.12, 0.035), weight * (0.25 + 0.75 * low));
  storm += vec3(1.0, 0.22, 0.04) * low * low * 0.3;
  float toMoon = max(dot(d, moon), 0.0);
  storm += vec3(1.0, 0.13, 0.04) * (pow(toMoon, 9.0) * 0.3 + smoothstep(0.9987, 0.99886, toMoon) * 2.2 * (1.0 - 0.6 * weight));
  storm += vec3(0.5, 0.6, 1.0) * flash * (0.2 + 1.6 * weight);
  vec3 colour = mix(day, storm, mood);
  colour = mix(colour, haze, 1.0 - smoothstep(-0.01, 0.05, d.y) * 0.95);
  gl_FragColor = vec4(colour, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
// What the sky and the ground throw onto everything as soft light.
const LIGHT_FRAGMENT = SKY_COMMON + `
uniform sampler2D dayLight, stormLight;
void main() {
  vec3 d = normalize(vDir);
  vec2 uv = panorama(d);
  float low = pow(1.0 - clamp(d.y, 0.0, 1.0), 4.0);
  vec3 gloom = luma(texture2D(stormLight, uv).rgb) * mix(vec3(0.07, 0.065, 0.11), vec3(0.55, 0.11, 0.04), low);
  vec3 sky = mix(texture2D(dayLight, uv).rgb, gloom, mood);
  vec3 ground = mix(vec3(0.17, 0.18, 0.1), vec3(0.035, 0.018, 0.014), mood);
  gl_FragColor = vec4(mix(ground, sky, smoothstep(-0.1, 0.03, d.y)), 1.0);
}`;

export function createScenery(scene, {renderer, assets, random, fires, eye}) {
  const noise = createNoise(4711);
  const height = createHeights(noise);
  const {sky: skies, manifest} = assets;
  // Turn the panoramas so that the photographed sun stands where the game's sun does.
  const turn = Math.atan2(SUN.z, SUN.x) / TAU + 0.5 - manifest.sky.day.sunU;
  const shared = {mood: {value: 0}, turn: {value: turn}};
  const uniforms = {...shared, time: {value: 0}, flash: {value: 0}, moon: {value: MOON}, haze: {value: new T.Color()},
    band: {value: new T.Vector2(...manifest.sky.band)}, dayMap: {value: skies.day}, stormMap: {value: skies.storm}};
  const sky = new T.Mesh(new T.SphereGeometry(1150, 48, 24),
    new T.ShaderMaterial({uniforms, vertexShader: SKY_VERTEX, fragmentShader: SKY_FRAGMENT, side: T.BackSide, depthWrite: false, fog: false}));
  sky.position.copy(eye);
  sky.renderOrder = -10;
  scene.add(sky);

  // A second, tiny scene holds only the sky as a light source. It is re-read whenever the mood moves.
  const lightScene = new T.Scene();
  lightScene.add(new T.Mesh(new T.SphereGeometry(50, 32, 16), new T.ShaderMaterial({uniforms: {...shared, dayLight: {value: skies.dayLight},
    stormLight: {value: skies.stormLight}}, vertexShader: SKY_VERTEX, fragmentShader: LIGHT_FRAGMENT, side: T.BackSide})));
  const prefilter = new T.PMREMGenerator(renderer);
  let surround = null, litMood = -1;
  function relight(mood) {
    if (Math.abs(mood - litMood) < 0.03 && surround) return;
    litMood = mood;
    const next = prefilter.fromScene(lightScene, 0, 1, 200);
    scene.environment = next.texture;
    surround?.dispose();
    surround = next;
  }

  buildGround(scene, noise, height, assets.surface);
  const ripples = assets.surface.snow.normalMap.clone();
  const water = new T.MeshStandardMaterial({color: 0x5d88b3, roughness: 0.12, metalness: 0.4, side: T.DoubleSide, normalMap: ripples,
    normalScale: new T.Vector2(0.45, 0.45)});
  const course = [], reach = [];
  for (let x = -520; x <= 520; x += 8) {
    course.push(x, -1.25, -(riverAt(x) - 9), x, -1.25, -(riverAt(x) + 9));
    reach.push(x / 14, 0, x / 14, 18 / 14);
  }
  const ribbon = new T.BufferGeometry();
  ribbon.setAttribute('position', new T.Float32BufferAttribute(course, 3));
  ribbon.setAttribute('uv', new T.Float32BufferAttribute(reach, 2));
  const strip = [];
  for (let i = 0; i + 3 < course.length / 3; i += 2) strip.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
  ribbon.setIndex(strip);
  ribbon.computeVertexNormals();
  scene.add(new T.Mesh(ribbon, water));

  const trees = growTrees(renderer, assets.foliage, manifest.foliage.fir, random);
  const stumps = buildForests(scene, noise, height, random, trees, eye);
  const smoke = createSmoke(scene, blotTexture(random));
  buildWarCamp(scene, {random, height, fires, smoke, assets, stumps});
  const windows = buildCitadel(scene, height, random, assets.surface);
  const fairWater = new T.Color(0x5d88b3), foulWater = new T.Color(0x4a1a14), ember = new T.Color(0xff4a1e);

  return {
    height,
    update(clock, mood, flash, haze) {
      shared.mood.value = mood;
      uniforms.time.value = clock;
      uniforms.flash.value = flash;
      uniforms.haze.value.copy(haze);
      relight(mood);
      water.color.copy(fairWater).lerp(foulWater, mood);
      ripples.offset.set(clock * 0.02, clock * 0.006);
      windows.color.copy(ember).multiplyScalar(mood * 3);
      smoke.update(clock, mood);
    },
  };
}
