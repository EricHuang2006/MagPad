"""Turn the raw Poly Haven images into the compact files the game loads.

Usage: python -I prepare_images.py <raw_dir> <assets_dir> [preview_dir]
"""
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

Image.MAX_IMAGE_PIXELS = None
RAW, OUT = sys.argv[1], sys.argv[2]
PREVIEW = sys.argv[3] if len(sys.argv) > 3 else None
manifest = {}


def target(*parts):
    path = os.path.join(OUT, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    return path


def read_hdr(path):
    """Radiance .hdr (RLE or flat) to float32 RGB, top row first."""
    with open(path, 'rb') as handle:
        data = handle.read()
    end = data.index(b'\n\n') + 2
    line_end = data.index(b'\n', end)
    parts = data[end:line_end].split()
    assert parts[0] == b'-Y' and parts[2] == b'+X', parts
    height, width = int(parts[1]), int(parts[3])
    raw = np.frombuffer(data, np.uint8, offset=line_end + 1)
    rgbe = np.empty((height, width, 4), np.uint8)
    cursor = 0
    for row in range(height):
        assert raw[cursor] == 2 and raw[cursor + 1] == 2, 'expected run-length scanlines'
        cursor += 4
        for channel in range(4):
            filled = 0
            while filled < width:
                count = int(raw[cursor])
                if count > 128:
                    count -= 128
                    rgbe[row, filled:filled + count, channel] = raw[cursor + 1]
                    cursor += 2
                else:
                    rgbe[row, filled:filled + count, channel] = raw[cursor + 1:cursor + 1 + count]
                    cursor += 1 + count
                filled += count
    scale = np.ldexp(1.0, rgbe[..., 3].astype(np.int32) - 136)
    return (rgbe[..., :3].astype(np.float32) * scale[..., None]).astype(np.float32)


def write_hdr(path, image):
    """Float RGB to a flat (uncompressed) Radiance .hdr."""
    height, width, _ = image.shape
    peak = np.maximum(image.max(axis=2), 1e-32)
    exponent = np.ceil(np.log2(peak)).astype(np.int32)
    exponent = np.where(np.ldexp(1.0, exponent) <= peak, exponent + 1, exponent)
    mantissa = np.clip(image / np.ldexp(1.0, exponent)[..., None] * 256, 0, 255).astype(np.uint8)
    rgbe = np.dstack([mantissa, (exponent + 128).astype(np.uint8)])
    rgbe[peak <= 1e-32] = 0
    with open(path, 'wb') as out:
        out.write(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n' + f'-Y {height} +X {width}\n'.encode())
        out.write(rgbe.tobytes())


# --- Skies -------------------------------------------------------------------------------------
# Only the band of sky just above the horizon is ever on screen, so the backdrop keeps that band
# at full resolution. The lighting copy is small, with the sun itself clamped out: the game adds
# the sun back as a real light that casts shadows.
BAND = (-4.0, 44.0)  # degrees of elevation kept in the backdrop
manifest['sky'] = {'band': BAND}
for key, name in (('day', 'kloofendal_48d_partly_cloudy_puresky'), ('storm', 'overcast_soil_puresky')):
    hdr = read_hdr(os.path.join(RAW, 'skies', name + '_1k.hdr'))
    height, width, _ = hdr.shape
    luminance = hdr @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    row, column = np.unravel_index(np.argmax(ndimage.uniform_filter(luminance, 5, mode='wrap')), luminance.shape)
    azimuth = (column + 0.5) / width  # 0..1 across the panorama
    elevation = 90 - (row + 0.5) / height * 180
    clamped = np.minimum(hdr, 24.0)
    small = clamped.reshape(height // 4, 4, width // 4, 4, 3).mean(axis=(1, 3))
    write_hdr(target('sky', key + '.hdr'), small)
    horizon = small[int(small.shape[0] * (90 - 6) / 180):int(small.shape[0] * 0.5)].mean(axis=(0, 1))
    upper = small[:small.shape[0] // 3].mean(axis=(0, 1))
    manifest['sky'][key] = {'sunU': round(float(azimuth), 4), 'sunElevation': round(float(elevation), 2),
                            'peak': round(float(luminance.max()), 1), 'horizon': [round(float(v), 3) for v in horizon],
                            'zenith': [round(float(v), 3) for v in upper]}
    backdrop = Image.open(os.path.join(RAW, 'skies', name + '_backdrop.jpg')).convert('RGB')
    rows = backdrop.height
    top, bottom = int(rows * (90 - BAND[1]) / 180), int(rows * (90 - BAND[0]) / 180)
    band = backdrop.crop((0, top, backdrop.width, bottom))
    band.save(target('sky', key + '.webp'), quality=88, method=6)
    if PREVIEW:
        band.resize((2048, band.height // 4)).save(os.path.join(PREVIEW, f'sky_{key}.jpg'), quality=80)

# --- Tiling surfaces ---------------------------------------------------------------------------
SURFACES = {
    'blocks': ('medieval_blocks_03', True), 'rubble': ('rough_block_wall', True), 'paving': ('monastery_stone_floor', True),
    'slates': ('roof_slates_03', True), 'planks': ('weathered_brown_planks', True),
    'grass': ('aerial_grass_rock', False), 'floor': ('forrest_ground_01', False), 'mud': ('brown_mud_dry', False),
    'rock': ('rock_face_03', False), 'snow': ('snow_02', False),
}
manifest['surface'] = {}
for key, (name, with_arm) in SURFACES.items():
    colour = Image.open(os.path.join(RAW, 'textures', name + '_Diffuse.jpg')).convert('RGB')
    colour.save(target('surface', key + '_colour.webp'), quality=86, method=6)
    Image.open(os.path.join(RAW, 'textures', name + '_nor_gl.jpg')).convert('RGB').save(target('surface', key + '_normal.webp'), quality=90, method=6)
    arm = np.asarray(Image.open(os.path.join(RAW, 'textures', name + '_arm.jpg')).convert('RGB'), np.float32)
    if with_arm:
        Image.fromarray(arm.astype(np.uint8)).save(target('surface', key + '_arm.webp'), quality=82, method=6)
    mean = np.asarray(colour.resize((64, 64)), np.float32).mean(axis=(0, 1))
    manifest['surface'][key] = {'size': colour.width, 'arm': with_arm, 'mean': [round(float(v) / 255, 3) for v in mean],
                                'roughness': round(float(arm[..., 1].mean()) / 255, 3)}

# --- Foliage -----------------------------------------------------------------------------------
# Colour and cut-out mask are merged into one image. Each separate sprig in the atlas is listed
# so the tree builder can pick whole sprigs.
manifest['foliage'] = {}
for key, stem, alpha_name in (('fir', 'fir_tree_01_twig', 'fir_tree_01_twig_alpha'), ('leaf', 'tree_small_02_leaves', 'tree_small_02_leaves_alpha')):
    colour = np.asarray(Image.open(os.path.join(RAW, 'foliage', stem + '_diff.jpg')).convert('RGB'))
    alpha = np.asarray(Image.open(os.path.join(RAW, 'foliage', alpha_name + '.jpg')).convert('L'))
    Image.fromarray(np.dstack([colour, alpha])).save(target('foliage', key + '.webp'), quality=90, method=6, exact=True)
    solid = ndimage.binary_dilation(alpha > 96, iterations=2)
    labels, count = ndimage.label(solid)
    rects = []
    size = alpha.shape[0]
    for index, box in enumerate(ndimage.find_objects(labels), 1):
        part = (labels[box] == index) & (alpha[box] > 96)
        area = int(part.sum())
        tall, wide = part.shape
        fill = area / (tall * wide)
        # Skip crumbs, the solid bark strip and the padding the atlas is dilated with.
        if area < 1500 or fill > 0.62 or tall < 50 or wide > 0.6 * size or box[1].stop > 0.985 * size and fill > 0.4:
            continue
        foot = np.nonzero(part[int(tall * 0.94):].any(axis=0))[0]
        stem = (box[1].start + (foot.mean() if len(foot) else wide / 2)) / size
        rects.append({'u': round(box[1].start / size, 4), 'v': round(1 - box[0].stop / size, 4), 'w': round(wide / size, 4),
                      'h': round(tall / size, 4), 'stem': round(float(stem), 4), 'fill': round(fill, 2)})
    rects.sort(key=lambda r: -r['w'] * r['h'])
    manifest['foliage'][key] = rects
    if PREVIEW:
        board = np.zeros((alpha.shape[0], alpha.shape[1], 3), np.uint8)
        board[...] = (60, 20, 60)
        mask = (alpha / 255.0)[..., None]
        Image.fromarray((colour * mask + board * (1 - mask)).astype(np.uint8)).save(os.path.join(PREVIEW, f'foliage_{key}.jpg'), quality=85)
for key, name in (('bark_colour', 'fir_tree_01_bark_diff'), ('bark_normal', 'fir_tree_01_bark_nor_gl'), ('branch_colour', 'tree_small_02_branch_diff')):
    image = Image.open(os.path.join(RAW, 'foliage', name + '.jpg')).convert('RGB')
    image.resize((512, 512), Image.LANCZOS).save(target('foliage', key + '.webp'), quality=86, method=6)

with open(target('manifest.json'), 'w') as out:
    json.dump(manifest, out, indent=1)
print(json.dumps(manifest['sky'], indent=1))
for key, rects in manifest['foliage'].items():
    print(key, len(rects), 'sprigs', rects[:12])
print({k: v['mean'] for k, v in manifest['surface'].items()})
