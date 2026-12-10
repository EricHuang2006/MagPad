import * as T from '../../river-run/vendor/three/three.module.min.js';
import {grimeTexture, standardCanvas} from './textures.js';
import {pieces} from './assets.js';
import {metreUvs, surfaceMaterial} from './materials.js';
import {instances, scatter} from './scenery.js';

// The castle as seen from the top of its main wall. The wizard's own battlements run along the
// bottom of the view. Below and in front are two round bastions, then the low outer wall with its
// gate towers, which is what the horde is trying to break.
const TAU = Math.PI * 2;
export const WALL = {top: 28.7, merlon: 0.65, face: -1.9, bastion: 21};
const FLAG = {long: 3.8, tall: 2.4};

export function buildCastle(scene, {random, fires, assets}) {
  const {surface, models} = assets;
  const grime = grimeTexture(random);
  // Dressed blocks for the great wall, rougher coursed stone for the outworks, flags underfoot.
  const ashlar = surfaceMaterial(surface.blocks, {tile: 3.4, grime, wash: 0.7, tint: 0xe9edf2});
  const coursed = surfaceMaterial(surface.rubble, {tile: 4.2, grime, wash: 0.65, tint: 0xdfe3e8});
  const rounded = surfaceMaterial(surface.rubble, {tile: 4.2, grime, wash: 0.65, tint: 0xdfe3e8, world: false});
  const flags = surfaceMaterial(surface.paving, {tile: 3, grime, wash: 0.6, tint: 0xc9ccd2});
  const slate = surfaceMaterial(surface.slates, {tile: 3, world: false, wash: 0.9});
  const timber = surfaceMaterial(surface.planks, {tile: 1.6, wash: 1});
  const iron = new T.MeshStandardMaterial({color: 0x26242a, roughness: 0.5, metalness: 0.6});
  // A standard is cloth, and cloth is never still: the wind runs down it from the pole in waves
  // that grow toward the free end, it sags when the gust drops, and its shadow moves with it.
  const wind = {value: 0};
  const billow = shader => {
    shader.uniforms.flagClock = wind;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
      uniform float flagClock;
      vec3 flagWave(vec3 p, out vec2 slope) {
        float seed = modelMatrix[3].x;
        float u = p.x / ${FLAG.long.toFixed(1)};
        float pin = u * (0.3 + 0.7 * u);
        float gust = 0.72 + 0.28 * sin(flagClock * 0.6 + seed) * sin(flagClock * 0.23 + seed * 0.7);
        float a = p.x * 2.0 - flagClock * 5.4 * gust + p.y * 0.7 + seed;
        float b = p.x * 4.4 - flagClock * 8.3 * gust - p.y * 1.5 + seed * 2.0;
        float wave = (sin(a) * 0.3 + sin(b) * 0.1) * gust;
        slope.x = (cos(a) * 0.6 + cos(b) * 0.44) * gust * pin + wave * (0.3 + 1.4 * u) / ${FLAG.long.toFixed(1)};
        slope.y = (cos(a) * 0.21 - cos(b) * 0.15) * gust * pin;
        p.z += wave * pin;
        p.y -= u * u * 0.9 * (1.0 - gust) + u * 0.12;
        p.x -= u * u * 0.4 * (1.0 - gust);
        return p;
      }`)
      .replace('#include <beginnormal_vertex>', 'vec2 flagSlope; flagWave(position, flagSlope); vec3 objectNormal = normalize(vec3(-flagSlope.x, -flagSlope.y, 1.0));')
      // The shadow pass skips the normal, so the position is worked out on its own line.
      .replace('#include <begin_vertex>', 'vec2 flagTilt; vec3 transformed = flagWave(position, flagTilt);');
  };
  const weave = standardCanvas(random);
  const cloth = new T.MeshStandardMaterial({map: weave, side: T.DoubleSide, alphaTest: 0.5, roughness: 0.82});
  cloth.onBeforeCompile = billow;
  const clothShadow = new T.MeshDepthMaterial({depthPacking: T.RGBADepthPacking, map: weave, alphaTest: 0.5, side: T.DoubleSide});
  clothShadow.onBeforeCompile = billow;
  const gilt = new T.MeshStandardMaterial({color: 0xcfa24e, roughness: 0.34, metalness: 1});
  const flagGeometry = new T.PlaneGeometry(FLAG.long, FLAG.tall, 30, 12).translate(FLAG.long / 2, 0, 0);
  const lit = mesh => {
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  function block([width, height, depth], at, material = coursed) {
    const mesh = new T.Mesh(new T.BoxGeometry(width, height, depth), material);
    mesh.position.set(...at);
    return lit(mesh);
  }
  function drum(x, z, radius, top) {
    const geometry = metreUvs(new T.CylinderGeometry(radius, radius * 1.06, top + 1, 40), radius * TAU, top + 1, 4.2);
    const mesh = new T.Mesh(geometry, [rounded, flags, flags]);
    mesh.position.set(x, (top - 1) / 2, z);
    return lit(mesh);
  }
  const merlons = [], caps = [], banners = [];
  const tone = () => [0xffffff, 0xeeeeee, 0xdcdcdc][Math.floor(random() * 3)];

  // A ring of merlons around the top of a round tower.
  function crown(x, z, radius, top, count) {
    for (let i = 0; i < count; i++) {
      const angle = TAU * (i + 0.5) / count;
      merlons.push([x + Math.cos(angle) * radius, top + 0.45, z + Math.sin(angle) * radius, radius * TAU / count * 0.56, 0.9, 0.6, Math.PI / 2 - angle, tone()]);
    }
  }
  function brazier(x, y, z, size, strength) {
    const bowl = new T.Mesh(new T.CylinderGeometry(size * 0.8, size * 0.4, size * 0.5, 10), iron);
    bowl.position.set(x, y + size * 0.55, z);
    const stand = new T.Mesh(new T.CylinderGeometry(size * 0.12, size * 0.3, size * 0.5, 6), iron);
    stand.position.set(x, y + size * 0.2, z);
    scene.add(bowl, stand);
    fires.add(x, y + size * 1.1, z, size, strength);
  }
  function standard(x, base, z, tall) {
    const pole = new T.Mesh(new T.CylinderGeometry(0.085, 0.13, tall, 8), timber);
    pole.position.set(x, base + tall / 2, z);
    pole.castShadow = true;
    // A gilded spearhead over a ball, and the two rings the cloth is laced to.
    const head = new T.Mesh(new T.ConeGeometry(0.13, 0.7, 4), gilt), ball = new T.Mesh(new T.SphereGeometry(0.15, 10, 8), gilt);
    head.position.set(x, base + tall + 0.5, z);
    ball.position.set(x, base + tall + 0.08, z);
    const top = base + tall - 0.35;
    for (const y of [top, top - FLAG.tall]) {
      const ring = new T.Mesh(new T.TorusGeometry(0.13, 0.03, 6, 12).rotateX(Math.PI / 2), gilt);
      ring.position.set(x, y, z);
      scene.add(ring);
    }
    const flag = new T.Mesh(flagGeometry, cloth);
    flag.position.set(x, top - FLAG.tall / 2, z);
    // The wind blows out over the field and a little to the left.
    flag.rotation.y = 2.03;
    flag.customDepthMaterial = clothShadow;
    flag.castShadow = true;
    flag.frustumCulled = false;
    scene.add(pole, head, ball, flag);
    banners.push(flag);
  }

  // The main wall under the wizard's feet. Its battlements leave a gap straight ahead.
  block([90, WALL.top + 1, 5], [0, (WALL.top - 1) / 2, WALL.face + 2.5], ashlar);
  for (let x = 3.45; x < 44; x += 2.3) {
    for (const side of [-1, 1]) {
      merlons.push([side * x, WALL.top + WALL.merlon / 2, WALL.face + 0.35, 1.3, WALL.merlon, 0.7, 0, tone()]);
      caps.push([side * x, WALL.top + WALL.merlon + 0.05, WALL.face + 0.35, 1.42, 0.1, 0.82, 0, 0xffffff]);
    }
  }

  // The yard between the main wall and the outer wall.
  const yard = new T.Mesh(new T.PlaneGeometry(84, 13.2).rotateX(-Math.PI / 2), flags);
  yard.position.set(0, 0.06, -8.5);
  yard.receiveShadow = true;
  scene.add(yard);

  // Two bastions stand forward of the wall, lower than the wizard, each with a fire, a standard
  // and the stores of the men who hold it.
  const barrels = pieces(models.wooden_barrels_01, true).filter(part => /barrel0\d$/.test(part.name));
  const crate = pieces(models.wooden_crate_01);
  const stores = [], crates = [];
  for (const side of [-1, 1]) {
    const x = side * 14, z = -7;
    drum(x, z, 5.5, WALL.bastion);
    crown(x, z, 5.15, WALL.bastion, 15);
    brazier(x + side * 1.2, WALL.bastion, z + 1.5, 1, 110);
    // Each stands where its cloth streams across the corner of the view without hiding the field.
    standard(x + (side < 0 ? 2.8 : 0.8), WALL.bastion, z - (side < 0 ? 3.3 : 3.9), 7.6);
    for (const [dx, dz, part] of [[-2.4, 2.2, 0], [-3.2, 1.2, 1], [-2.2, 1.1, 0], [2.6, -2.4, 1]]) {
      stores.push({matrix: new T.Matrix4().makeRotationY(random() * TAU).scale(new T.Vector3(1.25, 1.25, 1.25)).setPosition(x + side * dx, WALL.bastion, z + dz), part});
    }
    for (const [dx, dz, lift] of [[-0.8, 3.1, 0], [-0.6, 3.2, 0.42], [3.2, 0.4, 0]]) {
      crates.push({matrix: new T.Matrix4().makeRotationY(random() * 0.8).scale(new T.Vector3(1.5, 1.5, 1.5)).setPosition(x + side * dx, WALL.bastion + lift * 1.5, z + dz)});
    }
  }
  scatter(scene, barrels, stores);
  scatter(scene, crate, crates);

  // The outer wall, its gatehouse and the towers that flank it.
  block([86, 3.6, 3], [0, 1.8, -16.5]);
  for (let x = 0.95; x < 42; x += 1.9) {
    for (const side of [-1, 1]) merlons.push([side * x, 3.95, -17.7, 1.05, 0.7, 0.55, 0, tone()]);
  }
  block([9.6, 5.2, 4.2], [0, 2.6, -16.7]);
  for (const x of [-3.6, -1.2, 1.2, 3.6]) merlons.push([x, 5.55, -18.5, 1.3, 0.7, 0.55, 0, tone()]);
  // The great door, seen from the yard side.
  scatter(scene, pieces(models.large_castle_door), [{matrix: new T.Matrix4().makeScale(1.5, 1.5, 1.5).setPosition(0, 0.06, -14.55)}]);
  for (const side of [-1, 1]) {
    drum(side * 6.2, -17, 2.5, 6);
    crown(side * 6.2, -17, 2.25, 6, 9);
    brazier(side * 6.2, 6, -17, 1.1, 240);
    drum(side * 20.5, -16.6, 2.9, 11);
    const rim = lit(new T.Mesh(metreUvs(new T.CylinderGeometry(3.35, 3.05, 0.8, 32), 3.35 * TAU, 0.8, 4.2), rounded));
    rim.position.set(side * 20.5, 11.2, -16.6);
    const roof = lit(new T.Mesh(metreUvs(new T.ConeGeometry(3.7, 5.6, 32), 3.7 * TAU, 6.7, 3), slate));
    roof.position.set(side * 20.5, 14.4, -16.6);
    const finial = new T.Mesh(new T.CylinderGeometry(0.05, 0.05, 2.2, 5), iron);
    finial.position.set(side * 20.5, 18.2, -16.6);
    scene.add(finial);
  }

  for (const batch of [instances(scene, new T.BoxGeometry(1, 1, 1), ashlar, merlons, true), instances(scene, new T.BoxGeometry(1, 1, 1), flags, caps, true)]) {
    batch.receiveShadow = true;
  }
  return {
    banners,
    update(clock) {
      wind.value = clock;
      // The wind veers a little, and the standards swing with it.
      for (const [index, banner] of banners.entries()) banner.rotation.y = 2.03 + Math.sin(clock * 0.5 + index * 1.7) * 0.14;
    },
  };
}
