"""Download the approved Poly Haven assets and three.js add-ons.

Usage: python -I fetch_assets.py <raw_dir> <addons_dir>
Raw Poly Haven files land in raw_dir (kept apart from scripts); the add-ons go to addons_dir.
"""
import hashlib
import json
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

RAW, ADDONS = sys.argv[1], sys.argv[2]
AGENT = {'User-Agent': 'asset-research-script'}

ADDON_FILES = [
    'loaders/GLTFLoader.js', 'loaders/HDRLoader.js', 'utils/BufferGeometryUtils.js',
    'postprocessing/EffectComposer.js', 'postprocessing/Pass.js', 'postprocessing/RenderPass.js',
    'postprocessing/ShaderPass.js', 'postprocessing/MaskPass.js', 'postprocessing/UnrealBloomPass.js',
    'postprocessing/GTAOPass.js', 'postprocessing/OutputPass.js',
    'shaders/CopyShader.js', 'shaders/LuminosityHighPassShader.js', 'shaders/GTAOShader.js',
    'shaders/PoissonDenoiseShader.js', 'shaders/OutputShader.js', 'math/SimplexNoise.js',
]
SKIES = ['kloofendal_48d_partly_cloudy_puresky', 'overcast_soil_puresky']
TEXTURES = {
    'medieval_blocks_03': '2k', 'rough_block_wall': '1k', 'monastery_stone_floor': '1k',
    'roof_slates_03': '1k', 'weathered_brown_planks': '1k', 'aerial_grass_rock': '1k',
    'forrest_ground_01': '1k', 'brown_mud_dry': '1k', 'rock_face_03': '1k', 'snow_02': '1k',
}
FOLIAGE = {
    'fir_tree_01': ['twig_diff', 'twig_alpha', 'twig_nor_gl', 'bark_diff', 'bark_nor_gl'],
    'tree_small_02': ['leaves_diff', 'leaves_alpha', 'leaves_nor_gl', 'branch_diff'],
}
MODELS = [
    'rock_moss_set_01', 'rock_moss_set_02', 'boulder_01', 'mountainside', 'dead_tree_trunk_02',
    'tree_stump_01', 'wooden_barrels_01', 'wooden_crate_01', 'stone_fire_pit', 'kite_shield',
    'large_castle_door',
]


def fetch(url, tries=5):
    for attempt in range(tries):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=180).read()
        except Exception:
            if attempt == tries - 1:
                raise
            time.sleep(2 + attempt * 3)


def files(asset):
    return json.loads(fetch('https://api.polyhaven.com/files/' + asset))


jobs = []  # (url, path, size, md5)


def want(node, path):
    jobs.append((node['url'], os.path.join(RAW, path), node.get('size'), node.get('md5')))


for sky in SKIES:
    listing = files(sky)
    want(listing['hdri']['1k']['hdr'], f'skies/{sky}_1k.hdr')
    want(listing['tonemapped'], f'skies/{sky}_backdrop.jpg')
for name, res in TEXTURES.items():
    listing = files(name)
    for key in ('Diffuse', 'nor_gl', 'arm'):
        want(listing[key][res]['jpg'], f'textures/{name}_{key}.jpg')
for name, keys in FOLIAGE.items():
    listing = files(name)
    for key in keys:
        want(listing[key]['1k']['jpg'], f'foliage/{name}_{key}.jpg')
for name in MODELS:
    node = files(name)['gltf']['1k']['gltf']
    want(node, f'models/{name}/{name}.gltf')
    for path, extra in node['include'].items():
        want(extra, f'models/{name}/{path}')


def download(job):
    url, path, size, md5 = job
    if not url.startswith('https://dl.polyhaven.org/'):
        return f'REFUSED {url}'
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not (os.path.exists(path) and os.path.getsize(path) == size):
        try:
            data = fetch(url, 3)
        except Exception as error:
            return f'FAILED {url} ({size} bytes): {error}'
        with open(path, 'wb') as out:
            out.write(data)
    with open(path, 'rb') as handle:
        data = handle.read()
    if size is not None and len(data) != size:
        return f'SIZE MISMATCH {path} {len(data)} != {size}'
    if md5 and hashlib.md5(data).hexdigest() != md5:
        return f'MD5 MISMATCH {path}'
    return None


def addon(path):
    target = os.path.join(ADDONS, path)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    data = fetch('https://raw.githubusercontent.com/mrdoob/three.js/r180/examples/jsm/' + path)
    with open(target, 'wb') as out:
        out.write(data)
    return len(data)


with ThreadPoolExecutor(6) as pool:
    problems = [p for p in pool.map(download, jobs) if p]
    sizes = list(pool.map(addon, ADDON_FILES))
total = sum(j[2] or 0 for j in jobs)
print(f'{len(jobs)} Poly Haven files, {total / 1e6:.1f} MB; {len(sizes)} add-ons, {sum(sizes) / 1024:.0f} KB')
print('problems:', problems or 'none')
