import * as T from '../../river-run/vendor/three/three.module.min.js';
import {GLTFLoader} from '../../river-run/vendor/three/addons/loaders/GLTFLoader.js';
import {HDRLoader} from '../../river-run/vendor/three/addons/loaders/HDRLoader.js';

// Everything photographed or scanned: skies, ground and stone textures, foliage and props.
// All of it is CC0 from Poly Haven; assets/README.md lists the originals.
const ROOT = new URL('../assets/', import.meta.url).href;
const SURFACES = ['blocks', 'rubble', 'paving', 'slates', 'planks', 'grass', 'floor', 'mud', 'rock', 'snow'];
const MODELS = ['rock_moss_set_01', 'rock_moss_set_02', 'boulder_01', 'mountainside', 'dead_tree_trunk_02', 'tree_stump_01',
  'wooden_barrels_01', 'wooden_crate_01', 'stone_fire_pit', 'kite_shield', 'large_castle_door'];

export async function loadAssets(onProgress) {
  const manifest = await (await fetch(ROOT + 'manifest.json')).json();
  const images = new T.TextureLoader(), hdr = new HDRLoader(), gltf = new GLTFLoader();
  const pending = [];
  let finished = 0;
  const load = (promise, use) => {
    pending.push(promise.then(value => {
      use(value);
      onProgress?.(++finished / pending.length);
    }));
  };
  const image = (path, colour, use) => load(images.loadAsync(ROOT + path), texture => {
    if (colour) texture.colorSpace = T.SRGBColorSpace;
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
    texture.anisotropy = 8;
    use(texture);
  });

  const assets = {manifest, surface: {}, sky: {}, foliage: {}, models: {}};
  for (const name of SURFACES) {
    const entry = assets.surface[name] = {...manifest.surface[name]};
    image(`surface/${name}_colour.webp`, true, texture => { entry.map = texture; });
    image(`surface/${name}_normal.webp`, false, texture => { entry.normalMap = texture; });
    if (entry.arm) image(`surface/${name}_arm.webp`, false, texture => { entry.arm = texture; });
  }
  for (const key of ['day', 'storm']) {
    // The backdrop is a strip of sky around the horizon: it wraps sideways but not upward.
    image(`sky/${key}.webp`, true, texture => {
      texture.wrapT = T.ClampToEdgeWrapping;
      assets.sky[key] = texture;
    });
    load(hdr.loadAsync(ROOT + `sky/${key}.hdr`), texture => {
      texture.wrapS = T.RepeatWrapping;
      assets.sky[key + 'Light'] = texture;
    });
  }
  for (const [key, file, colour] of [['fir', 'fir', true], ['leaf', 'leaf', true], ['barkColour', 'bark_colour', true],
    ['barkNormal', 'bark_normal', false], ['branchColour', 'branch_colour', true]]) {
    image(`foliage/${file}.webp`, colour, texture => { assets.foliage[key] = texture; });
  }
  for (const name of MODELS) {
    load(gltf.loadAsync(ROOT + `models/${name}/${name}.gltf`), model => {
      model.scene.updateMatrixWorld(true);
      assets.models[name] = model.scene;
    });
  }
  await Promise.all(pending);
  return assets;
}

// The separate meshes of a model, each with the transform that places it inside the model.
// With `apart`, every piece is returned standing on its own origin instead.
export function pieces(model, apart = false) {
  const list = [];
  model.traverse(node => {
    if (!node.isMesh) return;
    const matrix = node.matrixWorld.clone();
    if (apart) matrix.setPosition(0, 0, 0);
    list.push({name: node.name, geometry: node.geometry, material: node.material, matrix});
  });
  return list;
}
