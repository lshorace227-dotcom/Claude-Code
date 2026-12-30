import * as THREE from 'three';
import { Post } from './post.js';
import { raDec, V } from './stage.js';
import { EarthMoon, Sun, Planet, SolarSystem } from './solar.js';
import { Stars, Nebula, BlackHole, Galaxy, Web, OldestLight, ageOf } from './deep.js';
import { STOPS, PLANETS, SIZES } from './stops.js';

const $ = id => document.getElementById(id), canvas = $('view');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const LY = 9.4607e12, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), ease = x => x * x * (3 - 2 * x);
const find = id => STOPS.find(s => s.id === id) || PLANETS.find(p => p.id === id);
const outer = s => STOPS.indexOf(s.planet ? find('planets') : s) + (s.planet ? -.5 : 0);

// ---- renderer

let renderer = null;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' }); } catch { document.body.classList.add('flat'); }
if (renderer) { renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.autoClear = false; renderer.setClearColor(0, 0); }
const post = renderer && new Post(renderer);
const small = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;
const clock = { ms: Date.now(), rate: 1, get date() { return new Date(this.ms); } };
const ctx = { renderer, small, clock, px: { value: 1 }, res: { value: new THREE.Vector2(1, 1) }, get still() { return calm.matches; }, stars: null, milky: null };

// ---- files

const files = new Map(); let loading = null;
function fetchFile(name) {
  if (!files.has(name)) files.set(name, (async () => {
    const r = await fetch('assets/' + name); if (!r.ok) throw new Error(`${name}: ${r.status}`);
    if (!r.body) return r.blob();
    const parts = [], rd = r.body.getReader(), mine = loading;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); if (mine) { mine.got += value.length; } }
    return new Blob(parts);
  })().catch(e => { files.delete(name); throw e; }));
  return files.get(name);
}
async function texture(spec) {
  const linear = spec.endsWith('!'), name = spec.replace('!', '') + '.jpg', blob = await fetchFile(name), max = small ? 2048 : 4096;
  let bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  if (bmp.width > max) { const b = bmp; bmp = await createImageBitmap(b, { resizeWidth: max, resizeHeight: max / 2, resizeQuality: 'medium' }); b.close(); }
  const t = new THREE.Texture(bmp); t.flipY = false; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  if (linear) t.format = THREE.RedFormat; else t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true; return t;
}
const get = { textures: (...n) => Promise.all(n.map(texture)), bytes: async n => { const s = atob(await (await fetchFile(n)).text()), b = new Uint8Array(s.length); for (let i = 0; i < b.length; i++) b[i] = s.charCodeAt(i); return b; } };
const NEEDS = { earth: ['earth-day.jpg', 'earth-lights.jpg', 'earth-clouds.jpg', 'earth-relief.jpg', 'earth-water.jpg', 'moon.jpg'], sun: ['sun.jpg'], web: ['web.txt'], cmb: ['cmb.jpg'], Jupiter: ['jupiter.jpg', 'io.jpg', 'europa.jpg', 'ganymede.jpg', 'callisto.jpg'], Venus: ['earth-relief.jpg'] };
const needs = key => NEEDS[key] || (/^[A-Z]/.test(key) ? [key.toLowerCase() + '.jpg'] : []);

async function common() {
  if (ctx.stars) return;
  const [json, milky] = await Promise.all([fetchFile('stars.json').then(b => b.text()).then(JSON.parse), texture('milky-way')]);
  const n = json.stars.length / 5 + 1, positions = new Float32Array(n * 3), data = new Float32Array(n * 4);
  for (let i = 0; i < n - 1; i++) { const [ra, dec, mag, bv, d] = json.stars.slice(i * 5, i * 5 + 5); raDec(ra, dec).toArray(positions, i * 3); data.set([d, mag, bv, 0], i * 4); }
  positions.set([0, 1, 0], (n - 1) * 3); data.set([1e-4, 4.83 + 5 * Math.log10(1e-4 / 32.616), .65, 0], (n - 1) * 4); // the Sun, where we stand
  ctx.milky = milky; ctx.stars = { positions, data, raw: json };
}

// ---- scenes

const MAKE = { earth: () => new EarthMoon(ctx), sun: () => new Sun(ctx), system: () => new SolarSystem(ctx), stars: () => new Stars(ctx), nebula: () => new Nebula(ctx), hole: () => new BlackHole(ctx), milky: () => new Galaxy(ctx, false), andromeda: () => new Galaxy(ctx, true), web: () => new Web(ctx), cmb: () => new OldestLight(ctx) };
const cam = new THREE.PerspectiveCamera(40, 1, .01, 1000);
const now = { yaw: 0, pitch: 0, ld: 1, focus: V(0, 0, 0), fov: 40, cx: .5, cy: .5 }, goal = { yaw: 0, pitch: 0, ld: 1, focus: V(0, 0, 0), min: .1, max: 10 };
let stage = null, stop = null, fade = 0, warp = 0, push = 0, busy = false, queued = null, far = 25000, over = 0, bare = false, alt = false, showLabels = true, idle = 0, quality = 1;

function place(view, jump) {
  goal.yaw = view.yaw; goal.pitch = view.pitch; goal.focus = view.focus; goal.min = view.min; goal.max = view.max; goal.fov = view.fov; goal.ld = Math.log(view.dist * fitZoom());
  if (jump) { Object.assign(now, { yaw: goal.yaw, pitch: goal.pitch, ld: goal.ld, fov: view.fov }); now.focus.copy(goal.focus); }
  else { now.yaw = goal.yaw + ((now.yaw - goal.yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; }
}
const fitZoom = () => innerWidth < innerHeight * .8 ? (stage instanceof Stars || stage instanceof Web ? 1 : 1.45) : 1;
const wait = (s, step) => new Promise(done => { const t0 = performance.now(); (function f() { const k = Math.min(1, (performance.now() - t0) / 1000 / s); step(k); k < 1 ? requestAnimationFrame(f) : done(); })(); });

async function travel(id) {
  const to = find(id) || STOPS[0]; if (stop === to && !busy) return;
  if (busy) { queued = to.id; say(to); return; }
  busy = true; const from = stop, dir = from && outer(to) < outer(from) ? -1 : 1, d0 = Math.log(Math.max(far, 1)); stop = to; alt = false; over = 0; say(to);
  if (location.hash.slice(1) !== to.id && (from || location.hash)) history.replaceState(null, '', '#' + to.id);
  if (!renderer) { busy = false; return; }
  try {
    const same = stage && stage.key === to.stage;
    if (same) { place(stage.view(to.id)); const f0 = now.focus.clone(), l0 = now.ld; flying = { f0, l0, t: 0 }; await wait(calm.matches ? .01 : 2.4, k => { flying.t = ease(k); far = Math.exp(d0 + (Math.log(measure()) - d0) * ease(k)); }); flying = null; }
    else {
      const out = stage ? wait(calm.matches ? .25 : .85, k => { fade = 1 - ease(k); if (!calm.matches) { push = dir * 2.6 * k ** 2.4; warp = .32 * k * k; } }) : Promise.resolve();
      loading = { got: 0, name: to.name, total: [...needs(to.stage), ...(ctx.stars ? [] : ['stars.json', 'milky-way.jpg'])].filter(f => !files.has(f)).reduce((s, f) => s + (SIZES[f] || 0), 0), t: performance.now() };
      const ready = common().then(() => { const s = stage?.key === to.stage ? stage : /^[A-Z]/.test(to.stage) ? new Planet(ctx, to.stage) : MAKE[to.stage](); s.key = to.stage; return s.load(get).then(() => s); });
      ready.catch(() => {}); await out; const old = stage; stage = null; hideLabels();
      stage = await ready; old?.dispose(); loading = null; quality = 1; size(); place(stage.view(to.id), true); stage.update(0, clock.date, cam); aim(0);
      if (renderer.compileAsync) await Promise.race([renderer.compileAsync(stage.scene, cam), new Promise(r => setTimeout(r, 6000))]);
      buildLabels(); arrive(to);
      const l1 = Math.log(measure()); await wait(calm.matches ? .25 : 1.5, k => { const e = 1 - (1 - k) ** 3; fade = Math.min(1, e * 1.1); if (!calm.matches) { push = -dir * 1.7 * (1 - e); warp = .2 * (1 - e) ** 2; } far = Math.exp(d0 + (l1 - d0) * ease(Math.min(1, k * 1.15))); });
    }
  } catch (e) { console.error(e); loading = null; $('load').classList.remove('off'); $('load').querySelector('span').textContent = `Could not load ${to.name}. Check your connection, then choose a stop again.`; if (stop === to) stop = null; failed = true; }
  fade = stage ? 1 : 0; warp = push = 0; busy = false;
  if (queued) { const q = queued; queued = null; if (find(q) !== stop) return travel(q); }
  const next = STOPS[STOPS.indexOf(stop) + 1]; if (next) setTimeout(() => { if (!busy) needs(next.stage).forEach(f => fetchFile(f).catch(() => {})); }, 1500);
}
let flying = null, failed = false;

const measure = () => { const m = stage?.measure?.(stop?.id, Math.exp(now.ld)); return m ?? stop?.dist ?? 1; };
function format(km) {
  const n = (x, d = 3) => +x.toPrecision(d) >= 1000 ? Math.round(+x.toPrecision(d)).toLocaleString('en') : String(+x.toPrecision(d));
  if (km < 1e6) return Math.round(km < 20 ? km : km).toLocaleString('en') + ' km';
  if (km < 1e9) return n(km / 1e6, 4) + ' million km'; if (km < .1 * LY) return n(km / 1e9) + ' billion km';
  const ly = km / LY; return ly < 1e6 ? n(ly) + ' light-years' : ly < 1e9 ? n(ly / 1e6) + ' million light-years' : n(ly / 1e9) + ' billion light-years';
}

// ---- words

$('track').innerHTML = STOPS.map(s => `<button id="go-${s.id}">${s.name.replace(/^The /, '').replace(/^./, c => c.toUpperCase())}</button>`).join('');
$('worlds').innerHTML = PLANETS.map(p => `<button id="go-${p.id}">${p.name}</button>`).join('');
for (const s of [...STOPS, ...PLANETS]) $('go-' + s.id).onclick = () => travel(s.id);

function say(s) {
  $('name').textContent = s.name; $('text').textContent = s.text; $('made').textContent = s.made;
  $('facts').innerHTML = s.facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('');
  const main = s.planet ? find('planets') : s, i = STOPS.indexOf(main);
  document.querySelectorAll('#track button, #worlds button').forEach(b => b.removeAttribute('aria-current'));
  $('go-' + main.id).setAttribute('aria-current', 'true'); if (s.planet) $('go-' + s.id).setAttribute('aria-current', 'true');
  const b = $('go-' + main.id), t = $('track'); t.scrollLeft = b.offsetLeft - t.offsetLeft - (t.clientWidth - b.offsetWidth) / 2;
  document.body.classList.toggle('sys', main.id === 'planets'); if (s.planet) { const c = $('go-' + s.id), p = $('worlds'); p.scrollLeft = c.offsetLeft - (p.clientWidth - c.offsetWidth) / 2; }
  $('prev').disabled = i === 0 && !s.planet; $('next').disabled = i === STOPS.length - 1; $('info').scrollTop = 0; $('acts').replaceChildren(); $('hint').classList.toggle('off', s.id !== 'earth');
  document.title = s.id === 'earth' ? 'Exploring the universe' : `${s.name} – Exploring the universe`;
}
const near = d => { if (!stop) return; if (stop.planet) { const i = PLANETS.indexOf(stop) + d; return travel(d > 0 && i >= PLANETS.length ? 'stars' : d < 0 && i < 0 ? 'planets' : PLANETS[i].id); } const s = STOPS[STOPS.indexOf(stop) + d]; if (s) travel(s.id); };
$('prev').onclick = () => near(-1); $('next').onclick = () => near(1);

const RATES = { earth: [['Live', 1], ['1 hour/s', 3600], ['6 hours/s', 21600]], moon: [['Live', 1], ['6 hours/s', 21600], ['1 day/s', 86400]], planets: [['Live', 1], ['1 week/s', 604800], ['1 month/s', 2629800], ['1 year/s', 31557600]], planet: [['Live', 1], ['20 min/s', 1200], ['2 hours/s', 7200]] };
let whenEl = null, ageEl = null, ageRun = false;
function arrive(s) { // the controls that belong to this stop
  const acts = $('acts'); acts.replaceChildren(); whenEl = ageEl = null; ageRun = false;
  const rates = RATES[s.planet ? 'planet' : s.id];
  if (rates) {
    if (clock.rate !== 1) { clock.rate = 1; clock.ms = Date.now(); }
    const g = document.createElement('div'); g.className = 'group'; g.setAttribute('role', 'group'); g.setAttribute('aria-label', 'Speed of time');
    g.innerHTML = rates.map(([t], i) => `<button id="rate-${i}" aria-pressed="${!i}">${t}</button>`).join('');
    rates.forEach(([, r], i) => g.children[i].onclick = () => { clock.rate = r; if (!i) clock.ms = Date.now(); [...g.children].forEach((b, j) => b.setAttribute('aria-pressed', i === j)); });
    whenEl = document.createElement('div'); whenEl.id = 'when'; acts.append(g, whenEl);
  }
  if (s.alt) { const b = document.createElement('button'); b.className = 'chip'; b.id = 'altBtn'; b.textContent = s.alt[0]; b.onclick = () => { alt = !alt; b.textContent = s.alt[+alt]; const l0 = now.ld, f0 = now.focus.clone(); place(stage.view(s.id, alt)); flying = { f0, l0, t: 0 }; wait(calm.matches ? .01 : 4, k => { if (flying) flying.t = ease(k); }).then(() => flying = null); }; acts.append(b); }
  if (s.stage === 'web') {
    acts.innerHTML = `<div id="ageBox"><label for="age">Age of the universe: <output id="ageOut"></output></label><input type="range" id="age" min="0.2" max="13.8" step="0.05" value="13.8"></div>`;
    ageEl = $('age'); ageEl.oninput = () => { ageRun = false; setAge(+ageEl.value); }; ageRun = !calm.matches; setAge(ageRun ? .2 : 13.8);
  }
}
function setAge(a) { stage.setAge(a); ageEl.value = a; $('ageOut').textContent = a.toFixed(1) + ' billion years'; }

// ---- labels

let tags = [];
const hideLabels = () => { tags = []; $('labels').replaceChildren(); };
function buildLabels() {
  hideLabels();
  tags = stage.labels.map(l => { const el = document.createElement(l.go ? 'button' : 'span'); el.className = `label ${l.cls || ''}`; el.textContent = l.text; if (l.go) { el.onclick = () => travel(l.go); el.tabIndex = -1; } $('labels').append(el); return { ...l, el, w: 0, on: false }; });
  tags.forEach(t => t.w = t.el.offsetWidth); tags.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
}
const p = V(0, 0, 0), q = V(0, 0, 0);
function moveLabels() {
  const taken = [], d = Math.exp(now.ld), W = innerWidth, H = innerHeight, info = !bare ? $('info').getBoundingClientRect() : null;
  for (const t of tags) {
    let on = showLabels && fade > .7 && t.not !== stop?.id && (!t.when || t.when(d, cam.position)), x = 0, y = 0;
    if (on) {
      p.copy(t.at); if (t.local || stage.root.quaternion.w < .99999 && t.local !== false && !(stage instanceof SolarSystem && t.go === 'sun')) p.applyQuaternion(stage.root.quaternion);
      const world = q.copy(p), dist = world.distanceTo(cam.position);
      for (const b of stage.blockers) { const o = b.at.clone().applyQuaternion(stage.root.quaternion).sub(cam.position), r = world.clone().sub(cam.position).normalize(), k = o.dot(r); if (k > 0 && k < dist - b.r * 1.5 && o.lengthSq() - k * k < b.r * b.r) on = false; }
      if (t.off) p.addScaledVector(V(0, 1, 0).applyQuaternion(cam.quaternion), t.off);
      p.project(cam); x = (p.x * .5 + .5) * W; y = (.5 - p.y * .5) * H; on = on && p.z < 1 && x > -20 && x < W - 30 && y > 60 && y < H - 100;
    }
    if (on) {
      x = t.pin ? x + 6 : x - t.w / 2; y = t.pin ? y - 10 : y - 24; const box = [x, y, x + t.w, y + 20];
      if (taken.some(b => box[0] < b[2] + 6 && box[2] > b[0] - 6 && box[1] < b[3] + 2 && box[3] > b[1] - 2) || info && x < info.right && y + 20 > info.top && y < info.bottom) on = false; else { taken.push(box); t.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; }
    }
    if (on !== t.on) { t.on = on; t.el.style.opacity = on ? 1 : 0; t.el.style.pointerEvents = on && t.go ? 'auto' : 'none'; }
  }
}

// ---- input

const fingers = new Map(); let pinch = 0;
canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; $('hint').classList.add('off'); });
canvas.addEventListener('pointermove', e => {
  const f = fingers.get(e.pointerId); if (!f) return; const dx = e.clientX - f[0], dy = e.clientY - f[1]; f[0] = e.clientX; f[1] = e.clientY; idle = 0;
  if (fingers.size === 1) { const k = stage instanceof Stars && !alt && Math.exp(now.ld) < 3 ? -.0016 : .0052 * clamp((Math.exp(now.ld) - (stage instanceof EarthMoon ? .9 : 0)) / 3 + .15, .25, 1); goal.yaw -= dx * k; goal.pitch = clamp(goal.pitch + dy * k, -1.5, 1.5); }
  else { const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) zoom(Math.log(pinch / d) * 1.3, true); pinch = d; }
});
for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { fingers.delete(e.pointerId); pinch = 0; });
function zoom(d, touch) {
  if (busy || !stage) return; idle = 0; const want = goal.ld + d, hi = Math.log(goal.max), lo = Math.log(goal.min); goal.ld = clamp(want, lo, hi);
  const spill = want - goal.ld; over = Math.sign(spill) === Math.sign(over) || !over ? over + spill : spill; // past the limit, keep going to travel on
  if (!touch && Math.abs(over) > 1.1) { const s = Math.sign(over); over = 0; if (stop.planet) { if (s > 0) travel('planets'); } else near(s); }
}
canvas.addEventListener('wheel', e => { e.preventDefault(); $('hint').classList.add('off'); zoom(clamp(e.deltaY * (e.deltaMode ? 24 : 1), -140, 140) * .0016); }, { passive: false });
addEventListener('keydown', e => {
  if (e.target.matches('input') || $('credits').open || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = { ArrowRight: () => near(1), ArrowLeft: () => near(-1), ArrowUp: () => zoom(-.2), ArrowDown: () => zoom(.2), l: () => $('labelsBtn').click(), t: () => $('textBtn').click() }[e.key]; if (k && !($('info').contains(e.target) && e.key.startsWith('ArrowU'))) { e.preventDefault(); k(); }
});
const toggle = (b, f) => b.onclick = () => { const v = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', v); f(v); };
toggle($('labelsBtn'), v => showLabels = v); toggle($('textBtn'), v => document.body.classList.toggle('bare', bare = !v));
if (!document.fullscreenEnabled) $('fullBtn').remove(); else $('fullBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
$('creditsBtn').onclick = () => $('credits').showModal(); $('closeCredits').onclick = () => $('credits').close();
addEventListener('hashchange', () => { const s = find(location.hash.slice(1)); if (s) travel(s.id); });

// ---- frame

function size() {
  if (!renderer) return; const W = innerWidth, H = innerHeight, dpr = Math.min(devicePixelRatio || 1, 2), cap = Math.sqrt((stage?.pixels ?? 2e6) * (small ? .62 : 1) / (W * H * dpr * dpr)), k = dpr * Math.min(1, cap) * quality;
  const w = Math.round(W * k), h = Math.round(H * k); renderer.setPixelRatio(1); if (canvas.width !== w || canvas.height !== h) renderer.setSize(w, h, false);
  post.resize(w, h, stage ? (small ? Math.min(2, stage.samples) : stage.samples) : 0); ctx.px.value = Math.max(.7, k); ctx.res.value.set(w, h); cam.aspect = W / H;
}
addEventListener('resize', size);

const dirV = V(0, 0, 0), eyeWas = V(0, 0, 0), lookWas = V(0, 0, 0); let tick = 0;
drift.cx = drift.cy = 0;
const halton = (i, b) => { let f = 1, x = 0; while (i) { f /= b; x += f * (i % b); i = i / b | 0; } return x; };
function drift() { // pixels moved since the last frame
  const d = Math.exp(now.ld), px = innerHeight * ctx.px.value / (2 * Math.tan(now.fov * Math.PI / 360)), m = (eyeWas.distanceTo(cam.position) / d + lookWas.distanceTo(dirV)) * px * .5 + Math.abs(now.cx - drift.cx) * ctx.res.value.x + Math.abs(now.cy - drift.cy) * ctx.res.value.y; eyeWas.copy(cam.position); lookWas.copy(dirV); drift.cx = now.cx; drift.cy = now.cy; return m; }
function aim(dt) {
  const s = 1 - Math.exp(-dt * 7), wide = innerWidth > 820; now.yaw += (goal.yaw - now.yaw) * s; now.pitch += (goal.pitch - now.pitch) * s; now.fov += (goal.fov - now.fov) * s;
  if (flying) { const t = flying.t; now.focus.lerpVectors(flying.f0, goal.focus, t); now.ld = flying.l0 + (goal.ld - flying.l0) * t + Math.sin(t * Math.PI) * clamp(Math.log(flying.f0.distanceTo(goal.focus) / Math.exp(goal.ld) + 1) * .16, 0, 1); }
  else { now.focus.copy(goal.focus); now.ld += (goal.ld - now.ld) * s; }
  const tx = bare ? .5 : wide ? .5 + .13 * clamp((innerWidth - 820) / 300 + .6, 0, 1) : .5, ty = bare ? .48 : wide ? .46 : .31, c = dt ? 1 - Math.exp(-dt * 4) : 1; now.cx += (tx - now.cx) * c; now.cy += (ty - now.cy) * c;
  const d = Math.exp(now.ld + push), cp = Math.cos(now.pitch); dirV.set(Math.sin(now.yaw) * cp, Math.sin(now.pitch), Math.cos(now.yaw) * cp);
  cam.position.copy(now.focus).addScaledVector(dirV, d); cam.up.set(0, 1, 0); cam.lookAt(now.focus); cam.fov = now.fov;
  const sky = stage instanceof Stars; cam.near = sky ? .001 : Math.max(d * .002, .0005); cam.far = sky ? 1e5 : Math.max(d * 30, 1000);
  const j = ++tick % 16 + 1, jx = (halton(j, 2) - .5) / ctx.px.value, jy = (halton(j, 3) - .5) / ctx.px.value; // sub-pixel jitter, averaged away in post.js
  cam.setViewOffset(innerWidth, innerHeight, (.5 - now.cx) * innerWidth + jx, (.5 - now.cy) * innerHeight + jy, innerWidth, innerHeight); cam.updateMatrixWorld();
}

let last = performance.now(), slow = 0, count = 0, shownFar = '', shownWhen = '';
function frame(t) {
  const raw = (t - last) / 1000, dt = clamp(raw, 0, .1); last = t; idle += dt;
  if (stage && renderer) {
    clock.ms += dt * 1000 * clock.rate;
    if (!calm.matches && !fingers.size && !flying && idle > 1.2 && !busy) goal.yaw += dt * (stage instanceof Nebula ? Math.sin(t / 9000) * .012 : stage instanceof Stars ? (alt ? .02 : .004) : stage instanceof EarthMoon || stage instanceof Planet ? .008 : .014) * Math.min(1, idle - 1.2);
    if (ageRun && ageEl && !busy) { setAge(Math.min(13.8, stage.age + dt * 1.5)); if (stage.age >= 13.8) ageRun = false; }
    aim(dt); stage.update(dt, clock.date, cam);
    post.render(stage.scene, cam, { exposure: stage.exposure * fade, bloom: stage.bloom, warp, time: t / 1000, centre: { x: now.cx, y: 1 - now.cy } }, drift() + (busy || ageRun || clock.rate > 1 && whenEl ? 9 : 0));
    moveLabels();
    if (!busy) { if (raw > .026) slow++; else slow = Math.max(0, slow - .6); if (++count > 40 && slow > 28 && quality > .5) { quality *= .84; slow = count = 0; size(); } }
    if (!busy) far = measure(); const f = (stop?.round || '') + format(far) + ' ' + (stop?.from && !busy ? stop.from : 'from Earth'); if (f !== shownFar) $('far').textContent = shownFar = f;
    if (whenEl) { const w = clock.date.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'; if (w !== shownWhen || !whenEl.textContent) whenEl.textContent = shownWhen = w; }
  } else if (renderer) { renderer.setRenderTarget(null); renderer.clear(); }
  const L = $('load'); if (loading) { failed = false; const show = t - loading.t > 500; L.classList.toggle('off', !show); if (show) { L.style.setProperty('--p', (loading.total ? Math.min(100, loading.got / loading.total * 100) : 100) + '%'); L.lastElementChild.textContent = loading.total && loading.got < loading.total ? `Loading ${loading.name}: ${(loading.got / 1e6).toFixed(1)} of ${(loading.total / 1e6).toFixed(1)} MB` : `Building ${loading.name}`; } } else if (!failed) L.classList.add('off');
  requestAnimationFrame(frame);
}

if (renderer) { size(); requestAnimationFrame(frame); } else { $('load').firstElementChild.remove(); $('load').lastElementChild.textContent = 'This browser cannot show 3D graphics (WebGL 2), so only the text is here.'; $('far').remove(); }
travel(find(location.hash.slice(1))?.id || 'earth');
globalThis.universe = { travel, goal, now, cam, clock, get stage() { return stage; }, get busy() { return busy; }, renderer };
