import * as T from '../../river-run/vendor/three/three.module.min.js';

// Standard materials with two additions: scanned textures laid out in world metres, so walls of
// any size show the same stonework without stretching, and layered ground.

const WORLD = 'varying vec3 vWorldP;\nvarying vec3 vWorldN;\n';
const WORLD_VERTEX = `
  vec4 worldP = vec4(transformed, 1.0);
  vec3 worldN = objectNormal;
  #ifdef USE_INSTANCING
    worldP = instanceMatrix * worldP;
    worldN = mat3(instanceMatrix) * worldN;
  #endif
  vWorldP = (modelMatrix * worldP).xyz;
  vWorldN = normalize(mat3(modelMatrix) * worldN);`;
// Upward faces are mapped from above; upright faces are mapped along their own length.
const WORLD_UV = `
  vec2 along = vec2(-vWorldN.z, vWorldN.x);
  float upright = length(along);
  vec2 worldUv = (abs(vWorldN.y) > 0.7 || upright < 0.001 ? vWorldP.xz : vec2(dot(vWorldP.xz, along / upright), vWorldP.y)) / tile;
  #ifdef USE_MAP
    vMapUv = worldUv;
  #endif
  #ifdef USE_NORMALMAP
    vNormalMapUv = worldUv;
  #endif
  #ifdef USE_AOMAP
    vAoMapUv = worldUv;
  #endif
  #ifdef USE_ROUGHNESSMAP
    vRoughnessMapUv = worldUv;
  #endif`;
// Stone that has stood outdoors: broad blotches, streaks running down the face, damp near the ground.
const GRIME = `
  {
    vec2 across = abs(vWorldN.y) > 0.7 ? vWorldP.xz : vec2(vWorldP.x + vWorldP.z, vWorldP.y);
    float blotch = texture2D(grimeMap, across * 0.043).r;
    float streak = texture2D(grimeMap, vec2((vWorldP.x + vWorldP.z) * 0.31, vWorldP.y * 0.035)).g;
    float grey = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
    diffuseColor.rgb = mix(vec3(grey), diffuseColor.rgb, wash);
    diffuseColor.rgb *= mix(0.68, 1.1, blotch) * mix(0.78, 1.0, streak) * mix(0.7, 1.0, smoothstep(0.0, 3.5, vWorldP.y));
  }`;

// A surface is {map, normalMap, arm}; arm carries occlusion in red and roughness in green.
export function surfaceMaterial(surface, {tile = 3, world = true, grime = null, wash = 0.8, tint = 0xffffff, relief = 1, ...rest} = {}) {
  const material = new T.MeshStandardMaterial({map: surface.map, normalMap: surface.normalMap, color: tint, roughness: 1, metalness: 0,
    normalScale: new T.Vector2(relief, relief), ...rest});
  if (surface.arm) material.aoMap = material.roughnessMap = surface.arm;
  material.onBeforeCompile = shader => {
    shader.uniforms.tile = {value: tile};
    shader.uniforms.wash = {value: wash};
    shader.uniforms.grimeMap = {value: grime};
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + WORLD + 'uniform float tile;')
      .replace('#include <project_vertex>', '#include <project_vertex>' + WORLD_VERTEX + (world ? WORLD_UV : ''));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + WORLD + 'uniform sampler2D grimeMap;\nuniform float wash;')
      .replace('#include <map_fragment>', '#include <map_fragment>' + (grime ? GRIME : ''));
  };
  material.customProgramCacheKey = () => 'surface' + world + Boolean(grime);
  return material;
}

// Scale a geometry's own texture coordinates to metres, for round shapes that cannot be mapped from the world.
export function metreUvs(geometry, width, height, tile) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width / tile, uv.getY(i) * height / tile);
  return geometry;
}

// Ground made of up to four layers (grass, mud and so on), mixed by a weight stored at each vertex.
// Up close every layer shows its own detail and relief; far away it falls back to a broad, soft
// copy of itself so the pattern never visibly repeats. `tone` tints the photographs toward the
// colour the land should have at that spot: drier here, greener there.
export function terrainMaterial(layers, {far = false} = {}) {
  const material = new T.MeshStandardMaterial({roughness: 1, metalness: 0, side: T.DoubleSide});
  const each = body => layers.map((_, i) => body(i)).join('\n');
  material.onBeforeCompile = shader => {
    layers.forEach((layer, i) => {
      shader.uniforms['layerMap' + i] = {value: layer.map};
      if (!far) shader.uniforms['layerBump' + i] = {value: layer.normalMap};
    });
    shader.uniforms.layerTile = {value: new T.Vector4(...layers.map(layer => layer.tile))};
    shader.uniforms.layerRough = {value: new T.Vector4(...layers.map(layer => layer.rough))};
    shader.uniforms.layerMean = {value: layers.map(layer => new T.Color().setRGB(...layer.mean, T.SRGBColorSpace))};
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 tone;\nattribute vec4 splat;\nvarying vec3 vTone;\nvarying vec4 vSplat;\nvarying vec2 vLand;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTone = tone;\nvSplat = splat;\nvLand = vec2(position.x, -position.z);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${each(i => `uniform sampler2D layerMap${i};` + (far ? '' : `\nuniform sampler2D layerBump${i};`))}
        uniform vec4 layerTile, layerRough;
        uniform vec3 layerMean[${layers.length}];
        varying vec3 vTone;
        varying vec4 vSplat;
        varying vec2 vLand;`)
      .replace('#include <map_fragment>', `
        vec4 landW = vSplat;
        vec3 landBump = vec3(0.0, 0.0, 1.0);
        {
          float range = length(vViewPosition);
          float coarse = ${far ? '1.0' : 'smoothstep(70.0, 215.0, range)'};
          // A slow wobble keeps the borders between layers from following the mesh.
          float wobble = texture2D(layerMap0, vLand * 0.0077).g;
          landW *= vec4(1.0, vec3(0.5 + 1.6 * wobble));
          landW *= landW;
          landW /= max(dot(landW, vec4(1.0)), 1e-4);
          vec3 albedo = vec3(0.0), mean = vec3(0.0), bump = vec3(0.0);
          ${each(i => `{
            vec2 at = vLand / layerTile[${i}];
            vec3 wide = texture2D(layerMap${i}, at * 0.19 + 0.37).rgb;
            ${far ? `albedo += landW[${i}] * wide;` : `
            vec3 fine = texture2D(layerMap${i}, at).rgb;
            albedo += landW[${i}] * mix(fine * mix(vec3(1.0), wide / layerMean[${i}], 0.6), wide, coarse);
            bump += landW[${i}] * (texture2D(layerBump${i}, at).xyz * 2.0 - 1.0);`}
            mean += landW[${i}] * layerMean[${i}];
          }`)}
          albedo *= mix(vec3(1.0), clamp(vTone / mean, 0.3, 2.2), 0.62);
          diffuseColor.rgb = albedo;
          ${far ? '' : 'landBump = normalize(vec3(bump.xy * (1.0 - 0.85 * coarse) * 1.5, max(bump.z, 0.2)));'}
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = dot(landW, layerRough);')
      .replace('#include <normal_fragment_maps>', far ? '' : `
        {
          vec3 landT = normalize((viewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);
          landT = normalize(landT - normal * dot(landT, normal));
          vec3 landB = cross(normal, landT);
          normal = normalize(landT * landBump.x + landB * landBump.y + normal * landBump.z);
        }`);
  };
  material.customProgramCacheKey = () => 'terrain' + far + layers.length;
  return material;
}
