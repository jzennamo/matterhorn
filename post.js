// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// Screen-space finish for the Matterhorn prototype: the scene is drawn into a float buffer with its depth,
// then ambient occlusion, bloom and light shafts are worked out from that and everything is tone-mapped once.
// The picture's brightness is metered on the way (P.lum), for the eye's adaptation in main.js.
import * as THREE from './three.module.min.js';

const VS = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DEPTH = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec2 uNF;      // near, far
uniform vec2 uPI;      // 1 / projection[0][0], 1 / projection[1][1]
float viewZ(vec2 uv) { float z = texture2D(tDepth, uv).x * 2.0 - 1.0; return 2.0 * uNF.x * uNF.y / (uNF.y + uNF.x - z * (uNF.y - uNF.x)); }
vec3 viewPos(vec2 uv) { float z = viewZ(uv); return vec3((uv * 2.0 - 1.0) * uPI * z, -z); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

// Ambient occlusion from depth alone: corners, gullies, the foot of a wall and the inside of a tree go darker.
const AO_FS = DEPTH + /* glsl */ `
uniform vec2 uPx;
varying vec2 vUv;
void main() {
  vec3 p = viewPos(vUv); float z = -p.z;
  if (z > 1800.0) { gl_FragColor = vec4(1.0); return; }
  vec3 px = viewPos(vUv + vec2(uPx.x, 0.0)), mx = viewPos(vUv - vec2(uPx.x, 0.0)), py = viewPos(vUv + vec2(0.0, uPx.y)), my = viewPos(vUv - vec2(0.0, uPx.y));
  vec3 dx = abs(px.z - p.z) < abs(p.z - mx.z) ? px - p : p - mx;      // the nearer neighbour each way, so edges get no halo
  vec3 dy = abs(py.z - p.z) < abs(p.z - my.z) ? py - p : p - my;
  vec3 n = normalize(cross(dx, dy));
  float R = clamp(z * 0.05, 0.35, 12.0), rot = ign(gl_FragCoord.xy) * 6.2832, occ = 0.0;
  for (int i = 0; i < 10; i++) {
    float fi = float(i) + 0.5, a = fi * 2.39996 + rot, r = sqrt(fi / 10.0) * R;
    vec3 v = viewPos(vUv + vec2(cos(a), sin(a)) * r / (z * uPI) * 0.5) - p;
    float d = length(v);
    // only what rises clearly above the surface counts, so depth rounding on flat ground stays invisible
    occ += max(dot(n, v) / (d + 1e-4) - 0.24, 0.0) * (1.0 - smoothstep(0.6 * R, 2.2 * R, d));
  }
  float ao = clamp(1.0 - occ * 0.24, 0.0, 1.0);
  gl_FragColor = vec4(mix(ao, 1.0, smoothstep(900.0, 1800.0, z)));
}
`;

const BRIGHT_FS = /* glsl */ `
uniform sampler2D tColor;
uniform vec2 uPx;
uniform float uThresh;
varying vec2 vUv;
void main() {
  vec3 c = 0.25 * (texture2D(tColor, vUv + uPx * vec2(-0.5, -0.5)).rgb + texture2D(tColor, vUv + uPx * vec2(0.5, -0.5)).rgb + texture2D(tColor, vUv + uPx * vec2(-0.5, 0.5)).rgb + texture2D(tColor, vUv + uPx * vec2(0.5, 0.5)).rgb);
  float l = max(c.r, max(c.g, c.b)), k = max(l - uThresh, 0.0);
  // alpha carries the scene's own brightness (log2, before the threshold) down the same chain: its small end is the light meter
  gl_FragColor = vec4(min(c * (k * k / (k + 0.6)) / max(l, 1e-4), vec3(24.0)), log2(max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4)));
}
`;
const DOWN_FS = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uPx;      // source texel
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tSrc, vUv) * 4.0;
  c += texture2D(tSrc, vUv + uPx * vec2(-1.0, -1.0)) + texture2D(tSrc, vUv + uPx * vec2(1.0, -1.0)) + texture2D(tSrc, vUv + uPx * vec2(-1.0, 1.0)) + texture2D(tSrc, vUv + uPx * vec2(1.0, 1.0));
  gl_FragColor = c / 8.0;
}
`;
const UP_FS = /* glsl */ `
uniform sampler2D tSrc, tAdd;
uniform vec2 uPx;      // source texel
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv + uPx * vec2(-1.0, 0.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(1.0, 0.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(0.0, -1.0)).rgb + texture2D(tSrc, vUv + uPx * vec2(0.0, 1.0)).rgb;
  c += 0.5 * (texture2D(tSrc, vUv + uPx * vec2(-0.7, -0.7)).rgb + texture2D(tSrc, vUv + uPx * vec2(0.7, -0.7)).rgb + texture2D(tSrc, vUv + uPx * vec2(-0.7, 0.7)).rgb + texture2D(tSrc, vUv + uPx * vec2(0.7, 0.7)).rgb);
  gl_FragColor = vec4(c / 6.0 + texture2D(tAdd, vUv).rgb, 1.0);
}
`;
// The light meter: the mean of log2 brightness over the view, the middle counting most, packed into two bytes of a one-pixel target
// (-12 .. +8 stops) so it can be read back on any device.
const METER_FS = /* glsl */ `
uniform sampler2D tSrc;
void main() {
  float acc = 0.0, ws = 0.0;
  for (int j = 0; j < 9; j++) for (int i = 0; i < 16; i++) {
    vec2 uv = (vec2(float(i), float(j)) + 0.5) / vec2(16.0, 9.0);
    float w = 1.0 - 0.6 * smoothstep(0.15, 0.6, length(uv - vec2(0.5, 0.45)));
    acc += texture2D(tSrc, uv).a * w; ws += w;
  }
  float v = clamp((acc / ws + 12.0) / 20.0, 0.0, 1.0) * 255.0;
  gl_FragColor = vec4(floor(v) / 255.0, fract(v), 0.0, 1.0);
}
`;
// Light shafts: walk from each pixel towards the sun and count how much open sky near the sun the walk crosses.
const SHAFT_FS = /* glsl */ `
uniform highp sampler2D tDepth;
uniform vec3 uSunUv;   // xy: where the sun is on screen, z: how much of it to show
uniform float uAspect;
varying vec2 vUv;
void main() {
  if (uSunUv.z <= 0.001) { gl_FragColor = vec4(0.0); return; }
  vec2 d = uSunUv.xy - vUv;
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), acc = 0.0;
  for (int i = 0; i < 24; i++) {
    vec2 uv = vUv + d * (float(i) + j) / 24.0;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) continue;
    vec2 e = (uv - uSunUv.xy) * vec2(uAspect, 1.0);
    acc += step(1.0, texture2D(tDepth, uv).x) * exp(-dot(e, e) * 11.0);
  }
  vec2 e0 = d * vec2(uAspect, 1.0);
  gl_FragColor = vec4(acc / 24.0 * uSunUv.z * exp(-dot(e0, e0) * 1.6));
}
`;
const COMP_HEAD = /* glsl */ `
uniform sampler2D tColor, tBloom, tAO, tShaft;
uniform vec3 uSunCol;
uniform vec2 uAOpx;
uniform vec4 uAmt;     // occlusion, bloom, shafts, vignette
varying vec2 vUv;
float dither() { return (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0; }
vec3 composite() {
  vec3 c = texture2D(tColor, vUv).rgb;
  float ao = 0.25 * (texture2D(tAO, vUv + uAOpx * vec2(-1.0, -1.0)).r + texture2D(tAO, vUv + uAOpx * vec2(1.0, -1.0)).r + texture2D(tAO, vUv + uAOpx * vec2(-1.0, 1.0)).r + texture2D(tAO, vUv + uAOpx * vec2(1.0, 1.0)).r);
  c *= mix(1.0, ao, uAmt.x);
  c += texture2D(tBloom, vUv).rgb * uAmt.y;
  c += uSunCol * texture2D(tShaft, vUv).r * uAmt.z;
  vec2 q = vUv - 0.5;
  return c * (1.0 - uAmt.w * dot(q, q));
}
`;
// Straight to the screen: three.js tone-maps and encodes. A last half-step of noise keeps skies and fog from banding in 8 bits.
const COMP_FS = COMP_HEAD + /* glsl */ `
void main() {
  gl_FragColor = vec4(composite(), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor.rgb += dither() * smoothstep(0.0, 0.008, max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b)));          // (black stays black: a night sky, the deep sea)
}
`;
// To an 8-bit target, for the edge pass after it: three.js only tone-maps what goes to the screen, so the same ACES curve and sRGB
// encoding are done here by hand. (They must match three's ACESFilmicToneMapping, or the hands drawn on top would not match the scene.)
const COMPL_FS = COMP_HEAD + /* glsl */ `
uniform float uExposure;
vec3 rrtOdt(vec3 v) { return (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081); }
void main() {
  vec3 c = composite() * (uExposure / 0.6);
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * rrtOdt(c);
  c = clamp(c, 0.0, 1.0);
  c = mix(pow(c, vec3(0.41666)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
  gl_FragColor = vec4(c, dot(c, vec3(0.299, 0.587, 0.114)));
}
`;
// The edge pass: multisampling resolves the picture before it is tone-mapped, which leaves stair-steps along a skyline, where sunlit
// snow or rock stands against something far darker or brighter behind it. This smooths those, after tone mapping, and only those: a pixel
// is touched only where the depth buffer shows one thing ending and another beginning, so the rock's own cracks and grain stay sharp.
// (It is FXAA's blend, gated by depth.) It also adds the half-step of noise that keeps skies from banding.
const FXAA_FS = DEPTH + /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uPx;
varying vec2 vUv;
void main() {
  vec4 m = texture2D(tSrc, vUv);
  vec3 col = m.rgb;
  float zNW = viewZ(vUv + uPx * vec2(-1.0, -1.0)), zNE = viewZ(vUv + uPx * vec2(1.0, -1.0)), zSW = viewZ(vUv + uPx * vec2(-1.0, 1.0)), zSE = viewZ(vUv + uPx * vec2(1.0, 1.0));
  float zMin = min(min(zNW, zNE), min(zSW, zSE)), zMax = max(max(zNW, zNE), max(zSW, zSE));
  if (zMax - zMin > 0.06 * zMin + 0.05) {
    float lNW = texture2D(tSrc, vUv + uPx * vec2(-1.0, -1.0)).a, lNE = texture2D(tSrc, vUv + uPx * vec2(1.0, -1.0)).a, lSW = texture2D(tSrc, vUv + uPx * vec2(-1.0, 1.0)).a, lSE = texture2D(tSrc, vUv + uPx * vec2(1.0, 1.0)).a, lM = m.a;
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE))), lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    if (lMax - lMin > max(0.05, lMax * 0.12)) {
      vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
      float red = max((lNW + lNE + lSW + lSE) * 0.03125, 0.0078125), rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + red);
      dir = clamp(dir * rcp, -8.0, 8.0) * uPx;
      vec4 a = 0.5 * (texture2D(tSrc, vUv + dir * (1.0 / 3.0 - 0.5)) + texture2D(tSrc, vUv + dir * (2.0 / 3.0 - 0.5)));
      vec4 b = a * 0.5 + 0.25 * (texture2D(tSrc, vUv - dir * 0.5) + texture2D(tSrc, vUv + dir * 0.5));
      col = (b.a < lMin || b.a > lMax) ? a.rgb : b.rgb;
    }
  }
  gl_FragColor = vec4(col + (ign(gl_FragCoord.xy) - 0.5) / 255.0 * smoothstep(0.0, 0.008, max(col.r, max(col.g, col.b))), 1.0);          // (black stays black: a night sky, the deep sea)
}
`;

export function makePost(renderer) {
  const ext = renderer.extensions;
  if (!renderer.capabilities.isWebGL2 || !(ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float'))) return null;
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), scn = new THREE.Scene(), mesh = new THREE.Mesh(tri, null);
  mesh.frustumCulled = false; scn.add(mesh);
  const mat = (fs, uniforms) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false });
  const v2 = () => ({ value: new THREE.Vector2() }), tex = () => ({ value: null });
  const M = {
    ao: mat(AO_FS, { tDepth: tex(), uNF: v2(), uPI: v2(), uPx: v2() }),
    bright: mat(BRIGHT_FS, { tColor: tex(), uPx: v2(), uThresh: { value: 1.7 } }),
    down: mat(DOWN_FS, { tSrc: tex(), uPx: v2() }),
    up: mat(UP_FS, { tSrc: tex(), tAdd: tex(), uPx: v2() }),
    meter: mat(METER_FS, { tSrc: tex() }),
    shaft: mat(SHAFT_FS, { tDepth: tex(), uSunUv: { value: new THREE.Vector3() }, uAspect: { value: 1 } }),
    comp: mat(COMP_FS, { tColor: tex(), tBloom: tex(), tAO: tex(), tShaft: tex(), uSunCol: { value: new THREE.Vector3() }, uAOpx: v2(), uAmt: { value: new THREE.Vector4(0.75, 0.05, 0.38, 0.35) } }),
    compL: mat(COMPL_FS, { tColor: tex(), tBloom: tex(), tAO: tex(), tShaft: tex(), uSunCol: { value: new THREE.Vector3() }, uAOpx: v2(), uAmt: { value: new THREE.Vector4(0.75, 0.05, 0.38, 0.35) }, uExposure: { value: 0.85 } }),
    fxaa: mat(FXAA_FS, { tSrc: tex(), uPx: v2(), tDepth: tex(), uNF: v2(), uPI: v2() }),
  };
  const LEVELS = 5;
  let rt = null, aoRT = null, shaftRT = null, ldrRT = null, B = [], Uq = [], W = 0, Hh = 0;
  M.compL.uniforms.uAmt = M.comp.uniforms.uAmt;          // one set of amounts for both composites
  // the meter is read back without stalling the frame: into a pixel buffer now, out of it a few frames later once the GPU has got there
  const gl = renderer.getContext(), meterRT = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }), meterBuf = new Uint8Array(4);
  let pbo = null, fence = null, fenceSt = 0, meterN = 0, meterOk = true;
  function meter(src) {
    if (!meterOk) return;
    try {
      if (fence) {
        if (!fenceSt) { const w = gl.clientWaitSync(fence, 0, 0); if (w !== gl.TIMEOUT_EXPIRED) fenceSt = w; return; }          // done: the copy is read a frame later, when the browser has it to hand
        const st = fenceSt; fenceSt = 0;
        gl.deleteSync(fence); fence = null;
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, meterBuf); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        if (st !== gl.WAIT_FAILED) P.lum = ((meterBuf[0] + meterBuf[1] / 255) / 255) * 20 - 12;
        return;          // the next reading starts on a later frame, once this one is out of the buffer
      }
      if (meterN++ % 4) return;          // a reading every fourth frame is plenty: the eye takes a second or two
      if (!pbo) { pbo = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, 4, gl.STREAM_READ); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); }
      M.meter.uniforms.tSrc.value = src.texture; P.pass(M.meter, meterRT);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    } catch (e) { meterOk = false; P.lum = null; }
  }
  const half = (w, h, type) => new THREE.WebGLRenderTarget(Math.max(2, w), Math.max(2, h), { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  const P = {
    samples: 4, shafts: true, fxaa: true, amount: M.comp.uniforms.uAmt.value, target: null,
    lum: null,          // log2 of the view's mean brightness (scene-linear, before exposure); null until the first reading
    setSize(w, h) {
      if (w === W && h === Hh && rt && rt.samples === P.samples) return;
      P.dispose(); W = w; Hh = h;
      const dt = new THREE.DepthTexture(w, h, THREE.UnsignedIntType); dt.minFilter = dt.magFilter = THREE.NearestFilter;
      rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: P.samples, depthTexture: dt, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
      P.target = rt;
      aoRT = half(w >> 1, h >> 1, THREE.UnsignedByteType); shaftRT = half(w >> 2, h >> 2, THREE.UnsignedByteType); ldrRT = half(w, h, THREE.UnsignedByteType);
      for (let i = 0; i < LEVELS; i++) { B.push(half(w >> (i + 1), h >> (i + 1), THREE.HalfFloatType)); if (i < LEVELS - 1) Uq.push(half(w >> (i + 1), h >> (i + 1), THREE.HalfFloatType)); }
    },
    dispose() { for (const t of [rt, aoRT, shaftRT, ldrRT, ...B, ...Uq]) if (t) { if (t.depthTexture) t.depthTexture.dispose(); t.dispose(); } rt = aoRT = shaftRT = ldrRT = null; B = []; Uq = []; P.target = null; },
    pass(m, target) { mesh.material = m; renderer.setRenderTarget(target); renderer.render(scn, cam); },
    // sun: unit vector to the sun, sunCol: its radiance, sunVis: 0..1 (night, storm)
    render(scene, camera, sun, sunCol, sunVis) {
      renderer.setRenderTarget(rt); renderer.render(scene, camera);
      const pm = camera.projectionMatrix.elements, depth = rt.depthTexture, u = M.ao.uniforms;
      u.tDepth.value = depth; u.uNF.value.set(camera.near, camera.far); u.uPI.value.set(1 / pm[0], 1 / pm[5]); u.uPx.value.set(1 / aoRT.width, 1 / aoRT.height);
      P.pass(M.ao, aoRT);
      M.bright.uniforms.tColor.value = rt.texture; M.bright.uniforms.uPx.value.set(1 / W, 1 / Hh);
      P.pass(M.bright, B[0]);
      for (let i = 1; i < LEVELS; i++) { M.down.uniforms.tSrc.value = B[i - 1].texture; M.down.uniforms.uPx.value.set(1 / B[i - 1].width, 1 / B[i - 1].height); P.pass(M.down, B[i]); }
      meter(B[LEVELS - 1]);
      let src = B[LEVELS - 1];
      for (let i = LEVELS - 2; i >= 0; i--) { M.up.uniforms.tSrc.value = src.texture; M.up.uniforms.tAdd.value = B[i].texture; M.up.uniforms.uPx.value.set(1 / src.width, 1 / src.height); P.pass(M.up, Uq[i]); src = Uq[i]; }
      const s = M.shaft.uniforms, v = P._v || (P._v = new THREE.Vector3());
      v.copy(camera.position).addScaledVector(sun, 1000).project(camera);
      const front = v.z < 1 && P.shafts ? 1 : 0, off = Math.max(Math.abs(v.x), Math.abs(v.y));
      s.uSunUv.value.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, front * sunVis * Math.max(0, Math.min(1, (1.5 - off) / 0.4)));
      s.tDepth.value = depth; s.uAspect.value = camera.aspect;
      P.pass(M.shaft, shaftRT);
      const cm = P.fxaa ? M.compL : M.comp, c = cm.uniforms;
      c.tColor.value = rt.texture; c.tBloom.value = src.texture; c.tAO.value = aoRT.texture; c.tShaft.value = shaftRT.texture; c.uSunCol.value.copy(sunCol); c.uAOpx.value.set(1 / aoRT.width, 1 / aoRT.height);
      if (P.fxaa) { c.uExposure.value = renderer.toneMappingExposure; P.pass(cm, ldrRT); const f = M.fxaa.uniforms; f.tSrc.value = ldrRT.texture; f.uPx.value.set(1 / W, 1 / Hh); f.tDepth.value = depth; f.uNF.value.set(camera.near, camera.far); P.pass(M.fxaa, null); }
      else P.pass(cm, null);
    },
  };
  return P;
}
