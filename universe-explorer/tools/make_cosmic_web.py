"""Particle-mesh N-body simulation of the cosmic web (flat LCDM), run once offline.

96^3 particles on a 192^3 mesh in a 240 Mpc periodic box, from z=39 to today. The linear power spectrum comes from CAMB.
Writes assets/web.txt: int8 displacements from the lattice at a=0.4 and a=1, plus a uint8 local density, per particle, in base64.
Particles are stored in a scrambled order so that any prefix of the file is an even subsample.

  pip install numpy scipy camb && python make_cosmic_web.py ../assets/web.txt
"""
import base64, sys, json
import numpy as np, camb
from scipy import fft

N, M, L = 96, 192, 240.0           # particles per side, mesh cells per side, box in Mpc
H, OM, S8 = 0.6766, 0.3111, 0.8102  # Planck 2018
OL, A0, STEPS, SNAP = 1 - OM, 1 / 40, 75, 0.4
rng = np.random.default_rng(11)

pars = camb.set_params(H0=100 * H, ombh2=0.02242, omch2=0.11933, ns=0.9665, As=2.105e-9)
pars.set_matter_power(redshifts=[0.0], kmax=20)
kh, _, pk = camb.get_results(pars).get_matter_power_spectrum(minkh=1e-4, maxkh=20, npoints=600)
k_tab, p_tab = kh * H, pk[0] / H**3   # to 1/Mpc and Mpc^3

E = lambda a: np.sqrt(OM / a**3 + OL)
def growth(a):
    x = np.linspace(1e-4, a, 4000)
    return E(a) * np.trapezoid(1 / (x * E(x))**3, x)
D = lambda a: growth(a) / growth(1.0)
f = lambda a: 1 / np.sqrt((OM + OL * a**3) / a)

def kgrid(n):
    k = 2 * np.pi * np.fft.fftfreq(n, L / n); kz = 2 * np.pi * np.fft.rfftfreq(n, L / n)
    return np.meshgrid(k, k, kz, indexing='ij')

# Zel'dovich initial conditions on the particle lattice
kx, ky, kz = kgrid(N)
k2 = kx**2 + ky**2 + kz**2; k2[0, 0, 0] = 1
white = fft.rfftn(rng.standard_normal((N, N, N)), workers=4)
dk = white * np.sqrt(np.interp(np.sqrt(k2), k_tab, p_tab) * (N / L)**3); dk[0, 0, 0] = 0
psi = np.stack([fft.irfftn(1j * q / k2 * dk, s=(N,) * 3, workers=4) for q in (kx, ky, kz)], -1).reshape(-1, 3)
g = (np.arange(N) + 0.5) * L / N
q0 = np.stack(np.meshgrid(g, g, g, indexing='ij'), -1).reshape(-1, 3)

cell = L / M
da = (1 - A0) / STEPS
x = (q0 + D(A0) * psi) / cell
ah = A0 - da / 2
p = ah**2 / f(ah) * (D(ah + 1e-4) - D(ah - 1e-4)) / 2e-4 * psi / cell

kx, ky, kz = kgrid(M)
kx, ky, kz = kx * cell, ky * cell, kz * cell
green = -1 / np.where(kx**2 + ky**2 + kz**2 == 0, 1, kx**2 + ky**2 + kz**2); green[0, 0, 0] = 0

def cic(x):
    i = np.floor(x).astype(np.int64); d = x - i
    for c in range(8):
        o = np.array([c >> 2 & 1, c >> 1 & 1, c & 1])
        j = (i + o) % M
        yield j[:, 0] * M * M + j[:, 1] * M + j[:, 2], np.prod(np.where(o, d, 1 - d), axis=1)

def density(x):
    rho = np.zeros(M**3)
    for idx, w in cic(x): rho += np.bincount(idx, w, M**3)
    return rho.reshape((M,) * 3) * (M / N)**3

snaps, a = {}, A0
for s in range(STEPS):
    phi = fft.rfftn(density(x) - 1, workers=4) * green * 1.5 * OM / a
    force = np.zeros_like(x)
    grads = [fft.irfftn(-1j * np.sin(q) * phi, s=(M,) * 3, workers=4).ravel() for q in (kx, ky, kz)]
    for idx, w in cic(x):
        for d in range(3): force[:, d] += w * grads[d][idx]
    p += f(a) * force * da
    am = a + da / 2
    x += f(am) * p * da / am**2
    a += da
    if 'mid' not in snaps and a >= SNAP: snaps['mid'] = (a, x * cell - q0)
snaps['end'] = (a, x * cell - q0)

rho = fft.irfftn(fft.rfftn(density(x), workers=4) * np.exp(-0.5 * (kx**2 + ky**2 + kz**2) * 0.8**2), s=(M,) * 3, workers=4).ravel()
loc = sum(w * rho[idx] for idx, w in cic(x))
print('displacement max', np.abs(snaps['end'][1]).max(), 'density pct', np.percentile(loc, [1, 25, 50, 75, 99, 99.9]))

scale = float(np.percentile(np.abs(snaps['end'][1]), 99.995))
enc = lambda v: np.clip(np.round(v / scale * 127), -127, 127).astype(np.int8)
bright = np.clip(np.log10(np.maximum(loc, 0.05) / 0.05) / 4 * 255, 0, 255).astype(np.uint8)
order = (np.arange(N**3) * 546869) % N**3
assert len(np.unique(order)) == N**3
out = np.concatenate([enc(snaps['mid'][1])[order].view(np.uint8), enc(snaps['end'][1])[order].view(np.uint8), bright[order, None]], axis=1)
open(sys.argv[1], 'wb').write(base64.b64encode(out.tobytes()))
print(json.dumps({'n': N, 'box': L, 'scale': scale, 'aMid': snaps['mid'][0], 'aEnd': a, 'stride': 7, 'step': 546869}))
