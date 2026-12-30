// HDR buffer -> bloom -> filmic tone curve -> screen.
import * as THREE from 'three';
import { PASS_VERT, pass, uFrame } from './glsl.js';

const LEVELS = 7;
const half = (w, h, samples = 0, depth = false) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples, depthBuffer: depth, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
const mat = (fragmentShader, uniforms, extra) => new THREE.ShaderMaterial({ vertexShader: PASS_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, ...extra });

export class Post {
  constructor(renderer) {
    this.r = renderer; this.size = '';
    this.down = mat(/* glsl */`uniform sampler2D t; uniform vec2 px; uniform float first; varying vec2 vUv;
      vec3 s(float x,float y){ vec3 c=min(texture(t,vUv+px*vec2(x,y)).rgb,vec3(400.)); if(!(dot(c,c)<1e9)) c=vec3(0.); return first>.5?c/(1.+max(c.r,max(c.g,c.b))*.05):c; }
      void main(){
        vec3 c=s(0.,0.)*.125+(s(-1.,-1.)+s(1.,-1.)+s(-1.,1.)+s(1.,1.))*.125;
        c+=(s(-2.,-2.)+s(2.,-2.)+s(-2.,2.)+s(2.,2.))*.03125+(s(0.,-2.)+s(-2.,0.)+s(2.,0.)+s(0.,2.))*.0625;
        gl_FragColor=vec4(max(c,0.),1.);
      }`, { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } });
    this.up = mat(/* glsl */`uniform sampler2D t; uniform vec2 px; uniform float k; varying vec2 vUv;
      void main(){ vec3 c=texture(t,vUv).rgb*4.; for(int i=0;i<4;i++){ vec2 d=vec2(i<2?-1.:1.,(i&1)==0?-1.:1.); c+=texture(t,vUv+px*d).rgb; c+=2.*texture(t,vUv+px*(i<2?vec2(d.y,0.):vec2(0.,d.y))).rgb; }
        gl_FragColor=vec4(c/16.*k,1.); }`, { t: { value: null }, px: { value: new THREE.Vector2() }, k: { value: 1 } },
      { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
    this.blend = mat(`uniform sampler2D t, old; uniform float k; varying vec2 vUv; void main(){ vec3 a=texture(t,vUv).rgb, b=texture(old,vUv).rgb; if(!(dot(a,a)<1e9)) a=vec3(0.); if(!(dot(b,b)<1e9)) b=a; gl_FragColor=vec4(k>.99?a:mix(b,a,k),1.); }`, { t: { value: null }, old: { value: null }, k: { value: 1 } });
    this.final = mat(/* glsl */`uniform sampler2D t, b; uniform float exposure, bloom, warp, time; uniform vec2 centre; varying vec2 vUv;
      vec3 curve(vec3 c){ // ACES, Stephen Hill's fit
        c=mat3(.59719,.076,.0284,.35458,.90834,.13383,.04823,.01566,.83777)*c;
        c=(c*(c+.0245786)-.000090537)/(c*(.983729*c+.432951)+.238081);
        return clamp(mat3(1.60475,-.10208,-.00327,-.53108,1.10813,-.07276,-.07367,-.00605,1.07602)*c,0.,1.);
      }
      float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
      void main(){
        vec3 c;
        if(warp>.002){ c=vec3(0.); float j=h(gl_FragCoord.xy+time); for(int i=0;i<14;i++){ float s=1.-warp*(float(i)+j)/14.; c+=min(texture(t,centre+(vUv-centre)*s).rgb,vec3(60.)); } c/=14.; }
        else c=texture(t,vUv).rgb;
        c+=texture(b,vUv).rgb*bloom;
        c=curve(max(c,0.)*exposure);
        vec2 q=vUv-.5; c*=1.-dot(q,q)*.42;
        c=mix(c*12.92,1.055*pow(max(c,1e-5),vec3(1./2.4))-.055,step(.0031308,c));
        c+=(h(gl_FragCoord.xy+fract(time)*91.)+h(gl_FragCoord.yx+fract(time)*47.)-1.)/255.;
        gl_FragColor=vec4(c,1.);
      }`, { t: { value: null }, b: { value: null }, exposure: { value: 1 }, bloom: { value: .05 }, warp: { value: 0 }, time: { value: 0 }, centre: { value: new THREE.Vector2(.5, .5) } });
  }
  resize(w, h, samples) {
    const key = [w, h, samples].join(); if (key === this.size) return; this.size = key;
    this.main?.dispose(); this.past?.forEach(t => t.dispose()); this.chain?.forEach(t => t.dispose());
    this.main = half(w, h, samples, true);
    this.past = [half(w, h), half(w, h)]; this.still = 0;
    this.chain = Array.from({ length: LEVELS }, (_, i) => half(Math.max(2, w >> i + 1), Math.max(2, h >> i + 1)));
  }
  // moved: how far the view has shifted since the last frame, in pixels. A steady view is averaged over many jittered frames.
  render(scene, camera, look, moved) {
    const { r, chain, down, up, final } = this; let main = this.main;
    r.setRenderTarget(main); r.clear(); r.render(scene, camera);
    this.still = moved > 1.5 ? 0 : this.still + 1; uFrame.value = (uFrame.value + 1) % 64;
    const b = this.blend.uniforms; b.t.value = main.texture; b.old.value = this.past[0].texture; b.k.value = Math.min(1, Math.max(.07 + moved * .55, 1 / (this.still + 1)));
    pass(r, this.blend, this.past[1]); this.past.reverse(); main = this.past[0];
    let src = main;
    chain.forEach((t, i) => { down.uniforms.t.value = src.texture; down.uniforms.px.value.set(1 / src.width, 1 / src.height); down.uniforms.first.value = i ? 0 : 1; pass(r, down, t); src = t; });
    for (let i = LEVELS - 1; i > 0; i--) { up.uniforms.t.value = chain[i].texture; up.uniforms.px.value.set(1 / chain[i].width, 1 / chain[i].height); up.uniforms.k.value = .85; pass(r, up, chain[i - 1]); }
    const u = final.uniforms;
    u.t.value = main.texture; u.b.value = chain[0].texture; u.exposure.value = look.exposure; u.bloom.value = look.bloom; u.warp.value = look.warp; u.time.value = look.time; u.centre.value.copy(look.centre);
    pass(r, final, null);
  }
}
