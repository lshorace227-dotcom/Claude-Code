// Shared shader code. Every material here renders to a linear HDR buffer; js/post.js turns that into the picture.
import * as THREE from 'three';

export const NOISE = /* glsl */`
uvec3 pcg3(uvec3 v){ v=v*1664525u+1013904223u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; v^=v>>16u; v.x+=v.y*v.z; v.y+=v.z*v.x; v.z+=v.x*v.y; return v; }
vec3 hash3(ivec3 p){ return vec3(pcg3(uvec3(p+32768)))*(1./4294967295.); }
float gnoise(vec3 p){
  ivec3 i=ivec3(floor(p)); vec3 f=fract(p), u=f*f*f*(f*(f*6.-15.)+10.);
  #define G(o) dot(hash3(i+o)*2.-1., f-vec3(o))
  return mix(mix(mix(G(ivec3(0,0,0)),G(ivec3(1,0,0)),u.x),mix(G(ivec3(0,1,0)),G(ivec3(1,1,0)),u.x),u.y),
             mix(mix(G(ivec3(0,0,1)),G(ivec3(1,0,1)),u.x),mix(G(ivec3(0,1,1)),G(ivec3(1,1,1)),u.x),u.y),u.z);
  #undef G
}
float fbm(vec3 p,int n){ float a=.5,s=0.; for(int i=0;i<n;i++){ s+=a*gnoise(p); p=p*2.03+vec3(17.1,3.7,9.2); a*=.5; } return s; }
float ridged(vec3 p,int n){ float a=.5,s=0.; for(int i=0;i<n;i++){ float r=1.-abs(gnoise(p))*2.; s+=a*r*r; p=p*2.07+vec3(5.3,11.9,2.1); a*=.5; } return s; }
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
`;

// Colour of a black body, normalised to its brightest channel (fit by Tanner Helland, in linear light).
export const BLACKBODY = /* glsl */`
vec3 blackbody(float T){
  float t=clamp(T,1000.,40000.)/100.; vec3 c;
  c.r=t<=66.?1.:1.2929362*pow(t-60.,-.1332047592);
  c.g=t<=66.?.3900815788*log(t)-.6318414438:1.1298908609*pow(t-60.,-.0755148492);
  c.b=t>=66.?1.:t<=19.?0.:.5432067891*log(t-10.)-1.1962540891;
  c=pow(clamp(c,0.,1.),vec3(2.2)); return c/max(c.r,max(c.g,c.b));
}`;

// Rayleigh, Mie and ozone extinction for an Earth-sized planet of radius 1. The air is drawn AIR times thicker than life
// (with the same optical depth) so that it still shows from a few planet radii away.
export const AIR = /* glsl */`
const float THICK=1.7, HR=.001256*THICK, HM=.000188*THICK, RT=1.+.0157*THICK;
const vec3 BR=vec3(36.96,86.38,210.9)/THICK; const float BM=25.5/THICK, BMx=28.3/THICK; const vec3 BO=vec3(4.14,11.98,.54)/THICK;
float chapman(float X,float h,float c){
  float s=sqrt(X+h);
  if(c>=0.) return s/(s*c+1.)*exp(-h);
  float x0=sqrt(max(0.,1.-c*c))*(X+h);
  return max(0.,2.*sqrt(x0)*exp(min(X-x0,24.))-s/(1.-s*c)*exp(-h));
}
vec3 airDepth(float r,float mu){ // optical depth from radius r out to space along a ray whose zenith cosine is mu
  float a=chapman(1./HR,(r-1.)/HR,mu)*HR, m=chapman(1./HM,(r-1.)/HM,mu)*HM, o=.0024*THICK*min(12.,1./max(.09,mu+.09));
  return BR*a+BMx*m+BO*o;
}
vec3 sunThroughAir(float r,float mu){ return exp(-airDepth(r,mu)); }
`;

export const SPHERE_VERT = /* glsl */`
varying vec2 vUv; varying vec3 vN; varying vec3 vP;
void main(){ vUv=vec2(uv.x,1.-uv.y); vN=normalize(mat3(modelMatrix)*(normal/vec3(1.))); vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`;

// A full-screen triangle whose fragment shader gets one world-space ray per pixel.
export const RAY_VERT = /* glsl */`
uniform mat4 uInvProj, uCam; varying vec3 vRay; varying vec2 vScreen;
void main(){ vScreen=position.xy*.5+.5; vec4 f=uInvProj*vec4(position.xy,-1.,1.); vRay=mat3(uCam)*(f.xyz/f.w); gl_Position=vec4(position.xy,.99999,1.); }`;

const tri = new THREE.BufferGeometry();
tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

export const uFrame = { value: 0 }; // counts up while pictures build over several frames

export function screenMesh(fragmentShader, uniforms, options = {}) {
  const m = new THREE.Mesh(tri, new THREE.ShaderMaterial({ vertexShader: RAY_VERT, fragmentShader, depthTest: false, depthWrite: false, ...options,
    uniforms: { uInvProj: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() }, uFrame, ...uniforms } }));
  m.frustumCulled = false;
  m.onBeforeRender = (r, s, cam) => {
    const u = m.material.uniforms;
    u.uInvProj.value.copy(cam.projectionMatrixInverse); u.uCam.value.copy(cam.matrixWorld); u.uEye.value.setFromMatrixPosition(cam.matrixWorld);
    m.material.uniformsNeedUpdate = true;
  };
  return m;
}

const flatCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), flatScene = new THREE.Scene(), flatMesh = new THREE.Mesh(tri);
flatMesh.frustumCulled = false; flatScene.add(flatMesh);
export function pass(renderer, material, target, layer) {
  flatMesh.material = material; renderer.setRenderTarget(target, layer); renderer.render(flatScene, flatCam);
}
export const PASS_VERT = `varying vec2 vUv; void main(){ vUv=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }`;

// Runs a shader once into a texture of its own.
export function bake(renderer, w, h, fragmentShader, uniforms = {}, { depth = 0, mips = false, wrapS = THREE.RepeatWrapping, wrapT = THREE.ClampToEdgeWrapping } = {}) {
  const opt = { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, generateMipmaps: mips };
  const rt = depth ? new THREE.WebGL3DRenderTarget(w, h, depth, opt) : new THREE.WebGLRenderTarget(w, h, opt);
  Object.assign(rt.texture, { wrapS, wrapT, wrapR: THREE.RepeatWrapping, anisotropy: 8 });
  const mat = new THREE.ShaderMaterial({ vertexShader: PASS_VERT, fragmentShader, uniforms: { uLayer: { value: 0 }, ...uniforms }, depthTest: false, depthWrite: false });
  for (let i = 0; i < Math.max(1, depth); i++) { mat.uniforms.uLayer.value = (i + .5) / Math.max(1, depth); mat.uniformsNeedUpdate = true; pass(renderer, mat, rt, depth ? i : 0); }
  renderer.setRenderTarget(null); mat.dispose();
  return rt;
}
