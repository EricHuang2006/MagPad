import * as T from '../../river-run/vendor/three/three.module.min.js';

// Monsters are sculpted rather than assembled. A body is described as overlapping rounded limbs
// that melt into one another, the way clay does; the surface of that shape is turned into a mesh,
// and every point of the skin is tied to the bones nearest to it so that joints bend smoothly.
// Hard things (horns, claws, blades) are added afterwards as rigid pieces riding on one bone.

const hexTone = hex => [(hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255].map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

// Distance from a point to a limb: a line from a to b whose radius runs from ra to rb.
function limbDistance(px, py, pz, limb) {
  if (limb.squash) {
    const [cx, cy, cz] = limb.centre, [sx, sy, sz] = limb.squash;
    px = cx + (px - cx) / sx;
    py = cy + (py - cy) / sy;
    pz = cz + (pz - cz) / sz;
  }
  const [ax, ay, az] = limb.a, {ra, rb, l2} = limb;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  let distance;
  if (l2 < 1e-9) {
    distance = Math.hypot(pax, pay, paz) - ra;
  } else {
    const bax = limb.b[0] - ax, bay = limb.b[1] - ay, baz = limb.b[2] - az;
    const rr = ra - rb, a2 = l2 - rr * rr, il2 = 1 / l2;
    const y = pax * bax + pay * bay + paz * baz, z = y - l2;
    const qx = pax * l2 - bax * y, qy = pay * l2 - bay * y, qz = paz * l2 - baz * y;
    const x2 = qx * qx + qy * qy + qz * qz, y2 = y * y * l2, z2 = z * z * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(z) * a2 * z2 > k) distance = Math.sqrt(x2 + z2) * il2 - rb;
    else if (Math.sign(y) * a2 * y2 < k) distance = Math.sqrt(x2 + y2) * il2 - ra;
    else distance = (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - ra;
  }
  return limb.squash ? distance * limb.thin : distance;
}

const melt = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

// Finds the surface of a field of distances (negative inside) sampled on a grid, as quads with
// one vertex in every grid cell the surface passes through.
function skinOf(field, [nx, ny, nz], origin, cell) {
  const at = (i, j, k) => i + nx * (j + ny * k);
  const vertexOf = new Int32Array(nx * ny * nz).fill(-1);
  const positions = [], quads = [], corner = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) {
      corner[c] = field[at(i + (c & 1), j + (c >> 1 & 1), k + (c >> 2 & 1))];
      if (corner[c] < 0) mask |= 1 << c;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, count = 0;
    for (let a = 0; a < 8; a++) for (let axis = 0; axis < 3; axis++) {
      const b = a | 1 << axis;
      if (a === b || (corner[a] < 0) === (corner[b] < 0)) continue;
      const t = corner[a] / (corner[a] - corner[b]);
      sx += (a & 1) + (axis === 0 ? t : 0);
      sy += (a >> 1 & 1) + (axis === 1 ? t : 0);
      sz += (a >> 2 & 1) + (axis === 2 ? t : 0);
      count++;
    }
    vertexOf[at(i, j, k)] = positions.length / 3;
    positions.push(origin[0] + (i + sx / count) * cell, origin[1] + (j + sy / count) * cell, origin[2] + (k + sz / count) * cell);
  }
  const step = [1, nx, nx * ny];
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const here = at(i, j, k), inside = field[here] < 0;
    for (let axis = 0; axis < 3; axis++) {
      if ((field[here + step[axis]] < 0) === inside) continue;
      const u = step[(axis + 1) % 3], v = step[(axis + 2) % 3];
      quads.push(vertexOf[here], vertexOf[here - u], vertexOf[here - u - v], vertexOf[here - v]);
    }
  }
  return {positions, quads};
}

// A tapering tube through a list of points, for horns, claws, tails' spines and wing fingers.
export function tube(points, radii, sides = 6) {
  const positions = [], normals = [], index = [];
  const path = points.map(point => new T.Vector3(...point));
  const along = new T.Vector3(), side = new T.Vector3(), up = new T.Vector3(), normal = new T.Vector3();
  path.forEach((point, ring) => {
    along.subVectors(path[Math.min(ring + 1, path.length - 1)], path[Math.max(ring - 1, 0)]).normalize();
    side.set(0, 1, 0).cross(along);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    up.crossVectors(along, side);
    for (let i = 0; i < sides; i++) {
      const angle = i / sides * Math.PI * 2;
      normal.copy(side).multiplyScalar(Math.cos(angle)).addScaledVector(up, Math.sin(angle));
      positions.push(point.x + normal.x * radii[ring], point.y + normal.y * radii[ring], point.z + normal.z * radii[ring]);
      normals.push(normal.x, normal.y, normal.z);
    }
    if (!ring) return;
    for (let i = 0; i < sides; i++) {
      const a = (ring - 1) * sides + i, b = (ring - 1) * sides + (i + 1) % sides, c = a + sides, d = b + sides;
      index.push(a, b, c, b, d, c);
    }
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  return geometry;
}

// A straight spike from a base to a tip, optionally curving toward `hook`.
export function spike(base, tip, radius, hook = [0, 0, 0], sides = 6) {
  const points = [0, 0.4, 0.75, 1].map(t => base.map((value, axis) => value + (tip[axis] - value) * t + hook[axis] * t * t));
  return tube(points, [radius, radius * 0.72, radius * 0.4, radius * 0.04], sides);
}

export function sculpture() {
  const bones = [], limbs = [], parts = [], sheets = [];
  const boneIndex = name => {
    const index = bones.findIndex(bone => bone.name === name);
    if (index < 0) throw new Error('No bone called ' + name);
    return index;
  };
  const look = ({tone = 0x808080, metal = 0, rough = 0.8, glow = 0}) => ({tone: hexTone(tone), metal, rough, glow});
  return {
    bone(name, parent, at) {
      bones.push({name, parent: parent ? boneIndex(parent) : -1, at});
      return at;
    },
    where: name => bones[boneIndex(name)].at,
    // k is how far this limb melts into its neighbours; squash flattens or stretches it per axis.
    flesh(bone, a, b, ra, rb = ra, {k = 0.12, squash = null, ...surface} = {}) {
      const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 + (b[2] - a[2]) ** 2;
      limbs.push({bone: boneIndex(bone), a, b, ra, rb, l2, k, squash, ...look(surface),
        centre: a.map((value, axis) => (value + b[axis]) / 2), thin: squash ? Math.min(...squash) : 1});
    },
    part(bone, geometry, surface = {}) {
      parts.push({bone: boneIndex(bone), geometry, ...look(surface)});
    },
    // A thin two-sided skin (a wing membrane). Each corner is {at, bones: [[name, weight], ...]}.
    sheet(corners, triangles, surface = {}) {
      sheets.push({corners: corners.map(corner => ({at: corner.at, bones: corner.bones.map(([name, weight]) => [boneIndex(name), weight])})), triangles, ...look(surface)});
    },
    build(cell, soft = cell * 1.6) {
      let low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
      for (const limb of limbs) {
        const reach = Math.max(limb.ra, limb.rb) * (limb.squash ? Math.max(...limb.squash) : 1) + limb.k;
        limb.low = limb.a.map((value, axis) => Math.min(value, limb.b[axis]) - reach);
        limb.high = limb.a.map((value, axis) => Math.max(value, limb.b[axis]) + reach);
        low = low.map((value, axis) => Math.min(value, limb.low[axis]));
        high = high.map((value, axis) => Math.max(value, limb.high[axis]));
      }
      const origin = low.map(value => value - cell * 2);
      const dims = high.map((value, axis) => Math.ceil((value - origin[axis]) / cell) + 3);
      const field = new Float32Array(dims[0] * dims[1] * dims[2]).fill(1e3);
      for (const limb of limbs) {
        const from = limb.low.map((value, axis) => Math.max(0, Math.floor((value - origin[axis]) / cell)));
        const to = limb.high.map((value, axis) => Math.min(dims[axis] - 1, Math.ceil((value - origin[axis]) / cell)));
        for (let k = from[2]; k <= to[2]; k++) for (let j = from[1]; j <= to[1]; j++) for (let i = from[0]; i <= to[0]; i++) {
          const slot = i + dims[0] * (j + dims[1] * k);
          field[slot] = melt(field[slot], limbDistance(origin[0] + i * cell, origin[1] + j * cell, origin[2] + k * cell, limb), limb.k);
        }
      }
      const distanceAt = (x, y, z) => {
        let distance = 1e3;
        for (const limb of limbs) {
          if (x < limb.low[0] || x > limb.high[0] || y < limb.low[1] || y > limb.high[1] || z < limb.low[2] || z > limb.high[2]) continue;
          distance = melt(distance, limbDistance(x, y, z, limb), limb.k);
        }
        return distance;
      };

      const {positions, quads} = skinOf(field, dims, origin, cell);
      const count = positions.length / 3;
      const position = [...positions], normal = [], colour = [], surf = [], skinIndex = [], skinWeight = [], index = [];
      const share = new Float32Array(bones.length);
      for (let v = 0; v < count; v++) {
        const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2], e = cell * 0.5;
        let nx = distanceAt(x + e, y, z) - distanceAt(x - e, y, z);
        let ny = distanceAt(x, y + e, z) - distanceAt(x, y - e, z);
        let nz = distanceAt(x, y, z + e) - distanceAt(x, y, z - e);
        const length = Math.hypot(nx, ny, nz) || 1;
        nx /= length; ny /= length; nz /= length;
        normal.push(nx, ny, nz);
        // Creases between limbs sit in shadow: the nearer other flesh is along the normal, the darker.
        let shade = 0;
        for (const reach of [cell * 1.5, cell * 4]) shade += Math.min(1, Math.max(0, distanceAt(x + nx * reach, y + ny * reach, z + nz * reach) / reach)) / 2;
        shade = 0.38 + 0.62 * shade;
        share.fill(0);
        let red = 0, green = 0, blue = 0, metal = 0, rough = 0, glow = 0, total = 0;
        for (const limb of limbs) {
          if (x < limb.low[0] || x > limb.high[0] || y < limb.low[1] || y > limb.high[1] || z < limb.low[2] || z > limb.high[2]) continue;
          const distance = Math.max(0, limbDistance(x, y, z, limb));
          share[limb.bone] += Math.exp(-((distance / soft) ** 2));
          const paint = Math.exp(-((distance / (soft * 0.55)) ** 2)) + 1e-9;
          red += limb.tone[0] * paint; green += limb.tone[1] * paint; blue += limb.tone[2] * paint;
          metal += limb.metal * paint; rough += limb.rough * paint; glow += limb.glow * paint;
          total += paint;
        }
        const lit = glow / total > 0.02 ? 1 : shade;
        colour.push(red / total * lit, green / total * lit, blue / total * lit);
        surf.push(metal / total, rough / total, glow / total);
        // The four bones with the strongest pull share the vertex.
        const best = [...share.keys()].sort((a, b) => share[b] - share[a]).slice(0, 4);
        const sum = best.reduce((all, bone) => all + share[bone], 0) || 1;
        for (let n = 0; n < 4; n++) {
          skinIndex.push(best[n] ?? 0);
          skinWeight.push(best[n] === undefined ? 0 : share[best[n]] / sum);
        }
      }
      for (let q = 0; q < quads.length; q += 4) {
        const [a, b, c, d] = [quads[q], quads[q + 1], quads[q + 2], quads[q + 3]];
        // Face the triangles the way the surface does.
        const ux = positions[b * 3] - positions[a * 3], uy = positions[b * 3 + 1] - positions[a * 3 + 1], uz = positions[b * 3 + 2] - positions[a * 3 + 2];
        const vx = positions[c * 3] - positions[a * 3], vy = positions[c * 3 + 1] - positions[a * 3 + 1], vz = positions[c * 3 + 2] - positions[a * 3 + 2];
        const facing = (uy * vz - uz * vy) * normal[a * 3] + (uz * vx - ux * vz) * normal[a * 3 + 1] + (ux * vy - uy * vx) * normal[a * 3 + 2];
        if (facing >= 0) index.push(a, b, c, a, c, d);
        else index.push(a, c, b, a, d, c);
      }

      const append = (at, facing, surface, bonesOf) => {
        position.push(...at);
        normal.push(...facing);
        colour.push(...surface.tone);
        surf.push(surface.metal, surface.rough, surface.glow);
        for (let n = 0; n < 4; n++) {
          skinIndex.push(bonesOf[n]?.[0] ?? 0);
          skinWeight.push(bonesOf[n]?.[1] ?? 0);
        }
        return position.length / 3 - 1;
      };
      for (const part of parts) {
        const {geometry} = part, base = position.length / 3;
        const points = geometry.attributes.position, facings = geometry.attributes.normal;
        for (let v = 0; v < points.count; v++) {
          append([points.getX(v), points.getY(v), points.getZ(v)], [facings.getX(v), facings.getY(v), facings.getZ(v)], part, [[part.bone, 1]]);
        }
        if (geometry.index) for (const v of geometry.index.array) index.push(base + v);
        else for (let v = 0; v < points.count; v++) index.push(base + v);
      }
      const edge1 = new T.Vector3(), edge2 = new T.Vector3(), flat = new T.Vector3();
      for (const sheet of sheets) {
        for (const [a, b, c] of sheet.triangles) {
          const [pa, pb, pc] = [a, b, c].map(corner => sheet.corners[corner]);
          flat.crossVectors(edge1.set(...pb.at).sub(edge2.set(...pa.at)), edge2.set(...pc.at).sub(flat.set(...pa.at))).normalize();
          for (const sign of [1, -1]) {
            const facing = [flat.x * sign, flat.y * sign, flat.z * sign];
            const made = (sign > 0 ? [pa, pb, pc] : [pa, pc, pb]).map(corner =>
              append(corner.at.map((value, axis) => value + facing[axis] * 0.01), facing, sheet, corner.bones));
            index.push(...made);
          }
        }
      }

      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
      geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
      geometry.setAttribute('color', new T.Float32BufferAttribute(colour, 3));
      geometry.setAttribute('surf', new T.Float32BufferAttribute(surf, 3));
      geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(skinIndex, 4));
      geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(skinWeight, 4));
      geometry.setIndex(index);
      geometry.computeBoundingSphere();
      const inverses = bones.map(bone => new T.Matrix4().makeTranslation(-bone.at[0], -bone.at[1], -bone.at[2]));
      return {geometry, bones, inverses};
    },
  };
}

// A fresh skeleton for one monster: named joints that can be turned, bound to the shared mesh.
export function embody(model, material) {
  const joints = model.bones.map(bone => Object.assign(new T.Bone(), {name: bone.name}));
  const named = {};
  model.bones.forEach((bone, index) => {
    const parent = bone.parent >= 0 ? model.bones[bone.parent].at : [0, 0, 0];
    joints[index].position.set(bone.at[0] - parent[0], bone.at[1] - parent[1], bone.at[2] - parent[2]);
    joints[index].userData.rest = joints[index].position.clone();
    if (bone.parent >= 0) joints[bone.parent].add(joints[index]);
    named[bone.name] = joints[index];
  });
  const mesh = new T.SkinnedMesh(model.geometry, material);
  for (const [index, bone] of model.bones.entries()) if (bone.parent < 0) mesh.add(joints[index]);
  mesh.bind(new T.Skeleton(joints, model.inverses), new T.Matrix4());
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  return {mesh, joints: named};
}

// Skin detail that tiles: brightness in the colour channels and height in alpha.
function detailTexture(size, paint) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const [shade, height] = paint(x / size, y / size);
    const i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = Math.max(0, Math.min(255, shade * 255));
    data[i + 3] = Math.max(0, Math.min(255, height * 255));
  }
  const texture = new T.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function tilingNoise(seed) {
  const corner = (x, y, period) => {
    let h = Math.imul((x % period + period) % period, 374761393) + Math.imul((y % period + period) % period, 668265263) + seed | 0;
    h = Math.imul(h ^ h >>> 13, 1274126177);
    return ((h ^ h >>> 16) >>> 0) / 4294967296;
  };
  const single = (u, v, period) => {
    const x = u * period, y = v * period, ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const top = corner(ix, iy, period) + (corner(ix + 1, iy, period) - corner(ix, iy, period)) * sx;
    const bottom = corner(ix, iy + 1, period) + (corner(ix + 1, iy + 1, period) - corner(ix, iy + 1, period)) * sx;
    return top + (bottom - top) * sy;
  };
  return (u, v, period = 4, octaves = 4) => {
    let total = 0, weight = 0.5, sum = 0;
    for (let o = 0; o < octaves; o++, period *= 2, weight *= 0.5) {
      total += single(u, v, period) * weight;
      sum += weight;
    }
    return total / sum;
  };
}

export function skinTextures(rockImage) {
  const noise = tilingNoise(7717);
  const skins = {
    // Overlapping plates in staggered rows.
    scales: detailTexture(256, (u, v) => {
      let height = 0, shade = 0;
      for (const back of [0, 1]) {
        const row = Math.floor(v * 10) - back, cu = ((u * 7 + (row & 1) * 0.5) % 1 + 1) % 1 - 0.5, cv = v * 10 - row;
        const plate = 1 - (cu * cu * 4.4 + ((cv - 0.55) / 1.25) ** 2);
        if (plate > height) {
          height = plate;
          shade = 0.42 + 0.3 * plate + 0.16 * noise(Math.floor(u * 7 + (row & 1) * 0.5) / 7, (row + 20) / 10, 16, 1);
        }
      }
      return [shade + 0.1 * noise(u, v, 32, 2), Math.max(0, height) ** 0.6];
    }),
    // Creased, pitted hide.
    hide: detailTexture(256, (u, v) => {
      const crease = Math.abs(noise(u, v, 6, 4) * 2 - 1), pores = noise(u, v, 48, 2);
      const height = Math.min(1, crease * 2.2) * 0.75 + pores * 0.25;
      return [0.34 + 0.22 * height + 0.18 * noise(u + 0.3, v, 3, 3), height];
    }),
    // Coarse fur lying in one direction.
    fur: detailTexture(256, (u, v) => {
      const strand = noise(u * 4, v, 16, 3), clump = noise(u, v, 5, 2);
      return [0.3 + 0.3 * strand + 0.14 * clump, strand * 0.75 + clump * 0.25];
    }),
  };
  // Carved stone borrows the photographed rock face.
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  context.drawImage(rockImage, 0, 0, 256, 256);
  const pixels = context.getImageData(0, 0, 256, 256).data;
  let mean = 0;
  for (let i = 0; i < pixels.length; i += 4) mean += pixels[i] + pixels[i + 1] + pixels[i + 2];
  mean /= pixels.length / 4 * 3 * 255;
  skins.stone = detailTexture(256, (u, v) => {
    const i = (Math.floor(v * 256) * 256 + Math.floor(u * 256)) * 4;
    const light = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / (3 * 255) / mean;
    return [0.5 * light, Math.min(1, light * 0.55)];
  });
  return skins;
}

const clock = {value: 0};
export const tickSkins = time => { clock.value = time; };

// One material per monster, all sharing a single program. `state` holds what changes from one
// monster to the next: its tint, and how strongly it is lit up by aim, hits, frost, fire and death.
export function skinMaterial(detail, {tile = 1.2, bump = 0.5, side = T.FrontSide} = {}) {
  const state = {
    tint: {value: new T.Color(1, 1, 1)}, aimed: {value: 0}, struck: {value: 0}, frost: {value: 0},
    alight: {value: 0}, fade: {value: 0}, ember: {value: 1},
  };
  const material = new T.MeshStandardMaterial({vertexColors: true, roughness: 1, metalness: 1, side});
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, state, {detailMap: {value: detail}, detailTile: {value: 1 / tile}, detailBump: {value: bump}, skinClock: clock});
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 surf;\nvarying vec3 vSurf;\nvarying vec3 vRest;\nvarying vec3 vRestN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf;\nvRest = position;\nvRestN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSurf; varying vec3 vRest; varying vec3 vRestN;
        uniform sampler2D detailMap; uniform float detailTile, detailBump, skinClock;
        uniform vec3 tint; uniform float aimed, struck, frost, alight, fade, ember;
        vec4 skinDetail; vec3 skinGlow;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 lie = pow(abs(normalize(vRestN)), vec3(4.0));
        lie /= lie.x + lie.y + lie.z;
        vec3 spot = vRest * detailTile;
        skinDetail = texture2D(detailMap, spot.zy) * lie.x + texture2D(detailMap, spot.xz) * lie.y + texture2D(detailMap, spot.xy) * lie.z;
        float bare = (1.0 - vSurf.x) * step(vSurf.z, 0.02);
        skinGlow = diffuseColor.rgb * vSurf.z;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(skinDetail.r * 2.0), bare * 0.55) * mix(vec3(1.0), tint, bare);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.8, 0.95), frost * 0.72) * step(vSurf.z, 0.02);
        if (fade > 0.0) {
          float grain = texture2D(detailMap, spot.xy * 0.23 + spot.z * 0.31).r * 0.6 + skinDetail.a * 0.4;
          if (grain < fade * 1.05) discard;
          skinGlow += vec3(1.0, 0.42, 0.08) * 3.0 * smoothstep(fade * 1.05 + 0.1, fade * 1.05, grain);
          diffuseColor.rgb *= 1.0 - fade * 0.8;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vSurf.y + (0.5 - skinDetail.a) * 0.12 * (1.0 - vSurf.x) - frost * 0.45, 0.06, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.x;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float relief = skinDetail.a * detailBump * 0.13 / detailTile * (1.0 - vSurf.x) * step(vSurf.z, 0.02);
          vec3 sigmaX = dFdx(-vViewPosition), sigmaY = dFdy(-vViewPosition);
          vec3 r1 = cross(sigmaY, normal), r2 = cross(normal, sigmaX);
          float span = dot(sigmaX, r1);
          vec3 slope = sign(span) * (dFdx(relief) * r1 + dFdy(relief) * r2);
          normal = normalize(abs(span) * normal - slope);
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float rim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 2.0);
        float beat = 0.82 + 0.18 * sin(skinClock * 9.0);
        totalEmissiveRadiance += skinGlow * ember * 5.0;
        totalEmissiveRadiance += vec3(1.0, 0.05, 0.02) * aimed * beat * (0.5 + 3.2 * rim);
        totalEmissiveRadiance += vec3(0.5, 0.8, 1.0) * frost * rim * 1.6;
        totalEmissiveRadiance += vec3(1.0, 0.36, 0.06) * alight * (0.25 + 1.6 * rim) * (0.7 + 0.3 * sin(skinClock * 23.0 + vRest.y * 9.0));
        totalEmissiveRadiance += vec3(1.0, 0.93, 0.82) * struck * 2.2;`);
  };
  material.customProgramCacheKey = () => 'skin';
  return {material, state};
}
