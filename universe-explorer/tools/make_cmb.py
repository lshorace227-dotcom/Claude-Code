"""A random realisation of the cosmic microwave background from the Planck 2018 best-fit temperature spectrum (CAMB + healpy).
Writes a 2048x1024 equirectangular greyscale map, 128 = mean, 0..255 = -/+ 420 microkelvin.

  pip install numpy camb healpy pillow && python make_cmb.py ../assets/cmb.jpg
"""
import sys
import numpy as np, camb, healpy as hp
from PIL import Image

pars = camb.set_params(H0=67.66, ombh2=0.02242, omch2=0.11933, ns=0.9665, As=2.105e-9, tau=0.0561, lmax=1500)
cl = camb.get_results(pars).get_cmb_power_spectra(pars, CMB_unit='muK', raw_cl=True)['total'][:, 0]
np.random.seed(7)
m = hp.synfast(cl[:1501], 1024, lmax=1500, fwhm=np.radians(8 / 60))
W, Hh = 2048, 1024
lon, th = np.meshgrid((np.arange(W) + .5) / W * 2 * np.pi, (np.arange(Hh) + .5) / Hh * np.pi)
img = hp.get_interp_val(m, th, lon)
print('rms uK', img.std())
Image.fromarray(np.clip(img / 420 * 127 + 128, 0, 255).astype(np.uint8)).save(sys.argv[1], quality=84)
