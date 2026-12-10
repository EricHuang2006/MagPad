import * as T from '../../river-run/vendor/three/three.module.min.js';
import {mergeGeometries} from '../../river-run/vendor/three/addons/utils/BufferGeometryUtils.js';

// Trees. Each kind is grown once as a full model from photographed sprigs and bark (a couple of
// thousand small cards), lit from the sun's side and photographed into a texture. The forests
// then draw that picture on upright cards turned to face the wizard, who never leaves the wall.
// All sizes here are in tree heights: a tree stands from y = 0 to about y = 1.
const TAU = Math.PI * 2;
const UP = new T.Vector3(0, 1, 0);
// The leafy twig in the broadleaf atlas, found by eye: the atlas mask does not separate it cleanly.
const LEAF_TWIG = {u: 0.552, v: 0.325, w: 0.313, h: 0.636, stem: 0.705};

function cardBuilder() {
  const position = [], normal = [], uv = [], color = [], index = [];
  const side = new T.Vector3(), corner = new T.Vector3();
  return {
    // A card rooted at `base`, growing along `along`, lying in the plane whose normal is `face`.
    add(base, along, face, length, rect, shadeNormal, tint, flip) {
      const width = length * rect.w / rect.h;
      const stem = (rect.stem - rect.u) / rect.w;
      const left = width * (flip ? 1 - stem : stem), right = width - left;
      side.crossVectors(along, face).normalize();
      const start = position.length / 3;
      for (const [across, up, s, t] of [[-left, 0, 0, 0], [right, 0, 1, 0], [right, length, 1, 1], [-left, length, 0, 1]]) {
        corner.copy(base).addScaledVector(side, across).addScaledVector(along, up);
        position.push(corner.x, corner.y, corner.z);
        normal.push(shadeNormal.x, shadeNormal.y, shadeNormal.z);
        uv.push(rect.u + rect.w * (flip ? 1 - s : s), rect.v + rect.h * t);
        color.push(tint[0], tint[1], tint[2]);
      }
      index.push(start, start + 1, start + 2, start, start + 2, start + 3);
    },
    build() {
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
      geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
      geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
      geometry.setAttribute('color', new T.Float32BufferAttribute(color, 3));
      geometry.setIndex(index);
      return geometry;
    },
  };
}

// A tapering length of wood from a to b.
function limb(a, b, startRadius, endRadius, sides = 6) {
  const span = new T.Vector3().subVectors(b, a);
  const length = span.length();
  const geometry = new T.CylinderGeometry(endRadius, startRadius, length, sides, 1, true);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * length * 6);
  geometry.translate(0, length / 2, 0);
  geometry.applyQuaternion(new T.Quaternion().setFromUnitVectors(UP, span.divideScalar(length || 1)));
  geometry.translate(a.x, a.y, a.z);
  return geometry;
}

const wander = random => new T.Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(2);

function growFir(random, sprigs) {
  const cards = cardBuilder(), wood = [limb(new T.Vector3(), new T.Vector3(0, 1, 0), 0.017, 0.002, 8)];
  const whorls = 23 + Math.floor(random() * 6);
  const along = new T.Vector3(), face = new T.Vector3(), shade = new T.Vector3(), point = new T.Vector3(), tangent = new T.Vector3(), across = new T.Vector3();
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1);
    const y = 0.12 + 0.86 * t ** 0.92;
    const count = t > 0.9 ? 4 : 5 + Math.floor(random() * 3);
    // Low boughs droop under their own weight; the ones near the top still reach upward.
    const pitch = -0.4 + 0.9 * t;
    for (let k = 0; k < count; k++) {
      const turn = TAU * (k + random() * 0.7) / count + i * 2.4;
      const out = new T.Vector3(Math.cos(turn), 0, Math.sin(turn));
      const reach = (0.235 * (1 - t) ** 0.8 + 0.014) * (0.72 + random() * 0.45);
      const slope = Math.tan(pitch + (random() - 0.5) * 0.25), sag = 0.3 * reach;
      const at = s => point.copy(out).multiplyScalar(reach * s).setY(y + reach * s * slope - sag * s * s).clone();
      wood.push(limb(at(0), at(0.5), 0.0042 * (1.2 - t), 0.0026, 4), limb(at(0.5), at(1), 0.0026, 0.0008, 4));
      const size = Math.min(0.085, Math.max(0.032, reach * 0.52));
      const step = size * 0.42 / reach;
      for (let s = 0.16; s <= 1.001; s += step) {
        const here = at(Math.min(1, s));
        tangent.subVectors(at(Math.min(1, s + 0.05)), at(Math.max(0, s - 0.05))).normalize();
        across.crossVectors(UP, tangent).normalize();
        const tip = s + step > 1;
        for (const hand of tip ? [0] : [-1, 1]) {
          const splay = hand * (0.75 + random() * 0.4);
          along.copy(tangent).multiplyScalar(Math.cos(splay)).addScaledVector(across, Math.sin(splay)).addScaledVector(UP, (random() - 0.6) * 0.3).normalize();
          face.copy(UP).addScaledVector(wander(random), 0.3).normalize();
          shade.copy(out).multiplyScalar(0.55).addScaledVector(UP, 0.72).addScaledVector(wander(random), 0.14).normalize();
          // Needles deep inside the tree and low on it see less sky.
          const light = (0.46 + 0.54 * s) * (0.78 + 0.22 * t) * (0.82 + random() * 0.3);
          const warm = 0.94 + random() * 0.12;
          cards.add(here, along, face, size * (tip ? 1.25 : 0.8 + random() * 0.45), sprigs[Math.floor(random() * sprigs.length)], shade,
            [light * warm, light, light * (0.92 + random() * 0.1)], random() < 0.5);
        }
      }
    }
  }
  return {cards: cards.build(), wood: mergeGeometries(wood)};
}

function growBroadleaf(random, leafy) {
  const cards = cardBuilder(), wood = [], tips = [];
  const centre = new T.Vector3(0, 0.63, 0);
  function grow(from, heading, length, radius, depth) {
    const to = from.clone().addScaledVector(heading, length);
    wood.push(limb(from, to, radius, radius * 0.66, depth > 1 ? 7 : 5));
    if (!depth) {
      tips.push(to);
      return;
    }
    const children = 2 + (random() < 0.55 ? 1 : 0);
    for (let n = 0; n < children; n++) {
      grow(to, heading.clone().addScaledVector(wander(random), 0.62).addScaledVector(UP, 0.14).normalize(), length * (0.66 + random() * 0.16), radius * 0.6, depth - 1);
    }
  }
  const lean = new T.Vector3((random() - 0.5) * 0.12, 1, (random() - 0.5) * 0.12).normalize();
  const fork = new T.Vector3().addScaledVector(lean, 0.27 + random() * 0.07);
  wood.push(limb(new T.Vector3(), fork, 0.042, 0.03, 9));
  const boughs = 4 + Math.floor(random() * 2);
  for (let n = 0; n < boughs; n++) {
    const turn = TAU * (n + random() * 0.6) / boughs;
    grow(fork, new T.Vector3(Math.cos(turn), 0.55 + random() * 0.75, Math.sin(turn)).normalize(), 0.17 + random() * 0.05, 0.022, 3);
  }
  const along = new T.Vector3(), face = new T.Vector3(), shade = new T.Vector3(), at = new T.Vector3();
  if (leafy) {
    for (const tip of tips) {
      const spread = 0.075 + random() * 0.05;
      for (let n = 0; n < 24; n++) {
        const off = wander(random).normalize().multiplyScalar(spread * (0.35 + 0.65 * random()));
        at.copy(tip).add(off);
        const outward = at.clone().sub(centre);
        const depth = Math.min(1, outward.length() / 0.4);
        along.copy(off).normalize().addScaledVector(outward.normalize(), 0.7).addScaledVector(UP, -0.25).addScaledVector(wander(random), 0.35).normalize();
        face.copy(wander(random)).normalize();
        shade.copy(outward).addScaledVector(off, 5).addScaledVector(UP, 0.45).normalize();
        const light = (0.34 + 0.7 * depth * depth) * (0.8 + random() * 0.32);
        cards.add(at, along, face, 0.085 + random() * 0.045, LEAF_TWIG, shade, [light * (0.9 + random() * 0.14), light, light * 0.9], random() < 0.5);
      }
    }
  }
  return {cards: leafy ? cards.build() : null, wood: mergeGeometries(wood)};
}

// Photograph a grown tree into a texture: colour with its own shading baked in, and a cut-out mask.
function photograph(renderer, {cards, wood}, {atlas, bark, barkTint, leafTint, aspect, pixels}) {
  const scene = new T.Scene();
  const trunk = new T.Mesh(wood, new T.MeshLambertMaterial({map: bark, color: barkTint}));
  trunk.castShadow = trunk.receiveShadow = true;
  scene.add(trunk);
  const disposable = [wood, trunk.material];
  if (cards) {
    const leaves = new T.Mesh(cards, new T.MeshLambertMaterial({map: atlas, alphaTest: 0.5, side: T.DoubleSide, vertexColors: true, color: leafTint}));
    leaves.customDepthMaterial = new T.MeshDepthMaterial({depthPacking: T.RGBADepthPacking, map: atlas, alphaTest: 0.5});
    leaves.castShadow = leaves.receiveShadow = true;
    scene.add(leaves);
    disposable.push(cards, leaves.material, leaves.customDepthMaterial);
  }
  // The same side-light as the battlefield, at strengths that leave a fully lit leaf at its own colour.
  const sun = new T.DirectionalLight(0xfff1d8, Math.PI * 0.92);
  sun.position.set(-1.5, 1.55, 0.85);
  sun.target.position.set(0, 0.5, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, {left: -0.9, right: 0.9, top: 0.9, bottom: -0.9, near: 0.2, far: 6});
  sun.shadow.bias = -0.0015;
  sun.shadow.normalBias = 0.004;
  scene.add(sun, sun.target, new T.HemisphereLight(0xc4d8ff, 0x4d4a36, Math.PI * 0.36));

  // Seen a little from above, as the trees are from the wall.
  const tilt = 0.17, half = 0.52;
  const camera = new T.OrthographicCamera(-half * aspect, half * aspect, half, -half, 0.1, 10);
  camera.position.set(0, 0.5 + 4 * Math.sin(tilt), 4 * Math.cos(tilt));
  camera.lookAt(0, 0.5, 0);
  const target = new T.WebGLRenderTarget(Math.round(pixels * aspect), pixels, {type: T.HalfFloatType, samples: 4, generateMipmaps: true,
    minFilter: T.LinearMipmapLinearFilter, magFilter: T.LinearFilter});
  const colour = new T.Color(), alpha = renderer.getClearAlpha();
  renderer.getClearColor(colour);
  renderer.setRenderTarget(target);
  renderer.setClearColor(cards ? 0x1d2a14 : 0x2a2520, 0);
  renderer.clear();
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.setClearColor(colour, alpha);
  for (const item of disposable) item.dispose();
  sun.shadow.map?.dispose();
  target.texture.anisotropy = 4;
  return target.texture;
}

// Pictures of every kind of tree in the valley, a few individuals of each: [texture, width / height].
export function growTrees(renderer, foliage, sprigRects, random) {
  const sprigs = sprigRects.filter(rect => rect.w > 0.1);
  const fir = () => [photograph(renderer, growFir(random, sprigs),
    {atlas: foliage.fir, bark: foliage.barkColour, barkTint: 0x8a7a68, leafTint: 0xc9e0b4, aspect: 0.5, pixels: 1024}), 0.5];
  const broadleaf = () => [photograph(renderer, growBroadleaf(random, true),
    {atlas: foliage.leaf, bark: foliage.barkColour, barkTint: 0x7d7468, leafTint: 0xa9c486, aspect: 0.9, pixels: 768}), 0.9];
  const snag = () => [photograph(renderer, growBroadleaf(random, false),
    {atlas: null, bark: foliage.barkColour, barkTint: 0xb0a898, aspect: 0.9, pixels: 512}), 0.9];
  return {firs: [fir(), fir(), fir()], broadleaves: [broadleaf(), broadleaf()], snags: [snag(), snag()]};
}
