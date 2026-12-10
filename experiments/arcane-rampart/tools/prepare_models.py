"""Slim the Poly Haven glTF models for the game: fewer triangles, WebP textures, one buffer.

Usage: python -I prepare_models.py <raw_models_dir> <assets_models_dir>

Dense scans are thinned by vertex clustering: vertices that fall in the same small cube become
one vertex. Vertices on either side of a texture seam keep their own texture coordinates but
share a position, so no cracks open.
"""
import json
import os
import struct
import sys

import numpy as np
from PIL import Image

RAW, OUT = sys.argv[1], sys.argv[2]

# model -> (triangle budget per mesh or None to keep, nodes to drop)
PLAN = {
    'rock_moss_set_01': (1400, ()), 'rock_moss_set_02': (1200, ()), 'boulder_01': (5000, ()),
    'mountainside': (22000, ()), 'dead_tree_trunk_02': (7000, ()), 'tree_stump_01': (4000, ()),
    'wooden_barrels_01': (None, ()), 'wooden_crate_01': (None, ()), 'stone_fire_pit': (None, ()),
    'kite_shield': (None, ('kite_shield_clamps_and_bolts',)), 'large_castle_door': (None, ()),
}
COMPONENTS = {5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def cluster(position, normal, uv, index, cell):
    low = position.min(axis=0)
    grid = np.floor((position - low) / cell).astype(np.int64)
    cell_key = grid[:, 0] + grid[:, 1] * 4096 + grid[:, 2] * 4096 * 4096
    cells, cell_of = np.unique(cell_key, return_inverse=True)
    count = np.bincount(cell_of, minlength=len(cells)).astype(np.float64)
    centre = np.stack([np.bincount(cell_of, position[:, axis], len(cells)) / count for axis in range(3)], axis=1)
    facing = np.stack([np.bincount(cell_of, normal[:, axis], len(cells)) for axis in range(3)], axis=1)
    # Where the two sides of a thin part fall in one cube their normals cancel; point those up
    # so that no vertex is left without a direction.
    weak = np.linalg.norm(facing, axis=1) < 0.25 * count
    facing[weak] = (0.0, 1.0, 0.0)
    facing /= np.linalg.norm(facing, axis=1, keepdims=True)
    # Within a cube, vertices from different parts of the texture stay separate.
    patch = np.floor(uv * 24).astype(np.int64)
    key = cell_of.astype(np.int64) * 1048576 + patch[:, 0] % 1024 * 1024 + patch[:, 1] % 1024
    groups, group_of = np.unique(key, return_inverse=True)
    members = np.bincount(group_of, minlength=len(groups)).astype(np.float64)
    coords = np.stack([np.bincount(group_of, uv[:, axis], len(groups)) / members for axis in range(2)], axis=1)
    owner = np.zeros(len(groups), np.int64)
    owner[group_of] = cell_of
    faces = group_of[index.reshape(-1, 3)]
    corner = owner[faces]
    keep = (corner[:, 0] != corner[:, 1]) & (corner[:, 1] != corner[:, 2]) & (corner[:, 0] != corner[:, 2])
    faces = faces[keep]
    used, remap = np.unique(faces, return_inverse=True)
    return (centre[owner[used]].astype(np.float32), facing[owner[used]].astype(np.float32), coords[used].astype(np.float32),
            remap.reshape(-1).astype(np.uint32))


def thin(position, normal, uv, index, budget):
    span = float((position.max(axis=0) - position.min(axis=0)).max())
    low, high = span / 2000, span / 4
    best = None
    for _ in range(18):
        cell = (low * high) ** 0.5
        result = cluster(position, normal, uv, index, cell)
        triangles = len(result[3]) // 3
        if triangles > budget:
            low = cell
        else:
            high, best = cell, result
    return best or cluster(position, normal, uv, index, high)


for name, (budget, dropped) in PLAN.items():
    source = os.path.join(RAW, name)
    gltf = json.load(open(os.path.join(source, name + '.gltf')))
    blob = open(os.path.join(source, gltf['buffers'][0]['uri']), 'rb').read()

    def read(accessor_index):
        accessor = gltf['accessors'][accessor_index]
        view = gltf['bufferViews'][accessor['bufferView']]
        assert 'byteStride' not in view
        width = WIDTH[accessor['type']]
        start = view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
        return np.frombuffer(blob, COMPONENTS[accessor['componentType']], accessor['count'] * width, start).reshape(-1, width)

    chunks, views, accessors, before, after = [], [], [], 0, 0

    def store(array, kind, target):
        data = array.tobytes()
        offset = sum(len(chunk) for chunk in chunks)
        chunks.append(data + b'\0' * (-len(data) % 4))
        views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(data), 'target': target})
        accessor = {'bufferView': len(views) - 1, 'componentType': {np.dtype('float32'): 5126, np.dtype('uint16'): 5123, np.dtype('uint32'): 5125}[array.dtype],
                    'count': len(array), 'type': kind}
        if kind == 'VEC3' and target == 34962:
            accessor['min'], accessor['max'] = array.min(axis=0).tolist(), array.max(axis=0).tolist()
        accessors.append(accessor)
        return len(accessors) - 1

    kept_nodes = [node for node in gltf['nodes'] if node.get('name') not in dropped]
    for node in kept_nodes:
        for primitive in gltf['meshes'][node['mesh']]['primitives']:
            position = read(primitive['attributes']['POSITION']).astype(np.float64)
            normal = read(primitive['attributes']['NORMAL']).astype(np.float64)
            uv = read(primitive['attributes']['TEXCOORD_0']).astype(np.float64)
            index = read(primitive['indices']).reshape(-1).astype(np.int64)
            before += len(index) // 3
            if budget and len(index) // 3 > budget:
                position, normal, uv, index = thin(position, normal, uv, index, budget)
            length = np.linalg.norm(normal, axis=1, keepdims=True)
            normal = np.where(length > 1e-6, normal / np.maximum(length, 1e-6), (0.0, 1.0, 0.0))
            position, normal, uv = position.astype(np.float32), normal.astype(np.float32), uv.astype(np.float32)
            index = index.astype(np.uint16 if len(position) < 65536 else np.uint32)
            after += len(index) // 3
            primitive['attributes'] = {'POSITION': store(position, 'VEC3', 34962), 'NORMAL': store(normal, 'VEC3', 34962),
                                       'TEXCOORD_0': store(uv, 'VEC2', 34962)}
            primitive['indices'] = store(index.reshape(-1, 1), 'SCALAR', 34963)

    # Keep only the kept nodes and their meshes, in a single scene.
    meshes = []
    for node in kept_nodes:
        meshes.append(gltf['meshes'][node['mesh']])
        node['mesh'] = len(meshes) - 1
    gltf['meshes'] = meshes
    gltf['nodes'] = kept_nodes
    gltf['scenes'] = [{'nodes': list(range(len(kept_nodes)))}]
    gltf['scene'] = 0
    binary = b''.join(chunks)
    gltf['buffers'] = [{'uri': name + '.bin', 'byteLength': len(binary)}]
    gltf['bufferViews'], gltf['accessors'] = views, accessors
    target = os.path.join(OUT, name)
    os.makedirs(os.path.join(target, 'textures'), exist_ok=True)
    used_images = set()
    for material in gltf['materials']:
        slots = [material.get('normalTexture'), material.get('pbrMetallicRoughness', {}).get('baseColorTexture'),
                 material.get('pbrMetallicRoughness', {}).get('metallicRoughnessTexture')]
        used_images.update(gltf['textures'][slot['index']]['source'] for slot in slots if slot)
    live_materials = {primitive['material'] for mesh in gltf['meshes'] for primitive in mesh['primitives']}
    for number, image in enumerate(gltf['images']):
        if number not in used_images:
            continue
        picture = Image.open(os.path.join(source, image['uri'])).convert('RGB')
        stem = os.path.splitext(os.path.basename(image['uri']))[0].replace('_1k', '')
        quality = 90 if '_nor_' in stem else 84
        picture.save(os.path.join(target, 'textures', stem + '.webp'), quality=quality, method=6)
        image['uri'] = 'textures/' + stem + '.webp'
        image['mimeType'] = 'image/webp'
    with open(os.path.join(target, name + '.bin'), 'wb') as out:
        out.write(binary)
    with open(os.path.join(target, name + '.gltf'), 'w') as out:
        json.dump(gltf, out, separators=(',', ':'))
    print(f'{name}: {before} -> {after} triangles, {len(binary) / 1e6:.2f} MB geometry, materials in use {sorted(live_materials)}')
