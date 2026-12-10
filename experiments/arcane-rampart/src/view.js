import * as T from '../../river-run/vendor/three/three.module.min.js';
import {FIELD, KINDS, basicInterval, basicRadius, clampAim, halfWidth, inAim, spellStats} from './world.js';
import {SPELLS} from './grimoire.js';
import {buildCreature, prepareCreatures} from './creatures.js';
import {spike, tickSkins, tube} from './sculpt.js';
import {glowTexture, seeded} from './textures.js';
import {loadAssets} from './assets.js';
import {SUN, createScenery} from './scenery.js';
import {buildCastle} from './castle.js';
import {createEffects} from './effects.js';
import {EffectComposer} from '../../river-run/vendor/three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from '../../river-run/vendor/three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from '../../river-run/vendor/three/addons/postprocessing/UnrealBloomPass.js';
import {OutputPass} from '../../river-run/vendor/three/addons/postprocessing/OutputPass.js';

// The wizard stands on top of the castle's main wall, looking out over its battlements.
// High enough, and looking down steeply enough, that the foot of the outer wall is in plain view.
const EYE = new T.Vector3(0, 32, 0.5);
const PITCH = -24 * Math.PI / 180;
const TAU = Math.PI * 2;

// The world has two moods and drifts between them: a clear afternoon while only the horde is on
// the field, and a red storm for as long as a boss is alive. Each pair is [afternoon, storm].
const MOOD = {
  haze: [new T.Color(0.6, 0.71, 0.93), new T.Color(0x2a1f26)], density: [0.0019, 0.0046],
  // The photographed sky lights everything softly; the sun (the moon, in the storm) adds the hard light and the shadows.
  surround: [1.3, 1.5],
  sun: [new T.Color(0xffe6c4), new T.Color(0xaec4ff)], sunPower: [8.5, 2.6],
  fill: [new T.Color(0xfff1de), new T.Color(0xff9a5a)], fillPower: [0.2, 0.8],
  exposure: [0.6, 1.15],
};
const blend = ([fair, foul], mood) => fair + (foul - fair) * mood;

const COLORS = {
  bolt: [0.5, 0.82, 1], surge: [0.86, 0.72, 1], fireball: [1, 0.5, 0.16], meteor: [1, 0.36, 0.2],
  frost: [0.6, 0.9, 1], chain: [1, 0.93, 0.5], lance: [0.74, 0.56, 1], shockwave: [0.5, 1, 0.8],
  gold: [1, 0.85, 0.4], ember: [1, 0.5, 0.14], fire: [1, 0.62, 0.2], smoke: [0.3, 0.27, 0.3],
  ghoul: [0.6, 0.78, 0.5], warg: [0.75, 0.32, 0.24], gargoyle: [0.6, 0.52, 0.78], orc: [0.55, 0.68, 0.36],
  giant: [1, 0.48, 0.26], dragon: [1, 0.5, 0.18], firebolt: [1, 0.55, 0.16],
};

// Fires share one flicker and shed embers. Only a few of them carry a real light.
function createFires(scene, glow) {
  const fires = [];
  const flame = color => new T.Sprite(new T.SpriteMaterial({map: glow, color, blending: T.AdditiveBlending, depthWrite: false, fog: false}));
  return {
    add(x, y, z, size, strength = 0) {
      const outer = flame(0xff5a14), core = flame(0xffc56a);
      outer.position.set(x, y + size * 0.25, z);
      core.position.set(x, y, z);
      scene.add(outer, core);
      let light = null;
      if (strength) {
        light = new T.PointLight(0xffa060, strength, 75, 1.6);
        // Held well above the flame so the stone right beside it is not burned out to white.
        light.position.set(x, y + 3.5, z);
        scene.add(light);
      }
      fires.push({x, y, z, size, strength, outer, core, light, phase: fires.length * 2.3});
    },
    update(clock, dt, particles, mood) {
      for (const fire of fires) {
        const flicker = 0.84 + 0.16 * Math.sin(clock * 13 + fire.phase) * Math.sin(clock * 7.7 + fire.phase * 1.7);
        fire.outer.scale.setScalar(fire.size * 2.6 * flicker);
        fire.core.scale.setScalar(fire.size * 1.3 * (2 - flicker));
        // Daylight drowns most of a fire's glow; in the storm it is the main light on the field.
        if (fire.light) fire.light.intensity = fire.strength * flicker * (0.03 + 0.97 * mood);
        if (Math.random() < dt * 5) {
          particles.emit(fire.x, fire.y + fire.size * 0.3, fire.z, 1, {color: COLORS.ember, speed: fire.size * 0.5,
            rise: 2 + fire.size, spread: fire.size * 0.5, size: 0.3 + fire.size * 0.14, life: 1.5, pull: -1.2});
        }
      }
    },
  };
}

// The wizard's staff: a shaft of black ironwood wound with gold wire and ringed with runes, a
// gilded collar, and four steel talons closing over the crystal while two rings turn about it.
function buildStaff(camera, glow) {
  const staff = new T.Group();
  const wood = new T.MeshStandardMaterial({vertexColors: true, roughness: 0.58});
  const gold = new T.MeshStandardMaterial({color: 0xd0a04c, roughness: 0.3, metalness: 1});
  const steel = new T.MeshStandardMaterial({color: 0x3a3c46, roughness: 0.34, metalness: 1, emissive: 0x06222e});
  const leather = new T.MeshStandardMaterial({color: 0x3b1712, roughness: 0.85});
  const robe = new T.MeshStandardMaterial({color: 0x1f1a2c, roughness: 0.95});
  const glove = new T.MeshStandardMaterial({color: 0x2a2018, roughness: 0.7});

  // The shaft is not turned on a lathe: it wanders a little and swells at old knots.
  const spine = y => [Math.sin(y * 2.3) * 0.012, y, Math.cos(y * 3.1) * 0.009];
  const girth = y => (0.038 - (y + 1.05) * 0.0045) * (1 + 0.1 * Math.sin(y * 9.5) * Math.sin(y * 4.1));
  const heights = Array.from({length: 40}, (_, i) => -1.05 + i * 1.95 / 39);
  const shaftGeometry = tube(heights.map(spine), heights.map(girth), 12);
  const grain = [], streak = Array.from({length: 12}, () => 0.55 + Math.random() * 0.7);
  for (let ring = 0; ring < heights.length; ring++) {
    for (let side = 0; side < 12; side++) {
      const shade = streak[side] * (0.85 + 0.3 * Math.sin(ring * 0.9 + side * 2.1));
      grain.push(0.075 * shade, 0.048 * shade, 0.034 * shade);
    }
  }
  shaftGeometry.setAttribute('color', new T.Float32BufferAttribute(grain, 3));
  staff.add(new T.Mesh(shaftGeometry, wood));

  // Twin gold wires wind up the upper half.
  for (const start of [0, Math.PI]) {
    const wire = Array.from({length: 70}, (_, i) => {
      const y = 0.16 + i * 0.7 / 69, [x, , z] = spine(y), turn = start + i * 0.36, out = girth(y) + 0.002;
      return [x + Math.cos(turn) * out, y, z + Math.sin(turn) * out];
    });
    staff.add(new T.Mesh(tube(wire, wire.map(() => 0.0042), 5), gold));
  }

  // Rune rings set into the wood; they are lit from within.
  const runes = [0.24, 0.37, 0.5, 0.63, 0.76].map(y => {
    const ring = new T.Mesh(new T.TorusGeometry(girth(y) + 0.003, 0.0046, 6, 20).rotateX(Math.PI / 2), new T.MeshBasicMaterial());
    ring.position.set(...spine(y));
    staff.add(ring);
    return ring;
  });

  // The grip, bound in leather between two gold bands.
  const grip = new T.Mesh(new T.CylinderGeometry(0.041, 0.043, 0.42, 12), leather);
  grip.position.set(spine(-0.16)[0], -0.16, spine(-0.16)[2]);
  staff.add(grip);
  for (const y of [-0.38, 0.06]) {
    const band = new T.Mesh(new T.TorusGeometry(0.043, 0.008, 6, 16).rotateX(Math.PI / 2), gold);
    band.position.set(spine(y)[0], y, spine(y)[2]);
    staff.add(band);
  }

  // The head sits on a flared, stepped collar.
  const head = new T.Group();
  head.position.set(spine(0.9)[0], 0, spine(0.9)[2]);
  const profile = [[0.03, 0.86], [0.04, 0.875], [0.035, 0.89], [0.047, 0.91], [0.04, 0.925], [0.056, 0.95], [0.05, 0.965], [0.034, 0.975], [0.001, 0.98]];
  head.add(new T.Mesh(new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), 20), gold));
  for (let i = 0; i < 4; i++) {
    const turn = Math.PI / 4 + i * Math.PI / 2;
    // A talon: out and round the crystal, then hooking back in over it to a point.
    const talon = Array.from({length: 16}, (_, n) => {
      const t = n / 15, out = 0.036 + 0.112 * Math.sin(Math.PI * Math.min(1, t * 1.08)) ** 0.85, at = turn + t * 0.55;
      return [Math.cos(at) * out, 0.955 + t * 0.37, Math.sin(at) * out];
    });
    head.add(new T.Mesh(tube(talon, talon.map((_, n) => 0.0155 * (1 - n / 15) ** 0.7 + 0.0012), 7), steel));
    // A gold leaf flares out between each pair of talons.
    const between = turn + Math.PI / 4;
    head.add(new T.Mesh(spike([Math.cos(between) * 0.04, 0.95, Math.sin(between) * 0.04], [Math.cos(between) * 0.1, 1.04, Math.sin(between) * 0.1],
      0.013, [0, 0.04, 0], 5), gold));
  }
  const crystal = new T.Mesh(new T.OctahedronGeometry(0.08), new T.MeshBasicMaterial({color: 0xcdeeff}));
  crystal.position.y = 1.13;
  const halo = new T.Sprite(new T.SpriteMaterial({map: glow, color: 0x7fd0ff, blending: T.AdditiveBlending, depthWrite: false, depthTest: false, fog: false}));
  halo.position.y = 1.13;
  const rings = [0.112, 0.098].map(radius => {
    const ring = new T.Mesh(new T.TorusGeometry(radius, 0.0034, 6, 44), gold);
    ring.position.y = 1.13;
    head.add(ring);
    return ring;
  });
  head.add(crystal, halo);
  // Rings of light that widen from the crystal when a boon is taken.
  const hoop = document.createElement('canvas');
  hoop.width = hoop.height = 128;
  const pen = hoop.getContext('2d'), band = pen.createRadialGradient(64, 64, 40, 64, 64, 63);
  band.addColorStop(0, '#fff0');
  band.addColorStop(0.72, '#fff');
  band.addColorStop(1, '#fff0');
  pen.fillStyle = band;
  pen.fillRect(0, 0, 128, 128);
  const hoopMap = new T.CanvasTexture(hoop);
  const pulses = [0, 1, 2, 3].map(() => {
    const sprite = new T.Sprite(new T.SpriteMaterial({map: hoopMap, blending: T.AdditiveBlending, depthWrite: false, depthTest: false, fog: false}));
    sprite.position.y = 1.13;
    sprite.visible = false;
    head.add(sprite);
    return {sprite, wait: 0, age: 1};
  });
  staff.add(head);

  const hand = new T.Mesh(new T.SphereGeometry(0.085, 10, 8), glove);
  hand.position.set(0, -0.15, 0.03);
  const sleeve = new T.Mesh(new T.ConeGeometry(0.2, 0.9, 9, 1, true), robe);
  sleeve.position.set(0.02, -0.62, 0.3);
  sleeve.rotation.x = -0.75;
  staff.add(hand, sleeve);
  camera.add(staff);
  return {staff, crystal, halo, rings, runes, pulses};
}

function createParticles(scene, capacity = 2200) {
  const position = new Float32Array(capacity * 3), tint = new Float32Array(capacity * 4), size = new Float32Array(capacity);
  const velocity = new Float32Array(capacity * 3), life = new Float32Array(capacity), span = new Float32Array(capacity);
  const gravity = new Float32Array(capacity), baseSize = new Float32Array(capacity), grow = new Float32Array(capacity);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.BufferAttribute(position, 3));
  geometry.setAttribute('tint', new T.BufferAttribute(tint, 4));
  geometry.setAttribute('size', new T.BufferAttribute(size, 1));
  const material = new T.ShaderMaterial({
    uniforms: {scale: {value: 500}},
    vertexShader: 'attribute float size; attribute vec4 tint; varying vec4 vTint; uniform float scale;' +
      'void main() { vTint = tint; vec4 mv = modelViewMatrix * vec4(position, 1.0);' +
      'gl_PointSize = min(260.0, size * scale / -mv.z); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'varying vec4 vTint; void main() { float falloff = max(0.0, 1.0 - length(gl_PointCoord - 0.5) * 2.0);' +
      'gl_FragColor = vec4(vTint.rgb * vTint.a * falloff * falloff, 1.0); }',
    blending: T.AdditiveBlending, depthWrite: false, transparent: true,
  });
  const points = new T.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);
  let cursor = 0;
  return {
    material,
    // drift is a shared velocity added to every particle, used to throw a stream in one direction.
    emit(x, y, z, count, {color, speed = 4, rise = 0, spread = 0.3, size: start = 0.6, life: seconds = 0.6, pull = 6, swell = 0, drift = null}) {
      for (let n = 0; n < count; n++) {
        const i = cursor;
        cursor = (cursor + 1) % capacity;
        const turn = Math.random() * TAU, lift = Math.random() * 2 - 1, flat = Math.sqrt(1 - lift * lift);
        const pace = speed * (0.35 + 0.65 * Math.random());
        position[i * 3] = x + (Math.random() - 0.5) * spread;
        position[i * 3 + 1] = y + (Math.random() - 0.5) * spread;
        position[i * 3 + 2] = z + (Math.random() - 0.5) * spread;
        velocity[i * 3] = Math.cos(turn) * flat * pace + (drift ? drift.x : 0);
        velocity[i * 3 + 1] = (drift ? lift * pace + drift.y : Math.abs(lift) * pace) + rise;
        velocity[i * 3 + 2] = Math.sin(turn) * flat * pace + (drift ? drift.z : 0);
        tint[i * 4] = color[0];
        tint[i * 4 + 1] = color[1];
        tint[i * 4 + 2] = color[2];
        life[i] = span[i] = seconds * (0.6 + 0.4 * Math.random());
        gravity[i] = pull;
        baseSize[i] = start * (0.6 + 0.4 * Math.random());
        grow[i] = swell;
      }
    },
    update(dt) {
      for (let i = 0; i < capacity; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        if (life[i] <= 0) {
          size[i] = 0;
          tint[i * 4 + 3] = 0;
          continue;
        }
        velocity[i * 3 + 1] -= gravity[i] * dt;
        position[i * 3] += velocity[i * 3] * dt;
        position[i * 3 + 1] += velocity[i * 3 + 1] * dt;
        position[i * 3 + 2] += velocity[i * 3 + 2] * dt;
        const left = life[i] / span[i];
        tint[i * 4 + 3] = left;
        size[i] = baseSize[i] * (1 + grow[i] * (1 - left));
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.tint.needsUpdate = true;
      geometry.attributes.size.needsUpdate = true;
    },
  };
}

// Glowing rods between two points: lightning forks and the lance.
function createArcs(scene, capacity = 280) {
  const material = new T.MeshBasicMaterial({transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false});
  const mesh = new T.InstancedMesh(new T.CylinderGeometry(1, 1, 1, 5, 1, true), material, capacity);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.setColorAt(0, new T.Color(1, 1, 1));
  scene.add(mesh);
  const up = new T.Vector3(0, 1, 0), along = new T.Vector3(), dummy = new T.Object3D(), color = new T.Color();
  let live = [];
  return {
    add(a, b, radius, time, tint) {
      if (live.length < capacity) live.push({a: a.clone(), b: b.clone(), radius, time, span: time, tint});
    },
    jagged(a, b, radius, time, tint, jitter = 1, stride = 2.6) {
      const steps = Math.max(2, Math.ceil(a.distanceTo(b) / stride));
      let previous = a;
      for (let i = 1; i <= steps; i++) {
        const next = a.clone().lerp(b, i / steps);
        if (i < steps) next.add(new T.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(jitter * 2));
        this.add(previous, next, radius, time, tint);
        previous = next;
      }
    },
    update(dt) {
      live = live.filter(arc => (arc.time -= dt) > 0);
      live.forEach((arc, index) => {
        const left = arc.time / arc.span;
        along.subVectors(arc.b, arc.a);
        const length = along.length();
        dummy.position.copy(arc.a).addScaledVector(along, 0.5);
        dummy.quaternion.setFromUnitVectors(up, along.divideScalar(length || 1));
        dummy.scale.set(arc.radius * left, length, arc.radius * left);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
        mesh.setColorAt(index, color.setRGB(arc.tint[0] * left, arc.tint[1] * left, arc.tint[2] * left));
      });
      mesh.count = live.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    },
    clear() { live = []; },
  };
}

export async function createView(canvas, labelLayer, {onThunder, onProgress} = {}) {
  const renderer = new T.WebGLRenderer({canvas, antialias: false, powerPreference: 'high-performance'});
  const assets = await loadAssets(onProgress);
  prepareCreatures(assets);
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const maxRatio = Math.min(window.devicePixelRatio || 1, 1.35);
  let ratio = maxRatio, frameTime = 1 / 60, sampleTime = 0;
  renderer.setPixelRatio(ratio);
  const scene = new T.Scene();
  scene.fog = new T.FogExp2(MOOD.haze[0].getHex(), MOOD.density[0]);
  const camera = new T.PerspectiveCamera(70, 1, 0.1, 2600);
  camera.position.copy(EYE);
  camera.rotation.set(PITCH, 0, 0);
  scene.add(camera);

  // The picture is drawn in high dynamic range with smoothed edges, bright things are given a
  // glow, and only then is it squeezed into what a screen can show.
  const composer = new EffectComposer(renderer, new T.WebGLRenderTarget(1, 1, {type: T.HalfFloatType, samples: 2}));
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new T.Vector2(1, 1), 0.32, 0.6, 1.25);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  composer.setPixelRatio(ratio);

  // The sun stands to the left, so everything on the field is lit from the side and throws its
  // shadow to the right. A weaker fill from the castle keeps faces turned to the wall readable.
  // The soft light comes from the sky itself (see scenery.js); `skylight` is only the lightning.
  const skylight = new T.AmbientLight(0xc8d4ff, 0);
  const sunlight = new T.DirectionalLight(0xffffff, 1);
  sunlight.target.position.set(0, 0, -58);
  sunlight.position.copy(sunlight.target.position).addScaledVector(SUN, 190);
  sunlight.castShadow = true;
  sunlight.shadow.mapSize.set(2048, 2048);
  Object.assign(sunlight.shadow.camera, {left: -95, right: 95, top: 95, bottom: -95, near: 10, far: 360});
  sunlight.shadow.bias = -0.0006;
  sunlight.shadow.normalBias = 0.12;
  const hearth = new T.DirectionalLight(0xffffff, 1);
  hearth.position.set(14, 30, 30);
  scene.add(skylight, sunlight, sunlight.target, hearth);

  const random = seeded(90210);
  const glow = glowTexture();
  const fires = createFires(scene, glow);
  const scenery = createScenery(scene, {renderer, assets, random, fires, eye: EYE});
  const castle = buildCastle(scene, {random, fires, assets});
  const hands = buildStaff(camera, glow);
  const particles = createParticles(scene);
  const arcs = createArcs(scene, 1400);
  const flash = new T.PointLight(0xffffff, 0, 80, 1.5);
  scene.add(flash);

  // Aiming marks are drawn over everything, in solid colours that read on bright grass as well as
  // on dark ground, so they never hide behind a monster or wash out in daylight.
  // Their colours are rescaled every frame so the exposure of the scene does not dim or burn them.
  const steady = [];
  const keep = material => {
    steady.push([material, material.color.clone()]);
    return material;
  };
  const mark = options => keep(new T.MeshBasicMaterial({transparent: true, depthWrite: false, depthTest: false, fog: false, ...options}));
  const reticle = new T.Group();
  const flatRing = (inner, outer) => new T.RingGeometry(inner, outer, 56).rotateX(-Math.PI / 2);
  const aimRing = new T.Mesh(flatRing(0.88, 1), mark({color: 0xf2fcff, opacity: 0.95}));
  const aimEdge = new T.Mesh(flatRing(1, 1.07), mark({color: 0x06202c, opacity: 0.55}));
  const charge = new T.Mesh(new T.CircleGeometry(1, 40).rotateX(-Math.PI / 2), mark({color: 0x8fd8ff, opacity: 0.3}));
  const pillar = new T.Mesh(new T.CylinderGeometry(0.09, 0.09, 12, 5, 1, true), mark({color: 0xffffff, opacity: 0.5}));
  pillar.position.y = 6;
  const previews = {};
  for (const id of ['fireball', 'frost']) {
    previews[id] = new T.Mesh(flatRing(0.965, 1), mark({color: SPELLS[id].color, opacity: 0.8}));
    reticle.add(previews[id]);
  }
  const lane = () => new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, -0.5);
  const lanePreview = new T.Mesh(lane(), mark({color: SPELLS.lance.color, opacity: 0.2}));
  // The lane a dragon is about to burn, shown while it draws breath.
  const breathLane = new T.Mesh(lane(), mark({color: 0xff3a1a, opacity: 0.3}));
  lanePreview.position.y = breathLane.position.y = 0.1;
  lanePreview.renderOrder = breathLane.renderOrder = 3;
  breathLane.visible = false;
  reticle.add(aimEdge, aimRing, charge, pillar);
  reticle.position.y = 0.14;
  for (const child of reticle.children) child.renderOrder = 4;
  scene.add(reticle, lanePreview, breathLane);

  const markGeometry = new T.RingGeometry(0.8, 1, 28).rotateX(-Math.PI / 2);
  const flyerMark = mark({color: 0xffb070, opacity: 0.6});
  const exposed = mark({color: 0xffe07a, opacity: 0.9});
  const barBack = new T.SpriteMaterial({color: 0x0d0b0d, depthTest: false, fog: false});
  const barFill = keep(new T.SpriteMaterial({color: 0xd9412f, depthTest: false, fog: false}));

  const monsters = new Map();
  let dying = [];
  let clock = 0, shake = 0, kick = 0, punch = 0, width = 0, height = 0;
  // A boon taken: the staff is raised and blazes in the boon's colour, and the day dims round it.
  let surge = 0, spin = 0;
  const dusk = {left: 0, span: 1, depth: 0};
  const boonTint = new T.Color(), haloTint = new T.Color(0x7fd0ff), crystalTint = new T.Color(0xcdeeff), runeTint = new T.Color();
  let aimNow = {x: 0, d: 50};
  const storm = {timer: 4, flash: 0};
  const haze = new T.Color();
  let mood = 0, doom = false;
  const tip = new T.Vector3(), scratch = new T.Vector3(), gatePoint = new T.Vector3(0, 5, -17);
  const raycaster = new T.Raycaster(), pointer = new T.Vector2();
  const ground = (x, d, y = 0) => new T.Vector3(x, y, -d);

  function addMonster(monster) {
    const kind = KINDS[monster.kind];
    const creature = buildCreature(monster.kind, assets, Boolean(kind.boss));
    const holder = new T.Group();
    holder.add(creature.group);
    // A ring on the ground shows where a flying monster can be hit.
    const mark = new T.Mesh(markGeometry, flyerMark);
    mark.position.y = 0.1;
    mark.scale.setScalar(monster.size * 0.8);
    mark.renderOrder = 2;
    mark.visible = false;
    const status = new T.Mesh(markGeometry, exposed);
    status.position.y = 0.12;
    status.scale.setScalar(monster.size * 1.1);
    status.renderOrder = 2;
    status.visible = false;
    const back = new T.Sprite(barBack), fill = new T.Sprite(barFill);
    const barWidth = Math.min(5, monster.size * 1.5);
    back.center.set(0, 0.5);
    fill.center.set(0, 0.5);
    back.scale.set(barWidth + 0.16, 0.38, 1);
    back.renderOrder = 6;
    fill.renderOrder = 7;
    back.visible = fill.visible = false;
    holder.add(mark, status, back, fill);
    scene.add(holder);
    const entry = {holder, creature, mark, status, back, fill, barWidth, trail: 0, boss: Boolean(kind.boss), kind: monster.kind, size: monster.size};
    monsters.set(monster.id, entry);
    return entry;
  }

  function monsterPoint(id, fallback) {
    const entry = monsters.get(id);
    return ground(fallback.x, fallback.d, entry ? entry.creature.hover + entry.creature.height * 0.35 : 1);
  }

  // The dragon's mouth, roughly: ahead of and below its body.
  const maw = (entry, monster) => ground(monster.x, monster.d - 9, entry.creature.hover + 3.5);

  function syncMonsters(run, dt, playing) {
    const seen = new Set();
    breathLane.visible = false;
    for (const monster of run.monsters) {
      seen.add(monster.id);
      const entry = monsters.get(monster.id) ?? addMonster(monster);
      const {creature} = entry;
      entry.holder.position.set(monster.x, 0, -monster.d);
      // Frozen monsters stop mid-stride.
      if (monster.stun <= 0) creature.animate(monster.age * (monster.slow > 0 ? 0.5 : 1) + monster.phase, monster, dt);
      // A monster standing inside the wizard's aim glows red for as long as it stays there.
      creature.shade(dt, {aimed: playing && inAim(run, monster), frost: monster.stun > 0 ? 1 : monster.slow > 0 ? 0.5 : 0, alight: monster.burn > 0});
      const lift = creature.hover;
      entry.mark.visible = lift > 2;
      // Chill and freeze show on the body itself; only a boss left open to attack gets a ring.
      entry.status.visible = Boolean(monster.vulnerable);
      // Bosses show their health across the top of the screen instead.
      const hurt = !entry.boss && monster.hp < monster.maxHp && monster.maxHp >= 20;
      entry.back.visible = entry.fill.visible = hurt;
      if (hurt) {
        const y = lift + creature.height + 0.7;
        entry.back.position.set(-entry.barWidth / 2 - 0.08, y, 0);
        entry.fill.position.set(-entry.barWidth / 2, y, 0);
        entry.fill.scale.set(Math.max(0.01, entry.barWidth * monster.hp / monster.maxHp), 0.24, 1);
      }
      entry.trail -= dt;
      if (monster.burn > 0 && entry.trail <= 0) {
        entry.trail = 0.12;
        particles.emit(monster.x, lift + creature.height * 0.4, -monster.d, 1,
          {color: COLORS.ember, speed: 0.8, rise: 2.4, spread: monster.size, size: 0.8, life: 0.5, pull: -2});
      }
      if (monster.kind === 'firebolt' && dt > 0) {
        particles.emit(monster.x, lift, -monster.d, 2, {color: COLORS.fire, speed: 1.2, spread: 0.6, size: 1.5, life: 0.4, pull: -1});
      } else if (monster.state === 'inhale' && dt > 0) {
        // Embers stream into the dragon's jaws while the lane it will burn glows on the ground.
        const mouth = maw(entry, monster);
        particles.emit(mouth.x, mouth.y, mouth.z, 3, {color: COLORS.fire, speed: 7, spread: 5, size: 0.8, life: 0.35, pull: 0});
        breathLane.visible = true;
        breathLane.position.set(monster.x, 0.1, -monster.d);
        breathLane.rotation.y = Math.atan2(monster.x, 15 - monster.d);
        breathLane.scale.set(7, 1, Math.hypot(monster.x, monster.d - 15));
        breathLane.material.opacity = 0.16 + 0.2 * Math.abs(Math.sin(clock * 9));
      } else if (monster.state === 'breath' && dt > 0) {
        const mouth = maw(entry, monster);
        const drift = scratch.subVectors(gatePoint, mouth).multiplyScalar(1.15);
        particles.emit(mouth.x, mouth.y, mouth.z, 9, {color: COLORS.fire, speed: 5, spread: 1.2, size: 3.4, life: 0.85, pull: 0, swell: 1.6, drift});
        particles.emit(gatePoint.x + (Math.random() - 0.5) * 16, 4.5, -18.5, 2, {color: COLORS.ember, speed: 5, rise: 5, size: 2.2, life: 0.7});
        flash.color.setRGB(1, 0.5, 0.15);
        flash.position.set(0, 8, -21);
        flash.intensity = Math.max(flash.intensity, 900);
        shake = Math.max(shake, 0.22);
      }
    }
    for (const [id, entry] of monsters) {
      if (seen.has(id)) continue;
      monsters.delete(id);
      entry.back.visible = entry.fill.visible = entry.status.visible = entry.mark.visible = false;
      const span = entry.boss ? 3 : entry.kind === 'firebolt' ? 0.05 : 1.25;
      dying.push({entry, time: span, span});
    }
    // The dead topple and burn away to embers.
    dying = dying.filter(item => {
      item.time -= dt;
      const {entry} = item;
      if (item.time <= 0) {
        scene.remove(entry.holder);
        entry.creature.dispose();
        return false;
      }
      const done = 1 - item.time / item.span;
      entry.creature.die(done);
      if (done > 0.3 && Math.random() < dt * (entry.boss ? 90 : 22)) {
        const {x, z} = entry.holder.position;
        particles.emit(x, 0.6 + Math.random() * entry.size * 0.5, z, 1, {color: COLORS.ember, speed: 1.2, rise: 3 + entry.size * 0.4,
          spread: entry.size * (entry.boss ? 2.2 : 1.1), size: entry.boss ? 1.1 : 0.55, life: 1.1, pull: -1.5});
      }
      return true;
    });
  }

  function light(color, x, y, z, strength) {
    flash.color.setRGB(...color);
    // Held high and kept modest: a strong light close to the ground makes the dirt glitter.
    flash.position.set(x, y + 5, z);
    flash.intensity = Math.max(flash.intensity, Math.min(900, strength * 0.45));
  }

  const effects = createEffects({scene, assets, particles, arcs, glow, light,
    jolt: amount => { shake = Math.max(shake, amount); },
    // A big hit makes everything bright bloom wider for a moment.
    glare: amount => { punch = Math.max(punch, amount); },
    strobe: amount => { storm.flash = Math.max(storm.flash, amount); },
    tipOf: () => hands.crystal.getWorldPosition(new T.Vector3())});

  const labels = [];
  for (let i = 0; i < 30; i++) {
    const label = document.createElement('span');
    label.hidden = true;
    labelLayer.append(label);
    labels.push(label);
  }
  let nextLabel = 0, labelBudget = 0;

  function popLabel(point, text, tone) {
    scratch.copy(point).project(camera);
    if (scratch.z > 1) return;
    const label = labels[nextLabel];
    nextLabel = (nextLabel + 1) % labels.length;
    label.hidden = false;
    label.textContent = text;
    label.dataset.tone = tone;
    label.style.left = ((scratch.x + 1) / 2 * 100) + '%';
    label.style.top = ((1 - scratch.y) / 2 * 100) + '%';
    label.classList.remove('rise');
    void label.offsetWidth;
    label.classList.add('rise');
  }

  function handle(events) {
    hands.crystal.getWorldPosition(tip);
    labelBudget = 10;
    for (const event of events) {
      const entry = event.id ? monsters.get(event.id) : null;
      if (event.type === 'cast') {
        effects.cast(event);
        if (event.tag !== 'meteor' && event.tag !== 'cinder') kick = 1;
      } else if (event.type === 'burst') {
        effects.burst(event);
      } else if (event.type === 'hit') {
        if (entry && !event.overTime) entry.creature.hit();
        if ((!event.overTime || event.amount >= 1) && labelBudget-- > 0) {
          popLabel(monsterPoint(event.id, event), String(Math.max(1, Math.round(event.amount))), event.crit ? 'crit' : event.overTime ? 'burn' : 'hit');
        }
      } else if (event.type === 'kill') {
        const boss = KINDS[event.kind].boss;
        const y = (entry?.creature.hover ?? 0) + 1.2;
        particles.emit(event.x, y, -event.d, boss ? 140 : 18, {color: COLORS[event.kind], speed: boss ? 16 : 6,
          spread: KINDS[event.kind].size, size: boss ? 2.6 : 1.1, life: boss ? 1.3 : 0.7, pull: 10});
        particles.emit(event.x, y + 0.5, -event.d, boss ? 40 : 3, {color: COLORS.gold, speed: boss ? 6 : 1, rise: 5, size: 0.7, life: 1, pull: -3});
        if (boss) {
          effects.mark('wave', event.x, event.d, {from: 2, to: 30, time: 1, color: COLORS.gold});
          light(COLORS.gold, event.x, 8, -event.d, 2600);
          shake = Math.max(shake, 0.5);
        }
      } else if (event.type === 'chain') {
        effects.chain(event, point => monsterPoint(point.id, point));
        kick = 1;
      } else if (event.type === 'frost') {
        effects.frost(event);
        kick = 1;
      } else if (event.type === 'lance') {
        effects.lance(event);
        kick = 1.4;
      } else if (event.type === 'shockwave') {
        effects.shockwave(event);
        kick = 1.4;
      } else if (event.type === 'zone') {
        effects.zone(event);
      } else if (event.type === 'chosen') {
        effects.chosen(event, aimNow);
        kick = 1.2;
        const grade = event.grade ?? 0;
        surge = Math.max(surge, [0.5, 0.8, 1.3, 1.7, 2.1][grade]);
        boonTint.set(event.spell ? SPELLS[event.spell].color : '#f2c46b');
        hands.pulses.forEach((pulse, index) => {
          if (index > grade) return;
          pulse.wait = index * 0.16;
          pulse.age = 0;
        });
        if (grade >= 2) Object.assign(dusk, {left: 1.5 + grade * 0.3, span: 1.5 + grade * 0.3, depth: 0.3 + grade * 0.06});
      } else if (event.type === 'gate') {
        shake = Math.max(shake, 0.22);
        particles.emit(event.x * 0.9, 2.5, -19.4, 8, {color: COLORS.ember, speed: 5, size: 0.9, life: 0.5});
      } else if (event.type === 'level') {
        scratch.set(0, -0.6, -4).applyMatrix4(camera.matrixWorld);
        particles.emit(scratch.x, scratch.y, scratch.z, 70, {color: COLORS.gold, speed: 3.4, rise: 2.5, spread: 2.5, size: 0.3, life: 1.1, pull: -1});
      } else if (event.type === 'roar' || event.type === 'boss') {
        shake = Math.max(shake, 0.45);
      } else if ((event.type === 'stagger' || event.type === 'wingbreak') && entry) {
        // Knocked out of the sky: a burst where it was hit and a ring where it lands.
        const {x, z} = entry.holder.position;
        particles.emit(x, entry.creature.hover, z, 60, {color: COLORS.gold, speed: 11, spread: 4, size: 1.6, life: 0.9});
        effects.mark('wave', x, -z, {from: 2, to: 16, time: 0.9, color: COLORS.gold});
        particles.emit(x, 1, z, 14, {color: COLORS.smoke, speed: 5, rise: 2, spread: 6, size: 5, life: 1.4, pull: -0.5, swell: 1.5});
        light(COLORS.gold, x, 8, z, 1400);
        shake = Math.max(shake, 0.4);
      }
    }
  }

  function resize() {
    if (canvas.clientWidth === width && canvas.clientHeight === height) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    renderer.setSize(width, height, false);
    composer.setSize(width, height);
    camera.aspect = width / Math.max(1, height);
    // Narrow windows widen the vertical field of view so the whole field stays on screen.
    camera.fov = Math.min(88, Math.max(70, 2 * Math.atan(1 / camera.aspect) * 180 / Math.PI));
    camera.updateProjectionMatrix();
  }

  function weather(dt) {
    // Drift toward the storm while a boss lives and back to a clear sky once it falls.
    mood += ((doom ? 1 : 0) - mood) * (1 - Math.exp(-dt * 0.55));
    if (mood > 0.6 && (storm.timer -= dt) <= 0) {
      storm.timer = 6 + Math.random() * 13;
      storm.flash = 1;
      const x = (Math.random() - 0.5) * 620;
      arcs.jagged(new T.Vector3(x, 240, -520), new T.Vector3(x + (Math.random() - 0.5) * 110, 40 + Math.random() * 30, -520),
        1.7, 0.4, [0.75, 0.82, 1], 8, 12);
      onThunder?.();
    }
    storm.flash = Math.max(0, storm.flash - dt * 2.8);
    const strobe = storm.flash * (0.55 + 0.45 * Math.sin(clock * 70));

    haze.copy(MOOD.haze[0]).lerp(MOOD.haze[1], mood);
    scene.fog.color.copy(haze);
    scene.fog.density = blend(MOOD.density, mood);
    // While a great boon is taken the day dims, so that its light is the brightest thing in sight.
    const dim = dusk.left > 0 ? dusk.depth * Math.min(1, (dusk.span - dusk.left) / 0.25) * Math.min(1, dusk.left / 0.9) : 0;
    dusk.left = Math.max(0, dusk.left - dt);
    renderer.toneMappingExposure = blend(MOOD.exposure, mood) * (1 - dim);
    for (const [material, colour] of steady) material.color.copy(colour).multiplyScalar(1.15 / renderer.toneMappingExposure);
    scene.environmentIntensity = blend(MOOD.surround, mood);
    skylight.intensity = strobe * 2.4;
    sunlight.color.copy(MOOD.sun[0]).lerp(MOOD.sun[1], mood);
    sunlight.intensity = blend(MOOD.sunPower, mood) + strobe * 3.5;
    hearth.color.copy(MOOD.fill[0]).lerp(MOOD.fill[1], mood);
    hearth.intensity = blend(MOOD.fillPower, mood);
    scenery.update(clock, mood, storm.flash, haze);

    fires.update(clock, dt, particles, mood);
    castle.update(clock);
    if (Math.random() < dt * 5 * mood) {
      // Ash and embers drift across the whole field while the storm lasts.
      const d = FIELD.near + Math.random() * 90;
      particles.emit((Math.random() - 0.5) * halfWidth(d) * 2.6, 1 + Math.random() * 10, -d, 1,
        {color: COLORS.ember, speed: 0.8, rise: 1.2, size: 0.45, life: 3.5, pull: -0.3, drift: {x: 1.6, y: 0, z: 0.4}});
    }
  }

  function render(run, dt, playing, pace = 1) {
    clock += dt;
    resize();
    if (dt > 0 && dt < 0.25) {
      // Sustained slow frames lower only the 3D resolution; the HUD stays sharp.
      frameTime += (dt - frameTime) * -Math.expm1(-dt);
      sampleTime += dt;
      if (sampleTime > 2) {
        const next = frameTime > 0.021 ? Math.max(0.7, ratio - 0.15) : frameTime < 0.0172 ? Math.min(maxRatio, ratio + 0.1) : ratio;
        if (next !== ratio) {
          ratio = next;
          renderer.setPixelRatio(ratio);
          renderer.setSize(width, height, false);
          composer.setPixelRatio(ratio);
          composer.setSize(width, height);
        }
        sampleTime = 0;
      }
    }
    particles.material.uniforms.scale.value = height * ratio / (2 * Math.tan(camera.fov * Math.PI / 360));
    effects.sizeTo(particles.material.uniforms.scale.value);
    effects.daylight(1 - 0.72 * mood);

    tickSkins(clock);
    syncMonsters(run, dt, playing);
    doom = run.monsters.some(monster => KINDS[monster.kind].boss);
    const {aim} = run;
    aimNow = aim;
    const radius = basicRadius(run);
    const ready = Math.max(0, 1 - Math.max(0, run.basic.timer) / basicInterval(run));
    reticle.visible = lanePreview.visible = playing;
    reticle.position.set(aim.x, 0.14, -aim.d);
    aimRing.scale.setScalar(radius);
    aimEdge.scale.setScalar(radius);
    charge.scale.setScalar(Math.max(0.05, radius * ready));
    charge.material.opacity = 0.12 + 0.3 * ready * ready;
    pillar.material.opacity = 0.3 + 0.25 * Math.sin(clock * 5);
    for (const id in previews) {
      const spell = run.spells.find(known => known.id === id);
      previews[id].visible = Boolean(spell) && spell.timer <= 0;
      if (previews[id].visible) previews[id].scale.setScalar(spellStats(run, spell).radius);
    }
    const lance = run.spells.find(known => known.id === 'lance');
    lanePreview.visible &&= Boolean(lance) && lance.timer <= 0;
    if (lanePreview.visible) {
      lanePreview.rotation.y = -Math.atan2(aim.x, aim.d);
      lanePreview.scale.set(spellStats(run, lance).width, 1, 150);
    }

    kick = Math.max(0, kick - dt * 5);
    const sway = aim.x / FIELD.farHalf;
    surge = Math.max(0, surge - dt * 0.9);
    const lift = Math.min(1, surge) ** 2 * (3 - 2 * Math.min(1, surge));
    spin += dt * (1.8 + lift * 20);
    hands.staff.position.set(0.98 + sway * 0.08 - lift * 0.1, -1.42 + Math.sin(clock * 1.7) * 0.012 + kick * 0.05 + lift * 0.2, -1.3 - kick * 0.16 - lift * 0.08);
    hands.staff.rotation.set(-0.42 - kick * 0.22 + lift * 0.14, 0, -0.2 - sway * 0.2 + lift * 0.08);
    const pulse = playing ? ready : 0.4 + 0.2 * Math.sin(clock * 2);
    hands.halo.scale.setScalar(0.2 + 0.16 * pulse + kick * 0.35 + lift * 0.42);
    hands.halo.material.color.copy(haloTint).lerp(boonTint, lift);
    hands.crystal.rotation.y = spin;
    hands.crystal.scale.setScalar(1 + lift * 0.6);
    hands.crystal.material.color.copy(crystalTint).lerp(boonTint, lift * 0.6).multiplyScalar(1 + lift * 1.5);
    for (const ring of hands.pulses) {
      if (ring.age >= 1) {
        ring.sprite.visible = false;
        continue;
      }
      if ((ring.wait -= dt) > 0) continue;
      ring.age = Math.min(1, ring.age + dt / 0.7);
      ring.sprite.visible = true;
      ring.sprite.scale.setScalar(0.12 + 1.5 * (1 - (1 - ring.age) ** 2));
      ring.sprite.material.color.copy(boonTint).multiplyScalar(1.6 * (1 - ring.age) ** 2);
    }
    // Two rings turn about the crystal, and the runes up the shaft light one by one as the next
    // spark gathers, then all flare together when it is loosed.
    hands.rings[0].rotation.set(spin * 0.61, 0, 0.5);
    hands.rings[1].rotation.set(0.9, 0, spin * -0.44);
    hands.runes.forEach((rune, index) => {
      const lit = Math.min(1, Math.max(0, pulse * hands.runes.length - index));
      rune.material.color.copy(runeTint.setRGB(0.3, 0.85, 1.5)).lerp(boonTint, lift).multiplyScalar((0.12 + 1.1 * lit + kick * 2.2 + lift * 2.4) / renderer.toneMappingExposure);
    });

    weather(dt);
    effects.update(dt, pace);
    particles.update(dt);
    punch = Math.max(0, punch - dt * 2.2);
    bloom.strength = 0.32 + punch * 0.5;
    arcs.update(dt);
    flash.intensity *= Math.exp(-dt * 9);
    shake = Math.max(0, shake - dt * 0.9);

    // Shake only the drawn frame so mouse aiming keeps a steady camera.
    camera.position.set(EYE.x + (Math.random() - 0.5) * shake, EYE.y + (Math.random() - 0.5) * shake, EYE.z);
    composer.render();
    camera.position.copy(EYE);
  }

  return {
    render, handle,
    // For looking inside from the browser console when the page is opened with ?debug.
    debug: {renderer, scene, camera, composer, eye: EYE},
    // Where on the field a screen position points, for mouse aiming.
    aimAt(clientX, clientY) {
      const bounds = canvas.getBoundingClientRect();
      pointer.set((clientX - bounds.left) / bounds.width * 2 - 1, 1 - (clientY - bounds.top) / bounds.height * 2);
      raycaster.setFromCamera(pointer, camera);
      const {origin, direction} = raycaster.ray;
      const reach = direction.y < -0.02 ? -origin.y / direction.y : 1e4;
      return clampAim(origin.x + direction.x * reach, -(origin.z + direction.z * reach));
    },
    reset() {
      for (const entry of [...monsters.values(), ...dying.map(item => item.entry)]) {
        scene.remove(entry.holder);
        entry.creature.dispose();
      }
      monsters.clear();
      dying = [];
      effects.clear();
      arcs.clear();
      shake = kick = punch = surge = dusk.left = 0;
      for (const ring of hands.pulses) ring.age = 1;
    },
  };
}
