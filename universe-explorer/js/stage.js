// Things every scene shares: the base class, real positions from astronomy-engine, the star sky and screen-width lines.
import * as THREE from 'three';
import { screenMesh, NOISE, BLACKBODY } from './glsl.js';

export const A = globalThis.Astronomy;
export const RAD = Math.PI / 180, AU_KM = 149597870.7;
export const V = (x, y, z) => new THREE.Vector3(x, y, z);

// J2000 equatorial coordinates -> scene axes (y is celestial north).
export const eq = v => V(v.x, v.z, -v.y);
export const raDec = (ra, dec, r = 1) => V(Math.cos(dec * RAD) * Math.cos(ra * RAD), Math.sin(dec * RAD), -Math.cos(dec * RAD) * Math.sin(ra * RAD)).multiplyScalar(r);
// Turns the ecliptic level, for scenes where the plane of the planets should be the horizon.
export const ECLIPTIC = new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), 23.4392911 * RAD);

// A body's true attitude at a moment: its pole along y and its prime meridian along x.
export function attitude(body, date) {
  const a = A.RotationAxis(body, date), n = raDec(a.ra * 15, a.dec), q = raDec(a.ra * 15 + 90, 0);
  const p = q.clone().applyAxisAngle(n, a.spin * RAD);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(p, n, p.clone().cross(n)));
}

export class Stage {
  constructor(ctx) {
    this.ctx = ctx; this.scene = new THREE.Scene(); this.root = new THREE.Group(); this.scene.add(this.root);
    this.labels = []; this.owned = []; this.blockers = [];
    this.exposure = 1; this.bloom = .05; this.samples = 4; this.pixels = 2.6e6;
  }
  async load() {}
  update() {}
  own(...x) { this.owned.push(...x); return x[0]; }
  label(text, at, opt = {}) { this.labels.push({ text, at, ...opt }); }
  dispose() {
    this.scene.traverse(o => { o.geometry?.dispose(); if (o.material) o.material.dispose(); });
    this.owned.forEach(o => o.dispose());
  }
}

export const planetMesh = (material, seg = 160) => new THREE.Mesh(new THREE.SphereGeometry(1, seg, seg / 2), material);

const GAL = new THREE.Matrix3().set( // J2000 equatorial -> galactic
  -0.0548755604, -0.8734370902, -0.4838350155, 0.4941094279, -0.4448296300, 0.7469822445, -0.8676661490, -0.1980763734, 0.4559837762)
  .multiply(new THREE.Matrix3().set(1, 0, 0, 0, 0, -1, 0, 1, 0));
export const GALACTIC = GAL;
export const MILKY_WAY = /* glsl */`
uniform sampler2D uMilky; uniform mat3 uGal;
vec3 milkyWay(vec3 d){ vec3 g=uGal*d; vec2 uv=vec2(.5-atan(g.y,g.x)/6.2831853,.5-asin(clamp(g.z,-1.,1.))/3.14159265);
  vec2 dx=dFdx(uv),dy=dFdy(uv); dx.x-=floor(dx.x+.5); dy.x-=floor(dy.x+.5); vec3 c=textureGrad(uMilky,uv,dx,dy).rgb; return max(c-.0012,0.); }`;

export const STAR_VERT = /* glsl */`
attribute vec4 star; // distance ly, V magnitude, B-V, -
uniform float gain, px; varying vec3 vC; varying float vCore;
${BLACKBODY}
float bvTemp(float bv){ return 4600.*(1./(.92*bv+1.7)+1./(.92*bv+.62)); }
void drawStar(float mag){
  float f=pow(2.512,-mag)*gain; // brightness relative to a magnitude 0 star
  float size=clamp(1.7+1.5*pow(f,.3),1.7,13.)*px;
  vCore=1.; vC=blackbody(bvTemp(star.z)); vC=mix(vec3(dot(vC,vec3(.33))),vC,1.25);
  vC=max(vC,0.)*min(60.,f*18.*px*px/(size*size)*7.+f*.8); gl_PointSize=size*1.8;
}`;
export const STAR_FRAG = /* glsl */`varying vec3 vC; varying float vCore;
void main(){ vec2 p=gl_PointCoord*2.-1.; float r=dot(p,p); if(r>1.) discard; gl_FragColor=vec4(vC*(exp(-r*7.)+.02*(1.-r)),1.); }`;

export function starPoints(ctx, vertex, extra = {}) {
  const s = ctx.stars, geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(s.positions, 3)); geo.setAttribute('star', new THREE.BufferAttribute(s.data, 4));
  const m = new THREE.Points(geo, new THREE.ShaderMaterial({ vertexShader: STAR_VERT + vertex, fragmentShader: STAR_FRAG, uniforms: { gain: { value: 1 }, px: ctx.px, ...extra },
    blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  m.frustumCulled = false; return m;
}

// The real sky, infinitely far away: Gaia's Milky Way plus every naked-eye star.
export function sky(ctx, { milky = .5, stars = 1 } = {}) {
  const g = new THREE.Group();
  const back = screenMesh(`varying vec3 vRay; uniform float k; uniform mat3 uTurn; ${MILKY_WAY} void main(){ gl_FragColor=vec4(milkyWay(uTurn*normalize(vRay))*k,1.); }`,
    { uMilky: { value: ctx.milky }, uGal: { value: GAL }, k: { value: milky }, uTurn: { value: new THREE.Matrix3() } });
  back.renderOrder = -10;
  const before = back.onBeforeRender;
  back.onBeforeRender = (r, s, c) => { back.material.uniforms.uTurn.value.setFromMatrix4(g.matrixWorld).transpose(); before(r, s, c); };
  const pts = starPoints(ctx, `void main(){ vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*(mat3(modelMatrix)*normalize(position)),1.); gl_Position=vec4(p.xy,p.w*.99999,p.w); drawStar(star.y); if(star.y>6.6) gl_Position.z=2.*gl_Position.w; }`);
  pts.material.uniforms.gain.value = stars; pts.renderOrder = -9;
  g.add(back, pts); return g;
}

// Lines with a constant width on screen. points: array of Vector3 pairs [a, b, a, b, ...], fade: matching alphas.
export function lines(ctx, points, fades, color, width = 1.4) {
  const n = points.length / 2, pos = new Float32Array(n * 12), other = new Float32Array(n * 12), side = new Float32Array(n * 12), idx = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) {
    const a = points[2 * i], b = points[2 * i + 1];
    for (let j = 0; j < 4; j++) { const [p, o] = j < 2 ? [a, b] : [b, a]; p.toArray(pos, i * 12 + j * 3); o.toArray(other, i * 12 + j * 3); side.set([(j & 1 ? 1 : -1) * (j < 2 ? 1 : -1), fades[2 * i + (j < 2 ? 0 : 1)], j & 1 ? 1 : -1], i * 12 + j * 3); }
    idx.set([0, 1, 2, 2, 1, 3].map(k => k + i * 4), i * 6);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('other', new THREE.BufferAttribute(other, 3)); geo.setAttribute('side', new THREE.BufferAttribute(side, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    uniforms: { color: { value: new THREE.Color(color) }, res: ctx.res, width: { value: width }, px: ctx.px, k: { value: 1 } },
    vertexShader: `attribute vec3 other; attribute vec3 side; uniform vec2 res; uniform float width, px; varying float vA; varying float vS;
      void main(){ vec4 a=modelViewMatrix*vec4(position,1.), b=modelViewMatrix*vec4(other,1.); float near=-.0001*max(1.,length(a.xyz));
        if(a.z>near&&b.z<near) a=mix(b,a,(near-b.z)/(a.z-b.z)); else if(b.z>near&&a.z<near) b=mix(a,b,(near-a.z)/(b.z-a.z));
        vec4 p=projectionMatrix*a, q=projectionMatrix*b; vec2 d=(q.xy/q.w-p.xy/p.w)*res; d=length(d)>1e-5?normalize(d):vec2(1.,0.);
        p.xy+=vec2(-d.y,d.x)*side.x*(width*px+1.)/res*p.w; vA=side.y; vS=side.z; gl_Position=p; if(a.z>=near&&b.z>=near) gl_Position=vec4(2.,2.,2.,1.); }`,
    fragmentShader: `uniform vec3 color; uniform float k; varying float vA; varying float vS; void main(){ gl_FragColor=vec4(color*vA*k*(1.-vS*vS*.9),1.); }` }));
  m.frustumCulled = false; return m;
}
