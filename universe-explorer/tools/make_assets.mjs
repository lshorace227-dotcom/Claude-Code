// Builds assets/stars.json from three npm packages: real J2000 positions, magnitudes, colours and distances, plus constellation figures.
// Distances: the measured parallax where its error is under 25%, otherwise a spectroscopic estimate from the star's type and luminosity class.
//   node make_assets.mjs <dir holding the unpacked packages> ../assets
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [, , src, out] = process.argv;
const load = p => JSON.parse(fs.readFileSync(path.join(src, p)));
const mod = p => import(pathToFileURL(path.resolve(src, p)));
const H = '_johnmorrisdotca_hoshi-stars/package/dist/';
const { catalogueStars } = await mod(H + 'catalogue.js');
const { nearbyLayer } = await mod(H + 'catalogue-nearby.js');

const TYPES = 'OBAFGKM';
const MV = { // absolute magnitude at subtype 0 of O B A F G K M, by luminosity class
  V: [-5.5, -4, 0.6, 2.7, 4.4, 5.9, 8.8], III: [-6, -4.6, -0.2, 1.2, 0.9, 0.7, -0.4], I: [-6.6, -6.5, -6, -5.6, -5.4, -5.2, -5.2],
};
function spectroscopic(type, mag) {
  const m = /([OBAFGKM])(\d(?:\.\d)?)?/.exec(type || ''); if (!m) return 120;
  const i = TYPES.indexOf(m[1]), t = (+(m[2] ?? 5)) / 10;
  const c = /Ia|Ib|II(?!I)|I(?![IV])/.test(type) ? 'I' : /III/.test(type) ? 'III' : 'V';
  const row = MV[c], M = row[i] + (row[Math.min(6, i + 1)] - row[i]) * t;
  return 10 ** ((mag - M + 5) / 5) * 3.2616;
}
// Published Hipparcos-era distances (light-years) for bright stars too far for the catalogue's ground-based parallaxes.
const KNOWN = { Rigel: 860, Bellatrix: 250, Saiph: 650, Mintaka: 1200, Alnitak: 1260, Alnilam: 1980, Deneb: 2600, Polaris: 433, Antares: 550, Canopus: 310, Hadar: 390, Acrux: 320,
  Achernar: 139, Shaula: 570, Spica: 250, Adhara: 430, Dubhe: 123, Merak: 80, Phecda: 83, Megrez: 81, Alioth: 83, Mizar: 83, Alkaid: 104, Mimosa: 280, Gacrux: 89 };
const norm = s => ({ ra: s.rightAscension, dec: s.declination, mag: s.magnitude, name: s.name, des: s.designation, con: s.star?.constellation,
  bv: s.star?.colourIndex, d: s.distance && s.distance.lightYearsError / s.distance.lightYears < 0.25 && s.distance.lightYears < 3000 ? s.distance.lightYears : null, type: s.star?.spectralType, layer: s.layer });
const bright = [...catalogueStars()].map(norm), near = [...(nearbyLayer.stars?.() ?? catalogueStars({ layers: ['nearby'] }))].map(norm);
const hyg = load('astraeus/package/src/assets/stars/hyg-v42-naked-eye.json').stars;

const sep = (a, b) => { const r = Math.PI / 180, x = (a.ra - b.ra) * Math.cos(a.dec * r); return Math.hypot(x > 180 ? x - 360 : x, a.dec - b.dec); };
const cells = new Map(), key = (ra, dec) => Math.floor(ra) + ',' + Math.floor(dec);
for (const s of bright) for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) { const k = key(s.ra + i, s.dec + j); cells.has(k) ? cells.get(k).push(s) : cells.set(k, [s]); }
const stars = hyg.map(([ra, dec, mag, bv]) => {
  const p = { ra, dec, mag, bv: bv ?? 0.6 };
  const m = (cells.get(key(ra, dec)) || []).filter(s => sep(s, p) < 0.03 && Math.abs(s.mag - mag) < 0.9).sort((a, b) => sep(a, p) - sep(b, p))[0];
  if (m && !m.used) { m.used = true; Object.assign(p, { d: KNOWN[m.name] ?? m.d ?? spectroscopic(m.type, mag), name: m.name, con: m.con }); }
  else p.d = spectroscopic(bv < 0 ? 'B7V' : bv < .3 ? 'A5V' : bv < .8 ? 'F6V' : 'K0III', mag);
  return p;
});
const matched = stars.filter(s => s.con).length;
for (const s of near) if (s.d && s.d < 60 && s.mag > 6.5) stars.push({ ...s, bv: s.bv ?? ({ O: -.3, B: -.1, A: .1, F: .4, G: .7, K: 1.1, M: 1.55 }[(s.type || 'M')[0]] ?? 1.5) });
stars.sort((a, b) => a.mag - b.mag);

const names = {};
stars.forEach((s, i) => { if (s.name && (s.mag < 2.6 || s.d < 12.5)) names[i] = s.name; });
// snap each constellation vertex to the brightest catalogue star beside it, so that the figures live in 3D
const lines = [], miss = [];
for (const f of load('d3-celestial/package/data/constellations.lines.json').features) for (const line of f.geometry.coordinates) {
  let prev = -1;
  for (const [ra, dec] of line) {
    const p = { ra: (ra + 360) % 360, dec }; let best = -1, score = 1e9;
    stars.forEach((s, i) => { if (Math.abs(s.dec - dec) < .4 && s.mag < 6.5) { const d = sep(s, p); if (d < .3 && d * 6 + s.mag * .2 < score) { score = d * 6 + s.mag * .2; best = i; } } });
    if (best < 0) miss.push(f.id); else if (prev >= 0) lines.push([prev, best, f.id]);
    prev = best;
  }
}
const cons = [...new Set(lines.map(l => l[2]))];
const cnames = Object.fromEntries(load('d3-celestial/package/data/constellations.json').features.map(f => [f.id, f.properties.name]));
const r = (x, n) => +x.toFixed(n);
fs.writeFileSync(path.join(out, 'stars.json'), JSON.stringify({
  columns: ['ra deg', 'dec deg', 'V mag', 'B-V', 'distance ly'],
  stars: stars.flatMap(s => [r(s.ra, 3), r(s.dec, 3), r(s.mag, 2), r(s.bv, 2), r(s.d, s.d < 100 ? 2 : 0)]),
  names, constellations: cons.map(c => cnames[c] || c), lines: lines.flatMap(([a, b, c]) => [a, b, cons.indexOf(c)]),
}));
console.log({ stars: stars.length, matched, names: Object.keys(names).length, lines: lines.length, miss: miss.length });
for (const n of ['Sirius', 'Betelgeuse', 'Rigel', 'Alnilam', 'Mintaka', 'Alnitak', 'Bellatrix', 'Saiph', 'Polaris', 'Vega', 'Deneb', 'Antares', 'Proxima Centauri', "Barnard's Star"]) { const s = stars.find(s => s.name === n); console.log(n, s && [s.mag, s.bv, Math.round(s.d * 10) / 10].join(' ')); }
