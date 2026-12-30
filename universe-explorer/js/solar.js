// Earth and Moon, the Sun, the planets, and the Solar System as a whole. Positions and rotations are the real ones for the clock's date.
import * as THREE from 'three';
import { NOISE, BLACKBODY, AIR, SPHERE_VERT, bake } from './glsl.js';
import { A, V, RAD, AU_KM, eq, attitude, ECLIPTIC, Stage, planetMesh, sky, lines } from './stage.js';

const m3 = q => new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(q));
const smooth = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };

// The Sun seen from a planet: a small, very bright disc that the bloom turns into glare.
function sunDisc(ctx, angularRadius) {
  const m = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)), new THREE.ShaderMaterial({
    uniforms: { dir: { value: V(1, 0, 0) }, r: { value: angularRadius }, res: ctx.res, px: ctx.px, k: { value: 1 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `uniform vec3 dir; uniform float r,px; uniform vec2 res; varying float vR; void main(){ vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*dir,1.); gl_Position=vec4(p.xy,p.w*.99998,p.w); float d=max(3.*px,r*projectionMatrix[1][1]*res.y); gl_PointSize=d*10.; vR=.1; }`,
    fragmentShader: `uniform float k; varying float vR; void main(){ float r=length(gl_PointCoord-.5)*2.; if(r>1.) discard; float g=exp(-r*9.)*.8*(1.-r); gl_FragColor=vec4(vec3(1.,.95,.88)*(smoothstep(vR*1.15,vR*.85,r)*260.+g*2.)*k,1.); }` }));
  m.frustumCulled = false; return m;
}

// Impact craters, baked into a height map: seven sizes, fewer and shallower on dark lava plains.
function craterRelief(ctx, map, depth, plains) {
  return bake(ctx.renderer, ctx.small ? 1024 : 2048, ctx.small ? 512 : 1024, `varying vec2 vUv; uniform sampler2D map; ${NOISE}
    float craters(vec3 p,float f,float keep){ vec3 q=p*f; ivec3 c=ivec3(floor(q)); float h=0.;
      for(int i=0;i<27;i++){ ivec3 o=c+ivec3(i%3-1,(i/3)%3-1,i/9-1); vec3 r=hash3(o); vec3 e=hash3(o+911); if(e.y>keep) continue;
        vec3 ctr=normalize(vec3(o)+r); if(abs(length(vec3(o)+r)-f)>.75) continue; float R=.12+.38*e.x*e.x; float d=length(p-ctr)*f/R; if(d>1.9) continue;
        float bowl=d<1.?-(1.-d*d)*.8+.3*pow(d,6.):.3*exp(-(d-1.)*4.5)*(1.-smoothstep(1.4,1.9,d)); if(R>.33) bowl+=.35*exp(-d*d*26.); h+=bowl*R*(.4+.6*e.z); }
      return h/f; }
    void main(){ float lon=(vUv.x-.5)*6.2831853, lat=(.5-vUv.y)*3.14159265; vec3 p=vec3(cos(lat)*cos(lon),sin(lat),-cos(lat)*sin(lon));
      float a=dot(texture(map,vUv).rgb,vec3(.33)), rough=mix(1.,smoothstep(.06,.3,a),${plains.toFixed(2)}); float h=0., f=11.;
      for(int i=0;i<6;i++){ h+=craters(p,f,.12+.045*float(i)+.3*rough)*(.3+.7*rough); f*=1.9; }
      h+=(fbm(p*9.,6)*.02+fbm(p*60.,4)*.004)*rough; gl_FragColor=vec4(h*${depth.toFixed(2)},0.,0.,1.); }`, { map: { value: map } }, { mips: true });
}

const RELIEF = /* glsl */`
vec3 east(vec3 n){ return normalize(vec3(n.z,0.,-n.x)+1e-5); }
vec3 bump(sampler2D t,vec2 uv,vec3 n0,float k,vec2 px){ // n0: unit normal in the body's own axes
  float h=texture(t,uv).r, hx=texture(t,uv+vec2(px.x,0.)).r-h, hy=texture(t,uv-vec2(0.,px.y)).r-h; vec3 e=east(n0), n=cross(n0,e); float c=max(.12,sqrt(1.-n0.y*n0.y));
  return normalize(n0-k*(hx/(px.x*6.2831853*c)*e+hy/(px.y*3.14159265)*n)); }`;

function rockyMaterial(ctx, map, relief, opt = {}) {
  return new THREE.ShaderMaterial({ vertexShader: SPHERE_VERT, uniforms: { map: { value: map }, relief: { value: relief }, sun: { value: V(1, 0, 0) }, turn: { value: new THREE.Matrix3() }, k: { value: opt.k ?? 1 }, gain: { value: opt.gain ?? 1 },
    tint: { value: new THREE.Color(...(opt.tint ?? [1, 1, 1])) }, fill: { value: new THREE.Color(...(opt.fill ?? [.0015, .002, .003])) }, px: { value: new THREE.Vector2(1 / 2048, 1 / 1024) } },
    fragmentShader: /* glsl */`uniform sampler2D map, relief; uniform vec3 sun,tint,fill; uniform mat3 turn; uniform float k,gain; uniform vec2 px; varying vec2 vUv; varying vec3 vN,vP; ${RELIEF}
      void main(){ vec3 N0=normalize(vN), n0=normalize(transpose(turn)*N0), N=turn*bump(relief,vUv,n0,k,px), E=normalize(cameraPosition-vP); vec3 a=texture(map,vUv).rgb*tint;
        float l=dot(N,sun), v=max(.05,dot(N0,E)), l0=dot(N0,sun); float lit=max(l,0.)*smoothstep(-.02,.06,l0); lit=mix(lit,2.*lit/(max(l,0.)+v+.02),.55);
        gl_FragColor=vec4(a*(lit*3.4*gain+fill*(.35+.65*v)),1.); }` });
}

const EARTH_FRAG = /* glsl */`
uniform sampler2D day, night, clouds, relief, water; uniform vec3 sun; uniform mat3 turn; uniform float drift; varying vec2 vUv; varying vec3 vN,vP;
${NOISE}${AIR}${RELIEF}
void main(){
  vec3 N=normalize(vN), n0=normalize(transpose(turn)*N), E=normalize(cameraPosition-vP), s0=transpose(turn)*sun; float l=dot(N,sun);
  vec2 cu=vUv+vec2(drift,0.); float c=texture(clouds,cu).r;
  vec3 e0=east(n0), u0=cross(n0,e0); float cl=max(.15,sqrt(1.-n0.y*n0.y));
  float fine=fbm(n0*190.,3)*.5+fbm(n0*520.,2)*.3; c=clamp(c+fine*c*(1.-c)*1.6,0.,1.); c=smoothstep(.05,.95,c);
  // cloud shadows: look up the cover a little way toward the Sun
  vec2 toSun=vec2(dot(s0,e0)/(6.2831853*cl),-dot(s0,u0)/3.14159265)/max(l,.12); float shade=1.-.62*smoothstep(.08,.9,texture(clouds,cu+toSun*.0035).r);
  float ground=max(dot(turn*bump(relief,vUv,n0,.028,vec2(1./2048.,1./1024.)),sun),0.)*smoothstep(-.03,.08,l);
  vec3 light=sunThroughAir(1.0005,l)*3.6;
  float w=texture(water,vUv).r; vec3 a=texture(day,vUv).rgb; a=mix(a*1.12,a*vec3(.42,.6,.78)+vec3(.0006,.003,.008),w);
  vec3 H=normalize(sun+E); float nh=max(dot(N,H),0.), r=.17+.1*texture(clouds,cu*3.).r, r2=r*r*r*r, d=r2/(3.14159*pow(nh*nh*(r2-1.)+1.,2.)), fr=.02+.98*pow(1.-max(dot(E,H),0.),5.);
  vec3 col=light*shade*(a*ground+w*max(l,0.)*min(d*fr*.25/max(.12,dot(N,E)),6.));
  float relC=texture(clouds,cu+toSun*.0011).r-texture(clouds,cu-toSun*.0011).r; // bright and dark sides of the cloud tops
  float cs=clamp(max(l,0.)*(1.-relC*.9),0.,1.3); vec3 cloud=light*vec3(.86,.88,.9)*cs*(.72+.28*c);
  col=mix(col,cloud,c*.94);
  float dark=1.-smoothstep(-.16,.03,l); vec3 lamps=pow(texture(night,vUv).r,1.35)*vec3(1.,.62,.28)*1.5; col+=lamps*dark*(1.-c*.8)+dark*vec3(.0006,.001,.002)*(.4+c*2.);
  gl_FragColor=vec4(col,1.);
}`;
const AIR_FRAG = /* glsl */`
uniform vec3 sun, centre; varying vec3 vP; ${NOISE}${AIR}
void main(){
  vec3 o=cameraPosition-centre, d=normalize(vP-cameraPosition); float b=dot(o,d), c=dot(o,o), q=b*b-c+RT*RT; if(q<0.) discard;
  float t0=max(0.,-b-sqrt(q)), t1=-b+sqrt(q), g=b*b-c+1.; if(g>0.&&-b-sqrt(g)>0.) t1=-b-sqrt(g);
  const int N=22; float dt=(t1-t0)/float(N), j=ign(gl_FragCoord.xy); vec3 T=vec3(1.), R=vec3(0.), M=vec3(0.);
  for(int i=0;i<N;i++){ vec3 p=o+d*(t0+(float(i)+j)*dt); float r=length(p), h=max(r-1.,0.); float a=exp(-h/HR)*dt, m=exp(-h/HM)*dt, z=max(0.,1.-abs(h-.0039*THICK)/(.0024*THICK))*dt;
    vec3 e=BR*a+BMx*m+BO*z; vec3 S=sunThroughAir(max(r,1.0002),dot(p/r,sun))*T*exp(-e*.5); R+=S*a; M+=S*m; T*=exp(-e); }
  float mu=dot(d,sun), k=.76, pr=.0596831*(1.+mu*mu), pm=.1193662*((1.-k*k)*(1.+mu*mu))/((2.+k*k)*pow(1.+k*k-2.*k*mu,1.5));
  gl_FragColor=vec4((R*BR*pr+M*BM*pm)*13., dot(T,vec3(.333)));
}`;

export class EarthMoon extends Stage {
  async load(get) {
    const { ctx } = this, [day, night, clouds, relief, water, moon] = await get.textures('earth-day', 'earth-lights!', 'earth-clouds!', 'earth-relief!', 'earth-water!', 'moon');
    this.own(day, night, clouds, relief, water, moon); this.exposure = .95; this.bloom = .045;
    this.sky = sky(ctx, { milky: .32, stars: .5 }); this.sun = sunDisc(ctx, .00465);
    this.earth = planetMesh(new THREE.ShaderMaterial({ vertexShader: SPHERE_VERT, fragmentShader: EARTH_FRAG, uniforms: { day: { value: day }, night: { value: night }, clouds: { value: clouds }, relief: { value: relief }, water: { value: water },
      sun: { value: V(1, 0, 0) }, turn: { value: new THREE.Matrix3() }, drift: { value: 0 } } }), 256);
    this.air = planetMesh(new THREE.ShaderMaterial({ vertexShader: SPHERE_VERT, fragmentShader: AIR_FRAG, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
      uniforms: { sun: this.earth.material.uniforms.sun, centre: { value: V(0, 0, 0) } } }), 256);
    this.air.scale.setScalar(1.0272); this.air.renderOrder = 5;
    this.moonRelief = this.own(craterRelief(ctx, moon, .45, .85));
    this.moon = planetMesh(rockyMaterial(ctx, moon, this.moonRelief.texture, { k: 1, gain: 1.15, tint: [1.0, .97, .93], fill: [.0025, .0032, .0045] })); this.moon.scale.setScalar(.2727);
    this.root.add(this.sky, this.sun, this.earth, this.air, this.moon);
    this.label('Moon', this.moon.position, { go: 'moon', off: .28, not: 'moon' }); this.label('Earth', this.earth.position, { go: 'earth', off: 1.05, not: 'earth' });
    this.blockers = [{ at: this.earth.position, r: 1 }, { at: this.moon.position, r: .27 }];
    this.update(0, ctx.clock.date);
  }
  update(dt, date) {
    const s = eq(A.GeoVector('Sun', date, true)).normalize(), m = eq(A.GeoVector('Moon', date, true)).multiplyScalar(AU_KM / 6371);
    this.moonKm = m.length() * 6371;
    this.sun.material.uniforms.dir.value.copy(s); this.earth.material.uniforms.sun.value.copy(s); this.moon.material.uniforms.sun.value.copy(s);
    this.earth.quaternion.copy(attitude('Earth', date)); this.earth.material.uniforms.turn.value.copy(m3(this.earth.quaternion));
    this.earth.material.uniforms.drift.value = (date / 864e5 * .012) % 1;
    this.moon.position.copy(m); this.moon.quaternion.copy(attitude('Moon', date)); this.moon.material.uniforms.turn.value.copy(m3(this.moon.quaternion));
  }
  view(stop) {
    const s = this.earth.material.uniforms.sun.value, yaw = Math.atan2(s.x, s.z);
    if (stop === 'moon') { const back = this.moon.position.clone().negate(), side = Math.atan2(back.x, back.z); // stand on Earth's side, turned toward the light so that the relief shows
      let d = ((yaw - side + 9 * Math.PI) % (2 * Math.PI)) - Math.PI; return { focus: this.moon.position, yaw: Math.abs(d) < 1.1 ? yaw - Math.sign(d || 1) * 1.05 : side + d * .35, pitch: .12, dist: 1.0, min: .36, max: 8, fov: 38 }; }
    return { focus: this.earth.position, yaw: yaw - 1.02, pitch: .3, dist: 4.0, min: 1.35, max: 26, fov: 38 };
  }
  measure(stop, dist) { return stop === 'moon' ? this.moonKm : (dist - 1) * 6371; }
}

const SUN_FRAG = /* glsl */`
uniform sampler2D map; uniform float time; varying vec2 vUv; varying vec3 vN,vP; ${NOISE}
void main(){
  vec3 N=normalize(vN),E=normalize(cameraPosition-vP),p=N; float mu=max(dot(N,E),0.);
  vec3 w=vec3(gnoise(p*5.+time*.05),gnoise(p*5.+7.7-time*.04),gnoise(p*5.+3.1+time*.045));
  float cells=ridged(p*26.+w*1.6+time*.05,3), fine=fbm(p*110.+w*3.+time*.16,3), big=fbm(p*3.4+w*.7+time*.012,5);
  float base=dot(texture(map,vUv+w.xy*.004).rgb,vec3(.55,.35,.1));
  float t=base*.75+cells*.22+fine*.36+big*.75-.05; float hot=smoothstep(.62,1.05,t); float spot=smoothstep(.36,.5,fbm(p*2.6+31.,4)+.35*smoothstep(.5,.15,abs(p.y))-.12)*smoothstep(.12,.3,abs(p.y));
  t*=1.-spot*.55; vec3 c=mix(vec3(.24,.012,.0),vec3(1.,.17,.012),smoothstep(.05,.5,t)); c=mix(c,vec3(1.,.5,.1),smoothstep(.4,.8,t)); c=mix(c,vec3(1.,.86,.5),hot);
  c*=1.4+t*1.7+hot*5.; float limb=pow(1.-mu,2.6); c=c*(.62+.38*mu)+vec3(1.,.3,.05)*limb*2.4; gl_FragColor=vec4(c*1.02,1.);
}`;
const CORONA_FRAG = /* glsl */`
uniform float time; varying vec2 vQ; ${NOISE}
void main(){
  float r=length(vQ), a=atan(vQ.y,vQ.x); if(r<.96) discard; vec2 u=vQ/r; float h=r-1.;
  // prominences: loops of plasma hugging the limb where the field is strong
  float site=smoothstep(.12,.55,fbm(vec3(u*1.7,time*.012+4.),3)+.12); vec3 q=vec3(u*(4.5+h*1.5),h*7.-time*.045); q+=.45*vec3(gnoise(q*1.7+time*.03),gnoise(q*1.7+9.),gnoise(q*1.7+4.));
  float loops=pow(clamp(ridged(q*1.7,4)*1.12,0.,1.5),5.)*exp(-h*15.)*site*smoothstep(0.,.012,h);
  float rays=.55+.45*fbm(vec3(u*2.6,time*.01),4)*2.+.28*gnoise(vec3(u*13.,h*.8-time*.03));
  float cor=max(rays,0.)*(.32*exp(-h*4.6)+.05/(1.+h*h*16.))*smoothstep(4.6,1.2,r), chromo=exp(-h*85.)*1.8;
  gl_FragColor=vec4(vec3(1.,.27,.045)*(loops*7.+chromo)+vec3(1.,.42,.14)*cor*1.5,1.);
}`;

export class Sun extends Stage {
  async load(get) {
    const [map] = await get.textures('sun'); this.own(map); this.exposure = .72; this.bloom = .06; this.pixels = 1.5e6;
    this.time = { value: 0 }; this.root.quaternion.copy(ECLIPTIC);
    this.ball = planetMesh(new THREE.ShaderMaterial({ vertexShader: SPHERE_VERT, fragmentShader: SUN_FRAG, uniforms: { map: { value: map }, time: this.time } }), 200);
    this.corona = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.ShaderMaterial({ uniforms: { time: this.time }, fragmentShader: CORONA_FRAG, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `varying vec2 vQ; void main(){ vec4 c=viewMatrix*vec4(0.,0.,0.,1.); float d=length(c.xyz), k=d/sqrt(d*d-1.); vec3 z=normalize(-c.xyz), x=normalize(cross(vec3(0.,1.,0.),z)), y=cross(z,x); vQ=position.xy; gl_Position=projectionMatrix*vec4(c.xyz+(x*position.x+y*position.y)*k,1.); }` }));
    this.corona.frustumCulled = false; this.root.add(sky(this.ctx, { milky: .06, stars: .1 }), this.ball, this.corona);
  }
  update(dt) { this.time.value += dt * (this.ctx.still ? 0 : 1); }
  view() { return { focus: V(0, 0, 0), yaw: .6, pitch: .12, dist: 4.3, min: 1.5, max: 18, fov: 38 }; }
}

// ---- planets

const RINGS = { // km from the planet's centre: inner, outer, colour, opacity
  Saturn: { r: 60268, inner: 66900, outer: 141200, bands: [[66900, 74510, '#8f7a62', .05], [74658, 91975, '#8d7c66', .2], [91975, 99000, '#c9b48e', .72], [99000, 117507, '#e6d3ac', .93], [117507, 122340, '#80705e', .13], [122340, 136780, '#cdbb98', .66], [140060, 140320, '#cbb99a', .3]],
    gaps: [[87491, 270], [117680, 300], [133589, 325], [136505, 60]] },
  Uranus: { r: 25559, inner: 41500, outer: 51500, bands: [[41787, 41887, '#8a8a8a', .12], [42184, 42284, '#8a8a8a', .12], [42521, 42621, '#8a8a8a', .12], [44668, 44778, '#8a8a8a', .15], [45611, 45721, '#8a8a8a', .15], [47126, 47226, '#8a8a8a', .12], [47577, 47677, '#8a8a8a', .12], [48250, 48350, '#8a8a8a', .12], [51049, 51249, '#a5a5a5', .5]], gaps: [] },
};
function ringTexture({ inner, outer, bands, gaps }) {
  const n = 4096, d = new Uint8Array(n * 4), c = new THREE.Color(), noise = Array.from({ length: 11 }, (_, o) => { let s = 77 + o; return Array.from({ length: (4 << o) + 2 }, () => (s = Math.imul(s ^ s >>> 15, 2246822519) + 40503 | 0, (s >>> 0) / 4294967295 * 2 - 1)); });
  for (let i = 0; i < n; i++) {
    const km = inner + (outer - inner) * i / (n - 1); let a = 0;
    for (const [lo, hi, hex, op] of bands) if (km >= lo && km <= hi) {
      let v = 0; noise.forEach((t, o) => { const x = i / n * (4 << o), j = x | 0; v += (t[j] + (t[j + 1] - t[j]) * (x - j)) * (o < 3 ? .1 : .16); });
      const edge = Math.min(1, (km - lo) / 150, (hi - km) / 150); a = op * (1 + v * (hi - lo > 1000 ? (op > .5 ? .42 : .8) : 0)) * Math.max(bands.length > 7 ? 1 : 0, edge); c.set(hex).multiplyScalar(1 + v * .14);
    }
    for (const [g, w] of gaps) a *= 1 - Math.max(0, Math.min(1, (w / 2 + 25 - Math.abs(km - g)) / 40)) * .96;
    d.set([c.r * 255, c.g * 255, c.b * 255, Math.max(0, Math.min(1, a)) * 255].map(v => Math.min(255, v)), i * 4);
  }
  const t = new THREE.DataTexture(d, n, 1); t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true; return t;
}

const PLANET_FRAG = /* glsl */`
uniform sampler2D map, relief, ring; uniform vec3 sun, haze; uniform mat3 turn; uniform float time, gas, kBump, soft, flat_, gain, hasRing; uniform vec2 ringR; uniform vec4 moons[4]; varying vec2 vUv; varying vec3 vN,vP;
${NOISE}${RELIEF}
vec3 clouds(vec3 p,vec2 uv){ // Venus: a deck of sulphuric acid haze streaked into sideways Vs by 100 m/s winds
  vec3 q=p; float a=abs(p.y)*1.5-time*.004; q.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*p.xz; vec3 w=vec3(fbm(q*2.,4),fbm(q*2.+5.,4),fbm(q*2.+9.,4));
  float s=fbm(q*vec3(1.6,5.5,1.6)+w*1.5,6)+.3*fbm(q*vec3(5.,16.,5.)+w*3.,4); return mix(vec3(.74,.55,.33),vec3(.97,.9,.72),smoothstep(-.34,.34,s)); }
void main(){
  vec3 N0=normalize(turn*(normalize(transpose(turn)*vN))), n0=normalize(transpose(turn)*N0), E=normalize(cameraPosition-vP), N=N0; vec3 a;
  if(gas>1.5) a=clouds(n0,vUv);
  else if(gas>.5){ // let the cloud bands creep past one another and churn a little
    float lat=n0.y; float f0=fract(time*.05), f1=fract(f0+.5); vec2 c=vec2(gnoise(vec3(n0*vec3(13.,30.,13.))),gnoise(vec3(n0*vec3(13.,30.,13.))+8.)); vec2 v=vec2(.006*sin(lat*38.),0.)+vec2(c.y,c.x*.4)*.0022;
    vec2 dx=dFdx(vUv),dy=dFdy(vUv); dx.x-=floor(dx.x+.5); dy.x-=floor(dy.x+.5);
    a=mix(textureGrad(map,vUv+v*(f0-.5),dx,dy).rgb,textureGrad(map,vUv+v*(f1-.5),dx,dy).rgb,abs(f0*2.-1.)); }
  else { a=texture(map,vUv).rgb; N=turn*bump(relief,vUv,n0,kBump,vec2(1./2048.,1./1024.)); }
  float l=dot(N,sun), l0=dot(N0,sun), v=max(.03,dot(N0,E));
  float lit=gas>.5?smoothstep(-soft,1.,l0)*max(l0+soft,0.)/(1.+soft)*pow(v,.28):max(l,0.)*smoothstep(-.02,.06,l0); if(gas<.5) lit=mix(lit,2.*lit/(max(l,0.)+v+.02),.5);
  if(hasRing>.5){ vec3 pole=turn*vec3(0.,1.,0.); float dn=dot(sun,pole), t=-dot(vP,pole)/dn; if(t>0.){ float r=length(vP+sun*t); float u=(r-ringR.x)/(ringR.y-ringR.x); if(u>0.&&u<1.) lit*=1.-.93*texture(ring,vec2(u,.5)).a; } }
  for(int i=0;i<4;i++){ if(moons[i].w<=0.) continue; vec3 d=moons[i].xyz-vP; float t=dot(d,sun); if(t>0.) lit*=smoothstep(.75,1.15,length(d-sun*t)/moons[i].w); }
  vec3 col=a*lit*3.3*gain+haze*pow(1.-v,3.2)*smoothstep(-.22,.45,l0)*1.5; col+=a*.0012; gl_FragColor=vec4(col,1.);
}`;
const HALO_FRAG = /* glsl */`uniform vec3 sun, haze; uniform float H; varying vec3 vP;
void main(){ vec3 d=normalize(vP-cameraPosition); vec3 p=cameraPosition-d*dot(cameraPosition,d); float h=length(p)-1.; float g=exp(-max(h,0.)/H); float l=dot(normalize(p),sun); gl_FragColor=vec4(haze*g*smoothstep(-.25,.5,l)*1.6,1.); }`;
const RING_FRAG = /* glsl */`uniform sampler2D ring; uniform vec3 sun, pole, axes; uniform vec2 ringR; varying vec3 vP; ${NOISE}
void main(){ float r=length(vP), u=(r-ringR.x)/(ringR.y-ringR.x); if(u<0.||u>1.) discard; vec4 t=texture(ring,vec2(u,.5)); vec3 E=normalize(cameraPosition-vP);
  float ls=dot(sun,pole), le=dot(E,pole), same=step(0.,ls*le), tau=-log(max(1.-t.a*.985,.012)); float mu0=max(abs(ls),.03), mu=max(abs(le),.03);
  float refl=mu0/(mu0+mu)*(1.-exp(-tau*(1./mu0+1./mu))), trans=mu0/max(abs(mu-mu0),.02)*abs(exp(-tau/mu)-exp(-tau/mu0))*.55; float cosA=dot(E,sun);
  float bright=mix(trans,refl,same)*(1.05+.7*pow(max(cosA,0.),12.)+1.4*pow(max(-cosA,0.),10.)*(1.-t.a));
  // the planet's shadow across the rings (an oblate spheroid, so squash along the pole first)
  vec3 o=vP-pole*dot(vP,pole)*(1.-axes.x), d=sun-pole*dot(sun,pole)*(1.-axes.x); float k=dot(o,d)/dot(d,d), q=length(o-d*k); float sh=k<0.?smoothstep(.985,1.02,q):1.;
  gl_FragColor=vec4(t.rgb*bright*sh*3.6+t.rgb*.002*t.a,1.-exp(-tau/mu)); }`;

const P = { // radius km, polar flattening, scattering haze colour, default camera
  Mercury: { r: 2440, flat: 0, haze: [0, 0, 0], tint: 1.25, yaw: 1.0, craters: .7 },
  Venus: { r: 6052, flat: 0, gas: 2, haze: [.5, .42, .24], H: .009, soft: .14, gain: .74, yaw: 1.15 },
  Mars: { r: 3390, flat: .0059, haze: [.34, .26, .2], H: .006, yaw: .85, bump: .005 },
  Jupiter: { r: 71492, flat: .0649, gas: 1, haze: [.1, .13, .19], H: .004, soft: .05, gain: .9, yaw: .7 },
  Saturn: { r: 60268, flat: .098, gas: 1, haze: [.16, .14, .09], H: .005, soft: .06, gain: .92, dist: 7.8 },
  Uranus: { r: 25559, flat: .0229, gas: 1, haze: [.1, .24, .28], H: .006, soft: .08, gain: .78, yaw: .75, dist: 5.4 },
  Neptune: { r: 24764, flat: .0171, gas: 1, haze: [.08, .17, .36], H: .007, soft: .08, gain: .85, yaw: .9 },
};
const MOONS = [['io', 'Io', 1821.6], ['europa', 'Europa', 1560.8], ['ganymede', 'Ganymede', 2634.1], ['callisto', 'Callisto', 2410.3]];

export class Planet extends Stage {
  constructor(ctx, name) { super(ctx); this.name = name; this.p = P[name]; }
  async load(get) {
    const { ctx, name, p } = this, key = name.toLowerCase(), G = name === 'Jupiter' ? MOONS : [];
    const [map, ...moonMaps] = await get.textures(p.gas === 2 ? 'earth-relief!' : key, ...G.map(m => m[0])); this.own(map, ...moonMaps);
    this.exposure = .95; this.bloom = .04; this.root.quaternion.copy(ECLIPTIC);
    const relief = p.craters ? this.own(craterRelief(ctx, map, p.craters, 0)).texture : map, ring = RINGS[name], ringTex = ring ? this.own(ringTexture(ring)) : map;
    const sun = this.sunDir = { value: V(1, 0, 0) }, haze = { value: new THREE.Color(...p.haze) }; this.time = { value: 0 };
    const ringR = { value: ring ? new THREE.Vector2(ring.inner / ring.r, ring.outer / ring.r) : new THREE.Vector2(1, 2) };
    this.moonData = Array.from({ length: 4 }, () => new THREE.Vector4());
    this.body = planetMesh(new THREE.ShaderMaterial({ vertexShader: SPHERE_VERT.replace('normal/vec3(1.)', `normal/vec3(1.,${(1 - p.flat).toFixed(4)},1.)`), fragmentShader: PLANET_FRAG, uniforms: { map: { value: map }, relief: { value: relief }, ring: { value: ringTex }, sun, haze,
      turn: { value: new THREE.Matrix3() }, time: this.time, gas: { value: p.gas ?? 0 }, kBump: { value: p.bump ?? 1 }, soft: { value: p.soft ?? 0 }, flat_: { value: p.flat }, gain: { value: (p.gain ?? 1) * (p.tint ?? 1) }, hasRing: { value: ring ? 1 : 0 }, ringR, moons: { value: this.moonData } } }), 224);
    this.body.scale.set(1, 1 - p.flat, 1);
    this.sun = sunDisc(ctx, .00465); this.root.add(this.sky = sky(ctx, { milky: .34, stars: .5 }), this.sun, this.body);
    if (p.H) { this.halo = planetMesh(new THREE.ShaderMaterial({ vertexShader: SPHERE_VERT, fragmentShader: HALO_FRAG, uniforms: { sun, haze, H: { value: p.H } }, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), 160);
      this.halo.scale.set(1.06, 1.06 * (1 - p.flat), 1.06); if (!p.flat || p.flat < .01) this.root.add(this.halo); }
    if (ring) {
      this.pole = { value: V(0, 1, 0) };
      this.ring = new THREE.Mesh(new THREE.RingGeometry(ringR.value.x, ringR.value.y, 256, 1).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        vertexShader: SPHERE_VERT, fragmentShader: RING_FRAG, uniforms: { ring: { value: ringTex }, sun, pole: this.pole, ringR, axes: { value: V(1 / (1 - p.flat), 0, 0) } } }));
      this.root.add(this.ring);
    }
    this.moons = G.map(([k, label, r], i) => { const m = planetMesh(rockyMaterial(ctx, moonMaps[i], moonMaps[i], { k: .004, gain: 1.05 }), 64); m.scale.setScalar(r / p.r); this.root.add(m); this.label(label, m.position, { off: r / p.r, local: true }); m.userData = { k, r: r / p.r }; return m; });
    this.blockers = [{ at: this.body.position, r: .93 }];
    this.update(0, ctx.clock.date);
  }
  update(dt, date) {
    const { name, p } = this, helio = A.HelioVector(name, date), e = A.HelioVector('Earth', date);
    this.km = Math.hypot(helio.x - e.x, helio.y - e.y, helio.z - e.z) * AU_KM; this.sunAU = Math.hypot(helio.x, helio.y, helio.z);
    const s = eq(helio).negate().normalize(), q = attitude(name, date); this.time.value += dt * (this.ctx.still ? 0 : 1);
    const world = s.clone().applyQuaternion(this.root.quaternion); this.sunDir.value.copy(world); this.sun.material.uniforms.dir.value.copy(world); this.sun.material.uniforms.r.value = .00465 / this.sunAU;
    this.body.quaternion.copy(q); const wq = this.root.quaternion.clone().multiply(q); this.body.material.uniforms.turn.value.copy(m3(wq));
    if (this.ring) { const pole = V(0, 1, 0).applyQuaternion(q); this.ring.quaternion.setFromUnitVectors(V(0, 1, 0), pole); this.pole.value.copy(pole.applyQuaternion(this.root.quaternion)); }
    if (this.moons.length) { const j = A.JupiterMoons(date); this.moons.forEach((m, i) => { const at = eq(j[m.userData.k]).multiplyScalar(AU_KM / p.r); m.position.copy(at); m.material.uniforms.sun.value.copy(world);
      m.quaternion.setFromUnitVectors(V(1, 0, 0), at.clone().normalize().negate()); m.material.uniforms.turn.value.copy(m3(this.root.quaternion.clone().multiply(m.quaternion))); at.applyQuaternion(this.root.quaternion); this.moonData[i].set(at.x, at.y, at.z, m.userData.r); }); }
  }
  view() {
    const s = this.sunDir.value, p = this.p;
    if (this.name === 'Saturn') { // stand on the sunlit side of the rings, 20 degrees above them
      const n = this.pole.value.clone().multiplyScalar(Math.sign(this.pole.value.dot(s)) || 1), d = s.clone().addScaledVector(n, -s.dot(n)).normalize().applyAxisAngle(n, -.62).multiplyScalar(Math.cos(.36)).addScaledVector(n, Math.sin(.36));
      return { focus: V(0, 0, 0), yaw: Math.atan2(d.x, d.z), pitch: Math.asin(d.y), dist: p.dist, min: 1.35, max: 60, fov: 38 };
    }
    return { focus: V(0, 0, 0), yaw: Math.atan2(s.x, s.z) - p.yaw, pitch: p.pitch ?? .16, dist: p.dist ?? 4.1, min: 1.35, max: 60, fov: 38 };
  }
  measure() { return this.km; }
}

// ---- the whole system, in astronomical units

const LOOK = { Mercury: ['#b8aea4', 88], Venus: ['#f2dfb4', 224.7], Earth: ['#7fb2ff', 365.25], Mars: ['#ff8a5c', 687], Jupiter: ['#f0c9a0', 4332.6], Saturn: ['#f0dcae', 10759], Uranus: ['#a8e4ea', 30687], Neptune: ['#86a8ff', 60190] };

export class SolarSystem extends Stage {
  async load() {
    const { ctx } = this; this.exposure = 1; this.bloom = .07; this.root.quaternion.copy(ECLIPTIC); this.root.add(sky(ctx, { milky: .17, stars: .4 }));
    const now = ctx.clock.date, day = 864e5; this.planets = [];
    this.sun = sunDisc(ctx, .00465); // drawn as a point at the origin, so give it a position rather than a direction
    this.sun.material.vertexShader = `uniform float r,px; uniform vec2 res; varying float vR; void main(){ vec4 p=viewMatrix*vec4(0.,0.,0.,1.); gl_Position=projectionMatrix*p; float d=max(3.4*px,r*projectionMatrix[1][1]*res.y/-p.z); gl_PointSize=min(500.,d*10.); vR=.1; }`;
    this.root.add(this.sun); this.label('Sun', V(0, 0, 0), { go: 'sun', off: .3 });
    for (const [name, [color, period]] of Object.entries(LOOK)) {
      const n = 360, pts = [], at = [], ages = []; for (let i = 0; i <= n; i++) pts.push(eq(A.HelioVector(name, new Date(+now - i / n * period * day))));
      for (let i = 0; i < n; i++) { at.push(pts[i], i === n - 1 ? pts[0] : pts[i + 1]); ages.push(i / n, (i + 1) / n); }
      const l = lines(ctx, at, ages, new THREE.Color(color).multiplyScalar(.75), 1.1); // the line is brightest just behind the planet
      l.material.uniforms.head = { value: 0 }; l.material.fragmentShader = `uniform vec3 color; uniform float k,head; varying float vA; varying float vS; void main(){ float a=fract(vA+head); gl_FragColor=vec4(color*(.1+.9*pow(1.-a,2.2))*k*(1.-vS*vS*.9),1.); }`;
      const dot = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3)), new THREE.ShaderMaterial({ uniforms: { color: { value: new THREE.Color(color) }, px: ctx.px }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        vertexShader: `uniform float px; void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(0.,0.,0.,1.); gl_PointSize=18.*px; }`, fragmentShader: `uniform vec3 color; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(color*(smoothstep(.34,.26,r)*3.2+exp(-r*6.)*.5*(1.-min(r,1.))),1.); }` }));
      dot.frustumCulled = false; this.root.add(l, dot); this.planets.push({ name, period, l, dot }); this.label(name, dot.position, { go: name.toLowerCase(), off: 0, local: true, pin: 1 });
    }
    this.start = +now; this.root.add(this.belts()); this.update(0, now);
  }
  belts() { // main belt with its Kirkwood gaps, Jupiter's Trojans and the Kuiper belt, drawn from their real statistical spread
    const n = this.ctx.small ? 9000 : 18000, a = new Float32Array(n * 4), b = new Float32Array(n * 4); let s = 5; const R = () => (s = Math.imul(s ^ s >>> 13, 1597334677) + 12345 | 0, (s >>> 0) / 4294967296), G = () => (R() + R() + R() + R() - 2) * 1.2;
    const jup = eq(A.HelioVector('Jupiter', this.ctx.clock.date)).applyQuaternion(ECLIPTIC), jl = Math.atan2(-jup.z, jup.x);
    for (let i = 0; i < n; i++) {
      let ax, ecc = Math.abs(G()) * .12, inc = Math.abs(G()) * .16, phase = R() * 6.283, kind = 1;
      if (i < n * .55) do ax = 2.1 + R() * 1.25; while ([2.5, 2.82, 2.96, 3.27].some(g => Math.abs(ax - g) < .025)); 
      else if (i < n * .62) { ax = 5.2 + G() * .08; ecc *= .4; phase = jl + (R() < .5 ? 1 : -1) * 1.047 + G() * .3; }
      else { ax = R() < .3 ? 39.4 + G() * .4 : 42 + R() * 5.5; inc *= .9; kind = 1.9; }
      a.set([ax, ecc, inc, phase], i * 4); b.set([R() * 6.283, R() * 6.283, .4 + R() * R() * 1.2, kind], i * 4);
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); geo.setAttribute('orb', new THREE.BufferAttribute(a, 4)); geo.setAttribute('ex', new THREE.BufferAttribute(b, 4));
    this.rocks = new THREE.Points(geo, new THREE.ShaderMaterial({ uniforms: { days: { value: 0 }, px: this.ctx.px }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 orb,ex; uniform float days,px; varying float vB; void main(){ float M=orb.w-ex.x+days*.0172021/pow(orb.x,1.5), E=M+orb.y*sin(M)*(1.+orb.y*cos(M)); vec2 p=vec2(orb.x*(cos(E)-orb.y),orb.x*sqrt(1.-orb.y*orb.y)*sin(E)); float w=ex.x; p=mat2(cos(w),sin(w),-sin(w),cos(w))*p;
        float th=atan(p.y,p.x); vec3 q=vec3(p.x,length(p)*sin(orb.z)*sin(th-ex.y),-p.y); vec4 v=viewMatrix*vec4(q,1.); gl_Position=projectionMatrix*v; gl_PointSize=1.5*px; vB=ex.z*.03*ex.w*min(1.,30./-v.z+.35); }`,
      fragmentShader: `varying float vB; void main(){ gl_FragColor=vec4(vec3(1.,.86,.7)*vB,1.); }` }));
    this.rocks.frustumCulled = false; return this.rocks;
  }
  update(dt, date) {
    for (const p of this.planets) { p.dot.position.copy(eq(A.HelioVector(p.name, date))); p.l.material.uniforms.head.value = (((date - this.start) / 864e5 / p.period) % 1 + 1) % 1; }
    this.rocks.material.uniforms.days.value = (date - this.start) / 864e5;
  }
  view() { return { focus: V(0, 0, 0), yaw: .5, pitch: .5, dist: 27, min: 1.2, max: 130, fov: 45 }; }
}
