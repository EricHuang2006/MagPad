import * as THREE from '../river-run/vendor/three/three.module.min.js';
import {PLAYERS, SHEET, STONE, clamp} from './config.js';
import {computeEndScoring, currentTurnOwner} from './rink.js';

function makeCanvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function buildIceTexture(maxAnisotropy) {
  const tex = makeCanvasTexture(512, 2048, (ctx, w, h) => {
    const toX = wx => ((wx + SHEET.halfWidth) / SHEET.width) * w;
    const toY = wz => (1 - wz / SHEET.length) * h;
    const scaleX = w / SHEET.width;
    const scaleY = h / SHEET.length;
    const nearHouse = SHEET.length - SHEET.house.z;
    const houseCenters = [nearHouse, SHEET.house.z];

    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, '#d5ebf0');
    grad.addColorStop(0.15, '#eaf6f9');
    grad.addColorStop(0.5, '#f5fcfe');
    grad.addColorStop(0.85, '#eaf6f9');
    grad.addColorStop(1, '#d5ebf0');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle launch zone tint
    const hogY = toY(SHEET.launch.hogLine);
    ctx.fillStyle = 'rgba(130, 198, 214, 0.14)';
    ctx.fillRect(0, hogY, w, toY(SHEET.launch.minZ) - hogY);

    // Pebbled ice grain
    let seed = 88421;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 3600; i++) {
      const px = rand() * w;
      const py = rand() * h;
      const r = 0.7 + rand() * 1.6;
      ctx.fillStyle = rand() > 0.45 ? 'rgba(255,255,255,0.54)' : 'rgba(128, 186, 202, 0.2)';
      ctx.beginPath();
      ctx.ellipse(px, py, r, r * (scaleY / scaleX) * 0.55, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw the houses at both ends. Only the far house scores in this match.
    const hx = toX(SHEET.house.x);
    const rings = [
      [SHEET.house.outerRadius, '#7bc0d6'],
      [SHEET.house.midRadius, '#f5fbfd'],
      [SHEET.house.innerRadius, '#e27058'],
      [SHEET.house.buttonRadius, '#f7e4b9'],
    ];
    for (const center of houseCenters) {
      for (const [radius, fill] of rings) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.ellipse(hx, toY(center), radius * scaleX, radius * scaleY, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(22, 54, 52, 0.18)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Center & Tee lines
    ctx.strokeStyle = 'rgba(24, 58, 56, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(toX(0), toY(SHEET.length - 0.3));
    ctx.lineTo(toX(0), toY(0.3));
    for (const center of houseCenters) {
      ctx.moveTo(14, toY(center));
      ctx.lineTo(w - 14, toY(center));
    }
    ctx.stroke();

    // Back lines
    ctx.strokeStyle = 'rgba(28, 66, 62, 0.48)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (const z of [SHEET.length - SHEET.backLine, SHEET.backLine]) {
      ctx.moveTo(8, toY(z));
      ctx.lineTo(w - 8, toY(z));
    }
    ctx.stroke();

    // Hog lines
    ctx.strokeStyle = '#c45139';
    ctx.lineWidth = 0.102 * scaleY;
    ctx.beginPath();
    for (const z of [SHEET.launch.hogLine, SHEET.houseHogLine]) {
      ctx.moveTo(0, toY(z));
      ctx.lineTo(w, toY(z));
    }
    ctx.stroke();

    // Dock zone dashed guide
    ctx.save();
    ctx.setLineDash([10, 10]);
    ctx.strokeStyle = 'rgba(26, 166, 152, 0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(24, toY(SHEET.launch.dockZ));
    ctx.lineTo(w - 24, toY(SHEET.launch.dockZ));
    ctx.stroke();
    ctx.restore();

    // Hack markings
    ctx.fillStyle = '#334d4a';
    for (const z of [nearHouse - 3.658, SHEET.house.z + 3.658]) {
      ctx.fillRect(toX(-0.34), toY(z), 0.22 * scaleX, 0.22 * scaleY);
      ctx.fillRect(toX(0.12), toY(z), 0.22 * scaleX, 0.22 * scaleY);
    }

    // Upright sheet labels
    ctx.fillStyle = 'rgba(24, 58, 54, 0.44)';
    ctx.font = '800 22px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.fillText('HOG', 18, hogY - 14);
    ctx.fillText('HOG', 18, toY(SHEET.houseHogLine) - 14);
    ctx.fillText('BACK', 18, toY(SHEET.backLine) - 14);
  });
  tex.anisotropy = Math.min(8, maxAnisotropy || 1);
  return tex;
}

function buildJumbotronTexture() {
  return makeCanvasTexture(512, 160, (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#10282c');
    bg.addColorStop(0.5, '#193d42');
    bg.addColorStop(1, '#10282c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#75e9f3';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, w - 16, h - 16);

    // Decorative target rings on left & right
    for (const cx of [64, w - 64]) {
      for (const [r, col] of [[32, '#7bc0d6'], [22, '#f5fbfd'], [12, '#e27058'], [5, '#f7e4b9']]) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(cx, h * 0.5, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.fillStyle = '#fff6e1';
    ctx.font = '800 34px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('MAG CURLING', w * 0.5, 58);

    ctx.fillStyle = '#8ce6f5';
    ctx.font = '700 18px ui-monospace, monospace';
    ctx.fillText('MAGPAD ARENA · SHEET A', w * 0.5, 108);
  });
}

function buildBoardBannerTexture() {
  return makeCanvasTexture(1024, 96, (ctx, w, h) => {
    ctx.fillStyle = '#1b383a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#e5735c';
    ctx.fillRect(0, 0, w, 10);
    ctx.fillStyle = '#75e9f3';
    ctx.fillRect(0, h - 8, w, 8);

    ctx.fillStyle = '#d8ece8';
    ctx.font = '800 22px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 3; i++) {
      ctx.fillText('MAGPAD WINTER ARENA', (i + 0.5) * (w / 3), h * 0.52);
    }
  });
}

function buildStoneMeshParts() {
  const profile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(STONE.radius * 0.78, 0),
    new THREE.Vector2(STONE.radius * 0.96, 0.03),
    new THREE.Vector2(STONE.radius, 0.095),
    new THREE.Vector2(STONE.radius * 0.96, 0.16),
    new THREE.Vector2(STONE.radius * 0.78, 0.205),
    new THREE.Vector2(0, 0.21),
  ];
  const bodyGeo = new THREE.LatheGeometry(profile, 32);
  const bandGeo = new THREE.CylinderGeometry(STONE.radius * 1.005, STONE.radius * 1.005, 0.055, 32, 1, true);
  const capGeo = new THREE.CylinderGeometry(STONE.radius * 0.56, STONE.radius * 0.63, 0.03, 28);
  const shadowGeo = new THREE.CircleGeometry(STONE.radius * 1.06, 28);
  shadowGeo.rotateX(-Math.PI / 2);
  const haloGeo = new THREE.RingGeometry(STONE.radius * 1.12, STONE.radius * 1.32, 32);
  haloGeo.rotateX(-Math.PI / 2);

  const handleBaseGeo = new THREE.CylinderGeometry(0.036, 0.044, 0.055, 14);
  const handleGripGeo = new THREE.BoxGeometry(0.055, 0.042, 0.22);

  const graniteMat = new THREE.MeshStandardMaterial({color: '#46545b', roughness: 0.34, metalness: 0.12});
  const bandMat = new THREE.MeshStandardMaterial({color: '#8e9fa6', roughness: 0.24, metalness: 0.16, side: THREE.DoubleSide});
  const shadowMat = new THREE.MeshBasicMaterial({color: '#0d262b', transparent: true, opacity: 0.26, depthWrite: false});
  const handleMat = new THREE.MeshStandardMaterial({color: '#f7f4eb', roughness: 0.3});

  return {bodyGeo, bandGeo, capGeo, shadowGeo, haloGeo, handleBaseGeo, handleGripGeo, graniteMat, bandMat, shadowMat, handleMat};
}

function createStoneObject(parts, owner) {
  const meta = PLAYERS[owner] ?? PLAYERS.P1;
  const root = new THREE.Group();

  const shadow = new THREE.Mesh(parts.shadowGeo, parts.shadowMat);
  shadow.position.y = 0.004;
  root.add(shadow);

  const body = new THREE.Mesh(parts.bodyGeo, parts.graniteMat);
  root.add(body);

  const band = new THREE.Mesh(parts.bandGeo, parts.bandMat);
  band.position.y = 0.095;
  root.add(band);

  const capMat = new THREE.MeshStandardMaterial({color: meta.color, roughness: 0.3, metalness: 0.08});
  const cap = new THREE.Mesh(parts.capGeo, capMat);
  cap.position.y = 0.215;
  root.add(cap);

  const handleGroup = new THREE.Group();
  handleGroup.position.y = 0.235;
  const stem = new THREE.Mesh(parts.handleBaseGeo, capMat);
  stem.position.y = 0.015;
  const grip = new THREE.Mesh(parts.handleGripGeo, parts.handleMat);
  grip.position.y = 0.052;
  grip.position.z = -0.025;
  handleGroup.add(stem, grip);
  root.add(handleGroup);

  const haloMat = new THREE.MeshBasicMaterial({color: '#ffd86b', transparent: true, opacity: 0.85, depthWrite: false});
  const halo = new THREE.Mesh(parts.haloGeo, haloMat);
  halo.position.y = 0.012;
  halo.visible = false;
  root.add(halo);

  return {root, handleGroup, halo, haloMat};
}

function buildArena(scene, renderer) {
  const maxAniso = renderer.capabilities.getMaxAnisotropy?.() ?? 4;
  const iceTex = buildIceTexture(maxAniso);
  const farEnd = -SHEET.length;
  const midSheet = farEnd / 2;
  const sideAisles = [-2, midSheet, farEnd + 1.5];

  // Main championship Sheet A
  const sheetGeo = new THREE.PlaneGeometry(SHEET.width, SHEET.length);
  sheetGeo.rotateX(-Math.PI / 2);
  const sheetMat = new THREE.MeshStandardMaterial({map: iceTex, roughness: 0.16, metalness: 0.08});
  const mainSheet = new THREE.Mesh(sheetGeo, sheetMat);
  mainSheet.position.set(0, 0, -SHEET.length * 0.5);
  scene.add(mainSheet);

  // Two flanking curling sheets for large multi-sheet Olympic ice hall feel
  const flankSheetMat = new THREE.MeshStandardMaterial({
    map: iceTex,
    color: '#b4cdd6',
    roughness: 0.26,
    metalness: 0.05,
  });
  for (const xOffset of [-7.0, 7.0]) {
    const flank = new THREE.Mesh(sheetGeo, flankSheetMat);
    flank.position.set(xOffset, -0.004, -SHEET.length * 0.5);
    scene.add(flank);
  }

  // Timber/slate lane curbs around Sheet A & lane dividers
  const curbMat = new THREE.MeshStandardMaterial({color: '#2c504d', roughness: 0.65});
  const curbTrimMat = new THREE.MeshStandardMaterial({color: '#6e948c', roughness: 0.5});
  const curbGeo = new THREE.BoxGeometry(0.16, 0.12, SHEET.length + 0.4);
  const curbTopGeo = new THREE.BoxGeometry(0.18, 0.03, SHEET.length + 0.4);
  for (const side of [-1, 1]) {
    const x = side * (SHEET.halfWidth + 0.08);
    const curb = new THREE.Mesh(curbGeo, curbMat);
    curb.position.set(x, 0.05, -SHEET.length * 0.5);
    const trim = new THREE.Mesh(curbTopGeo, curbTrimMat);
    trim.position.set(x, 0.12, -SHEET.length * 0.5);
    scene.add(curb, trim);
  }
  const dividerMat = new THREE.MeshStandardMaterial({color: '#254242', roughness: 0.7});
  const dividerGeo = new THREE.BoxGeometry(0.14, 0.1, SHEET.length + 0.4);
  for (const x of [-4.0, 4.0]) {
    const div = new THREE.Mesh(dividerGeo, dividerMat);
    div.position.set(x, 0.04, -SHEET.length * 0.5);
    scene.add(div);
  }

  // Ice-hall base deck
  const deckGeo = new THREE.PlaneGeometry(48, SHEET.length + 32);
  deckGeo.rotateX(-Math.PI / 2);
  const deckMat = new THREE.MeshLambertMaterial({color: '#193238'});
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.position.set(0, -0.02, midSheet - 3);
  scene.add(deck);

  // Outer perimeter dasher boards enclosing all 3 sheets
  const boardMat = new THREE.MeshStandardMaterial({color: '#223e42', roughness: 0.68});
  const bannerTex = buildBoardBannerTexture();
  const bannerMat = new THREE.MeshBasicMaterial({map: bannerTex});
  const woodRailMat = new THREE.MeshStandardMaterial({color: '#8f6241', roughness: 0.55});

  // Left & Right outer rink boards (x = +/- 10.6)
  const sideBoardGeo = new THREE.BoxGeometry(0.32, 0.62, SHEET.length + 4.4);
  const sideRailGeo = new THREE.BoxGeometry(0.38, 0.08, SHEET.length + 4.4);
  for (const side of [-1, 1]) {
    const bx = side * 10.6;
    const board = new THREE.Mesh(sideBoardGeo, boardMat);
    board.position.set(bx, 0.3, midSheet + 0.8);
    const rail = new THREE.Mesh(sideRailGeo, woodRailMat);
    rail.position.set(bx, 0.64, midSheet + 0.8);
    scene.add(board, rail);
  }

  // Far end dasher board + banner face
  const farBoard = new THREE.Mesh(new THREE.BoxGeometry(21.6, 0.78, 0.34), boardMat);
  farBoard.position.set(0, 0.38, farEnd - 0.9);
  const farBanner = new THREE.Mesh(new THREE.PlaneGeometry(21.0, 0.62), bannerMat);
  farBanner.position.set(0, 0.42, farEnd - 0.71);
  const farRail = new THREE.Mesh(new THREE.BoxGeometry(21.8, 0.08, 0.4), woodRailMat);
  farRail.position.set(0, 0.79, farEnd - 0.9);
  scene.add(farBoard, farBanner, farRail);

  // Concourse walkways
  const walkMat = new THREE.MeshStandardMaterial({color: '#213c40', roughness: 0.85});
  const sideWalkGeo = new THREE.BoxGeometry(1.8, 0.08, SHEET.length + 8.4);
  for (const side of [-1, 1]) {
    const walk = new THREE.Mesh(sideWalkGeo, walkMat);
    walk.position.set(side * 11.7, 0.03, midSheet - 1.7);
    scene.add(walk);
  }
  const farWalk = new THREE.Mesh(new THREE.BoxGeometry(26, 0.08, 2.0), walkMat);
  farWalk.position.set(0, 0.03, farEnd - 2);
  scene.add(farWalk);

  // 5-tier Grandstands along left, right, and far end
  const tierColors = ['#25454a', '#2b4f54', '#31595e', '#376368', '#3d6d72'];
  const sideTierGeo = new THREE.BoxGeometry(1.25, 0.48, SHEET.length + 9.4);
  const farTierGeo = new THREE.BoxGeometry(26, 0.48, 1.25);
  const stairStripMat = new THREE.MeshBasicMaterial({color: '#f2b872'});
  const sideStairGeo = new THREE.BoxGeometry(1.27, 0.04, 0.24);
  const farStairGeo = new THREE.BoxGeometry(0.24, 0.04, 1.27);

  tierColors.forEach((col, idx) => {
    const tierMat = new THREE.MeshStandardMaterial({color: col, roughness: 0.8});
    const y = 0.26 + idx * 0.46;
    for (const side of [-1, 1]) {
      const tx = side * (13.2 + idx * 1.22);
      const tier = new THREE.Mesh(sideTierGeo, tierMat);
      tier.position.set(tx, y, midSheet - 1.7);
      scene.add(tier);
      for (const sz of sideAisles) {
        const strip = new THREE.Mesh(sideStairGeo, stairStripMat);
        strip.position.set(tx, y + 0.25, sz);
        scene.add(strip);
      }
    }
    const fz = farEnd - 3.6 - idx * 1.22;
    const farTier = new THREE.Mesh(farTierGeo, tierMat);
    farTier.position.set(0, y, fz);
    scene.add(farTier);
    for (const sx of [-6.0, 0, 6.0]) {
      const strip = new THREE.Mesh(farStairGeo, stairStripMat);
      strip.position.set(sx, y + 0.25, fz);
      scene.add(strip);
    }
  });

  // Stylized crowd via two InstancedMeshes (torso + head)
  const crowdSlots = [];
  let cSeed = 1337;
  const cRand = () => {
    cSeed = (cSeed * 1664525 + 1013904223) >>> 0;
    return cSeed / 4294967296;
  };
  for (let tier = 0; tier < 5; tier++) {
    const y = 0.68 + tier * 0.46;
    for (const side of [-1, 1]) {
      const tx = side * (13.2 + tier * 1.22);
      for (let z = farEnd - 4.9; z <= 1.5; z += 1.05) {
        if (sideAisles.some(aisle => Math.abs(z - aisle) < 0.5)) continue;
        if (cRand() > 0.78) continue;
        crowdSlots.push({x: tx + (cRand() - 0.5) * 0.24, y, z: z + (cRand() - 0.5) * 0.2});
      }
    }
    const fz = farEnd - 3.6 - tier * 1.22;
    for (let x = -11.5; x <= 11.5; x += 1.0) {
      if (Math.abs(x) < 0.5 || Math.abs(Math.abs(x) - 6.0) < 0.5) continue;
      if (cRand() > 0.76) continue;
      crowdSlots.push({x: x + (cRand() - 0.5) * 0.2, y, z: fz + (cRand() - 0.5) * 0.24});
    }
  }
  const torsoGeo = new THREE.CylinderGeometry(0.17, 0.2, 0.36, 7);
  const headGeo = new THREE.SphereGeometry(0.125, 8, 7);
  const spectatorMat = new THREE.MeshLambertMaterial({color: '#ffffff'});
  const torsoMesh = new THREE.InstancedMesh(torsoGeo, spectatorMat, crowdSlots.length);
  const headMesh = new THREE.InstancedMesh(headGeo, new THREE.MeshLambertMaterial({color: '#f2d9c2'}), crowdSlots.length);
  const palette = ['#e5735c', '#a6f1d8', '#f5e7c4', '#75b8d4', '#8e84e8', '#dfae5c'];
  const mat4 = new THREE.Matrix4();
  const color = new THREE.Color();
  crowdSlots.forEach((slot, i) => {
    torsoMesh.setMatrixAt(i, mat4.makeTranslation(slot.x, slot.y, slot.z));
    headMesh.setMatrixAt(i, mat4.makeTranslation(slot.x, slot.y + 0.29, slot.z));
    color.set(palette[Math.floor(cRand() * palette.length)]);
    torsoMesh.setColorAt(i, color);
  });
  scene.add(torsoMesh, headMesh);

  // Far end grand arena back wall
  const arenaWall = new THREE.Mesh(
    new THREE.BoxGeometry(40, 12, 0.6),
    new THREE.MeshStandardMaterial({color: '#14262b', roughness: 0.9}),
  );
  arenaWall.position.set(0, 6.0, farEnd - 10.4);
  scene.add(arenaWall);

  // Soaring arched timber roof trusses & steel purlins
  const trussMat = new THREE.MeshStandardMaterial({color: '#73533d', roughness: 0.7});
  const purlinMat = new THREE.MeshStandardMaterial({color: '#345257', roughness: 0.6});
  const pillarGeo = new THREE.BoxGeometry(0.42, 8.6, 0.42);
  const rafterGeo = new THREE.BoxGeometry(20.6, 0.36, 0.34);
  const collarGeo = new THREE.BoxGeometry(24, 0.22, 0.22);
  for (let zPos = 1.5; zPos >= farEnd - 8.4; zPos -= 5.5) {
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(pillarGeo, trussMat);
      pillar.position.set(side * 19.6, 4.3, zPos);
      const rafter = new THREE.Mesh(rafterGeo, trussMat);
      rafter.position.set(side * 9.8, 9.8, zPos);
      rafter.rotation.z = side * -0.18;
      scene.add(pillar, rafter);
    }
    const collar = new THREE.Mesh(collarGeo, purlinMat);
    collar.position.set(0, 9.0, zPos);
    scene.add(collar);
  }

  // Longitudinal purlins & suspended overhead arena light banks
  const longPurlinGeo = new THREE.BoxGeometry(0.18, 0.2, SHEET.length + 13.4);
  for (const xPos of [-9.5, 0, 9.5]) {
    const purlin = new THREE.Mesh(longPurlinGeo, purlinMat);
    purlin.position.set(xPos, 10.15, midSheet - 3.2);
    scene.add(purlin);
  }

  const housingMat = new THREE.MeshStandardMaterial({color: '#20383c', roughness: 0.5});
  const lampPanelMat = new THREE.MeshBasicMaterial({color: '#e8fbff'});
  const housingGeo = new THREE.BoxGeometry(3.4, 0.14, 0.45);
  const lampGeo = new THREE.PlaneGeometry(3.1, 0.32);
  lampGeo.rotateX(Math.PI / 2);
  for (let zPos = -3.5; zPos >= farEnd; zPos -= 5.5) {
    for (const xPos of [-6.5, 0, 6.5]) {
      const box = new THREE.Mesh(housingGeo, housingMat);
      box.position.set(xPos, 8.95, zPos);
      const panel = new THREE.Mesh(lampGeo, lampPanelMat);
      panel.position.set(xPos, 8.87, zPos);
      scene.add(box, panel);
    }
  }

  // Hanging championship banners along upper flanks
  const bannerColors = ['#1aa698', '#e5735c', '#e8d8b0', '#7868df'];
  const hangGeo = new THREE.BoxGeometry(0.08, 2.2, 1.3);
  const bannerCount = Math.ceil(SHEET.length / 7);
  for (let i = 0; i < bannerCount; i++) {
    const bz = -3.0 - i * 7;
    const bMat = new THREE.MeshStandardMaterial({color: bannerColors[i % bannerColors.length], roughness: 0.7});
    for (const side of [-1, 1]) {
      const flag = new THREE.Mesh(hangGeo, bMat);
      flag.position.set(side * 12.2, 6.8, bz);
      scene.add(flag);
    }
  }

  // Grand suspended Jumbotron scoreboard above far end
  const jumboTex = buildJumbotronTexture();
  const jumboGroup = new THREE.Group();
  jumboGroup.position.set(0, 5.2, farEnd - 5.9);
  const jumboFrame = new THREE.Mesh(
    new THREE.BoxGeometry(7.2, 2.35, 0.36),
    new THREE.MeshStandardMaterial({color: '#182f33', roughness: 0.45}),
  );
  const jumboScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(6.8, 2.0),
    new THREE.MeshBasicMaterial({map: jumboTex}),
  );
  jumboScreen.position.z = 0.2;
  const cableGeo = new THREE.CylinderGeometry(0.04, 0.04, 3.2, 6);
  for (const cx of [-2.8, 2.8]) {
    const cable = new THREE.Mesh(cableGeo, purlinMat);
    cable.position.set(cx, 2.6, 0);
    jumboGroup.add(cable);
  }
  jumboGroup.add(jumboFrame, jumboScreen);
  scene.add(jumboGroup);

  // Glowing Hog line indicator bar (at worldZ = -hogLine)
  const hogGlowMat = new THREE.MeshBasicMaterial({color: '#ff9666', transparent: true, opacity: 0.4, depthWrite: false});
  const hogGlowGeo = new THREE.PlaneGeometry(SHEET.width - 0.1, 0.14);
  hogGlowGeo.rotateX(-Math.PI / 2);
  const hogGlow = new THREE.Mesh(hogGlowGeo, hogGlowMat);
  hogGlow.position.set(0, 0.008, -SHEET.launch.hogLine);
  scene.add(hogGlow);

  return {hogGlow, hogGlowMat};
}

function buildBroom() {
  const group = new THREE.Group();

  const padGeo = new THREE.BoxGeometry(0.42, 0.065, 0.14);
  const padMat = new THREE.MeshStandardMaterial({color: '#204540', roughness: 0.5});
  const pad = new THREE.Mesh(padGeo, padMat);
  pad.position.y = 0.035;
  group.add(pad);

  const glowGeo = new THREE.CircleGeometry(0.36, 24);
  glowGeo.rotateX(-Math.PI / 2);
  const glowMat = new THREE.MeshBasicMaterial({color: '#75e9f3', transparent: true, opacity: 0, depthWrite: false});
  const glow = new THREE.Mesh(glowGeo, glowMat);
  glow.position.y = 0.009;
  group.add(glow);

  const shaftGeo = new THREE.CylinderGeometry(0.02, 0.024, 1.32, 10);
  const shaftMat = new THREE.MeshStandardMaterial({color: '#7e5539', roughness: 0.55});
  const shaft = new THREE.Mesh(shaftGeo, shaftMat);
  // Slopes slightly back (+Z) toward player and right (+X)
  shaft.position.set(0.14, 0.62, 0.24);
  shaft.rotation.x = 0.36;
  shaft.rotation.z = -0.18;
  group.add(shaft);

  // Curl chevron pointing left (-X) or right (+X)
  const chevGeo = new THREE.ConeGeometry(0.08, 0.14, 3);
  chevGeo.rotateZ(-Math.PI / 2);
  const chevMat = new THREE.MeshBasicMaterial({color: '#1aa698', transparent: true, opacity: 0});
  const chevron = new THREE.Mesh(chevGeo, chevMat);
  chevron.position.set(0, 0.14, -0.18);
  group.add(chevron);

  return {group, padMat, glowMat, glow, chevron, chevMat};
}

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#142832');
  scene.fog = new THREE.FogExp2('#142832', 0.0075);

  scene.add(new THREE.HemisphereLight('#f2fbff', '#31585e', 2.05));
  const key = new THREE.DirectionalLight('#fff2df', 1.75);
  key.position.set(-5.0, 10.5, -4.0);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#8ee6ff', 0.9);
  rim.position.set(5.0, 5.5, -17.0);
  scene.add(rim);

  const launchCameraZ = SHEET.launch.restZ - 4.35;
  const launchLookZ = SHEET.launch.restZ + 6.75;
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, SHEET.length + 30);
  const camPos = new THREE.Vector3(0, 2.55, -launchCameraZ);
  const camLook = new THREE.Vector3(0, 0.05, -launchLookZ);
  const desiredPos = new THREE.Vector3();
  const desiredLook = new THREE.Vector3();
  camera.position.copy(camPos);
  camera.lookAt(camLook);

  const {hogGlow, hogGlowMat} = buildArena(scene, renderer);
  const stoneParts = buildStoneMeshParts();
  const stoneMeshes = new Map();

  // Dock ring & Aim guide (extending down-sheet along -Z)
  const dockRingGeo = new THREE.RingGeometry(STONE.radius * 1.25, STONE.radius * 1.46, 32);
  dockRingGeo.rotateX(-Math.PI / 2);
  const dockRingMat = new THREE.MeshBasicMaterial({color: '#1aa698', transparent: true, opacity: 0.8, depthWrite: false});
  const dockRing = new THREE.Mesh(dockRingGeo, dockRingMat);
  dockRing.position.y = 0.012;
  dockRing.visible = false;
  scene.add(dockRing);

  const aimLineMat = new THREE.MeshBasicMaterial({color: '#1aa698', transparent: true, opacity: 0.45, depthWrite: false});
  const aimLineGeo = new THREE.PlaneGeometry(0.11, 2.8);
  aimLineGeo.rotateX(-Math.PI / 2);
  aimLineGeo.translate(0, 0, -1.4);
  const aimLine = new THREE.Mesh(aimLineGeo, aimLineMat);
  aimLine.position.y = 0.011;
  aimLine.visible = false;
  scene.add(aimLine);

  const previewGeo = new THREE.CircleGeometry(0.13, 20);
  previewGeo.rotateX(-Math.PI / 2);
  const previewMat = new THREE.MeshBasicMaterial({color: '#75e9f3', transparent: true, opacity: 0.72, depthWrite: false});
  const previewCursorMesh = new THREE.Mesh(previewGeo, previewMat);
  previewCursorMesh.position.y = 0.015;
  previewCursorMesh.visible = false;
  scene.add(previewCursorMesh);

  const broom = buildBroom();
  broom.group.visible = false;
  scene.add(broom.group);

  // Pooled polish marks
  const polishGeo = new THREE.PlaneGeometry(0.32, 0.28);
  polishGeo.rotateX(-Math.PI / 2);
  const polishPool = Array.from({length: 160}, () => {
    const mat = new THREE.MeshBasicMaterial({color: '#b6f4ff', transparent: true, opacity: 0, depthWrite: false});
    const mesh = new THREE.Mesh(polishGeo, mat);
    mesh.position.y = 0.008;
    mesh.visible = false;
    scene.add(mesh);
    return {mesh, mat};
  });

  // Pooled frost particles
  const particleGeo = new THREE.IcosahedronGeometry(0.036, 0);
  const particlePool = Array.from({length: 90}, () => {
    const mat = new THREE.MeshBasicMaterial({color: '#ffffff', transparent: true, opacity: 0});
    const mesh = new THREE.Mesh(particleGeo, mat);
    mesh.visible = false;
    scene.add(mesh);
    return {mesh, mat, active: false, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 0.4};
  });

  // Pooled collision shockwaves
  const waveGeo = new THREE.RingGeometry(0.28, 0.36, 28);
  waveGeo.rotateX(-Math.PI / 2);
  const wavePool = Array.from({length: 10}, () => {
    const mat = new THREE.MeshBasicMaterial({color: '#ffffff', transparent: true, opacity: 0, depthWrite: false});
    const mesh = new THREE.Mesh(waveGeo, mat);
    mesh.position.y = 0.016;
    mesh.visible = false;
    scene.add(mesh);
    return {mesh, mat, active: false, life: 0, maxLife: 0.45, maxScale: 3};
  });

  let shake = 0;
  let width = 0;
  let height = 0;

  function spawnParticles(x, z, count, color = '#ffffff', speedScale = 1) {
    let spawned = 0;
    for (const p of particlePool) {
      if (p.active) continue;
      p.active = true;
      p.life = 0;
      p.maxLife = 0.28 + Math.random() * 0.28;
      p.mesh.position.set(x, 0.07 + Math.random() * 0.06, -z);
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.45 + Math.random() * 1.45) * speedScale;
      p.vx = Math.cos(ang) * spd;
      p.vy = 0.55 + Math.random() * 1.1;
      p.vz = Math.sin(ang) * spd;
      p.mat.color.set(color);
      p.mat.opacity = 0.9;
      p.mesh.visible = true;
      spawned++;
      if (spawned >= count) break;
    }
  }

  function spawnWave(x, z, maxScale, color = '#ffffff') {
    for (const w of wavePool) {
      if (w.active) continue;
      w.active = true;
      w.life = 0;
      w.maxLife = 0.42;
      w.maxScale = maxScale;
      w.mesh.position.set(x, 0.016, -z);
      w.mesh.scale.setScalar(1);
      w.mat.color.set(color);
      w.mat.opacity = 0.85;
      w.mesh.visible = true;
      break;
    }
  }

  function consumeEvents(events) {
    for (const ev of events) {
      if (ev.type === 'clack') {
        const intensity = clamp((ev.strength ?? 2.2) / 4.8, 0.2, 1);
        spawnWave(ev.x, ev.z, 1.5 + intensity * 2.2, '#ffffff');
        spawnParticles(ev.x, ev.z, Math.round(6 + intensity * 10), '#e8fbff', 0.7 + intensity * 0.8);
        shake = Math.max(shake, intensity * 0.09);
      } else if (ev.type === 'sweep') {
        spawnParticles(ev.x, ev.z, 2, '#9cf1ff', 0.45);
      } else if (ev.type === 'out') {
        spawnParticles(ev.x, ev.z, 10, '#ffd4b8', 0.85);
      } else if (ev.type === 'button-hit') {
        spawnWave(SHEET.house.x, SHEET.house.z, 3.6, '#ffe17d');
      } else if (ev.type === 'release') {
        spawnParticles(ev.x, ev.z, 6, '#e0f8ff', 0.55);
      }
    }
  }

  function syncStoneMeshes(match, scoringSet, time) {
    const visibleStones = new Set();
    const list = [...match.stones];
    if (match.activeStone && (match.phase === 'dock' || match.phase === 'aiming')) {
      list.push(match.activeStone);
    }

    for (const stone of list) {
      if (!stone.active) continue;
      visibleStones.add(stone.uid);
      let entry = stoneMeshes.get(stone.uid);
      if (!entry) {
        entry = createStoneObject(stoneParts, stone.owner);
        scene.add(entry.root);
        stoneMeshes.set(stone.uid, entry);
      }
      entry.root.position.set(stone.x, 0, -stone.z);
      entry.handleGroup.rotation.y = -(stone.spinAngle || 0);
      const isScoring = scoringSet.has(stone.uid);
      const isSlidingStone = match.phase === 'sliding' && stone === match.activeStone;
      entry.halo.visible = isSlidingStone || isScoring;
      if (entry.halo.visible) {
        entry.haloMat.color.set(isSlidingStone ? (PLAYERS[stone.owner] ?? PLAYERS.P1).glow : '#ffd86b');
        entry.haloMat.opacity = isSlidingStone ? 0.64 : 0.65 + 0.3 * Math.sin(time * 5);
      }
    }

    for (const [uid, entry] of stoneMeshes) {
      if (!visibleStones.has(uid)) {
        scene.remove(entry.root);
        stoneMeshes.delete(uid);
      }
    }
  }

  return {
    reset() {
      for (const entry of stoneMeshes.values()) scene.remove(entry.root);
      stoneMeshes.clear();
      for (const p of particlePool) {
        p.active = false;
        p.mesh.visible = false;
      }
      for (const w of wavePool) {
        w.active = false;
        w.mesh.visible = false;
      }
      for (const m of polishPool) m.mesh.visible = false;
      shake = 0;
    },

    projectToNdc(simX, simZ) {
      camera.updateMatrixWorld();
      const v = new THREE.Vector3(simX, 0.15, -simZ).project(camera);
      return {x: v.x, y: v.y, z: v.z};
    },

    draw(match, time, dt, events = [], previewCursor = null) {
      const targetW = Math.max(1, canvas.clientWidth || canvas.width);
      const targetH = Math.max(1, canvas.clientHeight || canvas.height);
      if (targetW !== width || targetH !== height) {
        width = targetW;
        height = targetH;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }

      consumeEvents(events);

      if (dt > 0) {
        shake = Math.max(0, shake - dt * 0.45);
        for (const p of particlePool) {
          if (!p.active) continue;
          p.life += dt;
          if (p.life >= p.maxLife) {
            p.active = false;
            p.mesh.visible = false;
            continue;
          }
          p.vy -= 4.2 * dt;
          p.mesh.position.x += p.vx * dt;
          p.mesh.position.y = Math.max(0.02, p.mesh.position.y + p.vy * dt);
          p.mesh.position.z += p.vz * dt;
          p.mat.opacity = 1 - p.life / p.maxLife;
        }
        for (const w of wavePool) {
          if (!w.active) continue;
          w.life += dt;
          if (w.life >= w.maxLife) {
            w.active = false;
            w.mesh.visible = false;
            continue;
          }
          const prog = w.life / w.maxLife;
          w.mesh.scale.setScalar(1 + prog * w.maxScale);
          w.mat.opacity = (1 - prog) * 0.85;
        }
      }

      const scoring = computeEndScoring(match.stones);
      syncStoneMeshes(match, new Set(scoring.scoringStoneIds), time);

      // Polish marks
      const marks = match.polishMarks;
      const startIdx = Math.max(0, marks.length - polishPool.length);
      for (let i = 0; i < polishPool.length; i++) {
        const slot = polishPool[i];
        const mark = marks[startIdx + i];
        if (!mark) {
          slot.mesh.visible = false;
          continue;
        }
        slot.mesh.visible = true;
        slot.mesh.position.set(mark.x, 0.008, -mark.z);
        slot.mesh.scale.set(mark.width / 0.32, 1, 1);
        slot.mat.opacity = mark.alpha * 0.45;
      }

      // Hog line glow
      const launching = match.phase === 'dock' || match.phase === 'aiming';
      hogGlow.visible = launching;
      if (launching) {
        hogGlowMat.opacity = 0.32 + 0.25 * Math.sin(time * 4.2);
      }

      // Dock ring & Aim guide
      const active = match.activeStone;
      const ownerId = currentTurnOwner(match);
      const ownerMeta = PLAYERS[ownerId] ?? PLAYERS.P1;
      const isHumanTurn = ownerId && ownerId !== 'CPU';

      dockRing.visible = Boolean(active && match.phase === 'dock' && isHumanTurn);
      if (dockRing.visible) {
        dockRing.position.set(active.x, 0.012, -active.z);
        dockRing.scale.setScalar(1 + 0.12 * Math.sin(time * 4.5));
        dockRingMat.color.set(ownerMeta.color);
      }

      aimLine.visible = Boolean(active && match.phase === 'aiming');
      if (aimLine.visible) {
        aimLine.position.set(active.x, 0.011, -active.z);
        aimLineMat.color.set(ownerMeta.color);
        aimLine.rotation.y = -match.aimAngle;
      }

      previewCursorMesh.visible = Boolean(previewCursor && match.phase === 'dock' && isHumanTurn);
      if (previewCursorMesh.visible) {
        previewCursorMesh.position.set(previewCursor.x, 0.015, -previewCursor.z);
        previewMat.color.set(ownerMeta.glow);
      }

      // 3D Broom (ahead of stone along -Z, +X right)
      const showBroom = Boolean(active && active.active && match.phase === 'sliding' && match.sweepGrace <= 0 &&
        Math.hypot(active.vx, active.vz) > 0.25);
      broom.group.visible = showBroom;
      if (showBroom) {
        const speed = Math.hypot(active.vx, active.vz);
        const ux = active.vx / speed;
        const uz = active.vz / speed;
        const power = match.sweepPower;
        const bias = match.steerBias;
        const osc = Math.sin(match.sweepOscillation) * (0.06 + power * 0.22);
        const lat = bias * 0.24 + osc;
        const fwd = STONE.radius + 0.44;
        broom.group.position.set(
          active.x + ux * fwd + uz * lat,
          0,
          -(active.z + uz * fwd - ux * lat),
        );
        broom.group.rotation.y = Math.atan2(-ux, uz);
        broom.glowMat.opacity = power > 0.08 ? 0.2 + power * 0.48 : 0;
        broom.glow.scale.setScalar(0.85 + power * 0.55);
        broom.padMat.color.set(power > 0.25 ? '#205558' : '#35544f');
        broom.chevMat.opacity = power > 0.14 && Math.abs(bias) > 0.14 ? 0.85 : 0;
        broom.chevron.rotation.z = bias >= 0 ? -Math.PI / 2 : Math.PI / 2;
        broom.chevron.position.x = Math.sign(bias) * 0.3;
      }

      desiredPos.set(0, 2.55, -launchCameraZ);
      desiredLook.set(0, 0.05, -launchLookZ);
      let desiredFov = 50;

      if ((match.phase === 'dock' || match.phase === 'aiming') && active) {
        desiredPos.x = active.x * 0.35;
        desiredLook.x = active.x * 0.25;
      } else if (match.phase === 'sliding' && active) {
        // Follow from behind the stone, then rise to reveal nearby stones at the house.
        const focusX = clamp(active.x, -SHEET.halfWidth, SHEET.halfWidth);
        const focusZ = clamp(active.z, SHEET.launch.hogLine, SHEET.backLine);
        const approach = clamp((focusZ - (SHEET.house.z - 5)) / 5, 0, 1);
        desiredPos.set(focusX * 0.84, 1.55 + approach * 1.35, -focusZ + 2.85 + approach * 0.7);
        desiredLook.set(focusX * 0.94, 0.1, -focusZ - 0.9 - approach * 0.65);
        desiredFov = 44 + approach * 3;
      } else if (match.phase === 'end-summary' || match.phase === 'finished') {
        desiredPos.set(0, 6.7, 4.4 - SHEET.house.z);
        desiredLook.set(0, 0, -SHEET.house.z);
      }

      const camLerp = dt > 0 ? 1 - Math.exp(-4.5 * dt) : 1;
      camPos.lerp(desiredPos, camLerp);
      camLook.lerp(desiredLook, camLerp);
      if (Math.abs(desiredFov - camera.fov) > 0.04) {
        camera.fov += (desiredFov - camera.fov) * camLerp;
        camera.updateProjectionMatrix();
      }

      camera.position.copy(camPos);
      if (shake > 0.003) {
        camera.position.x += (Math.random() - 0.5) * shake;
        camera.position.y += (Math.random() - 0.5) * shake;
      }
      camera.lookAt(camLook);

      renderer.render(scene, camera);
    },
  };
}
