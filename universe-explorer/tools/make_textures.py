"""Resizes and recolours the source maps into assets/. Usage: python make_textures.py <dir holding the unpacked packages> ../assets"""
import sys, os
import numpy as np
from PIL import Image
src, out = sys.argv[1:3]
A, B = 'astraeus/package/src/assets/textures/', 'astraeus-data/package/src/textures/'
Image.MAX_IMAGE_PIXELS = None
op = lambda p: Image.open(os.path.join(src, p))
def save(im, name, q=82): im.save(os.path.join(out, name), quality=q, optimize=True, progressive=True)
arr = lambda im: np.asarray(im.convert('RGB')).astype(np.float32) / 255
img = lambda a: Image.fromarray(np.clip(a * 255 + .5, 0, 255).astype(np.uint8))
def grade(a, sat, gain=(1, 1, 1), gamma=1.0):
    l = (a @ np.array([.3, .59, .11], np.float32))[..., None]
    return np.clip((l + (a - l) * sat) * np.array(gain, np.float32), 0, 1) ** gamma

save(op(A + 'earth-bmng-july-4k.jpg'), 'earth-day.jpg', 80)
save(op('earth-visualization/package/dist/textures/earth_clouds_4096x2048.jpg').convert('L'), 'earth-clouds.jpg', 74)
save(op('earth-visualization/package/dist/textures/earth_nightlights_2048x1024.jpg').convert('L'), 'earth-lights.jpg', 88)
topo = op('three-globe/package/example/img/earth-topology.png').convert('L')
water = op('three-globe/package/example/img/earth-water.png').convert('L').resize((2048, 1024), Image.LANCZOS)
save(topo, 'earth-relief.jpg', 86); save(water, 'earth-water.jpg', 80)

save(op(A + 'moon-lroc-2k.jpg'), 'moon.jpg', 88)
save(op(A + 'mercury-2k.jpg'), 'mercury.jpg', 76)
save(img(grade(arr(op(A + 'mars-2k.jpg')), .62, (1.0, .97, .86))), 'mars.jpg', 84)
save(op(A + 'jupiter-2k.jpg'), 'jupiter.jpg', 88)
save(op(A + 'saturn-2k.jpg'), 'saturn.jpg', 90)
save(img(grade(arr(op(A + 'uranus-2k.jpg')), .8)), 'uranus.jpg', 90)
# Neptune's true colour is a pale blue close to Uranus's (Irwin et al. 2024); the usual map is the enhanced one.
save(img(grade(arr(op(A + 'neptune-2k.jpg')), .55, (1.0, 1.1, 1.0), .62)), 'neptune.jpg', 90)
save(op(A + 'sun-2k.jpg'), 'sun.jpg', 76)
for m in ('io', 'europa', 'ganymede', 'callisto'):
    save(op(B + m + '-2k.jpg').convert('RGB').resize((1024, 512), Image.LANCZOS), m + '.jpg', 82)
save(op(B + 'milky-way.jpg'), 'milky-way.jpg', 90)
