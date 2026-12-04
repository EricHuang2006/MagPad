import * as THREE from '../river-run/vendor/three/three.module.min.js';
import {CELL, COLORS, MAP, PLATE_LAYOUT, RULES} from './maze.js';

const STONE = ['#294848', '#365555', '#244544', '#324f52'];
const PLATE_COLORS = {boost: '#67e9cc', slow: '#f5a664'};
const SKY = '#102528';

function canvasTexture(size, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function stoneTexture() {
  return canvasTexture(128, (ctx, size) => {
    ctx.fillStyle = '#bec8b8';
    ctx.fillRect(0, 0, size, size);
    for (let row = 0; row < 4; row++) {
      for (let col = -1; col < 3; col++) {
        const x = 64 * col + row % 2 * 32;
        const y = 32 * row;
        const shade = ctx.createLinearGradient(0, y, 0, y + 32);
        shade.addColorStop(0, '#e2e5d4');
        shade.addColorStop(.12, '#d4dacb');
        shade.addColorStop(1, '#a1b1a4');
        ctx.fillStyle = shade;
        ctx.fillRect(x + 1, y + 1, 62, 30);
      }
    }
    for (let i = 0; i < 530; i++) {
      ctx.fillStyle = i % 2 ? '#eaebd12a' : '#3c51412b';
      ctx.fillRect(i * 67 % size, (i * 389 + Math.floor(i / 8) * 13) % size, 1 + i % 7, 1);
    }
  });
}

function floorTexture() {
  const texture = canvasTexture(128, (ctx, size) => {
    ctx.fillStyle = '#405653';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#596b63';
    ctx.fillRect(2, 2, size - 4, size - 4);
    ctx.strokeStyle = '#7e897466';
    ctx.strokeRect(4, 4, size - 8, size - 8);
    for (let i = 0; i < 240; i++) {
      ctx.fillStyle = i % 2 ? '#86927b30' : '#2b493827';
      ctx.fillRect(i * 59 % size, (i * 93 + Math.floor(i / 7) * 31) % size, 1 + i % 6, 1);
    }
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(MAP[0].length, MAP.length);
  return texture;
}

function block(scene, mesh, color, x, y, z) {
  const object = new THREE.Mesh(mesh, new THREE.MeshLambertMaterial({color}));
  object.position.set(x, y, z);
  scene.add(object);
  return object;
}

function buildLayout(scene) {
  const width = MAP[0].length * CELL;
  const depth = MAP.length * CELL;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), new THREE.MeshLambertMaterial({map: floorTexture()}));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(width / 2, 0, depth / 2);
  scene.add(ground);

  const walls = MAP.flatMap((line, row) => [...line].flatMap((tile, col) => tile === '#' ? [{row, col}] : []));
  const sides = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL, 3.12, CELL),
    new THREE.MeshLambertMaterial({map: stoneTexture()}), walls.length);
  const caps = new THREE.InstancedMesh(new THREE.BoxGeometry(CELL + .04, .16, CELL + .04),
    new THREE.MeshLambertMaterial({color: '#5b7164'}), walls.length);
  const matrix = new THREE.Matrix4();
  walls.forEach(({row, col}, i) => {
    const x = (col + .5) * CELL;
    const z = (row + .5) * CELL;
    sides.setMatrixAt(i, matrix.makeTranslation(x, 1.56, z));
    sides.setColorAt(i, new THREE.Color(STONE[(row * 7 + col * 3) % STONE.length]));
    caps.setMatrixAt(i, matrix.makeTranslation(x, 3.12, z));
  });
  scene.add(sides, caps);

  const glow = canvasTexture(64, (ctx, size) => {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, '#ffcb7690');
    gradient.addColorStop(1, '#ffad3800');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  });
  const frame = new THREE.BoxGeometry(.34, .6, .34);
  const glass = new THREE.BoxGeometry(.23, .34, .38);
  const lightGlass = new THREE.MeshBasicMaterial({color: '#ffd790'});
  const glowMat = new THREE.MeshBasicMaterial({map: glow, transparent: true, depthWrite: false});
  for (let row = 1; row < MAP.length - 1; row++) {
    for (let col = 1; col < MAP[row].length - 1; col++) {
      if (MAP[row][col] === '#' || (col * 3 + row * 5) % 7 > 1) continue;
      const side = [[0, -1], [-1, 0], [0, 1], [1, 0]].find(([x, z]) => MAP[row + z][col + x] === '#');
      if (!side) continue;
      const x = (col + .5) * CELL + side[0] * 1.42;
      const z = (row + .5) * CELL + side[1] * 1.42;
      block(scene, frame, '#593f2e', x, 2.21, z);
      const bulb = new THREE.Mesh(glass, lightGlass);
      bulb.position.set(x - side[0] * .11, 2.21, z - side[1] * .11);
      bulb.rotation.y = side[0] ? Math.PI / 2 : 0;
      scene.add(bulb);
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 4.2), glowMat);
      pool.position.set(x - side[0], .012, z - side[1]);
      pool.rotation.x = -Math.PI / 2;
      scene.add(pool);
    }
  }
}

function plateMesh(scene, {x, z, kind}) {
  const color = PLATE_COLORS[kind];
  block(scene, new THREE.CylinderGeometry(1.08, 1.12, .06, 8), '#274441', x, .03, z);
  const icon = canvasTexture(64, (ctx, size) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (kind === 'boost') {
      for (const y of [20, 34]) {
        ctx.moveTo(20, y + 7);
        ctx.lineTo(32, y);
        ctx.lineTo(44, y + 7);
      }
    } else {
      ctx.moveTo(32, 17);
      ctx.lineTo(45, 43);
      ctx.lineTo(19, 43);
      ctx.closePath();
    }
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillRect(30, 46, 4, 4);
  });
  const material = new THREE.MeshBasicMaterial({map: icon, transparent: true, depthWrite: false});
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.05, 2.05), material);
  face.position.set(x, .075, z);
  face.rotation.x = -Math.PI / 2;
  scene.add(face);
  const rim = new THREE.Mesh(new THREE.RingGeometry(.95, 1.04, 8), new THREE.MeshBasicMaterial({color, transparent: true}));
  rim.rotation.x = -Math.PI / 2;
  rim.position.set(x, .076, z);
  scene.add(rim);
  return {face, rim};
}

function makeActor(scene, actor) {
  const body = new THREE.Group();
  const color = COLORS[actor.id];
  block(body, new THREE.CylinderGeometry(actor.ghost ? .36 : .34, .46, .86, 5), actor.ghost ? '#422c4b' : color, 0, .81, 0);
  const head = block(body, new THREE.SphereGeometry(.31, 12, 8), actor.ghost ? '#e5bded' : '#e4d6b5', 0, 1.44, 0);
  head.scale.y = .89;
  block(body, new THREE.BoxGeometry(.34, .075, .045), actor.ghost ? '#fc8255' : '#263c45', 0, 1.47, -.29);
  const lantern = new THREE.Mesh(new THREE.OctahedronGeometry(.16), new THREE.MeshBasicMaterial({color: actor.ghost ? '#ff955e' : color}));
  lantern.position.set(0, 1.94, 0);
  body.add(lantern);
  scene.add(body);
  return body;
}

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({canvas, antialias: true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.FogExp2(SKY, .073);
  scene.add(new THREE.HemisphereLight('#e9efd2', '#466a68', 2.2));
  const key = new THREE.DirectionalLight('#efc59a', 2.25);
  key.position.set(-9, 15, -6);
  scene.add(key);
  const camera = new THREE.PerspectiveCamera(65, 1, .075, 60);
  scene.add(camera);

  const blade = new THREE.Group();
  block(blade, new THREE.BoxGeometry(.055, .39, .035), '#ddf1e0', 0, .24, 0);
  block(blade, new THREE.BoxGeometry(.14, .035, .06), '#ecad62', 0, .035, 0);
  block(blade, new THREE.BoxGeometry(.045, .13, .042), '#524052', 0, -.047, 0);
  camera.add(blade);
  buildLayout(scene);
  const plateMeshes = PLATE_LAYOUT.map(tile => plateMesh(scene, tile));
  const actors = new Map();
  let currentRun;
  let width = 0;
  let height = 0;

  return function draw(run, views, now) {
    if (run !== currentRun) {
      for (const body of actors.values()) {
        scene.remove(body);
        body.traverse(child => {
          child.geometry?.dispose();
          child.material?.dispose();
        });
      }
      actors.clear();
      for (const actor of run.actors) actors.set(actor.id, makeActor(scene, actor));
      currentRun = run;
    }
    if (canvas.clientWidth !== width || canvas.clientHeight !== height) {
      width = Math.max(1, canvas.clientWidth);
      height = Math.max(1, canvas.clientHeight);
      renderer.setSize(width, height, false);
    }
    for (const actor of run.actors) {
      const body = actors.get(actor.id);
      body.position.set(actor.x, actor.caught ? 0 : .035 * Math.sin(now * 8 + actor.x), actor.z);
      body.rotation.set(actor.caught ? -Math.PI / 2 : 0, -actor.angle, 0);
    }
    plateMeshes.forEach(({face, rim}, index) => {
      const ready = run.plates[index].readyAt <= run.time;
      face.material.opacity = ready ? 1 : .17;
      rim.material.opacity = ready ? .7 + .22 * Math.sin(now * 4 + index) : .2;
    });

    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    for (const [id, viewport] of views) {
      const actor = run.actors.find(current => current.id === id);
      if (!actor) continue;
      const w = viewport.offsetWidth;
      const h = viewport.offsetHeight;
      if (!w || !h) continue;
      const x = viewport.offsetLeft;
      const y = height - viewport.offsetTop - h;
      renderer.setViewport(x, y, w, h);
      renderer.setScissor(x, y, w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const eye = actor.caught ? .84 : 1.64;
      camera.position.set(actor.x, eye, actor.z);
      camera.lookAt(actor.x + Math.sin(actor.angle), eye - .075, actor.z - Math.cos(actor.angle));
      blade.visible = actor.ghost;
      const swing = Math.sin((1 - actor.swing / RULES.swing) * Math.PI);
      blade.position.set(.45 - swing * .47, -.43 + swing * .24, -.82);
      blade.rotation.set(-.31, -.18, -.48 + swing * 1.54);
      const self = actors.get(id);
      self.visible = false;
      renderer.render(scene, camera);
      self.visible = true;
    }
  };
}
