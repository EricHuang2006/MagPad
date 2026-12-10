import * as T from '../../river-run/vendor/three/three.module.min.js';
import {embody, sculpture, skinMaterial, skinTextures, spike, tube} from './sculpt.js';
import {pieces} from './assets.js';

// The bestiary. Each monster is a sculpted body (see sculpt.js) with a skeleton inside it, and a
// function that poses that skeleton every frame. Everything is built facing the wall (+z).
const SIDES = [[1, 'R'], [-1, 'L']];
const plus = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const between = (a, b, t) => a.map((value, axis) => value + (b[axis] - value) * t);
const ball = (radius, at, squash = [1, 1, 1]) => new T.SphereGeometry(radius, 10, 8).scale(...squash).translate(...at);
const BONE = 0xcfc7aa, IRON = 0x70707a, DARK_IRON = 0x3a3a42;

// A two-legged body standing H tall with its arms a little out from its sides.
function biped(s, H, o) {
  const {bulk = 1, tone, dark = tone, arm = 0.4, shoulders = 0.14, hips = 0.075, head = 0.07, chest = 0.105, waist = 0.08, limb = 0.03, belly = 0} = o;
  const hipY = H * 0.47, chestY = H * 0.67, shoulderY = H * 0.76, headY = H * (0.84 + head * 0.9);
  const sw = H * shoulders, hw = H * hips, hr = H * head, ar = H * limb * bulk, lr = H * limb * 1.15 * bulk;
  const skin = {tone, rough: o.rough ?? 0.78, k: H * 0.03};
  s.bone('root', null, [0, hipY, 0]);
  s.bone('spine', 'root', [0, H * 0.55, 0]);
  s.bone('chest', 'spine', [0, chestY, 0]);
  s.bone('neck', 'chest', [0, H * 0.8, 0]);
  s.bone('head', 'neck', [0, H * 0.84, H * 0.01]);
  s.bone('jaw', 'head', [0, headY - hr * 0.35, hr * 0.2]);
  s.flesh('root', [-hw * 0.8, hipY + H * 0.01, 0], [hw * 0.8, hipY + H * 0.01, 0], H * waist * 0.95, undefined, {...skin, tone: o.wrap ?? dark});
  s.flesh('spine', [0, hipY + H * 0.05, H * belly * 0.5], [0, chestY - H * 0.03, H * belly * 0.25], H * (waist + belly), H * chest * 0.85, skin);
  s.flesh('chest', [-sw * 0.45, chestY + H * 0.02, 0], [sw * 0.45, chestY + H * 0.02, 0], H * chest, undefined, {...skin, squash: [1, 1.12, 0.86]});
  s.flesh('chest', [-sw * 0.62, shoulderY - H * 0.015, -H * 0.015], [sw * 0.62, shoulderY - H * 0.015, -H * 0.015], H * chest * 0.6, undefined, {...skin, tone: dark});
  s.flesh('neck', [0, shoulderY, 0], [0, H * 0.845, H * 0.01], H * 0.042 * bulk, H * 0.036 * bulk, skin);
  s.flesh('head', [0, headY, hr * 0.15], [0, headY, hr * 0.15], hr, undefined, {...skin, tone: o.face ?? tone, squash: [0.88, 1.02, 1.08]});
  s.flesh('jaw', [0, headY - hr * 0.6, hr * 0.3], [0, headY - hr * 0.72, hr], hr * 0.46, hr * 0.36, {...skin, tone: o.face ?? tone});
  const body = {H, hipY, chestY, shoulderY, headY, hr, sw, hw, ar, lr, skin};
  for (const [side, tag] of SIDES) {
    const shoulder = [side * sw, shoulderY, 0];
    const elbow = [side * (sw + H * 0.05), shoulderY - H * arm * 0.48, -H * 0.01];
    const wrist = [side * (sw + H * 0.075), elbow[1] - H * arm * 0.44, H * 0.015];
    const tip = [wrist[0], wrist[1] - H * arm * 0.2, wrist[2] + H * 0.01];
    s.bone('armU' + tag, 'chest', shoulder);
    s.bone('armL' + tag, 'armU' + tag, elbow);
    s.bone('hand' + tag, 'armL' + tag, wrist);
    s.flesh('armU' + tag, shoulder, shoulder, ar * 1.7, undefined, {...skin, tone: dark});
    s.flesh('armU' + tag, shoulder, elbow, ar * 1.3, ar, skin);
    s.flesh('armL' + tag, elbow, wrist, ar * 1.08, ar * 0.72, skin);
    s.flesh('hand' + tag, wrist, tip, ar * 0.8, ar * 0.6, {...skin, tone: dark});
    const hip = [side * hw, hipY, 0], knee = [side * hw * 1.1, H * 0.25, H * 0.02];
    const ankle = [side * hw * 1.1, H * 0.05, -H * 0.005], toe = [ankle[0], H * 0.028, H * 0.12];
    s.bone('legU' + tag, 'root', hip);
    s.bone('legL' + tag, 'legU' + tag, knee);
    s.bone('foot' + tag, 'legL' + tag, ankle);
    s.flesh('legU' + tag, hip, knee, lr * 1.55, lr, skin);
    s.flesh('legL' + tag, knee, ankle, lr * 1.05, lr * 0.62, {...skin, ...(o.greave ?? {})});
    s.flesh('foot' + tag, ankle, toe, lr * 0.72, lr * 0.6, {...skin, tone: dark, ...(o.greave ?? {})});
    body[tag] = {side, shoulder, elbow, wrist, tip, hip, knee, ankle, toe};
  }
  return body;
}

// A four-legged body: hips at the back (-z), shoulders at the front, a neck, a head and a tail.
function quadruped(s, o) {
  const {L, sh, hipH, w, chestR, bellyR, hipR, legR, tone, dark, belly} = o;
  const skin = {tone, rough: o.rough ?? 0.8, k: o.k};
  const front = L / 2, back = -L / 2;
  s.bone('root', null, [0, hipH, back]);
  s.bone('spine', 'root', [0, (hipH + sh) / 2, 0]);
  s.bone('chest', 'spine', [0, sh, front * 0.8]);
  s.flesh('root', [-w * 0.45, hipH, back], [w * 0.45, hipH, back], hipR, undefined, skin);
  s.flesh('spine', [0, hipH - hipR * 0.1, back + L * 0.2], [0, sh - chestR * 0.1, front - L * 0.25], bellyR, chestR * 0.95, skin);
  s.flesh('spine', [0, hipH - bellyR * 0.5, back + L * 0.25], [0, sh - chestR * 0.62, front - L * 0.15], bellyR * 0.72, chestR * 0.72, {...skin, tone: belly});
  s.flesh('chest', [-w * 0.4, sh - chestR * 0.1, front * 0.8], [w * 0.4, sh - chestR * 0.1, front * 0.8], chestR, undefined, skin);
  // Neck: a chain of joints from the chest to the base of the skull.
  let parent = 'chest';
  o.neck.forEach((joint, index) => {
    const name = 'neck' + (index + 1);
    s.bone(name, parent, joint.at);
    const next = o.neck[index + 1]?.at ?? o.head.at;
    s.flesh(name, joint.at, next, joint.r, o.neck[index + 1]?.r ?? o.head.r * 0.85, skin);
    s.flesh(name, plus(joint.at, [0, -joint.r * 0.45, joint.r * 0.2]), plus(next, [0, -joint.r * 0.4, joint.r * 0.1]), joint.r * 0.72, joint.r * 0.6, {...skin, tone: belly});
    parent = name;
  });
  const {at: skull, r: hr, snout} = o.head;
  s.bone('head', parent, skull);
  s.bone('jaw', 'head', plus(skull, [0, -hr * 0.45, hr * 0.3]));
  s.flesh('head', plus(skull, [0, hr * 0.1, hr * 0.35]), plus(skull, [0, hr * 0.1, hr * 0.35]), hr, undefined, {...skin, squash: [0.95, 0.85, 1.1]});
  s.flesh('head', plus(skull, [0, 0, hr * 0.7]), plus(skull, [0, -hr * 0.3, snout]), hr * 0.72, hr * 0.42, skin);
  s.flesh('jaw', plus(skull, [0, -hr * 0.55, hr * 0.4]), plus(skull, [0, -hr * 0.78, snout * 0.92]), hr * 0.5, hr * 0.27, {...skin, tone: dark});
  parent = 'root';
  o.tail.forEach((joint, index) => {
    const name = 'tail' + (index + 1);
    s.bone(name, parent, joint.at);
    const next = o.tail[index + 1] ?? {at: o.tailTip, r: joint.r * 0.25};
    s.flesh(name, joint.at, next.at, joint.r, next.r, skin);
    parent = name;
  });
  const body = {skin, front, back};
  for (const [side, tag] of SIDES) {
    const shoulder = [side * w, sh - chestR * 0.25, front * 0.8];
    const elbow = [side * w * 1.08, sh * 0.5, front * 0.8 - sh * 0.1];
    const wrist = [side * w * 1.08, sh * 0.14, front * 0.8 + sh * 0.02];
    const paw = [wrist[0], legR * 0.6, wrist[2] + sh * 0.13];
    s.bone('fU' + tag, 'chest', shoulder);
    s.bone('fL' + tag, 'fU' + tag, elbow);
    s.bone('fP' + tag, 'fL' + tag, wrist);
    s.flesh('fU' + tag, shoulder, shoulder, legR * 1.9, undefined, skin);
    s.flesh('fU' + tag, shoulder, elbow, legR * 1.5, legR * 1.05, skin);
    s.flesh('fL' + tag, elbow, wrist, legR, legR * 0.62, {...skin, tone: dark});
    s.flesh('fP' + tag, wrist, paw, legR * 0.62, legR * 0.74, {...skin, tone: dark});
    const hip = [side * w * 0.95, hipH - hipR * 0.1, back];
    const knee = [side * w * 1.12, hipH * 0.55, back + hipH * 0.17];
    const hock = [side * w * 1.08, hipH * 0.27, back - hipH * 0.12];
    const foot = [hock[0], legR * 0.6, hock[2] + hipH * 0.14];
    s.bone('hU' + tag, 'root', hip);
    s.bone('hL' + tag, 'hU' + tag, knee);
    s.bone('hP' + tag, 'hL' + tag, hock);
    s.flesh('hU' + tag, hip, hip, legR * 2.1, undefined, skin);
    s.flesh('hU' + tag, hip, knee, legR * 1.8, legR * 1.1, skin);
    s.flesh('hL' + tag, knee, hock, legR, legR * 0.56, {...skin, tone: dark});
    s.flesh('hP' + tag, hock, foot, legR * 0.55, legR * 0.72, {...skin, tone: dark});
    body[tag] = {side, shoulder, elbow, wrist, paw, hip, knee, hock, foot};
  }
  return body;
}

// A pair of bat wings: an arm of two bones, three long fingers from the wrist and skin between.
function wings(s, parent, root, span, {tone, skin, r}) {
  for (const [side, tag] of SIDES) {
    const from = (x, y, z) => [side * (root[0] + x * span), root[1] + y * span, root[2] + z * span];
    const S = from(0, 0, 0), E = from(0.3, 0.12, -0.06), W = from(0.58, 0.06, 0.1);
    const tips = [from(1, -0.04, -0.12), from(0.8, -0.06, -0.48), from(0.5, -0.06, -0.62)], B = from(0.03, -0.08, -0.5);
    const [A, F, H] = ['wingA' + tag, 'wingB' + tag, 'wingC' + tag];
    s.bone(A, parent, S);
    s.bone(F, A, E);
    s.bone(H, F, W);
    s.flesh(A, S, E, r, r * 0.8, {tone, k: r});
    s.flesh(F, E, W, r * 0.75, r * 0.5, {tone, k: r});
    for (const tip of tips) s.part(H, tube([W, between(W, tip, 0.5), tip], [r * 0.42, r * 0.3, r * 0.06], 5), {tone, rough: 0.6});
    s.part(H, spike(W, plus(W, [0, span * 0.03, span * 0.09]), r * 0.4), {tone: BONE, rough: 0.45});
    // Each sector of skin fans out from one joint to a stretch of the trailing edge.
    const sector = (apex, first, last, scallop) => {
      const corners = [], triangles = [], n = 4;
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
        const u = i / n, v = j / n, pull = u * (1 - scallop * Math.sin(Math.PI * v) * u);
        const rim = between(first.at, last.at, v);
        const share = new Map();
        for (const [bones, weight] of [[apex.bones, 1 - u], [first.bones, u * (1 - v)], [last.bones, u * v]]) {
          for (const name in bones) share.set(name, (share.get(name) ?? 0) + bones[name] * weight);
        }
        corners.push({at: between(apex.at, rim, pull), bones: [...share].filter(([, weight]) => weight > 1e-3).sort((a, b) => b[1] - a[1]).slice(0, 4)});
        if (i && j) {
          const a = (i - 1) * (n + 1) + j - 1, b = a + 1, c = a + n + 1, d = c + 1;
          triangles.push([a, c, b], [b, c, d]);
        }
      }
      s.sheet(corners, triangles, skin);
    };
    const hand = at => ({at, bones: {[H]: 1}});
    sector(hand(W), hand(tips[0]), hand(tips[1]), 0.22);
    sector(hand(W), hand(tips[1]), hand(tips[2]), 0.22);
    sector({at: E, bones: {[F]: 1}}, {at: W, bones: {[F]: 0.5, [H]: 0.5}}, hand(tips[2]), 0);
    sector({at: E, bones: {[A]: 0.5, [F]: 0.5}}, hand(tips[2]), {at: B, bones: {[parent]: 1}}, 0.25);
    sector({at: S, bones: {[A]: 0.5, [parent]: 0.5}}, {at: E, bones: {[A]: 0.5, [F]: 0.5}}, {at: B, bones: {[parent]: 1}}, 0);
  }
}

const eyes = (s, bone, at, radius, tone) => {
  for (const [side] of SIDES) s.part(bone, ball(radius, [side * at[0], at[1], at[2]]), {tone, glow: 1});
};

// Legs for a walker: `gait` advances with the ground covered, so feet do not slide.
function walk(j, gait, {step = 0.5, knee = 0.9, lift = 0.02, H}) {
  for (const [tag, offset] of [['R', 0], ['L', Math.PI]]) {
    const swing = Math.sin(gait + offset);
    j['legU' + tag].rotation.x = -swing * step;
    j['legL' + tag].rotation.x = 0.1 + Math.max(0, Math.cos(gait + offset)) * knee;
    j['foot' + tag].rotation.x = -0.1 + swing * 0.2;
  }
  j.root.position.y = j.root.userData.rest.y + Math.abs(Math.sin(gait)) * lift * H - 0.01 * H;
  j.root.rotation.z = Math.sin(gait) * 0.05;
  j.root.rotation.y = Math.sin(gait) * 0.08;
}
const stand = (j, H) => {
  for (const [, tag] of SIDES) {
    j['legU' + tag].rotation.x = tag === 'R' ? -0.28 : 0.22;
    j['legL' + tag].rotation.x = 0.3;
    j['foot' + tag].rotation.x = -0.15;
  }
  j.root.position.y = j.root.userData.rest.y - 0.03 * H;
  j.root.rotation.set(0, 0, 0);
};
// How far through its swing an attacker is: 0 just after a blow, 1 at the moment it lands.
const windup = (monster, every) => 1 - Math.max(0, Math.min(1, monster.swing / every));

const TEMPLATES = {
  // A starved corpse that lurches at the wall with its arms out.
  ghoul: {
    cell: 0.125, skin: 'hide', tile: 0.6, height: 3.9, stride: 1.5, speed: 4, every: 1.3,
    sculpt(s) {
      const H = 4;
      const b = biped(s, H, {tone: 0x8b8d7c, dark: 0x55584b, face: 0xb7b196, wrap: 0x2a211c, arm: 0.48, shoulders: 0.125, chest: 0.09, waist: 0.056, limb: 0.024, head: 0.066});
      for (let i = 0; i < 7; i++) {
        const at = [0, H * (0.5 + 0.043 * i), -H * (0.062 + (i > 2 ? 0.022 : 0))];
        s.flesh(i < 3 ? 'spine' : 'chest', at, at, H * 0.021, undefined, {tone: 0xb7b196, k: H * 0.014});
      }
      for (const [side, tag] of SIDES) {
        const {tip} = b[tag];
        for (const finger of [-1, 0, 1]) {
          const base = [tip[0] + finger * b.ar * 0.55, tip[1] + b.ar * 0.2, tip[2]];
          s.part('hand' + tag, spike(base, plus(base, [finger * 0.05, -H * 0.085, H * 0.03]), H * 0.011, [0, 0, H * 0.02]), {tone: BONE, rough: 0.5});
        }
        s.flesh('head', [side * b.hr * 0.38, b.headY + b.hr * 0.15, b.hr * 0.92], [side * b.hr * 0.38, b.headY + b.hr * 0.15, b.hr * 0.92], b.hr * 0.24, undefined, {tone: 0x15120f, k: 0.03});
      }
      eyes(s, 'head', [b.hr * 0.38, b.headY + b.hr * 0.15, b.hr * 1.02], b.hr * 0.13, 0xa8ff60);
    },
    animate(j, time, monster, gait) {
      const reach = Math.sin(gait);
      if (monster.attacking) stand(j, 4);
      else walk(j, gait, {step: 0.5, knee: 1, lift: 0.025, H: 4});
      j.spine.rotation.x = 0.42 + Math.sin(time * 2.7) * 0.05;
      j.chest.rotation.set(0.3, reach * 0.12, 0);
      j.neck.rotation.x = -0.3;
      j.head.rotation.set(-0.3, 0, Math.sin(time * 3.1) * 0.22);
      j.jaw.rotation.x = 0.3 + 0.2 * Math.sin(time * 5.3);
      for (const [side, tag] of SIDES) {
        const claw = monster.attacking ? Math.sin(time * 8 + side) : reach * side * 0.25;
        j['armU' + tag].rotation.set(monster.attacking ? -1.9 + claw * 0.75 : -1.15 + claw, 0, side * 0.12);
        j['armL' + tag].rotation.x = monster.attacking ? -0.5 - Math.max(0, -claw) * 0.9 : -0.45;
        j['hand' + tag].rotation.x = -0.3;
      }
    },
  },
  // An armoured brute with an axe, a shield and its warband's banner on its back.
  orc: {
    cell: 0.18, skin: 'hide', tile: 0.9, height: 6.3, stride: 2.3, speed: 2.8, every: 1.6,
    sculpt(s, assets) {
      const H = 6.2;
      const b = biped(s, H, {tone: 0x5f6f44, dark: 0x3c4630, wrap: 0x33221a, arm: 0.43, shoulders: 0.18, hips: 0.085, chest: 0.135, waist: 0.105,
        limb: 0.046, head: 0.08, belly: 0.012, greave: {tone: DARK_IRON, metal: 1, rough: 0.5}});
      const plate = {tone: IRON, metal: 1, rough: 0.42, k: H * 0.012};
      s.flesh('chest', [-b.sw * 0.4, b.chestY + H * 0.01, H * 0.05], [b.sw * 0.4, b.chestY + H * 0.01, H * 0.05], H * 0.142, undefined, {...plate, squash: [1, 1.1, 0.8]});
      s.flesh('head', [0, b.headY + b.hr * 0.3, b.hr * 0.05], [0, b.headY + b.hr * 0.3, b.hr * 0.05], b.hr * 1.02, undefined, {...plate, tone: DARK_IRON, squash: [1, 0.8, 1.1]});
      s.flesh('head', [0, b.headY + b.hr * 0.2, b.hr * 0.9], [0, b.headY - b.hr * 0.35, b.hr * 1.12], b.hr * 0.16, b.hr * 0.13, {...plate, tone: DARK_IRON});
      for (const [side, tag] of SIDES) {
        const {shoulder, wrist, elbow} = b[tag];
        s.flesh('armU' + tag, plus(shoulder, [side * H * 0.012, H * 0.012, 0]), plus(shoulder, [side * H * 0.012, H * 0.012, 0]), b.ar * 2.15, undefined, {...plate, squash: [1, 0.85, 1]});
        s.part('armU' + tag, spike(plus(shoulder, [side * H * 0.03, H * 0.05, 0]), plus(shoulder, [side * H * 0.075, H * 0.12, 0]), H * 0.016), {tone: IRON, metal: 1, rough: 0.4});
        s.flesh('armL' + tag, between(elbow, wrist, 0.35), wrist, b.ar * 1.15, b.ar * 0.95, {...plate, tone: DARK_IRON});
        s.part('jaw', spike([side * b.hr * 0.3, b.headY - b.hr * 0.55, b.hr * 1.05], [side * b.hr * 0.38, b.headY - b.hr * 0.05, b.hr * 1.2], b.hr * 0.1), {tone: BONE, rough: 0.45});
        s.part('head', spike([side * b.hr * 0.8, b.headY + b.hr * 0.6, 0], [side * b.hr * 1.5, b.headY + b.hr * 1.5, b.hr * 0.2], b.hr * 0.2, [0, b.hr * 0.3, 0]), {tone: BONE, rough: 0.5});
      }
      eyes(s, 'head', [b.hr * 0.36, b.headY + b.hr * 0.02, b.hr * 1.08], b.hr * 0.1, 0xff3b1e);
      // The axe lies along the right forearm's reach, its blade standing up from the head of the haft.
      const grip = b.R.tip, head = plus(grip, [0, H * 0.02, H * 0.36]);
      s.part('handR', tube([plus(grip, [0, 0, -H * 0.13]), head], [H * 0.011, H * 0.011], 6), {tone: 0x3a2618, rough: 0.8});
      const blade = new T.Shape([[0, -0.03], [0.16, -0.12], [0.2, 0], [0.16, 0.12], [0, 0.03]].map(([y, z]) => new T.Vector2(z * H, y * H)));
      const bladeGeometry = new T.ExtrudeGeometry(blade, {depth: H * 0.008, bevelEnabled: true, bevelThickness: H * 0.004, bevelSize: H * 0.006, bevelSegments: 1});
      bladeGeometry.rotateY(-Math.PI / 2).translate(head[0] + H * 0.004, head[1], head[2] - H * 0.05);
      s.part('handR', bladeGeometry, {tone: 0x8a8a94, metal: 1, rough: 0.3});
      // The banner pole rises from between the shoulder blades.
      const foot = [-H * 0.04, b.chestY, -H * 0.11], top = [-H * 0.04, H * 1.38, -H * 0.13];
      s.part('chest', tube([foot, top], [H * 0.008, H * 0.007], 5), {tone: 0x3a2618, rough: 0.8});
      s.part('chest', spike(top, plus(top, [0, H * 0.07, 0]), H * 0.014), {tone: IRON, metal: 1, rough: 0.4});
      const cloth = [[0, 0], [0.17, -0.01], [0.17, -0.2], [0.085, -0.25], [0, -0.2]].map(([x, y]) => ({at: [top[0] + x * H, top[1] - H * 0.02 + y * H, top[2]], bones: [['chest', 1]]}));
      s.sheet(cloth, [[0, 4, 1], [1, 4, 2], [2, 4, 3]], {tone: 0x8a1c15, rough: 0.9});
      return {shield: assets.models.kite_shield, H};
    },
    dress(j, {shield, H}) {
      // A scanned kite shield strapped to the left forearm.
      const guard = new T.Group();
      for (const {geometry, material, matrix} of pieces(shield)) {
        const mesh = new T.Mesh(geometry, material);
        mesh.applyMatrix4(matrix);
        mesh.castShadow = true;
        guard.add(mesh);
      }
      guard.scale.setScalar(H * 0.34);
      guard.rotation.set(0, -Math.PI / 2, 0);
      guard.position.set(-H * 0.035, -H * 0.1, 0);
      j.armLL.add(guard);
      return guard;
    },
    animate(j, time, monster, gait) {
      const reach = Math.sin(gait);
      if (monster.attacking) stand(j, 6.2);
      else walk(j, gait, {step: 0.42, knee: 0.8, lift: 0.02, H: 6.2});
      const blow = windup(monster, 1.6);
      // Heave the axe back over the shoulder, then bring it down in the last fifth of the swing.
      const raised = monster.attacking ? (blow < 0.8 ? Math.min(1, blow / 0.6) : 1 - (blow - 0.8) / 0.2 * 1.25) : 0;
      j.spine.rotation.x = 0.12 - raised * 0.18 + (monster.attacking && blow > 0.8 ? 0.3 : 0);
      j.chest.rotation.set(0.08, reach * 0.1 - raised * 0.25, 0);
      j.head.rotation.set(-0.1, Math.sin(time * 0.8) * 0.2, 0);
      j.jaw.rotation.x = 0.12 + raised * 0.25;
      j.armUR.rotation.set(monster.attacking ? -0.5 - raised * 2.3 : -0.35 + reach * 0.3, 0, 0.1);
      j.armLR.rotation.x = monster.attacking ? -0.4 - raised * 0.9 : -0.55;
      j.armUL.rotation.set(-0.55 - reach * 0.12, 0, -0.25);
      j.armLL.rotation.set(-1.15, 0.5, 0);
    },
  },
  // The second boss: a giant hauling a dead tree to break the gate with.
  giant: {
    cell: 0.3, skin: 'hide', tile: 2.2, bump: 0.7, height: 15, stride: 5.4, speed: 2.1, every: 1.8,
    sculpt(s, assets) {
      const H = 15;
      const b = biped(s, H, {tone: 0x8b6a5b, dark: 0x57413a, wrap: 0x33221a, arm: 0.47, shoulders: 0.185, hips: 0.09, chest: 0.14, waist: 0.115,
        limb: 0.044, head: 0.058, belly: 0.03, rough: 0.85});
      s.flesh('chest', [-b.sw * 0.55, b.shoulderY, -H * 0.045], [b.sw * 0.55, b.shoulderY, -H * 0.045], H * 0.1, undefined, {...b.skin, tone: 0x57413a});
      const brand = {tone: 0xff6a1e, glow: 1, k: H * 0.006};
      for (const [x0, y0, x1, y1] of [[-0.06, 0.7, 0.01, 0.62], [0.07, 0.71, 0.03, 0.64], [-0.02, 0.6, 0.05, 0.56]]) {
        s.flesh('chest', [x0 * H, y0 * H, H * 0.118], [x1 * H, y1 * H, H * 0.124], H * 0.008, undefined, brand);
      }
      s.flesh('armUL', plus(b.L.shoulder, [-H * 0.01, H * 0.012, 0]), plus(b.L.shoulder, [-H * 0.01, H * 0.012, 0]), b.ar * 2.1, undefined, {tone: DARK_IRON, metal: 1, rough: 0.5, k: H * 0.012});
      for (const lean of [-0.5, 0.4]) {
        s.part('armUL', spike(plus(b.L.shoulder, [-H * 0.03, H * 0.05, lean * H * 0.05]), plus(b.L.shoulder, [-H * 0.08, H * 0.13, lean * H * 0.09]), H * 0.016), {tone: IRON, metal: 1, rough: 0.4});
      }
      for (const [side] of SIDES) {
        s.part('head', spike([side * b.hr * 0.85, b.headY + b.hr * 0.4, 0], [side * b.hr * 2, b.headY + b.hr * 1.5, b.hr * 0.6], b.hr * 0.3, [0, b.hr * 0.6, 0]), {tone: BONE, rough: 0.5});
        s.part('jaw', spike([side * b.hr * 0.4, b.headY - b.hr * 0.6, b.hr * 1.05], [side * b.hr * 0.5, b.headY, b.hr * 1.25], b.hr * 0.13), {tone: BONE, rough: 0.45});
      }
      s.flesh('head', [-b.hr * 0.5, b.headY + b.hr * 0.32, b.hr * 0.95], [b.hr * 0.5, b.headY + b.hr * 0.32, b.hr * 0.95], b.hr * 0.26, undefined, {...b.skin, tone: 0x57413a, k: H * 0.01});
      eyes(s, 'head', [b.hr * 0.38, b.headY + b.hr * 0.05, b.hr * 1.1], b.hr * 0.12, 0xffa030);
      return {trunk: assets.models.dead_tree_trunk_02, H, grip: b.R.tip.map((value, axis) => value - b.R.wrist[axis])};
    },
    dress(j, {trunk, H, grip}) {
      // A scanned dead trunk for a club, held by its thin end.
      const club = new T.Group();
      for (const {geometry, material, matrix} of pieces(trunk)) {
        const mesh = new T.Mesh(geometry, material);
        mesh.applyMatrix4(matrix);
        mesh.castShadow = true;
        club.add(mesh);
      }
      club.scale.setScalar(H * 0.155);
      club.rotation.set(0, -Math.PI / 2, 0.12);
      club.position.set(grip[0], grip[1], grip[2] + H * 0.25);
      j.handR.add(club);
      return club;
    },
    animate(j, time, monster, gait) {
      const reach = Math.sin(gait);
      if (monster.attacking) stand(j, 15);
      else walk(j, gait, {step: 0.4, knee: 0.75, lift: 0.022, H: 15});
      const blow = windup(monster, 1.8);
      const raised = monster.attacking ? (blow < 0.82 ? Math.min(1, blow / 0.6) : 1 - (blow - 0.82) / 0.18 * 1.3) : 0;
      j.spine.rotation.x = 0.2 - raised * 0.25 + (monster.attacking && blow > 0.82 ? 0.35 : 0);
      j.chest.rotation.set(0.12, reach * 0.1 - raised * 0.2, 0);
      j.neck.rotation.x = -0.1;
      j.head.rotation.set(-0.15, Math.sin(time * 0.9) * 0.25, 0);
      j.jaw.rotation.x = 0.1 + raised * 0.35;
      j.armUR.rotation.set(monster.attacking ? -0.4 - raised * 2.3 : -0.2 + reach * 0.22, 0, 0.12);
      j.armLR.rotation.x = monster.attacking ? -0.3 - raised * 0.8 : -0.35;
      j.armUL.rotation.set(monster.attacking ? -0.3 - raised * 1.2 : -0.1 - reach * 0.3, 0, -0.14);
      j.armLL.rotation.x = -0.4 - raised * 0.5;
    },
  },
  // A carved horror come to life, weaving over the field on stone wings.
  gargoyle: {
    cell: 0.125, skin: 'stone', tile: 1.4, bump: 0.6, height: 3.4, hover: 6.5, every: 1.1,
    sculpt(s) {
      const H = 3.6;
      const b = biped(s, H, {tone: 0x777381, dark: 0x4c4955, wrap: 0x4c4955, arm: 0.42, shoulders: 0.15, chest: 0.11, waist: 0.07, limb: 0.03, head: 0.075, rough: 0.9});
      for (const [side, tag] of SIDES) {
        s.part('head', spike([side * b.hr * 0.6, b.headY + b.hr * 0.6, 0], [side * b.hr * 1.1, b.headY + b.hr * 1.9, -b.hr * 0.9], b.hr * 0.22, [0, 0, -b.hr * 0.5]), {tone: 0x4c4955, rough: 0.8});
        for (const finger of [-1, 0, 1]) {
          const base = [b[tag].tip[0] + finger * b.ar * 0.5, b[tag].tip[1] + b.ar * 0.2, b[tag].tip[2]];
          s.part('hand' + tag, spike(base, plus(base, [0, -H * 0.07, H * 0.03]), H * 0.011), {tone: 0x2c2a33, rough: 0.6});
          const toe = [b[tag].toe[0] + finger * b.lr * 0.5, b[tag].toe[1], b[tag].toe[2]];
          s.part('foot' + tag, spike(toe, plus(toe, [0, -H * 0.03, H * 0.06]), H * 0.011), {tone: 0x2c2a33, rough: 0.6});
        }
      }
      let from = [0, b.hipY, -H * 0.06], parent = 'root';
      for (let i = 0; i < 3; i++) {
        const to = plus(from, [0, -H * 0.1, -H * 0.13]);
        s.bone('tail' + (i + 1), parent, from);
        s.flesh('tail' + (i + 1), from, to, H * (0.035 - 0.009 * i), H * (0.026 - 0.009 * i), b.skin);
        parent = 'tail' + (i + 1);
        from = to;
      }
      s.part('tail3', spike(from, plus(from, [0, -H * 0.04, -H * 0.1]), H * 0.03), {tone: 0x4c4955, rough: 0.8});
      eyes(s, 'head', [b.hr * 0.38, b.headY + b.hr * 0.12, b.hr * 1.08], b.hr * 0.13, 0xffa030);
      wings(s, 'chest', [b.sw * 0.5, b.shoulderY, -H * 0.08], H * 1.25, {tone: 0x4c4955, skin: {tone: 0x4a4250, rough: 0.85}, r: H * 0.028});
    },
    animate(j, time, monster, gait, dt, own) {
      const beat = Math.sin(time * 7), lag = Math.sin(time * 7 - 0.9);
      own.lift = (monster.attacking ? 4.2 : 6.5) + Math.sin(time * 2) * 0.5 - beat * 0.25;
      j.root.position.y = j.root.userData.rest.y + own.lift;
      j.root.rotation.set(0.75, 0, Math.sin(time * 1.4) * 0.18);
      j.spine.rotation.x = 0.1;
      j.neck.rotation.x = -0.45;
      j.head.rotation.x = -0.4;
      j.jaw.rotation.x = monster.attacking ? 0.3 + 0.25 * Math.sin(time * 9) : 0.15;
      for (const [side, tag] of SIDES) {
        j['wingA' + tag].rotation.set(0, side * 0.15, side * (0.1 + beat * 0.6));
        j['wingB' + tag].rotation.set(0, side * 0.2, side * (lag * 0.45 - 0.1));
        j['wingC' + tag].rotation.set(0, side * 0.1, side * lag * 0.3);
        const claw = monster.attacking ? Math.sin(time * 9 + side) * 0.5 : 0;
        j['armU' + tag].rotation.set(-1.5 + claw, 0, side * 0.3);
        j['armL' + tag].rotation.x = -0.7;
        j['legU' + tag].rotation.x = -0.9;
        j['legL' + tag].rotation.x = 1.5;
        j['foot' + tag].rotation.x = 0.5;
      }
      for (let i = 1; i <= 3; i++) j['tail' + i].rotation.set(-0.25, Math.sin(time * 2.2 - i * 0.8) * 0.3, 0);
    },
  },
  // A dire wolf that outruns everything else on the field.
  warg: {
    cell: 0.13, skin: 'fur', tile: 0.55, bump: 0.5, height: 3.1, stride: 2.6, speed: 7, every: 1,
    sculpt(s) {
      const tone = 0x3b332d, dark = 0x1f1b19;
      const b = quadruped(s, {L: 2.9, sh: 2.35, hipH: 2.1, w: 0.46, chestR: 0.66, bellyR: 0.47, hipR: 0.52, legR: 0.17, tone, dark, belly: 0x2c2622, k: 0.12, rough: 0.92,
        neck: [{at: [0, 2.55, 1.6], r: 0.56}], head: {at: [0, 3.0, 2.45], r: 0.4, snout: 1.05},
        tail: [{at: [0, 2.3, -1.75], r: 0.17}, {at: [0, 2.1, -2.4], r: 0.16}, {at: [0, 1.75, -2.95], r: 0.13}], tailTip: [0, 1.35, -3.45]});
      for (let i = 0; i < 9; i++) {
        const z = 1.9 - i * 0.42, y = (i < 2 ? 3.02 - i * 0.1 : 3.05 - (i - 2) * 0.07) + 0.05;
        s.part(i < 2 ? 'neck1' : i < 5 ? 'chest' : 'spine', spike([0, y - 0.25, z], [0, y + 0.28, z - 0.3], 0.13, [0, 0, -0.1], 5), {tone: dark, rough: 0.95});
      }
      for (const [side] of SIDES) {
        s.part('head', spike([side * 0.22, 3.25, 2.5], [side * 0.34, 3.72, 2.38], 0.12, [0, 0, -0.08], 5), {tone: dark, rough: 0.95});
        for (const z of [3.0, 3.25]) s.part('head', spike([side * 0.13, 2.84, z], [side * 0.14, 2.64, z + 0.04], 0.04, undefined, 5), {tone: BONE, rough: 0.4});
        s.part('jaw', spike([side * 0.11, 2.74, 3.15], [side * 0.12, 2.92, 3.2], 0.035, undefined, 5), {tone: BONE, rough: 0.4});
      }
      s.flesh('head', [0, 2.92, 3.48], [0, 2.92, 3.48], 0.1, undefined, {tone: 0x0d0b0a, k: 0.04, rough: 0.5});
      eyes(s, 'head', [0.2, 3.14, 2.78], 0.055, 0xff3b1e);
      return b;
    },
    animate(j, time, monster, gait) {
      const bound = Math.sin(gait), running = monster.attacking ? 0 : 1;
      for (const [side, tag] of SIDES) {
        const lead = gait + side * 0.3;
        j['fU' + tag].rotation.x = -Math.sin(lead) * 0.75 * running + (1 - running) * -0.2;
        j['fL' + tag].rotation.x = -Math.max(0, Math.cos(lead)) * 0.9 * running;
        j['fP' + tag].rotation.x = Math.max(0, Math.cos(lead)) * 0.7 * running;
        j['hU' + tag].rotation.x = -Math.sin(lead + 2.6) * 0.7 * running + (1 - running) * 0.25;
        j['hL' + tag].rotation.x = Math.max(0, Math.cos(lead + 2.6)) * 0.8 * running;
        j['hP' + tag].rotation.x = -Math.max(0, Math.cos(lead + 2.6)) * 0.7 * running;
      }
      // The spine folds and stretches with each bound; at the wall it rears and snaps.
      const snap = monster.attacking ? Math.sin(time * 10) : 0;
      j.root.position.y = j.root.userData.rest.y + Math.abs(bound) * 0.22 * running;
      j.root.rotation.x = bound * 0.1 * running - (1 - running) * 0.22;
      j.spine.rotation.x = -bound * 0.14 * running;
      j.chest.rotation.x = -(1 - running) * 0.12;
      j.neck1.rotation.x = 0.25 + bound * 0.1 * running + snap * 0.2;
      j.head.rotation.x = 0.1 + snap * 0.15;
      j.jaw.rotation.x = monster.attacking ? 0.35 + snap * 0.35 : 0.22 + 0.08 * Math.sin(time * 6);
      for (let i = 1; i <= 3; i++) j['tail' + i].rotation.set(0.2 - bound * 0.12, Math.sin(time * 4 - i) * 0.2, 0);
    },
  },
};

// The first boss. About twenty-five metres from nose to tail, with wings to match.
TEMPLATES.dragon = {
  cell: 0.27, skin: 'scales', tile: 2.2, bump: 1, height: 5.2, stride: 4.5, every: 2.2,
  sculpt(s) {
    const tone = 0x632c2b, dark = 0x33181b, belly = 0xb0683a, horn = 0xa4967f;
    const b = quadruped(s, {L: 7.5, sh: 3.9, hipH: 3.5, w: 1.35, chestR: 1.6, bellyR: 1.4, hipR: 1.25, legR: 0.42, tone, dark, belly, k: 0.4, rough: 0.6,
      neck: [{at: [0, 4.5, 4.3], r: 1.05}, {at: [0, 5.7, 6.0], r: 0.85}, {at: [0, 6.8, 7.7], r: 0.68}], head: {at: [0, 7.5, 9.4], r: 0.72, snout: 3},
      tail: [{at: [0, 3.6, -4.6], r: 1.0}, {at: [0, 3.3, -6.9], r: 0.8}, {at: [0, 2.9, -9.2], r: 0.6}, {at: [0, 2.5, -11.5], r: 0.42}, {at: [0, 2.2, -13.6], r: 0.27}],
      tailTip: [0, 2.0, -15.6]});
    // The furnace in its chest shows through the scales of its breast and throat.
    s.flesh('chest', [0, 2.75, 3.3], [0, 3.6, 4.9], 0.85, 0.6, {tone: 0xff5a14, glow: 1, k: 0.5});
    const ridge = (bone, at, size, lean = -0.5) => s.part(bone, spike(plus(at, [0, -size * 0.3, 0]), plus(at, [0, size, lean * size]), size * 0.24, [0, 0, lean * size * 0.4], 5), {tone: horn, rough: 0.55});
    [[4.3, 5.45], [5.2, 6.1], [6.0, 6.7], [6.9, 7.35], [7.8, 7.9], [8.6, 8.3]].forEach(([z, y], i) => ridge('neck' + Math.min(3, 1 + Math.floor(i / 2)), [0, y - 0.1, z], 0.85 - i * 0.06));
    for (let i = 0; i < 7; i++) ridge(i < 2 ? 'chest' : i < 5 ? 'spine' : 'root', [0, 5.25 - Math.abs(i - 2) * 0.12 - (i > 4 ? 0.25 : 0), 3.2 - i * 1.15], 1.05 - Math.abs(i - 2) * 0.07);
    for (let i = 0; i < 9; i++) ridge('tail' + (1 + Math.floor(i / 2)), [0, 4.5 - i * 0.26, -5 - i * 1.1], 0.8 - i * 0.065);
    for (const [side, tag] of SIDES) {
      s.part('head', spike([side * 0.45, 8.0, 9.45], [side * 0.95, 9.2, 7.1], 0.27, [0, 0.9, -0.5]), {tone: horn, rough: 0.5});
      s.part('head', spike([side * 0.62, 7.6, 9.5], [side * 1.25, 7.8, 8.2], 0.16, [0, 0.3, -0.3]), {tone: horn, rough: 0.5});
      s.flesh('head', [side * 0.42, 7.95, 10.2], [side * 0.3, 7.75, 11.0], 0.26, 0.16, {tone: dark, k: 0.12, rough: 0.6});
      for (const z of [10.7, 11.2, 11.7, 12.1]) s.part('head', spike([side * 0.3, 7.02, z], [side * 0.32, 6.6, z + 0.05], 0.08, undefined, 5), {tone: BONE, rough: 0.35});
      for (const z of [10.9, 11.5]) s.part('jaw', spike([side * 0.24, 6.82, z], [side * 0.26, 7.18, z + 0.05], 0.065, undefined, 5), {tone: BONE, rough: 0.35});
      s.part('head', ball(0.07, [side * 0.2, 7.5, 12.3]), {tone: 0xff6a1e, glow: 1});
      for (const [joint, point] of [['fP', 'paw'], ['hP', 'foot']]) {
        const paw = b[tag][point];
        for (const claw of [-1, 0, 1]) s.part(joint + tag, spike(plus(paw, [claw * 0.2, 0.1, 0]), plus(paw, [claw * 0.28, -0.22, 0.55]), 0.11, [0, -0.1, 0], 5), {tone: BONE, rough: 0.4});
      }
    }
    eyes(s, 'head', [0.5, 7.82, 10.25], 0.12, 0xffb030);
    wings(s, 'chest', [1.2, 5.0, 2.6], 13, {tone: dark, skin: {tone: 0x7c2a22, rough: 0.7}, r: 0.36});
  },
  animate(j, time, monster, gait, dt, own) {
    const {state} = monster, airborne = monster.flying, age = monster.age;
    const beat = Math.sin(age * 3.2), lag = Math.sin(age * 3.2 - 0.8);
    // Ease toward each pose so that landing, rearing and falling read as movement.
    const ease = (object, axis, target, rate = 0.1) => { object[axis] += (target - object[axis]) * (1 - (1 - rate) ** (dt * 60)); };
    const rest = j.root.userData.rest.y;
    ease(own, 'lift', state === 'downed' ? -1.9 : airborne ? 11 + beat * 0.7 : 0, state === 'downed' ? 0.14 : 0.06);
    j.root.position.y = rest + own.lift;
    ease(j.root.rotation, 'z', state === 'downed' ? 1.0 : airborne ? Math.cos(age * 0.55 + monster.phase) * 0.28 : 0);
    ease(j.root.rotation, 'x', state === 'inhale' ? -0.32 : airborne ? 0.1 : 0);
    const drawn = state === 'inhale' ? Math.min(1, monster.stateTime / 2.4) : 0;
    const walking = state === 'prowl' && !monster.attacking;
    for (const [side, tag] of SIDES) {
      const spread = airborne ? 0.12 + beat * 0.55 : state === 'downed' ? -0.25 : 0.85;
      ease(j['wingA' + tag].rotation, 'z', side * spread, 0.25);
      ease(j['wingA' + tag].rotation, 'y', side * (airborne ? 0.1 : state === 'downed' ? 0.2 : 0.55));
      ease(j['wingB' + tag].rotation, 'z', side * (airborne ? lag * 0.4 - 0.05 : -0.3), 0.25);
      ease(j['wingB' + tag].rotation, 'y', side * (airborne ? 0.12 : state === 'downed' ? 0.3 : 1.0));
      ease(j['wingC' + tag].rotation, 'z', side * (airborne ? lag * 0.3 : 0), 0.25);
      ease(j['wingC' + tag].rotation, 'y', side * (airborne ? 0.05 : state === 'downed' ? 0.2 : 0.7));
      const lead = gait + side * 1.57;
      const stride = walking ? Math.sin(lead) : 0, raise = walking ? Math.max(0, Math.cos(lead)) : 0;
      ease(j['fU' + tag].rotation, 'x', airborne ? 0.95 : state === 'downed' ? -0.7 + beat * 0.15 : -stride * 0.45, 0.2);
      ease(j['fL' + tag].rotation, 'x', airborne ? -1.5 : -raise * 0.6, 0.2);
      ease(j['hU' + tag].rotation, 'x', airborne ? 1.0 : state === 'downed' ? 0.6 - beat * 0.15 : stride * 0.45, 0.2);
      ease(j['hL' + tag].rotation, 'x', airborne ? 0.9 : raise * 0.5, 0.2);
    }
    // Rearing to draw breath lifts the neck; breathing throws the head forward and down at the gate.
    const crane = state === 'inhale' ? -0.28 : state === 'breath' ? 0.24 : state === 'downed' ? 0.3 : airborne ? 0.12 : Math.sin(age * 1.3) * 0.05;
    for (let i = 1; i <= 3; i++) {
      ease(j['neck' + i].rotation, 'x', crane, 0.14);
      j['neck' + i].rotation.y = state === 'prowl' ? Math.sin(age * 1.1 - i * 0.5) * 0.14 : 0;
    }
    ease(j.head.rotation, 'x', state === 'inhale' ? -0.2 : state === 'breath' ? 0.3 : airborne ? 0.25 : 0.1, 0.14);
    ease(j.jaw.rotation, 'x', state === 'breath' ? 0.8 : state === 'inhale' ? 0.35 * drawn : monster.attacking ? 0.4 + Math.sin(age * 6) * 0.3 : 0.08, 0.2);
    for (let i = 1; i <= 5; i++) j['tail' + i].rotation.set(airborne ? 0.04 : -0.03, Math.sin(age * 1.5 - i * 0.7) * 0.16, 0);
    own.state.ember.value = 0.45 + drawn * 2.6 + (state === 'breath' ? 2.4 : 0) + (monster.enraged ? 0.9 + Math.sin(age * 9) * 0.35 : Math.sin(age * 2.5) * 0.1);
  },
  lift: own => own.lift,
};

let skins = null;
const models = new Map();

function modelOf(kind, assets) {
  if (!models.has(kind)) {
    const template = TEMPLATES[kind], s = sculpture();
    const extras = template.sculpt(s, assets);
    models.set(kind, {...s.build(template.cell), extras});
  }
  return models.get(kind);
}

// Sculpts the whole bestiary up front, so no monster's first appearance stalls the game.
export function prepareCreatures(assets) {
  skins = skinTextures(assets.surface.rock.map.image);
  for (const kind in TEMPLATES) modelOf(kind, assets);
}

// A gob of dragon fire on its way to the gate: no body, only light.
function firebolt() {
  const group = new T.Group();
  const core = new T.Mesh(new T.SphereGeometry(0.75, 12, 8), new T.MeshBasicMaterial({color: new T.Color(6, 2.4, 0.5)}));
  core.position.y = 3.6;
  group.add(core);
  return {
    group, height: 1.5, hover: 3.6,
    animate(time) { core.scale.setScalar(1 + Math.sin(time * 20) * 0.14); },
    hit() {}, shade() {}, die() { group.visible = false; }, dispose() { core.material.dispose(); },
  };
}

export function buildCreature(kind, assets, boss = false) {
  if (kind === 'firebolt') return firebolt();
  const template = TEMPLATES[kind], model = modelOf(kind, assets);
  const {material, state} = skinMaterial(skins[template.skin], {tile: template.tile, bump: template.bump});
  const {mesh, joints} = embody(model, material);
  const gear = template.dress?.(joints, model.extras);
  const group = new T.Group();
  group.add(mesh);
  // No two of a horde are quite the same size or colour.
  // The horde is drawn larger than life so it reads from the top of the wall.
  const size = boss ? 1.2 : 1.5 * (0.92 + Math.random() * 0.18);
  group.scale.setScalar(size);
  if (!boss) state.tint.value.setRGB(0.82 + Math.random() * 0.36, 0.82 + Math.random() * 0.36, 0.82 + Math.random() * 0.36);
  const own = {lift: kind === 'dragon' ? 11 : 0, state, struck: 0, flinch: 0};
  const stride = template.stride ? Math.PI / template.stride / size : 0;
  return {
    group,
    height: template.height * size,
    // How far above the ground its body is right now. The dragon's changes as it lands and falls.
    get hover() { return (template.lift ? template.lift(own) : template.hover ?? 0) * size; },
    animate(time, monster, dt) {
      template.animate(joints, time, monster, (120 - monster.d) * stride, dt, own);
      // A blow rocks it back for a moment.
      if (joints.spine && own.flinch > 0) joints.spine.rotation.x -= own.flinch * 0.3;
    },
    hit() { own.struck = own.flinch = 1; },
    // Lights the body up: red while it stands in the wizard's aim, pale when struck, blue when
    // chilled or frozen, orange while it burns. Each fades in and out rather than switching.
    shade(dt, {aimed = false, frost = 0, alight = false}) {
      const toward = (uniform, target, rate) => { uniform.value += (target - uniform.value) * (1 - Math.exp(-dt * rate)); };
      own.struck = Math.max(0, own.struck - dt * 9);
      own.flinch = Math.max(0, own.flinch - dt * 5);
      state.struck.value = own.struck;
      toward(state.aimed, aimed ? 1 : 0, aimed ? 22 : 9);
      toward(state.frost, frost, 8);
      toward(state.alight, alight ? 1 : 0, 6);
    },
    // Death: it topples, then burns away to embers. `done` runs from 0 to 1.
    die(done) {
      const fall = Math.min(1, done / 0.45), drop = fall * fall;
      if (joints.spine) {
        joints.root.rotation.x = -drop * 1.35;
        joints.root.position.y = joints.root.userData.rest.y * (1 - drop * 0.8) + own.lift * (1 - drop);
      }
      state.aimed.value = state.struck.value = 0;
      state.fade.value = Math.max(0, (done - 0.3) / 0.7);
      mesh.castShadow = done < 0.5;
      if (gear) gear.visible = done < 0.6;
    },
    dispose() { material.dispose(); },
  };
}
