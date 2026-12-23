#!/usr/bin/env python3
"""Bake the TukTuk model's nine 4096px UDIM tiles (1001-1009) into one 2048 atlas set for the web.

  python3 scripts/build-tuktuk.py <folder with the extracted Textures.rar PNGs> <TukTuk.fbx>

Writes public/models/tuktuk/: tuktuk.fbx, base.jpg, normal.jpg, orm.jpg (G roughness, B metal), paint.png.
The red and green paintwork is stored as grey shading plus a paint mask (R = main colour, G = trim), so the
game can paint the same auto in any Kerala livery. The UVs are remapped from UDIM tiles to the atlas at load
time (src/tuktuk.js: tile k sits at column k % 3, row k // 3, each TILE px square).
"""
import os, shutil, sys
import numpy as np
from PIL import Image, ImageFilter

SRC, FBX = sys.argv[1], sys.argv[2]
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'models', 'tuktuk')
os.makedirs(OUT, exist_ok=True)
SIZE, TILE = 2048, 682
NAMES = ['Body', 'Body', 'Body', 'Wheels', 'Inside', 'Inside', 'Inside', 'Accessories', 'Glass']


def tile(kind, k, mode='RGB'):
    p = os.path.join(SRC, f'{NAMES[k]}_{kind}.{1001 + k}.png')
    if not os.path.exists(p):
        return None
    return Image.open(p).convert(mode).resize((TILE, TILE), Image.LANCZOS)


base = Image.new('RGB', (SIZE, SIZE), (128, 128, 128))
normal = Image.new('RGB', (SIZE, SIZE), (128, 128, 255))
orm = Image.new('RGB', (SIZE, SIZE), (255, 200, 0))
paint = Image.new('RGB', (SIZE, SIZE), (0, 0, 0))
for k in range(9):
    at = ((k % 3) * TILE, (k // 3) * TILE)
    b = np.asarray(tile('BaseColor', k)).astype(np.float32) / 255
    # paint masks on the body and interior panels: red paint and green trim
    if NAMES[k] in ('Body', 'Inside'):
        hsv = np.asarray(Image.fromarray((b * 255).astype(np.uint8)).convert('HSV')).astype(np.float32) / 255
        h, s, v = hsv[..., 0] * 360, hsv[..., 1], hsv[..., 2]
        red = ((h < 22) | (h > 335)) & (s > 0.35) & (v > 0.12)
        green = (h > 65) & (h < 165) & (s > 0.28) & (v > 0.1)
        if NAMES[k] == 'Inside':
            red[:] = False                 # the interior's red bits (reflector, cushions) stay as they are
        m = np.zeros(b.shape, np.float32)
        m[..., 0], m[..., 1] = red, green
        mimg = Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.8))
        m = np.asarray(mimg).astype(np.float32) / 255
        # under the mask keep only the shading: luminance normalised so the paint's mean reads as 0.5
        lum = b @ np.array([0.299, 0.587, 0.114], np.float32)
        for ch in (0, 1):
            sel = m[..., ch] > 0.5
            if sel.any():
                shade = np.clip(lum / max(1e-3, float(lum[sel].mean())) * 0.5, 0, 1)
                b = b * (1 - m[..., ch:ch + 1]) + shade[..., None] * m[..., ch:ch + 1]
        paint.paste(mimg, at)
    base.paste(Image.fromarray((np.clip(b, 0, 1) * 255).astype(np.uint8)), at)
    n = tile('Normal', k)
    if n: normal.paste(n, at)
    r, mt = tile('Roughness', k, 'L'), tile('Metallic', k, 'L')
    o = Image.merge('RGB', (Image.new('L', (TILE, TILE), 255), r or Image.new('L', (TILE, TILE), 200), mt or Image.new('L', (TILE, TILE), 0)))
    orm.paste(o, at)

base.save(os.path.join(OUT, 'base.jpg'), quality=86)
normal.save(os.path.join(OUT, 'normal.jpg'), quality=88)
orm.save(os.path.join(OUT, 'orm.jpg'), quality=85)
paint.resize((1024, 1024), Image.LANCZOS).save(os.path.join(OUT, 'paint.png'), optimize=True)
shutil.copy(FBX, os.path.join(OUT, 'tuktuk.fbx'))
for f in sorted(os.listdir(OUT)):
    print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')
