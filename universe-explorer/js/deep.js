// Beyond the Solar System: the star map, the Orion Nebula, Sagittarius A*, galaxies, the cosmic web and the oldest light.
import * as THREE from 'three';
import { NOISE, BLACKBODY, bake, screenMesh } from './glsl.js';
import { V, RAD, raDec, Stage, sky, lines, starPoints, planetMesh, MILKY_WAY, GALACTIC, STAR_VERT } from './stage.js';

const rng = seed => () => (seed = Math.imul(seed ^ seed >>> 15, 2246822519) + 40503 | 0, (seed >>> 0) / 4294967296);

// ---- the nearest ten thousand stars at their true distances, in light-years

const ORION = new Set(['Betelgeuse', 'Rigel', 'Bellatrix', 'Saiph', 'Alnitak', 'Alnilam', 'Mintaka']);

export class Stars extends Stage {
  async load() {
    const { ctx } = this, s = ctx.stars; this.exposure = 1.1; this.bloom = .06; this.samples = 0;
    const back = sky(ctx, { milky: .4, stars: 0 }); back.children[1].visible = false; this.back = back.children[0].material.uniforms.k;
    this.points = starPoints(ctx, `void main(){ vec4 v=modelViewMatrix*vec4(position*star.x,1.); gl_Position=projectionMatrix*v; float d=length(v.xyz); drawStar(star.y+5.*log(max(d,1e-5)/star.x)/2.302585); if(star.x<.001) vC*=smoothstep(1.,6.,d); }`);
    this.points.material.uniforms.gain.value = 1.5;
    const at = i => V(s.positions[3 * i], s.positions[3 * i + 1], s.positions[3 * i + 2]).multiplyScalar(s.data[4 * i]);
    const segs = [], fade = [], ori = [], oriFade = [], centre = s.raw.constellations.map(() => []), O = s.raw.constellations.indexOf('Orion');
    for (let i = 0; i < s.raw.lines.length; i += 3) { const [a, b, c] = s.raw.lines.slice(i, i + 3), [P, F] = c === O ? [ori, oriFade] : [segs, fade]; P.push(at(a), at(b)); F.push(1, 1); centre[c].push(at(a).normalize(), at(b).normalize()); }
    this.figures = lines(ctx, segs, fade, new THREE.Color(.05, .1, .2), 1); this.orion = lines(ctx, ori, oriFade, new THREE.Color(.16, .3, .52), 1.3);
    this.root.add(back, this.points, this.figures, this.orion);
    this.label('Sun', V(0, 0, 0), { off: 0, pin: 1, when: d => d > 2 });
    for (const [i, name] of Object.entries(s.raw.names)) {
      const p = at(+i), dist = s.data[4 * i], mag = s.data[4 * i + 1];
      this.label(name, p, { off: 0, pin: 1, rank: mag, when: (d, cam) => mag + 5 * Math.log10(p.distanceTo(cam) / dist) < 1.9 || d > 100 && ORION.has(name) });
    }
    s.raw.constellations.forEach((name, c) => { const m = centre[c].reduce((a, b) => a.add(b), V(0, 0, 0)).normalize().multiplyScalar(4000); this.label(name, m, { off: 0, cls: 'figure', rank: 9, when: d => d < 12 }); });
  }
  update(dt, date, cam) {
    const d = cam ? cam.position.length() : 1; this.back.value = .4; this.figures.material.uniforms.k.value = 1 - Math.min(1, Math.max(0, (d - 20) / 250));
  }
  view(stop, alt) {
    const o = raDec(83.8, -1.2);
    if (alt) return { focus: o.clone().multiplyScalar(700), yaw: Math.atan2(-o.x, -o.z) + 1.2, pitch: .3, dist: 2300, min: 60, max: 6000, fov: 50 };
    return { focus: V(0, 0, 0), yaw: Math.atan2(-o.x, -o.z), pitch: -Math.asin(o.y), dist: .5, min: .2, max: 5000, fov: 50 };
  }
}

// ---- a volume of glowing gas

const TILE_NOISE = /* glsl */`
vec3 th(ivec3 i,int n){ return hash3(ivec3((i.x%n+n)%n,(i.y%n+n)%n,(i.z%n+n)%n)+n*7); }
float tn(vec3 p,int n){ p*=float(n); ivec3 i=ivec3(floor(p)); vec3 f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.); float r=0.;
  for(int k=0;k<8;k++){ ivec3 o=ivec3(k&1,(k>>1)&1,(k>>2)&1); vec3 w=mix(1.-u,u,vec3(o)); r+=w.x*w.y*w.z*dot(th(i+o,n)*2.-1.,f-vec3(o)); } return r; }
float worley(vec3 p,int n){ p*=float(n); ivec3 i=ivec3(floor(p)); vec3 f=fract(p); float d=1.; for(int k=0;k<27;k++){ ivec3 o=ivec3(k%3-1,(k/3)%3-1,k/9-1); vec3 q=vec3(o)+th(i+o,n)-f; d=min(d,dot(q,q)); } return 1.-sqrt(d); }`;

export class Nebula extends Stage {
  async load() {
    const { ctx } = this, n = ctx.small ? 64 : 128; this.exposure = 1.0; this.bloom = .05; this.samples = 0; this.pixels = .7e6;
    this.noise = this.own(bake(ctx.renderer, n, n, `varying vec2 vUv; uniform float uLayer; ${NOISE}${TILE_NOISE}
      void main(){ vec3 p=vec3(vUv,uLayer); float a=.5,s=0.,r=0.,w=0.; int f=4; for(int i=0;i<5;i++){ float g=tn(p+float(i)*.137,f); s+=a*g; float q=1.-abs(tn(p+.31+float(i)*.271,f))*2.2; r+=a*q*q; if(i<3) w+=a*worley(p,f*2); a*=.5; f*=2; }
        gl_FragColor=vec4(s*1.4+.5,r*.95,w*1.1,tn(p+.7,32)+.5); }`, {}, { depth: n, wrapT: THREE.RepeatWrapping }));
    this.gas = screenMesh(/* glsl */`precision highp sampler3D; uniform sampler3D noise; uniform vec3 uEye; uniform float uFrame; varying vec3 vRay; ${NOISE}
      const vec3 STAR=vec3(.04,-.02,.0);
      // x: hydrogen density, y: signed distance outside the ionised bubble the hot stars have carved
      vec2 cloud(vec3 p,bool fine){
        vec4 a=texture(noise,p*.21+.13); vec3 q=p+(a.rgb-.5)*vec3(.62,.62,.5); vec4 b=texture(noise,q*.47+.4);
        float r=length((q-vec3(.02,.06,.24))*vec3(.92,1.12,.85));
        float bubble=r-.52-(b.r-.5)*.72-(a.g-.5)*.3;
        float slab=smoothstep(.55,-.35,p.z+(a.r-.5)*1.3+length(p.xy)*.12); // the giant molecular cloud lies behind
        float d=slab*smoothstep(-.12,.22,bubble)*(.35+1.5*b.g*b.g);
        float arm=exp(-dot((q-vec3(-.34,.42,.34))*vec3(1.7,2.6,2.4),(q-vec3(-.34,.42,.34))*vec3(1.7,2.6,2.4))*3.2); // the dark bay in front
        d+=arm*1.9*smoothstep(.32,.7,b.b+.12);
        float wisps=smoothstep(.42,.95,b.g)*exp(-r*1.7)*.4; d+=wisps*smoothstep(.95,.2,r);
        if(fine&&d>.004){ vec4 c=texture(noise,q*1.55+a.gbr*.3); d*=.12+1.95*c.g*c.g+.55*(c.b-.4); vec4 e=texture(noise,q*4.3+b.rgb*.2); d*=.72+.6*e.g*e.g; }
        d*=smoothstep(1.9,1.15,length(p)); return vec2(max(d,0.),bubble);
      }
      void main(){
        vec3 o=uEye,d=normalize(vRay); float b=dot(o,d),q=b*b-dot(o,o)+3.6; if(q<0.) discard; float t0=max(0.,-b-sqrt(q)),t1=-b+sqrt(q);
        const int N=${ctx.small ? 48 : 64}; float dt=(t1-t0)/float(N), t=t0+dt*fract(ign(gl_FragCoord.xy)+uFrame*.618034); vec3 L=vec3(0.),T=vec3(1.);
        for(int i=0;i<N;i++){ vec3 p=o+d*t; t+=dt; vec2 c=cloud(p,true); if(c.x<.004) continue; vec3 s=p-STAR; float r=length(s); vec3 u=s/r;
          float block=cloud(p-u*min(.09,r*.5),false).x*.8+cloud(p-u*min(.24,r*.7),false).x*.7; float uv=exp(-block*1.7)/(pow(r,1.7)*1.25+.045);
          float ion=smoothstep(.34,-.06,c.y), n2=c.x*c.x;
          vec3 oiii=vec3(.08,.78,.74)*smoothstep(.95,.1,r)*2.7, ha=vec3(1.,.13,.2)*(.42+1.05*smoothstep(.12,.7,r)), sii=vec3(.95,.13,.06)*smoothstep(-.12,.2,c.y);
          vec3 e=(oiii+ha*1.3)*n2*uv*ion*5.2+sii*n2*uv*ion*3.2;
          e+=vec3(.34,.46,.82)*c.x*exp(-block*1.2)/(r*r*3.+.35)*(1.-ion)*.10; // starlight scattered by dust
          vec3 k=vec3(1.,1.42,1.95)*c.x*(1.-.86*ion)*5.2+c.x*ion*.35; vec3 a=exp(-k*dt); L+=T*e*dt*(1.+a)*.5; T*=a; if(max(T.r,T.b)<.01) break; }
        gl_FragColor=vec4(L*1.5,dot(T,vec3(.333)));
      }`, { noise: { value: this.noise.texture } }, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor });
    this.root.add(this.field(), this.gas, this.cluster());
    this.label('Trapezium stars', V(.04, -.02, 0), { off: .06 });
  }
  points(list, gain, shade) { // list: x, y, z, magnitude, B-V
    const n = list.length / 5, pos = new Float32Array(n * 3), st = new Float32Array(n * 4); for (let i = 0; i < n; i++) { pos.set(list.slice(i * 5, i * 5 + 3), i * 3); st.set([1, list[i * 5 + 3], list[i * 5 + 4], 0], i * 4); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('star', new THREE.BufferAttribute(st, 4));
    const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { gain: { value: gain }, px: this.ctx.px }, vertexShader: STAR_VERT + `void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); drawStar(star.y); }`, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      fragmentShader: `varying vec3 vC; varying float vCore; void main(){ vec2 p=gl_PointCoord*2.-1.; float r=dot(p,p); if(r>1.) discard; ${shade || ''} gl_FragColor=vec4(vC*(exp(-r*7.)+.02*(1.-r)),1.); }` }));
    m.frustumCulled = false; return m;
  }
  field() { const R = rng(9), l = []; for (let i = 0; i < 3200; i++) { const p = raDec(R() * 360, Math.asin(R() * 2 - 1) / RAD, 60); l.push(p.x, p.y, p.z, 1.2 + 6.5 * Math.pow(R(), .35), R() * 1.5 - .1); } return this.points(l, 1); }
  cluster() {
    const R = rng(4), l = [.04, -.02, 0, -3.1, -.25, .056, -.004, .01, -1.9, -.2, .024, -.006, -.01, -1.8, -.2, .037, .013, 0, -1.3, -.2, -.1, -.3, .1, -.5, -.2, -.02, -.24, .12, -.2, -.2];
    for (let i = 0; i < 420; i++) { const r = Math.pow(R(), 1.7) * 1.05 + .03, p = raDec(R() * 360, Math.asin(R() * 2 - 1) / RAD, r); l.push(p.x, p.y, p.z * .7 + .12, 2.6 + 4.2 * Math.pow(R(), .5), .1 + R() * 1.5); }
    return this.points(l, 1);
  }
  view() { return { focus: V(0, 0, 0), yaw: .12, pitch: .02, dist: 2.5, min: .5, max: 9, fov: 42 }; }
}

// ---- a black hole: every pixel's light ray is integrated through curved space (Schwarzschild metric, unit = one horizon radius)

export class BlackHole extends Stage {
  async load() {
    const { ctx } = this; this.exposure = .9; this.bloom = .085; this.samples = 0; this.pixels = 1.0e6;
    this.hole = screenMesh(/* glsl */`uniform vec3 uEye; uniform float time, uFrame; uniform mat3 uGal; varying vec3 vRay; ${NOISE}${BLACKBODY}${MILKY_WAY.replace('uniform mat3 uGal;', '')}
      vec3 stars(vec3 d){ vec3 c=vec3(0.); float f=42.; for(int i=0;i<3;i++){ vec3 q=d*f; ivec3 id=ivec3(floor(q)); vec3 h=hash3(id+i*57), k=hash3(id+i*57+999); vec3 s=normalize(vec3(id)+.25+h*.5); float a=length(d-s); float m=pow(k.x,7.); c+=blackbody(mix(2800.,11000.,k.y*k.y))*exp(-a*a*mix(1.6e6,4e5,m))*(.012+m*3.2)*step(.7,k.z); f*=1.73; } return c; }
      float streaks(float a,float r,float s){ vec3 q=vec3(cos(a)*2.1,sin(a)*2.1,r*2.3+s); return fbm(q+vec3(0.,0.,fbm(q*.8,2)*1.6),4)*1.5+.5*fbm(vec3(cos(a)*7.,sin(a)*7.,r*9.+s),3); }
      vec4 disc(vec3 p,vec3 v){ float r=length(p.xz); const float r0=3.,r1=13.5; if(r<r0||r>r1) return vec4(0.);
        float a=atan(p.z,p.x), w=2.3/pow(r,1.5), T=26., f0=fract(time/T), f1=fract(f0+.5);
        float n=mix(streaks(a+w*(f0-.5)*T,r,0.),streaks(a+w*(f1-.5)*T,r,40.),abs(f0*2.-1.));
        float edge=smoothstep(r0,r0+.45,r)*smoothstep(r1,r1-7.,r), dens=edge*clamp(.55+n*1.75,0.02,1.7);
        float beta=sqrt(.5/(r-1.)); vec3 along=normalize(vec3(-p.z,0.,p.x)); float g=sqrt(1.-beta*beta)/(1.+beta*dot(along,normalize(v)))*sqrt(1.-1./r); // Doppler and gravitational shift
        float temp=9200.*pow(r0/r,.78)*pow(max(1.-sqrt(r0*.96/r),.02),.25)*1.25; vec3 c=blackbody(temp*pow(g,1.25)*.72);
        float flux=pow(r0/r,2.1)*pow(g,2.7)*7.5; return vec4(c*flux*dens*(.35+dens),clamp(dens*1.15,0.,.97)); }
      void main(){
        vec3 p=uEye,v=normalize(vRay); const float R0=24.; float b=dot(p,v),c=dot(p,p); vec3 L=vec3(0.); float T=1.; bool gone=false;
        if(c>R0*R0){ float q=b*b-c+R0*R0; if(q<0.||b>0.){ p=vec3(0.); } else p+=v*(-b-sqrt(q)); }
        if(p!=vec3(0.)){ vec3 h=cross(p,v); float h2=dot(h,h); float r=length(p); vec3 a=-1.5*h2*p/(r*r*r*r*r);
          for(int i=0;i<230;i++){ float dt=r*mix(.045,.1,smoothstep(2.5,7.,r))*(i==0?fract(ign(gl_FragCoord.xy)+uFrame*.618034)*.5+.5:1.); if(abs(p.y)<.6&&r<14.) dt=min(dt,.45);
            vec3 q=p; v+=a*dt*.5; p+=v*dt; r=length(p); a=-1.5*h2*p/(r*r*r*r*r); v+=a*dt*.5;
            if(q.y*p.y<0.){ vec4 e=disc(mix(q,p,q.y/(q.y-p.y)),v); L+=T*e.rgb; T*=1.-e.a; if(T<.02) break; }
            if(r<1.01){ gone=true; break; } if(r>R0+.5&&dot(p,v)>0.) break; } }
        if(!gone&&T>.02){ vec3 d=normalize(v); L+=T*(milkyWay(d)*.6+stars(d)); }
        gl_FragColor=vec4(L,1.);
      }`, { time: { value: 0 }, uMilky: { value: ctx.milky }, uGal: { value: GALACTIC } });
    this.root.add(this.hole);
  }
  update(dt) { this.hole.material.uniforms.time.value += this.ctx.still ? 0 : dt; }
  view() { return { focus: V(0, 0, 0), yaw: 2.2, pitch: .135, dist: 21, min: 4.5, max: 70, fov: 42 }; }
}

// ---- spiral galaxies: a map of stars, dust and gas is painted once, then marched through as a 3D disc (unit = 1,000 parsecs)

const GALAXY_MAP = /* glsl */`varying vec2 vUv; uniform float andromeda; ${NOISE}
  float arm(vec2 p,float pitch,float turn,float n){ float r=max(length(p),.3); float a=fract((atan(p.y,p.x)-log(r/3.)/tan(pitch)-turn)*n/6.2831853); a=min(a,1.-a); return a*6.2831853*r/n*sin(pitch); }
  vec2 unwind(vec2 p,float pitch){ float a=-log(max(length(p),.3)/3.)/tan(pitch); return mat2(cos(a),sin(a),-sin(a),cos(a))*p; }
  float spots(vec2 p,float f,float keep,float size){ vec2 q=p*f; float s=0.; for(int i=0;i<9;i++){ ivec3 c=ivec3(ivec2(floor(q))+ivec2(i%3-1,i/3-1),int(f*10.)); vec3 h=hash3(c); if(h.z>keep) continue; float d=length(vec2(c.xy)+h.xy-q)/(size*(.4+h.z/keep)); s+=exp(-d*d*4.)*(.4+1.6*fract(h.z*77.)); } return s; }
  void main(){
    vec2 p=(vUv-.5)*44.; float r=length(p); float pitch=andromeda>.5?.145:.225; vec2 w=p+vec2(fbm(vec3(p*.22,1.),4),fbm(vec3(p*.22,9.),4))*1.5+vec2(fbm(vec3(p*.9,2.),4),fbm(vec3(p*.9,5.),4))*.5;
    vec2 u=unwind(w,pitch); float shear=fbm(vec3(u*.55,3.),6), fil=ridged(vec3(u*.9,7.),6), fine=ridged(vec3(w*1.3+shear,11.),5), grain=fbm(vec3(p*7.,2.),4);
    vec4 o=vec4(0.);
    if(andromeda<.5){
      float major=exp(-pow(arm(w,pitch,.35,2.)/.95,2.)), minor=exp(-pow(arm(w,pitch,.35+1.5708,2.)/.72,2.)), spur=exp(-pow(arm(w,pitch*1.25,2.55,1.)/.26,2.))*smoothstep(6.2,7.4,r)*smoothstep(10.,8.6,r);
      float floc=smoothstep(.02,.42,fbm(vec3(u*.95,21.),5)); float arms=(major+minor*.7+spur*.6+floc*.42)*smoothstep(2.4,4.2,r)*smoothstep(18.5,11.,r)*(.5+1.25*smoothstep(-.28,.4,shear)); vec2 bar=mat2(cos(.47),sin(.47),-sin(.47),cos(.47))*p; float bd=length(bar*vec2(1.,2.7));
      o.r=exp(-r/4.4)*(1.05+.6*major+.55*shear)+.75*exp(-pow(bd/3.5,2.4)); o.r*=smoothstep(21.,14.,r+shear*3.);
      float inner=exp(-pow(arm(w,pitch,.35,2.)-.0,2.)/.05);
      o.g=arms*exp(-r/8.)*(.4+1.9*pow(fine,2.))*(1.+grain*1.7)+exp(-r/5.)*.12*smoothstep(3.,5.,r);
      float lane=exp(-pow((arm(w,pitch,.35+.16,2.))/.42,2.))+.7*exp(-pow((arm(w,pitch,.35+1.5708+.16,2.))/.36,2.)); float barLane=exp(-pow((abs(bar.y)-.42)/.16,2.))*smoothstep(4.2,3.,abs(bar.x))*step(.3,abs(bar.x));
      o.b=(lane*(.2+1.7*pow(fil,2.2))+.85*pow(fil,3.)+.6*pow(fine,3.5))*smoothstep(2.4,4.2,r)*exp(-r/8.)*1.5+barLane*.5*fil; o.b*=smoothstep(19.,12.,r);
      o.a=(spots(p,1.15,.55,.2)+spots(p+3.3,2.3,.45,.24)*.8)*smoothstep(.22,.85,arms);
    } else {
      float ring=exp(-pow((r-10.3+shear*1.6)/1.15,2.))+.45*exp(-pow((r-5.4+shear)/.7,2.))+.38*exp(-pow((r-14.6+shear*2.)/1.3,2.)); float a=exp(-pow(arm(w,pitch,.9,2.)/.75,2.));
      o.r=exp(-r/5.2)*(1.+.3*a+.4*shear)*smoothstep(22.5,14.,r+shear*3.)*.72;
      o.g=(ring*.75+a*.42)*exp(-r/15.)*(.35+1.7*pow(fine,2.))*(1.+grain*1.3)*1.7*smoothstep(3.,6.,r)*smoothstep(21.,13.,r);
      o.b=(ring*.8+a*.45*smoothstep(2.,4.,r))*(.25+1.9*pow(fil,2.))*1.9*smoothstep(20.,13.,r)+.4*pow(fine,3.)*smoothstep(1.,3.,r)*smoothstep(18.,12.,r);
      o.a=spots(p,1.25,.4,.17)*smoothstep(.3,.9,ring)*.8;
    }
    gl_FragColor=max(o,0.);
  }`;

export class Galaxy extends Stage {
  constructor(ctx, andromeda) { super(ctx); this.andromeda = andromeda; }
  async load() {
    const { ctx, andromeda } = this, size = ctx.small ? 1024 : 2048; this.exposure = andromeda ? .92 : 1; this.bloom = .05; this.samples = 0; this.pixels = 1.3e6;
    this.map = this.own(bake(ctx.renderer, size, size, GALAXY_MAP, { andromeda: { value: andromeda ? 1 : 0 } }, { mips: true, wrapS: THREE.ClampToEdgeWrapping }));
    const bulge = andromeda ? `5.4*exp(-pow(m/.24,.55))` : `5.*exp(-pow(m/.22,.66))`;
    this.disc = screenMesh(/* glsl */`uniform sampler2D map; uniform vec3 uEye; uniform float uFrame; varying vec3 vRay; ${NOISE}
      float F(float y,float h){ return sign(y)*(1.-exp(-abs(y)/h)); }
      float layer(float y0,float y1,float h){ float d=y1-y0; return abs(d)<h*.02?exp(-abs(y0+y1)*.5/h):h*(F(y1,h)-F(y0,h))/d; } // mean density of an exponential sheet between two heights
      void main(){
        vec3 o=uEye,d=normalize(vRay); if(abs(d.y)<1e-4) d.y=1e-4; const float H=4.,R=22.; float a=(-H-o.y)/d.y,b=(H-o.y)/d.y; float t0=max(0.,min(a,b)),t1=max(a,b);
        float A=dot(d.xz,d.xz),B=dot(o.xz,d.xz),C=dot(o.xz,o.xz)-R*R,q=B*B-A*C; if(q<0.) discard; q=sqrt(q); t0=max(t0,(-B-q)/A); t1=min(t1,(-B+q)/A); if(t1<=t0) discard;
        const int N=44; float dt=(t1-t0)/float(N), j=fract(ign(gl_FragCoord.xy)+uFrame*.618034); vec3 L=vec3(0.),T=vec3(1.); vec2 dx=dFdx(o.xz-d.xz/d.y*o.y)/44.,dy=dFdy(o.xz-d.xz/d.y*o.y)/44.; float g=max(length(dx),length(dy)); if(g>.04){ dx*=.04/g; dy*=.04/g; }
        float t=t0-dt*j; for(int i=0;i<=N;i++,t+=dt){ float ta=max(t,t0),tb=min(t+dt,t1),s=tb-ta; if(s<=0.) continue; float y0=o.y+d.y*ta,y1=o.y+d.y*tb; float tm=y0*y1<0.?mix(ta,tb,y0/(y0-y1)):(ta+tb)*.5; vec3 p=o+d*tm;
          vec4 m0=textureGrad(map,p.xz/44.+.5,dx,dy); float m=length(p*vec3(1.,${andromeda ? '1.25' : '1.55'},1.));
          float old=m0.r*layer(y0,y1,.36), young=m0.g*layer(y0,y1,.09), dust=m0.b*layer(y0,y1,.11), hii=m0.a*layer(y0,y1,.08);
          vec3 e=vec3(1.,.76,.5)*(old*.34+${bulge})+vec3(.5,.7,1.15)*young*2.5+vec3(1.15,.24,.36)*hii*2.1;
          vec3 k=vec3(.72,1.,1.42)*dust*${andromeda ? '3.4' : '8.5'}+1e-5, tr=exp(-k*s); L+=T*e*(1.-tr)/k; T*=tr; }
        gl_FragColor=vec4(L*${andromeda ? '.62' : '.8'},dot(T,vec3(.333)));
      }`, { map: { value: this.map.texture } }, { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor });
    this.root.add(deepField(ctx, 5), this.disc, this.clusters());
    if (andromeda) this.root.add(companions(ctx));
    else this.label('You are here', V(8.2, 0, 0), { off: 0, pin: 1, cls: 'here' });
  }
  clusters() { // young star clusters, scattered at random and lit only where the map says stars are forming
    const n = this.ctx.small ? 14000 : 42000, R = rng(3), pos = new Float32Array(n * 3), k = new Float32Array(n); for (let i = 0; i < n; i++) { const r = Math.sqrt(R()) * 18, a = R() * 6.2832; pos.set([Math.cos(a) * r, (R() - R()) * .12, Math.sin(a) * r], i * 3); k[i] = Math.pow(R(), 5); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('k', new THREE.BufferAttribute(k, 1));
    const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { map: { value: this.map.texture }, px: this.ctx.px }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float k; uniform sampler2D map; uniform float px; varying vec3 vC; void main(){ vec4 m=textureLod(map,position.xz/44.+.5,1.); vec4 v=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*v; float s=clamp(26./-v.z,.35,3.); gl_PointSize=(1.4+k*1.6)*px*max(1.,s*.8); vC=mix(vec3(.55,.75,1.2),vec3(1.2,.5,.6),step(.93,fract(k*91.)))*smoothstep(.12,.6,m.g+m.a*.2)*exp(-m.b*1.4)*(.05+k*1.5)*min(s,1.6); if(vC.b<.004) gl_Position=vec4(2.,2.,2.,1.); }`,
      fragmentShader: `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*max(0.,1.-r*r),1.); }` }));
    m.frustumCulled = false; return m;
  }
  view() { return this.andromeda ? { focus: V(0, 0, 0), yaw: .75, pitch: .28, dist: 44, min: 6, max: 150, fov: 42 } : { focus: V(0, 0, 0), yaw: 1.1, pitch: .78, dist: 40, min: 3, max: 150, fov: 42 }; }
}

// Between galaxies there are no stars to see, only other galaxies.
function deepField(ctx, seed, n = 2600) {
  const R = rng(seed), pos = new Float32Array(n * 3), a = new Float32Array(n * 4), c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { raDec(R() * 360, Math.asin(R() * 2 - 1) / RAD).toArray(pos, i * 3); const big = Math.pow(R(), 14); a.set([2.2 + big * 17 + R() * 2, .22 + R() * .78, R() * 3.14, .025 + .16 * Math.pow(R(), 3) + big * .1], i * 4); const t = R(); c.set(t < .45 ? [1, .8, .58] : t < .8 ? [.72, .85, 1.1] : [1, .62, .45], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('a', new THREE.BufferAttribute(a, 4)); g.setAttribute('c', new THREE.BufferAttribute(c, 3));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { px: ctx.px }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec4 a; attribute vec3 c; uniform float px; varying vec3 vC; varying vec2 vR; varying float vQ; void main(){ vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position=vec4(p.xy,p.w*.9999,p.w); gl_PointSize=a.x*px*1.6; vC=c*a.w; vR=vec2(cos(a.z),sin(a.z)); vQ=a.y; }`,
    fragmentShader: `varying vec3 vC; varying vec2 vR; varying float vQ; void main(){ vec2 p=gl_PointCoord*2.-1.; p=vec2(p.x*vR.x+p.y*vR.y,(p.y*vR.x-p.x*vR.y)/vQ); float r=length(p); if(r>1.) discard; gl_FragColor=vec4(vC*(exp(-r*4.5)*(1.-r)*2.+exp(-r*16.)*2.),1.); }` }));
  m.frustumCulled = false; m.renderOrder = -5; return m;
}
function companions(ctx) { // M32 and M110
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([4.5, -4.2, 6.5, -8, 7.5, -7]), 3)); g.setAttribute('s', new THREE.BufferAttribute(new Float32Array([2.6, .85, .95, 5.6, .5, .32]), 3));
  const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { res: ctx.res }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec3 s; uniform vec2 res; varying vec3 vS; void main(){ vec4 v=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*v; gl_PointSize=min(500.,s.x*projectionMatrix[1][1]*res.y/-v.z); vS=s; }`,
    fragmentShader: `varying vec3 vS; void main(){ vec2 p=gl_PointCoord*2.-1.; p=mat2(.8,.6,-.6,.8)*p; p.y/=vS.y; float r=length(p); if(r>1.) discard; gl_FragColor=vec4(vec3(1.,.8,.58)*vS.z*(exp(-r*6.)*1.1+exp(-r*26.)*3.)*(1.-r),1.); }` }));
  m.frustumCulled = false; return m;
}

// ---- the cosmic web: positions from an N-body simulation (tools/make_cosmic_web.py), one unit = the 240 Mpc box

const WEB = { n: 96, box: 240, scale: 32.977562163438066, aMid: .402, step: 546869 }, OM = .3111;
const growth = a => { let s = 0; const E = x => Math.sqrt(OM / x ** 3 + 1 - OM); for (let i = 0; i < 400; i++) { const x = (i + .5) / 400 * a; s += 1 / (x * E(x)) ** 3 * a / 400; } return E(a) * s; };
export const ageOf = a => 2 / (3 * Math.sqrt(1 - OM)) * Math.asinh(Math.sqrt((1 - OM) / OM) * a ** 1.5) * 977.8 / 67.66; // billion years
export const scaleAt = gyr => (Math.sinh(gyr * 67.66 / 977.8 * 1.5 * Math.sqrt(1 - OM)) * Math.sqrt(OM / (1 - OM))) ** (2 / 3);

export class Web extends Stage {
  async load(get) {
    const { ctx } = this, raw = new Uint8Array(await get.binary('web.bin')), total = raw.length / 7, n = ctx.small ? 300000 : total, N = WEB.n; this.exposure = 1; this.bloom = .07; this.samples = 0; this.pixels = 2e6;
    const q = new Uint8Array(n * 4), s1 = new Int8Array(n * 4), s2 = new Int8Array(n * 4), i8 = new Int8Array(raw.buffer); let j = 0;
    for (let i = 0; i < n; i++) { q[4 * i] = j / (N * N) | 0; q[4 * i + 1] = (j / N | 0) % N; q[4 * i + 2] = j % N; s1[4 * i + 3] = raw[7 * i + 6] - 128; for (let k = 0; k < 3; k++) { s1[4 * i + k] = i8[7 * i + k]; s2[4 * i + k] = i8[7 * i + 3 + k]; } j = (j + WEB.step) % total; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(q, 4)); g.setAttribute('s1', new THREE.BufferAttribute(s1, 4)); g.setAttribute('s2', new THREE.BufferAttribute(s2, 4));
    this.D1 = growth(1); this.dMid = growth(WEB.aMid) / this.D1; this.d = { value: 1 }; this.age = 13.8;
    this.points = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { D: this.d, px: ctx.px, dm: { value: this.dMid }, gain: { value: Math.sqrt(total / n) } }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */`attribute vec4 s1,s2; uniform float D,px,dm,gain; varying vec3 vC; ${NOISE}
        void main(){ vec3 a=s1.xyz, b=s2.xyz; vec3 c2=(b-a/dm)/(1.-dm), c1=b-c2; vec3 r=hash3(ivec3(position.xyz)); // displacement grows smoothly through both stored moments
          vec3 p=(position.xyz+.5+(r.yzx-.5)*(1.-D))/${N.toFixed(1)}+(c1*D+c2*D*D+(r-.5))*${(WEB.scale / 127 / WEB.box).toFixed(8)};
          p=fract(p)-.5; float R=length(p); vec4 v=viewMatrix*vec4(p,1.); float d=length(v.xyz); gl_Position=projectionMatrix*v; // the box is periodic, so wrap what has drifted out of it
          float rho=mix(.42,(s1.w+128.)/255.,smoothstep(.12,.9,D)), hot=smoothstep(.5,.93,rho); float fade=smoothstep(.5,.34,R)*smoothstep(.004,.04,d);
          vec3 c=mix(vec3(.06,.13,.3),vec3(.3,.36,.6),smoothstep(.2,.55,rho)); c=mix(c,vec3(1.15,.72,.42),smoothstep(.55,.82,rho)); c=mix(c,vec3(1.5,1.25,.95),smoothstep(.82,.97,rho));
          float s=clamp(.3/max(d,.02),1.,5.); gl_PointSize=(1.3+hot*.5)*s*px*sqrt(gain); vC=c*fade*(.10+.16*rho+hot*.10)*gain*min(1.6,.9/max(d,.3))/pow(s,.8); if(-v.z<0.||fade<=0.) gl_Position=vec4(2.,2.,2.,1.); }`,
      fragmentShader: `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*max(0.,1.-r*r),1.); }` }));
    this.points.frustumCulled = false; this.root.add(this.points);
  }
  setAge(gyr) { this.age = gyr; this.d.value = growth(Math.max(.02, scaleAt(gyr))) / this.D1; }
  view() { return { focus: V(0, 0, 0), yaw: .9, pitch: .22, dist: .98, min: .06, max: 2.4, fov: 50 }; }
}

// ---- the edge of what can be seen: unit = 46.5 billion light-years

export class OldestLight extends Stage {
  async load(get) {
    const [map] = await get.textures('cmb!'); this.own(map); const { ctx } = this; this.exposure = 1; this.bloom = .05; this.root.rotation.y = .4;
    const frag = inside => /* glsl */`uniform sampler2D map; varying vec2 vUv; varying vec3 vN,vP,vO;
      vec3 ramp(float t){ vec3 c=mix(vec3(.0,.01,.12),vec3(.0,.12,.55),smoothstep(0.,.22,t)); c=mix(c,vec3(.05,.55,.8),smoothstep(.2,.42,t)); c=mix(c,vec3(.95,.85,.55),smoothstep(.4,.56,t)); c=mix(c,vec3(1.,.36,.06),smoothstep(.55,.76,t)); return mix(c,vec3(.42,.02,.01),smoothstep(.76,1.,t)); }
      void main(){ vec3 o=normalize(vO); if(o.x>.0&&o.z>.0&&o.y>-.12) discard; // a wedge is cut away to show the inside
        vec3 c=ramp(clamp((texture(map,vUv).r-.5)*1.25+.5,0.,1.)); float edge=min(max(max(-o.x,-o.z),-.12-o.y),1.); float mu=abs(dot(normalize(vN),normalize(cameraPosition-vP)));
        ${inside ? 'c*=.30+.25*mu;' : 'c*=.62+.5*mu; c+=vec3(1.,.5,.25)*pow(1.-mu,4.)*.5;'} c+=vec3(1.,.72,.45)*exp(-abs(edge)*170.)*1.6; gl_FragColor=vec4(c,1.); }`;
    const vert = `varying vec2 vUv; varying vec3 vN,vP,vO; void main(){ vUv=vec2(uv.x,1.-uv.y); vO=position; vN=mat3(modelMatrix)*normal; vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;
    for (const inside of [true, false]) this.root.add(planetMesh(new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag(inside), uniforms: { map: { value: map } }, side: inside ? THREE.BackSide : THREE.FrontSide }), 256));
    this.root.add(this.inside());
    const ring = (r, k) => { const p = [], f = []; for (let i = 0; i < 180; i++) for (const j of [i, i + 1]) { const a = j / 180 * Math.PI * 2; p.push(V(Math.cos(a) * r, 0, Math.sin(a) * r)); f.push(1); } return lines(ctx, p, f, new THREE.Color(.5, .62, .85).multiplyScalar(k), 1.1); };
    this.root.add(ring(.238, .5), ring(.727, .5)); // comoving distances: redshift 1 is 11.1 billion light-years off, redshift 14 is 33.8 billion
    const at = (r, a) => V(Math.cos(a) * r, 0, Math.sin(a) * r).applyAxisAngle(V(0, 1, 0), .4);
    this.label('Milky Way', V(0, 0, 0), { off: 0, pin: 1, cls: 'here' }); this.label('Light left here 7.9 billion years ago', at(.238, .75), { off: 0, pin: 1 }); this.label('Among the farthest galaxies ever seen', at(.727, .75), { off: 0, pin: 1 });
  }
  inside() {
    const n = 26000, R = rng(8), pos = new Float32Array(n * 3), k = new Float32Array(n), seeds = Array.from({ length: 900 }, () => raDec(R() * 360, Math.asin(R() * 2 - 1) / RAD, .74 * Math.cbrt(R())));
    for (let i = 0; i < n; i++) { const a = seeds[R() * 900 | 0], b = seeds[R() * 900 | 0]; const near = a.distanceTo(b) < .16 ? b : a, t = R(), p = a.clone().lerp(near, t), s = .016; p.add(V((R() + R() - 1) * s, (R() + R() - 1) * s, (R() + R() - 1) * s)); p.toArray(pos, i * 3); k[i] = Math.pow(R(), 3) * .5 + .05; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('k', new THREE.BufferAttribute(k, 1));
    const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: { px: this.ctx.px }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float k; uniform float px; varying vec3 vC; void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_PointSize=1.7*px; float r=length(position); vC=mix(vec3(1.,.9,.75),vec3(1.,.42,.2),smoothstep(.1,.75,r))*k; }`, fragmentShader: `varying vec3 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vC*max(0.,1.-r*r),1.); }` }));
    m.frustumCulled = false; return m;
  }
  view() { return { focus: V(0, 0, 0), yaw: 1.05, pitch: .42, dist: 3.5, min: .06, max: 9, fov: 42 }; }
}
