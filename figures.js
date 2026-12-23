// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// Figures: the climber, the yeti, the climber's own hands for first person, and the wildlife.
// Everything is built from simple primitives with jointed limbs; all three face +z.
import * as T from './three.module.min.js';

const L = (c, e = 0) => new T.MeshLambertMaterial({ color: c, emissive: e });
const cap = (r, len, seg = 10) => new T.CapsuleGeometry(r, len, 5, seg);
function put(parent, geo, mat, x, y, z, opt = {}) {
  const m = new T.Mesh(geo, mat); m.position.set(x, y, z);
  if (opt.r) m.rotation.set(opt.r[0], opt.r[1], opt.r[2]);
  if (opt.s) m.scale.set(opt.s[0], opt.s[1], opt.s[2]);
  parent.add(m); return m;
}
const pivot = (parent, x, y, z) => { const g = new T.Group(); g.position.set(x, y, z); parent.add(g); return g; };

// A limb or a body: rings along an axis, each an ellipse (n = 2) or something squarer (n > 2), skinned smooth, with rounded ends.
// sec: [t, rx, ry, ox, oy, n] in rising t. axis 'z': the rings lie in xy. axis 'y': they lie in xz, and ry / oy point forward (+z).
// r0, r1: how far the two ends are rounded off. arc: [a0, a1] makes an open panel instead of a closed skin. fold(t, a): relative bulge.
const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
function tube(sec, o = {}) {
  const { seg = 14, sub = 4, axis = 'z', fold = null, arc = null, r0 = 0, r1 = 0 } = o;
  const m = sec.length, g = (i, k) => { const s = sec[Math.max(0, Math.min(m - 1, i))]; return s[k] === undefined ? (k === 5 ? 2 : 0) : s[k]; };
  let R = [];
  for (let i = 0; i < m - 1; i++) for (let q = 0; q < sub; q++) {          // Catmull-Rom through the given rings
    const u = q / sub, r = [];
    for (let k = 0; k < 6; k++) {
      const a = g(i - 1, k), b = g(i, k), c = g(i + 1, k), d = g(i + 2, k);
      r.push(k === 0 || k === 5 ? b + (c - b) * u : 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u * u * u));
    }
    R.push(r);
  }
  R.push([0, 1, 2, 3, 4, 5].map((k) => g(m - 1, k)));
  const dome = (s, len, dir) => [75, 50, 25].map((d) => { const f = d * Math.PI / 180; return [s[0] + dir * len * Math.sin(f), s[1] * Math.cos(f), s[2] * Math.cos(f), s[3], s[4], s[5]]; });
  if (r0 > 0) R = [...dome(R[0], r0, -1), ...R];
  if (r1 > 0) R = [...R, ...dome(R[R.length - 1], r1, 1).reverse()];
  const pos = [], uv = [], idx = [], n = R.length, a0 = arc ? arc[0] : 0, a1 = arc ? arc[1] : Math.PI * 2, t0 = R[0][0], t1 = R[n - 1][0], yUp = axis === 'y';
  const P = (x, y, t) => (yUp ? pos.push(x, t, y) : pos.push(x, y, t));
  const tri = (a, b, c) => (yUp ? idx.push(a, c, b) : idx.push(a, b, c));
  for (let i = 0; i < n; i++) {
    const [t, rx, ry, ox, oy, sq] = R[i];
    for (let j = 0; j <= seg; j++) {
      const a = a0 + (a1 - a0) * j / seg, k = 1 + (fold ? fold(t, a) : 0), e = 2 / sq;
      P(ox + spow(Math.cos(a), e) * rx * k, oy + spow(Math.sin(a), e) * ry * k, t);
      uv.push(j / seg, (t - t0) / (t1 - t0 || 1));
    }
  }
  const w = seg + 1;
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) { const a = i * w + j, b = a + 1, c = a + w, d = c + 1; tri(a, b, c); tri(b, d, c); }
  if (!arc) {                                                               // close the ends
    const c0 = pos.length / 3; P(R[0][3], R[0][4], t0 - (r0 > 0 ? r0 * (1 - Math.sin(75 * Math.PI / 180)) : 0)); uv.push(0.5, 0);
    const c1 = c0 + 1; P(R[n - 1][3], R[n - 1][4], t1 + (r1 > 0 ? r1 * (1 - Math.sin(75 * Math.PI / 180)) : 0)); uv.push(0.5, 1);
    for (let j = 0; j < seg; j++) { tri(c0, j + 1, j); tri(c1, (n - 1) * w + j, (n - 1) * w + j + 1); }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
  geo.computeVertexNormals();
  if (!arc) {                                                               // the skin meets itself along one line: share the normals there
    const N = geo.attributes.normal;
    for (let i = 0; i < n; i++) {
      const a = i * w, b = a + seg, x = N.getX(a) + N.getX(b), y = N.getY(a) + N.getY(b), z = N.getZ(a) + N.getZ(b), l = Math.hypot(x, y, z) || 1;
      N.setXYZ(a, x / l, y / l, z / l); N.setXYZ(b, x / l, y / l, z / l);
    }
  }
  return geo;
}
// A horn: a tube along a curve that tapers to its tip, with growth rings.
function horn(pts, ra, rb, ridges = 0) {
  const tn = 18, rs = 7, c = new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(p[0], p[1], p[2]))), geo = new T.TubeGeometry(c, tn, 1, rs, false), P = geo.attributes.position, v = new T.Vector3();
  for (let i = 0; i <= tn; i++) {
    const u = i / tn, o = c.getPointAt(u), r = (ra + (rb - ra) * u) * (1 + (ridges ? 0.13 * Math.sin(u * ridges * 6.283) : 0));
    for (let j = 0; j <= rs; j++) { const k = i * (rs + 1) + j; v.fromBufferAttribute(P, k).sub(o).multiplyScalar(r).add(o); P.setXYZ(k, v.x, v.y, v.z); }
  }
  geo.computeVertexNormals(); return geo;
}
// Many parts, one mesh: [geometry, colour, matrix]. The colours go in per vertex, so a whole body is a single draw.
const at = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz)), new T.Vector3(sx, sy, sz));
function merge(parts) {
  const P = [], N = [], C = [], col = new T.Color();
  for (const [geo, c, m] of parts) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (m) g.applyMatrix4(m);
    col.set(c);
    const p = g.attributes.position.array, nn = g.attributes.normal.array;
    for (let i = 0; i < p.length; i += 3) { P.push(p[i], p[i + 1], p[i + 2]); N.push(nn[i], nn[i + 1], nn[i + 2]); C.push(col.r, col.g, col.b); }
  }
  const out = new T.BufferGeometry();
  out.setAttribute('position', new T.Float32BufferAttribute(P, 3)); out.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); out.setAttribute('color', new T.Float32BufferAttribute(C, 3));
  return out;
}
const VM = new T.MeshLambertMaterial({ vertexColors: true }), VM2 = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide });
const skin = (parent, parts, mat = VM) => { const m = new T.Mesh(merge(parts), mat); parent.add(m); return m; };
const ball = (r, ws = 12, hs = 9) => new T.SphereGeometry(r, ws, hs);

function iceAxe(len = 0.55) {
  const g = new T.Group(), steel = L(0xb4bcc4), grip = L(0x1b1c1f), tape = L(0xf07a12);
  put(g, new T.CylinderGeometry(0.011, 0.011, len, 8), steel, 0, len / 2, 0);
  put(g, new T.CylinderGeometry(0.015, 0.015, len * 0.34, 8), grip, 0, len * 0.17, 0);
  put(g, new T.CylinderGeometry(0.0125, 0.0125, 0.03, 8), tape, 0, len * 0.42, 0);
  put(g, new T.BoxGeometry(0.02, 0.028, 0.20), steel, 0, len, 0.045, { r: [0.22, 0, 0] });          // pick
  put(g, new T.BoxGeometry(0.055, 0.012, 0.07), steel, 0, len + 0.004, -0.075);                      // adze
  put(g, new T.ConeGeometry(0.011, 0.05, 6), steel, 0, -0.025, 0, { r: [Math.PI, 0, 0] });           // spike
  return g;
}

// ───────────────────────── climber (1.8 m) ─────────────────────────
// Shell jacket, softshell trousers, gaiters and mountain boots, helmet and glacier glasses, a pack with the rope coiled under the lid.
export function buildClimber(suit = false) {
  const C = { jacket: 0xc8202a, jacketD: 0x8a131b, trousers: 0x2c3139, knee: 0x191b20, skin: 0xd9a680, pack: 0x1d4f8f, packD: 0x143a6b, helmet: 0xf2a900, helmetD: 0x9a6a00,
    boot: 0x33261a, sole: 0x0e0f11, gaiter: 0x3a3f48, glove: 0x1a1b1e, gloveP: 0x4a4d54, strap: 0x111317, rope: 0x35e0c8, lens: 0x0a0d12, zip: 0x1a1b1e, lamp: 0xdfe6ee, hair: 0x3a2a1c };
  if (suit) Object.assign(C, {          // a white pressure suit: grey trim, a life-support pack, a helmet with a gold visor
    jacket: 0xe6e4de, jacketD: 0xa9aeb5, trousers: 0xdedcd5, knee: 0xa4a9b0, gaiter: 0xcfcdc6, boot: 0x7a7d83, sole: 0x2a2b2e, glove: 0xd5d3cd, gloveP: 0x8b9097,
    pack: 0xeeece6, packD: 0xb7bcc3, zip: 0x9aa0a8, strap: 0x5d6168 });
  const g = new T.Group(); g.rotation.order = 'YXZ';
  const crease = (A, f) => (t, a) => A * Math.sin(t * f + 1.7 * Math.sin(a + t * 6));
  const B = [];
  // trunk: pelvis in trousers, jacket with a waist, chest and shoulders, a high collar
  B.push([tube([[0.86, 0.125, 0.098, 0, 0, 2.3], [0.93, 0.158, 0.112, 0, 0, 2.3], [1.03, 0.160, 0.112, 0, 0, 2.3]], { axis: 'y', r0: 0.04 }), C.trousers]);
  B.push([tube([[0.99, 0.176, 0.128, 0, 0.004, 2.3], [1.08, 0.163, 0.118, 0, 0.004, 2.3], [1.25, 0.176, 0.128, 0, 0.012, 2.4], [1.37, 0.178, 0.120, 0, 0.004, 2.4], [1.45, 0.150, 0.104, 0, 0, 2.2], [1.515, 0.082, 0.080, 0, 0.004, 2]],
    { axis: 'y', seg: 18, fold: crease(0.016, 38) }), C.jacket]);
  B.push([tube([[1.495, 0.070, 0.074, 0, 0.006], [1.585, 0.073, 0.078, 0, 0.012]], { axis: 'y', sub: 2 }), C.jacketD]);                 // collar
  B.push([new T.BoxGeometry(0.012, 0.50, 0.012), C.zip, at(0, 1.26, 0.132, 0.02)]);                                                  // front zip
  B.push([tube([[0.99, 0.178, 0.130, 0, 0.004, 2.3], [1.025, 0.176, 0.128, 0, 0.004, 2.3]], { axis: 'y', sub: 1 }), C.jacketD]);     // hem
  for (const sx of [-1, 1]) B.push([new T.BoxGeometry(0.075, 0.008, 0.012), C.zip, at(sx * 0.095, 1.335, 0.118, 0, 0, sx * 0.25)]);  // chest pockets
  // neck and head
  B.push([tube([[1.50, 0.050, 0.052, 0, 0.004], [1.61, 0.047, 0.050, 0, 0.010]], { axis: 'y', sub: 2 }), C.skin]);
  B.push([ball(0.105, 18, 14), C.skin, at(0, 1.668, 0.014, 0, 0, 0, 0.90, 1.08, 0.98)]);
  B.push([ball(0.03, 10, 8), C.skin, at(0, 1.622, 0.070, 0, 0, 0, 1.25, 0.9, 1)]);                                                    // chin
  B.push([ball(0.017, 8, 6), C.skin, at(0, 1.652, 0.112, 0, 0, 0, 0.9, 1.25, 1.1)]);                                                  // nose
  for (const sx of [-1, 1]) B.push([ball(0.02, 8, 6), C.skin, at(sx * 0.094, 1.662, 0.006, 0, 0, 0, 0.45, 1.1, 0.75)]);              // ears
  if (suit) {
    B.push([ball(0.168, 24, 18), 0xf0eee8, at(0, 1.672, 0.0)]);                                                                      // helmet shell
    B.push([new T.SphereGeometry(0.171, 24, 12, Math.PI / 2 - 1.05, 2.1, Math.PI * 0.30, Math.PI * 0.34), 0xb8861c, at(0, 1.672, 0.0)]);   // gold sun visor
    B.push([new T.TorusGeometry(0.135, 0.022, 8, 24), 0x9aa0a8, at(0, 1.535, 0.0, Math.PI / 2)]);                                    // neck ring
    B.push([new T.BoxGeometry(0.05, 0.03, 0.03), C.strap, at(0.13, 1.74, 0.07, 0, 0.6)]);                                             // helmet lamp
    B.push([new T.CylinderGeometry(0.012, 0.012, 0.008, 10), C.lamp, at(0.14, 1.74, 0.088, Math.PI / 2, 0.6)]);
  } else {
  B.push([tube([[1.660, 0.092, 0.106, 0, 0.012, 2.2], [1.700, 0.094, 0.107, 0, 0.012, 2.2]], { axis: 'y', sub: 2, arc: [0.17, 2.97], seg: 14 }), C.lens]);   // wrap-round glacier glasses
  B.push([tube([[1.672, 0.097, 0.100, 0, 0.010], [1.690, 0.097, 0.100, 0, 0.010]], { axis: 'y', sub: 1 }), C.strap]);                // their strap
  B.push([new T.SphereGeometry(0.128, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.54), C.helmet, at(0, 1.692, 0.004, 0, 0, 0, 0.98, 1.0, 1.12)]);
  B.push([new T.TorusGeometry(0.1245, 0.011, 6, 22), C.helmetD, at(0, 1.686, 0.004, Math.PI / 2, 0, 0, 0.98, 1.12, 1)]);
  for (const sx of [-1, 1]) for (const k of [0, 1]) B.push([new T.BoxGeometry(0.016, 0.012, 0.05), C.helmetD, at(sx * (0.045 + k * 0.036), 1.80 - k * 0.018, 0.035, -0.22, 0, sx * (0.35 + k * 0.3))]);   // vents
  B.push([new T.BoxGeometry(0.05, 0.034, 0.028), C.strap, at(0, 1.735, 0.135, -0.35)]);                                              // headlamp on the helmet
  B.push([new T.CylinderGeometry(0.014, 0.014, 0.008, 10), C.lamp, at(0, 1.732, 0.150, Math.PI / 2 - 0.35)]);
  }
  // harness, with a belay loop and gear on the loops
  B.push([new T.TorusGeometry(0.165, 0.019, 6, 22), C.strap, at(0, 1.02, 0.002, Math.PI / 2, 0, 0, 1.06, 0.80, 1)]);
  B.push([new T.TorusGeometry(0.042, 0.011, 6, 12), C.rope, at(0, 0.955, 0.128)]);
  for (const sx of [-1, 1]) { B.push([new T.TorusGeometry(0.022, 0.005, 5, 10), 0xb4bcc4, at(sx * 0.165, 0.965, 0.03, 0, Math.PI / 2, 0, 1, 1.5, 1)]); B.push([new T.TorusGeometry(0.02, 0.005, 5, 10), 0xe8731a, at(sx * 0.15, 0.955, -0.07, 0, Math.PI / 2 - 0.4, 0, 1, 1.5, 1)]); }
  // pack: body, lid, the rope under the lid, shoulder straps and a chest strap
  if (suit) {          // life-support pack: a squared box with a lid, side tanks, and a chest unit with a small screen
    B.push([new T.BoxGeometry(0.34, 0.46, 0.17), C.pack, at(0, 1.26, -0.235)]);
    B.push([new T.BoxGeometry(0.36, 0.05, 0.19), C.packD, at(0, 1.505, -0.235)]);
    for (const sx of [-1, 1]) B.push([new T.CylinderGeometry(0.035, 0.035, 0.36, 12), C.packD, at(sx * 0.185, 1.24, -0.26)]);
    B.push([new T.BoxGeometry(0.05, 0.10, 0.02), 0xe8601c, at(0.10, 1.40, -0.325)]);
    B.push([new T.BoxGeometry(0.16, 0.09, 0.07), C.packD, at(0, 1.25, 0.16)]);
    B.push([new T.BoxGeometry(0.09, 0.045, 0.006), 0x0c2a24, at(0, 1.265, 0.197, -0.25)]);
    for (const k of [0, 1, 2]) B.push([new T.CylinderGeometry(0.009, 0.009, 0.012, 8), [0xe8601c, 0x2f6fd0, 0x9aa0a8][k], at(-0.045 + k * 0.045, 1.225, 0.198, Math.PI / 2)]);
  } else {
  B.push([tube([[1.01, 0.120, 0.072, 0, -0.205, 3], [1.14, 0.142, 0.098, 0, -0.215, 3], [1.36, 0.142, 0.098, 0, -0.215, 3], [1.47, 0.128, 0.082, 0, -0.205, 3]], { axis: 'y', r0: 0.03, r1: 0.02 }), C.pack]);
  B.push([ball(0.12, 14, 10), C.packD, at(0, 1.50, -0.20, 0, 0, 0, 1.18, 0.42, 0.82)]);
  B.push([new T.TorusGeometry(0.088, 0.026, 8, 18), C.rope, at(0, 1.54, -0.2, Math.PI / 2 - 0.22, 0, 0)]);
  B.push([new T.BoxGeometry(0.16, 0.14, 0.03), C.packD, at(0, 1.20, -0.318, -0.05)]);                                                // front pocket
  }
  for (const sx of [-1, 1]) {
    B.push([tube([[1.07, 0.019, 0.006, sx * 0.118, 0.118, 3], [1.28, 0.019, 0.006, sx * 0.112, 0.130, 3], [1.44, 0.019, 0.006, sx * 0.105, 0.105, 3], [1.50, 0.019, 0.006, sx * 0.10, 0.03, 3]], { axis: 'y', seg: 8 }), C.strap]);
    B.push([new T.BoxGeometry(0.03, 0.2, 0.012), C.strap, at(sx * 0.165, 1.14, -0.10, 0.5)]);                                        // strap round to the pack
  }
  B.push([new T.BoxGeometry(0.20, 0.016, 0.01), C.strap, at(0, 1.36, 0.134)]);
  skin(g, B);
  const axePack = iceAxe(0.5); axePack.position.set(0.1, 1.05, -0.33); axePack.rotation.set(0.05, 0, 0.06); g.add(axePack);
  // legs: hip → knee → boot
  const leg = (sx) => {
    const hip = pivot(g, sx * 0.1, 0.93, 0);
    skin(hip, [
      [tube([[-0.47, 0.062, 0.068, 0, 0.004], [-0.26, 0.080, 0.090, 0, 0.008], [0.0, 0.092, 0.100, 0, 0]], { axis: 'y', r1: 0.03, fold: crease(0.02, 30) }), C.trousers],
      [new T.TorusGeometry(0.082, 0.012, 5, 14), C.strap, at(0, -0.075, 0, Math.PI / 2 + sx * 0.0, 0, sx * 0.22, 1, 1.08, 1)],        // leg loop
    ]);
    const knee = pivot(hip, 0, -0.45, 0);
    skin(knee, [
      [ball(0.066, 12, 9), C.trousers, at(0, 0, 0.004)],
      [ball(0.05, 10, 8), C.knee, at(0, -0.005, 0.03, 0, 0, 0, 1, 1.25, 0.7)],                                                        // knee patch
      [tube([[-0.24, 0.050, 0.053, 0, 0], [-0.12, 0.060, 0.072, 0, -0.012], [0.0, 0.062, 0.066, 0, 0.002]], { axis: 'y', fold: crease(0.015, 34) }), C.trousers],
      [tube([[-0.415, 0.054, 0.058, 0, 0.004, 2.2], [-0.33, 0.049, 0.052, 0, 0], [-0.22, 0.050, 0.055, 0, -0.004]], { axis: 'y' }), C.gaiter],
      [new T.BoxGeometry(0.008, 0.19, 0.008), C.strap, at(0, -0.32, 0.055)],                                                          // gaiter zip
      [tube([[-0.085, 0.043, 0.044, 0, -0.445, 2.5], [-0.02, 0.050, 0.052, 0, -0.440, 2.5], [0.07, 0.053, 0.040, 0, -0.452, 2.6], [0.145, 0.046, 0.030, 0, -0.461, 2.6]], { r0: 0.022, r1: 0.03 }), C.boot],
      [tube([[-0.105, 0.046, 0.011, 0, -0.490, 3], [0.0, 0.053, 0.011, 0, -0.490, 3], [0.09, 0.056, 0.011, 0, -0.490, 3], [0.175, 0.046, 0.011, 0, -0.490, 3]], { r0: 0.006, r1: 0.008, seg: 10 }), C.sole],
      [new T.BoxGeometry(0.075, 0.006, 0.012), 0xe8731a, at(0, -0.418, 0.062, 0.5)],                                                  // lace cover
    ]);
    return [hip, knee];
  };
  // arms: shoulder → elbow → glove
  const arm = (sx) => {
    const sh = pivot(g, sx * 0.212, 1.44, 0); sh.rotation.z = sx * 0.10;                 // arms hang a little clear of the body
    skin(sh, [
      [ball(0.072, 12, 9), C.jacket, at(sx * -0.004, 0.0, 0, 0, 0, 0, 0.95, 0.92, 1.05)],
      [tube([[-0.31, 0.050, 0.054], [-0.15, 0.057, 0.063], [0.0, 0.060, 0.066]], { axis: 'y', fold: crease(0.022, 36) }), C.jacket],
      ...(suit ? [[tube([[-0.13, 0.0585, 0.0645], [-0.09, 0.0595, 0.0655]], { axis: 'y', sub: 1 }), 0xe8601c]] : []),          // orange arm band
    ]);
    const el = pivot(sh, 0, -0.3, 0);
    skin(el, [
      [ball(0.054, 10, 8), C.jacket],
      [tube([[-0.245, 0.037, 0.040], [-0.11, 0.049, 0.052], [0.0, 0.051, 0.055]], { axis: 'y', fold: crease(0.022, 44) }), C.jacket],
      [tube([[-0.262, 0.040, 0.043], [-0.222, 0.0405, 0.0435]], { axis: 'y', sub: 1 }), C.jacketD],                                   // cuff
      [tube([[-0.385, 0.014, 0.026, sx * -0.004, 0.006, 2.4], [-0.35, 0.019, 0.040, sx * -0.004, 0.004, 2.6], [-0.305, 0.022, 0.043, 0, 0, 2.6], [-0.262, 0.027, 0.030, 0, 0, 2.2]], { axis: 'y', r0: 0.014, seg: 12 }), C.glove],
      [ball(0.015, 8, 6), C.glove, at(sx * -0.012, -0.322, 0.046, 0.5, 0, 0, 1, 2.0, 1)],                                             // thumb
      [ball(0.02, 8, 6), C.gloveP, at(sx * 0.014, -0.30, 0, 0, 0, 0, 0.5, 1.5, 1.6)],                                                 // back-of-hand panel
    ]);
    return [sh, el];
  };
  const [legL, shinL] = leg(-1), [legR, shinR] = leg(1), [armL, foreL] = arm(-1), [armR, foreR] = arm(1);
  const axeHand = iceAxe(0.55); axeHand.position.set(0, -0.3, 0.02); axeHand.rotation.set(Math.PI / 2 + 0.25, 0, 0); axeHand.visible = false; foreR.add(axeHand);
  return { group: g, armL, armR, foreL, foreR, legL, legR, shinL, shinR, axeHand, axePack };
}

// ───────────────────────── yeti (3.3 m) ─────────────────────────
export function buildYeti() {
  const M = { fur: L(0xf2f5f9), furS: L(0xd3dbe5), skin: L(0x3a4553), mouth: L(0x7a0f1c), tooth: L(0xfff4d6), eye: L(0xffe9a0, 0xc79a1e), claw: L(0x191d22) };
  const g = new T.Group(); g.rotation.order = 'YXZ';
  const ball = (parent, r, mat, x, y, z, s) => put(parent, new T.SphereGeometry(r, 16, 12), mat, x, y, z, s ? { s } : {});
  // shaggy coat: cones lying along the surface of an ellipsoid, hanging downwards
  const rnd = (() => { let a = 4711; return () => { a = (a * 1664525 + 1013904223) | 0; return ((a >>> 0) / 4294967296); }; })();
  const tuft = new T.ConeGeometry(0.075, 0.42, 5);
  const coat = (parent, n, cx, cy, cz, rx, ry, rz, size = 1, mat = M.fur) => {
    const im = new T.InstancedMesh(tuft, mat, n), m4 = new T.Matrix4(), q = new T.Quaternion(), up = new T.Vector3(0, 1, 0), d = new T.Vector3(), p = new T.Vector3(), s = new T.Vector3();
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1, a = rnd() * 6.283, w = Math.sqrt(1 - u * u), nx = w * Math.cos(a), ny = u, nz = w * Math.sin(a);
      p.set(cx + nx * rx, cy + ny * ry, cz + nz * rz);
      d.set(nx * 0.55 + (rnd() - 0.5) * 0.3, ny * 0.3 - 0.85, nz * 0.55 + (rnd() - 0.5) * 0.3).normalize().negate();    // cone tip points down and out
      q.setFromUnitVectors(up, d.negate()); const k = size * (0.7 + rnd() * 0.7); s.set(k, k, k);
      m4.compose(p, q, s); im.setMatrixAt(i, m4);
    }
    parent.add(im); return im;
  };
  // body
  ball(g, 0.82, M.fur, 0, 1.9, 0, [1.08, 1.22, 0.92]);
  ball(g, 0.68, M.furS, 0, 1.32, 0.02, [1.05, 0.85, 0.92]);
  ball(g, 0.5, M.fur, -0.62, 2.5, -0.02); ball(g, 0.5, M.fur, 0.62, 2.5, -0.02);
  coat(g, 190, 0, 1.9, 0, 0.9, 1.02, 0.78, 1.15); coat(g, 70, 0, 1.3, 0.02, 0.72, 0.58, 0.63, 1, M.furS);
  coat(g, 40, -0.62, 2.52, -0.02, 0.5, 0.5, 0.5); coat(g, 40, 0.62, 2.52, -0.02, 0.5, 0.5, 0.5);
  // head, sunk between the shoulders
  const head = pivot(g, 0, 2.95, 0.16);
  ball(head, 0.43, M.fur, 0, 0, 0, [1, 1.05, 1]);
  coat(head, 60, 0, 0.05, -0.05, 0.43, 0.45, 0.42, 0.8);
  ball(head, 0.29, M.skin, 0, -0.08, 0.25, [1, 1.02, 0.6]);
  put(head, cap(0.075, 0.34), M.furS, 0, 0.1, 0.4, { r: [0, 0, Math.PI / 2] });                       // brow
  for (const sx of [-1, 1]) { ball(head, 0.055, M.eye, sx * 0.115, 0.0, 0.415); ball(head, 0.025, M.claw, sx * 0.115, 0.0, 0.462); }
  ball(head, 0.07, M.claw, 0, -0.1, 0.44, [1.3, 0.7, 0.7]);                                           // nose
  ball(head, 0.16, M.mouth, 0, -0.26, 0.33, [1.25, 0.72, 0.6]);
  for (let i = 0; i < 6; i++) { const x = (i - 2.5) * 0.058; put(head, new T.ConeGeometry(0.024, 0.085, 5), M.tooth, x, -0.2, 0.425 - Math.abs(x) * 0.25, { r: [Math.PI, 0, 0] }); }
  for (let i = 0; i < 4; i++) { const x = (i - 1.5) * 0.07; put(head, new T.ConeGeometry(0.022, 0.07, 5), M.tooth, x, -0.33, 0.41 - Math.abs(x) * 0.25); }
  // arms that hang to the knees
  const arm = (sx) => {
    const sh = pivot(g, sx * 0.98, 2.5, 0);
    put(sh, cap(0.23, 0.6), M.fur, 0, -0.45, 0); coat(sh, 46, 0, -0.45, 0, 0.26, 0.55, 0.26, 0.85);
    const el = pivot(sh, 0, -0.95, 0); el.rotation.x = -0.35;
    put(el, cap(0.2, 0.52), M.fur, 0, -0.36, 0); coat(el, 40, 0, -0.36, 0, 0.23, 0.46, 0.23, 0.8);
    ball(el, 0.25, M.skin, 0, -0.84, 0.03, [1, 0.9, 1.05]);
    for (let i = -1; i <= 1; i++) put(el, new T.ConeGeometry(0.045, 0.24, 5), M.claw, i * 0.12, -1.02, 0.16, { r: [Math.PI - 0.5, 0, i * 0.2] });
    return [sh, el];
  };
  const leg = (sx) => {
    const hip = pivot(g, sx * 0.4, 1.08, 0);
    put(hip, cap(0.28, 0.5), M.fur, 0, -0.42, 0); coat(hip, 44, 0, -0.4, 0, 0.3, 0.5, 0.3, 0.9);
    ball(hip, 0.3, M.skin, 0, -0.95, 0.14, [1, 0.45, 1.5]);
    for (let i = -1; i <= 1; i++) put(hip, new T.ConeGeometry(0.04, 0.16, 5), M.claw, i * 0.14, -1.0, 0.56, { r: [Math.PI / 2, 0, 0] });
    return hip;
  };
  const [armL, foreL] = arm(-1), [armR, foreR] = arm(1), legL = leg(-1), legR = leg(1);
  return { group: g, head, armL, armR, foreL, foreR, legL, legR };
}

// ───────────────────────── first-person arms ─────────────────────────
// Jacket sleeves and gloved hands with jointed fingers, drawn in their own scene in camera space (camera at the origin,
// looking down -z). Each state of the climber has a fixed looped animation, driven by the stride phase or by time.
const SM = (c, rough, o = {}) => new T.MeshStandardMaterial(Object.assign({ color: c, roughness: rough, metalness: 0 }, o));
function grain(kind) {                    // small tiling canvas used as colour and bump: woven shell fabric, leather, twisted rope
  const n = 64, cv = document.createElement('canvas'); cv.width = cv.height = n;
  const cx = cv.getContext('2d'), im = cx.createImageData(n, n);
  const cell = Array.from({ length: 1024 }, () => 0.5 + Math.random()), slub = Array.from({ length: n }, () => (Math.random() < 0.12 ? (Math.random() - 0.5) * 0.12 : 0));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let v;
    if (kind === 'weave') v = 0.72 + (((i >> 1) + (j >> 1)) & 1 ? 0.07 : -0.04) * cell[(j >> 1) * 32 + (i >> 1)] + ((i + j) % 8 === 0 ? -0.08 : 0) + slub[j] + (Math.random() - 0.5) * 0.16;    // uneven yarns, a few thicker rows
    else if (kind === 'rope') v = 0.62 + 0.38 * Math.sin((j * 2 + i * 4) * Math.PI / 16) * (((j >> 3) + (i >> 4)) % 5 === 0 ? -0.6 : 1);
    else v = 0.70 + (Math.random() - 0.5) * 0.36 + 0.10 * Math.sin(i * 0.9) * Math.sin(j * 1.1) + 0.12 * Math.max(0, Math.sin(i * 0.098 + 1.3 * Math.sin(j * 0.196)) - 0.7) / 0.3;     // pores and creases, a few lighter scuffs
    const k = (j * n + i) * 4, q = Math.max(0, Math.min(1, v)) * 255;
    im.data[k] = im.data[k + 1] = im.data[k + 2] = q; im.data[k + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  const t = new T.CanvasTexture(cv); t.wrapS = t.wrapT = T.RepeatWrapping; t.colorSpace = T.SRGBColorSpace; return t;
}

// The things that hunt on the other worlds: a humped shell carried high on four jointed legs, eyes that glow. Same handles as the yeti
// (armL and armR are the front legs), so one gait drives both.
export function buildCrawler(kind = 'olympus') {
  const C = { olympus: [0x7a3b26, 0x40200f, 0xffb35a], moon: [0x74787f, 0x3a3d43, 0x7fe9ff], io: [0x9a8a2a, 0x4a4114, 0xb6ff5a], trench: [0xcfd8e2, 0x7f8b9a, 0x9fd0ff] }[kind] || [0x7a3b26, 0x40200f, 0xffb35a];
  const M = { shell: L(C[0]), dark: L(C[1]), eye: L(C[2], C[2]), claw: L(0x15171a) };
  const g = new T.Group(); g.rotation.order = 'YXZ';
  const ball = (parent, r, mat, x, y, z, s) => put(parent, new T.SphereGeometry(r, 14, 10), mat, x, y, z, s ? { s } : {});
  ball(g, 0.66, M.shell, 0, 1.5, -0.12, [1.0, 0.7, 1.55]);
  ball(g, 0.5, M.dark, 0, 1.3, -0.1, [0.95, 0.6, 1.35]);
  for (let i = 0; i < 5; i++) put(g, new T.ConeGeometry(0.15 - i * 0.012, 0.42, 5), M.dark, 0, 1.98 - Math.abs(i - 1.5) * 0.07, 0.5 - i * 0.33, { r: [-0.55, 0, 0] });          // a row of plates down the back
  const head = pivot(g, 0, 1.42, 0.86);
  ball(head, 0.34, M.dark, 0, 0, 0.06, [1.12, 0.8, 1.1]);
  for (const sx of [-1, 1]) {
    ball(head, 0.075, M.eye, sx * 0.16, 0.09, 0.36); ball(head, 0.045, M.eye, sx * 0.3, 0.02, 0.22);
    put(head, new T.ConeGeometry(0.05, 0.38, 5), M.claw, sx * 0.13, -0.17, 0.4, { r: [Math.PI / 2 + 0.55, 0, sx * 0.25] });          // mandibles
  }
  if (kind === 'trench') { put(head, cap(0.015, 0.55, 5), M.dark, 0, 0.42, 0.3, { r: [0.7, 0, 0] }); ball(head, 0.07, M.eye, 0, 0.62, 0.52); }          // an angler's lure
  const leg = (sx, z) => {
    const hip = pivot(g, sx * 0.5, 1.35, z);
    put(hip, cap(0.085, 0.52), M.dark, sx * 0.31, 0.15, 0, { r: [0, 0, -sx * 1.12] });
    ball(hip, 0.11, M.shell, sx * 0.62, 0.3, 0);
    put(hip, cap(0.065, 1.5), M.shell, sx * 0.71, -0.5, 0, { r: [0, 0, sx * 0.11] });
    put(hip, new T.ConeGeometry(0.06, 0.22, 5), M.claw, sx * 0.8, -1.3, 0.04, { r: [Math.PI, 0, 0] });
    return hip;
  };
  const armL = leg(-1, 0.5), armR = leg(1, 0.5), legL = leg(-1, -0.62), legR = leg(1, -0.62);
  return { group: g, head, armL, armR, legL, legR };
}

export function buildHands(suit = false) {
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(58, 1, 0.03, 8);
  const sun = new T.DirectionalLight(0xffffff, 1), hemi = new T.HemisphereLight(0x9fc4ff, 0x6a6258, 1); scene.add(sun, hemi);
  const fill = new T.DirectionalLight(0xe6ecf5, 0.4); fill.position.set(0, 0.5, 1); scene.add(fill);            // light off the ground and the rock in front of you, so the near side of the arms is not a silhouette
  // the arm meshes carry uv in metres (round the limb, along it), so one repeat per texture sets its real size
  const rep = (t, n) => { t.repeat.set(n, n); return t; };
  const tw = rep(grain('weave'), 30), tg = rep(grain('weave'), 52), tl = rep(grain('leather'), 26), tr = grain('rope');
  tr.repeat.set(1, 26);
  // broad soft blotches, tiling: roughness and tone change over a hand's width, so the weave does not read as one even checker
  const mottle = (n, lo, hi) => {
    const N = 128, cv = document.createElement('canvas'); cv.width = cv.height = N; const cx = cv.getContext('2d'), im = cx.createImageData(N, N), W = [];
    for (let k = 0; k < 7; k++) W.push([1 + (Math.random() * 3 | 0), 1 + (Math.random() * 3 | 0) * (Math.random() < 0.5 ? -1 : 1), Math.random() * 6.28, 1 / (k + 1.5)]);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      let v = 0; for (const w of W) v += w[3] * Math.sin(6.2832 * (w[0] * i + w[1] * j) / N + w[2]);
      const q = (lo + (hi - lo) * Math.max(0, Math.min(1, 0.5 + 0.45 * v))) * 255, k = (j * N + i) * 4; im.data[k] = im.data[k + 1] = im.data[k + 2] = q; im.data[k + 3] = 255;
    }
    cx.putImageData(im, 0, 0); const t = new T.CanvasTexture(cv); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(n, n); return t;
  };
  const mF = mottle(5, 0.72, 1), mG = mottle(9, 0.7, 1), mL = mottle(11, 0.55, 1);      // sleeve fabric, glove shell, palm leather (polished where it rubs)
  const M = suit ? {          // pressure-suit arms: white outer layer, a metal wrist ring, white gloves with grey grip
    sleeve: new T.MeshPhysicalMaterial({ color: 0xe2e0da, roughness: 0.88, map: tw, bumpMap: tw, bumpScale: 0.7, roughnessMap: mF, aoMap: mF, aoMapIntensity: 0.6, sheen: 0.4, sheenRoughness: 0.6, sheenColor: 0xffffff }),
    cuff: SM(0x9aa0a8, 0.35, { metalness: 0.6 }),
    shell: SM(0xd6d4ce, 0.9, { map: tg, bumpMap: tg, bumpScale: 1.0, roughnessMap: mG, aoMap: mG, aoMapIntensity: 0.6 }),
    palm: SM(0x7d8086, 0.8, { map: tl, bumpMap: tl, bumpScale: 0.9, roughnessMap: mL, aoMap: mL, aoMapIntensity: 0.5 }),
    gaunt: SM(0xb9bdc3, 0.85, { map: tg, bumpMap: tg, bumpScale: 1.1 }),
    strap: SM(0x3a3d42, 0.5), inner: new T.MeshBasicMaterial({ color: 0x060607 }),
    pad: SM(0x9da1a7, 0.85), stitch: SM(0x6f7379, 0.8),
    trim: SM(0xe8601c, 0.7), watch: SM(0x2a2d31, 0.45, { metalness: 0.5 }), face: SM(0x08100f, 0.25, { emissive: 0x03201c }),
    rope: SM(0x35e0c8, 0.8, { map: tr, bumpMap: tr, bumpScale: 2 }),
  } : {
    sleeve: new T.MeshPhysicalMaterial({ color: 0xb51f28, roughness: 0.86, map: tw, bumpMap: tw, bumpScale: 0.9, roughnessMap: mF, aoMap: mF, aoMapIntensity: 0.6, sheen: 0.6, sheenRoughness: 0.55, sheenColor: 0xff8f80 }),
    cuff: SM(0x84161d, 0.82, { map: tw, bumpMap: tw, bumpScale: 1.1, roughnessMap: mF, aoMap: mF, aoMapIntensity: 0.5 }),
    shell: SM(0x4a4e56, 0.9, { map: tg, bumpMap: tg, bumpScale: 1.1, roughnessMap: mG, aoMap: mG, aoMapIntensity: 0.6 }),             // softshell back of the glove
    palm: SM(0x45423e, 0.72, { map: tl, bumpMap: tl, bumpScale: 1.1, roughnessMap: mL, aoMap: mL, aoMapIntensity: 0.5 }),             // goatskin palm, wrapped over the fingertips
    gaunt: SM(0x1e2024, 0.9, { map: tg, bumpMap: tg, bumpScale: 1.3 }),             // glove cuff, tucked into the sleeve
    strap: SM(0x0e0f11, 0.5), inner: new T.MeshBasicMaterial({ color: 0x060607 }),
    pad: SM(0x5c6066, 0.85),                                                          // darker thread on the thumb-side seam
    stitch: SM(0xb0b4b9, 0.8),                                                       // thread along the palm seams
    trim: SM(0xe8731a, 0.7), watch: SM(0x1a1c1f, 0.45, { metalness: 0.5 }), face: SM(0x08100f, 0.25, { emissive: 0x03201c }),
    rope: SM(0x35e0c8, 0.8, { map: tr, bumpMap: tr, bumpScale: 2 }),
  };
  const MATS = [M.sleeve, M.cuff, M.shell, M.palm, M.gaunt, M.strap, M.inner, M.pad, M.stitch];
  const L1 = 0.30, L2 = 0.27, HS = 1.0;            // upper arm and forearm; glove scale (its sizes below already include the glove's bulk)
  const SC = new T.Matrix4().makeScale(HS, HS, HS);
  const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const win = (a, c, w) => { let d = a - c; d -= 6.2832 * Math.round(d / 6.2832); return Math.abs(d) > w ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * d / w); };

  // Bones. The hand is built as a right hand in bind pose: wrist at the origin, fingers toward -z, back of the hand +y,
  // thumb on the -x side; the forearm runs from the wrist to the elbow along +z, the upper arm on from there.
  const HB = 0, FB = 1, UB = 2, FG = (i, j) => 3 + i * 3 + j, TB = (j) => 15 + j, MB = 18, EB = 19;      // MB, EB: twist bones up the forearm
  const FING = [                                    // knuckle (x, y, z), base radius, bone lengths, splay
    { x: -0.0290, y: 0.0010, z: -0.0930, r: 0.0100, l: [0.042, 0.025, 0.021], splay: 0.07 },
    { x: -0.0095, y: 0.0025, z: -0.0970, r: 0.0104, l: [0.046, 0.028, 0.022], splay: 0.01 },
    { x: 0.0105, y: 0.0012, z: -0.0935, r: 0.0099, l: [0.043, 0.027, 0.021], splay: -0.05 },
    { x: 0.0290, y: -0.0030, z: -0.0840, r: 0.0087, l: [0.034, 0.020, 0.019], splay: -0.13 }];
  const FX = FING.map((f) => f.x);
  const THUMB = { p: new T.Vector3(-0.0205, -0.0105, -0.0130), d: new T.Vector3(-0.50, -0.40, -0.77).normalize(), nail: new T.Vector3(-0.80, 0.55, 0.0), l: [0.046, 0.033, 0.029] };
  const thumbBasis = new T.Matrix4();
  { const z = THUMB.d.clone().negate(), y = THUMB.nail.clone().addScaledVector(THUMB.d, -THUMB.nail.dot(THUMB.d)).normalize(), x = new T.Vector3().crossVectors(y, z); thumbBasis.makeBasis(x, y, z); }
  const thumbQ = new T.Quaternion().setFromRotationMatrix(thumbBasis);

  // ── geometry: tubes in their own frame, skinned by a weight function, placed into the bind pose ──
  function collector() {
    const P = [], N = [], UV = [], SI = [], SW = [], IDX = MATS.map(() => []);
    const v = new T.Vector3(), n = new T.Vector3(), nm = new T.Matrix3(), c = new T.Vector3(), nl = new T.Vector3();
    // uvs: metres round and along the tube; mat: material index or fn(local centroid, local normal, placed normal)
    function add(geo, mat, wf, m, uvs) {
      const p = geo.attributes.position, nn = geo.attributes.normal, uv = geo.attributes.uv, ix = geo.index.array, base = P.length / 3, PN = [];
      if (m) nm.getNormalMatrix(m);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), w = wf(x, y, z), pr = [];
        for (let k = 0; k < w.length; k += 2) pr.push([w[k], w[k + 1]]);
        pr.sort((a, b) => b[1] - a[1]); pr.length = Math.min(4, pr.length);
        const s = pr.reduce((a, q) => a + q[1], 0) || 1;
        for (let k = 0; k < 4; k++) { SI.push(pr[k] ? pr[k][0] : 0); SW.push(pr[k] ? pr[k][1] / s : 0); }
        v.set(x, y, z); if (m) v.applyMatrix4(m); P.push(v.x, v.y, v.z);
        n.set(nn.getX(i), nn.getY(i), nn.getZ(i)); if (m) n.applyMatrix3(nm).normalize(); N.push(n.x, n.y, n.z); PN.push(n.x, n.y, n.z);
        UV.push(uv.getX(i) * uvs[0], uv.getY(i) * uvs[1]);
      }
      // triangles come in pairs, one pair per quad of the tube: classify the quad, so a material edge runs straight along the grid
      for (let i = 0; i < ix.length; i += 6) {
        const n6 = Math.min(6, ix.length - i);
        let k = mat;
        if (typeof mat === 'function') {
          c.set(0, 0, 0); nl.set(0, 0, 0); n.set(0, 0, 0);
          for (let q = 0; q < n6; q++) { const e = ix[i + q]; c.x += p.getX(e); c.y += p.getY(e); c.z += p.getZ(e); nl.x += nn.getX(e); nl.y += nn.getY(e); nl.z += nn.getZ(e); n.x += PN[e * 3]; n.y += PN[e * 3 + 1]; n.z += PN[e * 3 + 2]; }
          c.multiplyScalar(1 / n6); nl.normalize(); n.normalize();
          k = mat(c, nl, n);
        }
        for (let q = 0; q < n6; q++) IDX[k].push(base + ix[i + q]);
      }
    }
    function done(mirror) {                         // mirror: the left arm is the right one reflected in x
      const pos = P.slice(), nor = N.slice();
      if (mirror) for (let i = 0; i < pos.length; i += 3) { pos[i] = -pos[i]; nor[i] = -nor[i]; }
      const g = new T.BufferGeometry(), all = [];
      for (let k = 0; k < IDX.length; k++) {
        const L = IDX[k];
        if (!L.length) continue;
        g.addGroup(all.length, L.length, k);
        for (let i = 0; i < L.length; i += 3) mirror ? all.push(L[i], L[i + 2], L[i + 1]) : all.push(L[i], L[i + 1], L[i + 2]);
      }
      g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(UV, 2));
      g.setAttribute('skinIndex', new T.Uint16BufferAttribute(SI, 4)); g.setAttribute('skinWeight', new T.Float32BufferAttribute(SW, 4));
      g.setIndex(all); return g;
    }
    return { add, done };
  }
  // weights along a chain of bones whose joints sit at the given z (falling toward the tip), each blended over +-bw
  const chainW = (bones, joints, bw) => (x, y, z) => {
    const out = []; let acc = 1;
    for (let k = 0; k < bones.length; k++) {
      const f = k < joints.length ? ss(joints[k] + bw[k], joints[k] - bw[k], z) : 0, w = acc * (1 - f);
      if (w > 1e-4) out.push(bones[k], w); acc *= f;
    }
    return out;
  };
  // the palm and the glove cuff: the cuff follows the forearm, the knuckle edge follows the fingers, the thenar the thumb
  const palmW = (x, y, z) => {
    const f = ss(0.004, 0.045, z), k = ss(-0.074, -0.102, z) * 0.6;
    const th = ss(-0.010, -0.032, x) * ss(0.004, -0.014, y) * ss(0.006, -0.018, z) * (1 - ss(-0.058, -0.080, z)) * 0.55;
    const out = [HB, Math.max(0, 1 - f - k - th)];
    if (f > 0) out.push(FB, f);
    if (th > 0) out.push(TB(0), th);
    if (k > 0) {
      let i = 0; while (i < 2 && x > FX[i + 1]) i++;
      const u = Math.min(1, Math.max(0, (x - FX[i]) / (FX[i + 1] - FX[i])));
      out.push(FG(i, 0), k * (1 - u), FG(i + 1, 0), k * u);
    }
    return out;
  };

  // sleeve: irregular folds bunched above the cuff and round the elbow, each a soft ridge running part way round the arm
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const FOLDS = [];                                 // [t, angle, half-width in angle, tilt, width, depth]
  for (const t of [0.087, 0.104, 0.124, 0.147]) FOLDS.push([t + rnd() * 0.004, rnd() * 6.2832, 2.2 + rnd() * 0.7, (rnd() - 0.5) * 0.024, 0.0045 + rnd() * 0.0015, 0.11 + rnd() * 0.03]);
  for (const dt of [-0.038, -0.016, 0.006, 0.028]) FOLDS.push([L2 + dt, 4.71 + (rnd() - 0.5) * 0.6, 1.1 + rnd() * 0.4, (rnd() - 0.5) * 0.02, 0.006, 0.10 + rnd() * 0.03]);   // crook of the elbow is -y
  for (let i = 0; i < 18; i++) FOLDS.push([0.10 + rnd() * 0.42, rnd() * 6.2832, 0.8 + rnd() * 1.5, (rnd() - 0.5) * 0.06, 0.005 + rnd() * 0.008, 0.015 + rnd() * 0.03]);
  const folds = (t, a) => {
    let s = 0;
    for (const [tc, ac, aw, tilt, wd, amp] of FOLDS) {
      const w = win(a, ac, aw); if (!w) continue;
      const d = (t - tc - tilt * Math.sin(a - ac)) / wd; s += amp * w * Math.exp(-d * d);
    }
    const el = (t - L2 - 0.004) / 0.022;
    return (s - 0.015) * ss(0.074, 0.084, t) + (0.14 * win(a, 1.571, 1.6) + 0.04) * Math.exp(-el * el);      // the point of the elbow pushes the sleeve out at the back (+y)
  };
  const SR = [[0, 0.0362, 0.0330], [0.058, 0.0372, 0.0340], [0.076, 0.0395, 0.0365], [0.15, 0.0425, 0.0392], [0.22, 0.0475, 0.0438], [0.27, 0.0515, 0.0480], [0.33, 0.0545, 0.0515], [0.42, 0.0595, 0.0565], [0.62, 0.0650, 0.0625]];      // forearm tapers to the cuff, upper arm fuller
  const sr = (t) => { let i = 0; while (i < SR.length - 2 && t > SR[i + 1][0]) i++; const a = SR[i], b = SR[i + 1], u = Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))); return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]; };
  const SLEEVE = []; for (let t = 0.006; t <= L2 + L1 + 0.05; t += (t > 0.07 && t < 0.17) || Math.abs(t - L2) < 0.06 ? 0.006 : 0.014) { const r = sr(t); SLEEVE.push([t, r[0], r[1], 0, 0, 2.15]); }      // rings close together where the folds are
  const sleeveGeo = tube(SLEEVE, { seg: 30, sub: 2, fold: folds });
  const cuffGeo = tube([[0.006, 0.0402, 0.0365], [0.0085, 0.0428, 0.0390], [0.0135, 0.0429, 0.0391], [0.017, 0.0413, 0.0375], [0.050, 0.0420, 0.0382], [0.065, 0.0412, 0.0374], [0.074, 0.0360, 0.0325]], { seg: 30, sub: 2, fold: (t, a) => 0.02 * Math.sin(a * 3 + t * 40) * ss(0.02, 0.04, t) });
  // palm, from just past the knuckles back to the glove cuff; the palm is cupped and the heel of the little-finger side is full
  const PALM = [[-0.103, 0.0335, 0.0080, 0.001, -0.0040, 2.4], [-0.094, 0.0400, 0.0108, 0.001, -0.0012, 2.8], [-0.072, 0.0423, 0.0150, 0.0015, -0.0016, 2.9],
    [-0.046, 0.0413, 0.0172, 0.0015, -0.0026, 2.7], [-0.020, 0.0362, 0.0184, 0.001, -0.0030, 2.4], [0.000, 0.0308, 0.0190, 0, -0.0020, 2.2],
    [0.020, 0.0314, 0.0204, 0, -0.0010, 2.1], [0.045, 0.0325, 0.0225, 0, 0, 2.05], [0.080, 0.0335, 0.0240, 0, 0, 2.0]];
  const spa = (x, e) => Math.sign(x) * Math.pow(Math.abs(x), e);
  const palmSec = (t) => { let i = 0; while (i < PALM.length - 2 && t > PALM[i + 1][0]) i++; const A = PALM[i], B = PALM[i + 1], u = Math.min(1, Math.max(0, (t - A[0]) / (B[0] - A[0]))); return [1, 2, 3, 4, 5].map((k) => A[k] + (B[k] - A[k]) * u); };
  const palmAng = (x, y, z) => { const q = palmSec(z), a = Math.atan2(spa((y - q[3]) / q[1], q[4] / 2), spa((x - q[2]) / q[0], q[4] / 2)); return a < 0 ? a + 6.2832 : a; };
  const SEAM = 0.42, TEND = FING.map((f) => Math.acos(Math.max(-1, Math.min(1, spa(f.x / 0.041, 1.4)))));      // the palm leather runs from pi + SEAM to 2 pi - SEAM
  const palmFold = (t, a) => {
    const mid = ss(-0.090, -0.072, t) * (1 - ss(-0.022, -0.004, t));
    let f = -0.13 * win(a, 4.71, 0.95) * mid + 0.07 * win(a, 5.5, 0.6) * ss(-0.075, -0.05, t) * (1 - ss(-0.02, 0.0, t)) + 0.08 * win(a, 1.571, 1.15) * mid;   // cupped palm, full heel, arched back
    for (const ta of TEND) f += 0.03 * win(a, ta, 0.17) * ss(-0.088, -0.07, t) * (1 - ss(-0.035, -0.015, t));   // tendons to the knuckles
    return f;
  };
  const palmGeo = tube(PALM, { seg: 44, sub: 3, r0: 0.007, fold: palmFold });
  // stitches along both palm seams: little raised dashes of thread, built in the palm's own frame
  const stitchGeo = (seams, bw, bh) => {
    const parts = [], box = new T.BoxGeometry(bw, bh, 0.0038), m = new T.Matrix4(), p0 = new T.Vector3(), p1 = new T.Vector3(), tx = new T.Vector3(), ny = new T.Vector3(), tz = new T.Vector3(0, 0, 1);
    const pt = (t, a, out) => { const q = palmSec(t), k = 1 + palmFold(t, a); return out.set(q[2] + spa(Math.cos(a), 2 / q[4]) * q[0] * k, q[3] + spa(Math.sin(a), 2 / q[4]) * q[1] * k, t); };
    for (const sa of seams) for (let t = -0.094; t < -0.004; t += 0.0062) {
      const a = typeof sa === 'function' ? sa(t) : sa;
      pt(t, a - 0.01, p0); pt(t, a + 0.01, p1); tx.subVectors(p1, p0).normalize(); ny.crossVectors(tx, tz).normalize(); pt(t, a, p0);
      if (ny.dot(p1.set(p0.x, p0.y + 0.002, 0)) < 0) ny.negate();
      ny.set(ny.x, ny.y, 0).normalize(); tx.crossVectors(ny, tz);
      m.makeBasis(tx, ny, tz).setPosition(p0.addScaledVector(ny, 0.0003)); parts.push(box.clone().applyMatrix4(m));
    }
    const g = new T.BufferGeometry(), P = [], N = [], U = [], I = [];
    for (const q of parts) { const o = P.length / 3; P.push(...q.attributes.position.array); N.push(...q.attributes.normal.array); U.push(...q.attributes.uv.array); for (const i of q.index.array) I.push(o + i); }
    g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(U, 2)); g.setIndex(I); return g;
  };
  const strapGeo = tube([[0.003, 0.0328, 0.0212, 0, -0.0015, 2.15], [0.008, 0.0334, 0.0218, 0, -0.0013, 2.15], [0.017, 0.0336, 0.0222, 0, -0.0010, 2.1], [0.021, 0.0330, 0.0216, 0, -0.0010, 2.1]], { seg: 28, sub: 1 });
  // one finger, base to tip as one skin: knuckle bumps on the back, pads underneath, a little waist at each crease
  const fingerGeo = (r, l) => {
    const [a, b, c] = l, L = a + b + c;
    return tube([[-L + 0.6 * r, 0.74 * r, 0.64 * r, 0, -0.04 * r, 2.2], [-a - b - c * 0.5, 0.80 * r, 0.70 * r, 0, -0.06 * r, 2.3], [-a - b, 0.82 * r, 0.75 * r, 0, 0.03 * r, 2.4],
      [-a - b * 0.5, 0.86 * r, 0.77 * r, 0, -0.05 * r, 2.4], [-a, 0.94 * r, 0.87 * r, 0, 0.04 * r, 2.5], [-a * 0.5, 0.96 * r, 0.87 * r, 0, -0.05 * r, 2.5],
      [-a * 0.12, 1.03 * r, 0.95 * r, 0, 0.03 * r, 2.5], [0.002, 1.08 * r, 1.0 * r, 0, 0.13 * r, 2.6], [0.014, 1.04 * r, 0.9 * r, 0, -0.05 * r, 2.6], [0.026, 0.95 * r, 0.8 * r, 0, -0.2 * r, 2.6]], { seg: 14, sub: 4, r0: 0.74 * r });
  };
  // thumb: a broad flat tip, a waist at each joint, the thenar muscle swelling on the palm side at its base
  // the two free segments are broad across the nail, a little wider than the index, and full on the side that presses against the index in a fist
  const thumbGeo = tube([[-0.0975, 0.0103, 0.0064, 0.0010, -0.0004, 2.3], [-0.0895, 0.0114, 0.0076, 0.0022, -0.0010, 2.4], [-0.080, 0.0118, 0.0088, 0.0032, 0.0004, 2.4], [-0.064, 0.0127, 0.0098, 0.0032, -0.0010, 2.4],
    [-0.047, 0.0140, 0.0112, 0.0016, 0.0004, 2.4], [-0.030, 0.0150, 0.0130, 0, -0.0034, 2.3], [-0.012, 0.0174, 0.0152, 0, -0.0056, 2.2], [0.008, 0.0162, 0.0140, 0, -0.0028, 2.2], [0.020, 0.0125, 0.0115, 0, 0, 2.1]], { seg: 16, sub: 3, r0: 0.0058 });
  // the web between thumb and index: a thick lens of flesh from the side of the index's hand bone to the thumb's base segment.
  // Thick at the base, where it buries the thumb into the hand, thinning to a 3 mm free edge, slightly concave, from the thumb's middle joint to below the index knuckle.
  const web = (() => {
    const V3 = (x, y, z) => new T.Vector3(x, y, z), A = V3(-0.024, -0.003, -0.020), B = V3(-0.031, -0.003, -0.086);
    const D = THUMB.p.clone().addScaledVector(THUMB.d, 0.006), Cc = THUMB.p.clone().addScaledVector(THUMB.d, 0.054);      // just past the thumb's middle joint
    const n0 = new T.Vector3().crossVectors(B.clone().sub(A), Cc.clone().sub(A)).normalize(), ax = B.clone().lerp(Cc, 0.5).sub(A.clone().lerp(D, 0.5)).normalize();
    const NU = 16, NV = 12, P = [], U = [], W = [], I = [], S = new T.Vector3(), H = new T.Vector3(), Tt = new T.Vector3();
    for (const side of [1, -1]) for (let i = 0; i <= NU; i++) for (let j = 0; j <= NV; j++) {
      const u = i / NU, v = j / NV;
      H.lerpVectors(A, B, u); Tt.lerpVectors(D, Cc, u); S.lerpVectors(H, Tt, v).addScaledVector(ax, -0.002 * Math.sin(Math.PI * v) * ss(0.6, 1, u));
      const eu = Math.sqrt(Math.sin(Math.PI / 2 * Math.min(1, u / 0.15))) * (u > 0.88 ? Math.sqrt(Math.max(0, 1 - ((u - 0.88) / 0.12) ** 2)) : 1), ev = Math.sqrt(Math.sin(Math.PI * v));
      const h = side > 0 ? 0.0065 + (0.0015 - 0.0065) * ss(0.1, 0.95, u) : 0.0095 + (0.0015 - 0.0095) * ss(0.1, 0.95, u);
      S.addScaledVector(n0, side * h * eu * ev); P.push(S.x, S.y, S.z); U.push(u * 0.06, v * 0.03);
      const wt = ss(0.2, 0.8, v), w1 = 0.8 * ss(0.75, 1, u); W.push([HB, 1 - wt, TB(0), wt * (1 - w1), TB(1), wt * w1]);
    }
    const n = (NU + 1) * (NV + 1), id = (s, i, j) => s * n + i * (NV + 1) + j;
    for (let s = 0; s < 2; s++) for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
      const a = id(s, i, j), b = id(s, i + 1, j), c = id(s, i + 1, j + 1), d = id(s, i, j + 1);
      s === 0 ? I.push(a, b, c, a, c, d) : I.push(a, c, b, a, d, c);
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals();
    const nn = g.attributes.normal, k0 = id(0, NU / 2, NV / 2);
    if (nn.getX(k0) * n0.x + nn.getY(k0) * n0.y + nn.getZ(k0) * n0.z < 0) { const ix = g.index.array; for (let q = 0; q < ix.length; q += 3) { const t = ix[q + 1]; ix[q + 1] = ix[q + 2]; ix[q + 2] = t; } g.computeVertexNormals(); }
    return { g, n0, W, NU, NV };
  })();

  // knuckle pads: a low moulded pad on each knuckle, built along z and turned to run across the hand
  const padM = new T.Matrix4().makeBasis(new T.Vector3(0, 0, -1), new T.Vector3(0, 1, 0), new T.Vector3(1, 0, 0)).premultiply(SC);
  const padGeos = FING.map((f) => { const w = f.r * 0.6, y = f.y + 1.13 * f.r - 0.0006, z = -(f.z + 0.003); return tube([[f.x - w, 0.0035, 0.0003, z, y - 0.0004, 2], [f.x - 0.5 * w, 0.0085, 0.0010, z, y - 0.0001, 2], [f.x, 0.0098, 0.0012, z, y, 2], [f.x + 0.5 * w, 0.0085, 0.0010, z, y - 0.0001, 2], [f.x + w, 0.0035, 0.0003, z, y - 0.0004, 2]], { seg: 14, sub: 2, r0: 0.002, r1: 0.002 }); });      // soft low ovals, longer along the finger than across
  const padW = (i) => () => [HB, 0.35, FG(i, 0), 0.65];
  // velcro tab with real thickness: a rounded slab bent round the cuff
  const tabGeo = (() => {
    const g = tube([[-0.017, 0.0135, 0.0016, 0, 0, 6], [0.017, 0.0135, 0.0016, 0, 0, 6]], { seg: 16, sub: 6, r0: 0.002, r1: 0.002 }), P = g.attributes.position;
    for (let i = 0; i < P.count; i++) { const X = P.getX(i), Y = P.getY(i), th = P.getZ(i) / 0.043; P.setXYZ(i, Math.sin(th) * (0.0424 + 0.0019 + Y), Math.cos(th) * (0.0388 + 0.0019 + Y), 0.032 + X); }
    g.computeVertexNormals();
    const n0 = new T.Vector3().fromBufferAttribute(g.attributes.normal, 0), p0 = new T.Vector3().fromBufferAttribute(P, 0);
    if (n0.x * p0.x + n0.y * p0.y < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; } g.computeVertexNormals(); }
    return g;
  })();
  // the thumb-side seam sits well round on the palm, so the side of the hand between thumb and index is fabric, as on a real glove
  // (further still under the index knuckle, which a closed index leaves bare)
  const seamT = (z) => Math.PI + SEAM + 0.45 + 0.4 * ss(-0.055, -0.085, z);
  const handMat = (c) => { if (c.z > 0.006) return 4; const z = Math.max(-0.103, c.z), a = palmAng(c.x, c.y, z); return a > seamT(z) && a < 2 * Math.PI - SEAM ? 3 : 2; };
  const C = collector();
  // the sleeve: forearm twist shared out over three bones from wrist to elbow, then the upper arm
  C.add(sleeveGeo, (c, nl) => (nl.z < -0.9 && c.z < 0.01 ? 6 : 0), (x, y, z) => {
    const f = ss(L2 - 0.055, L2 + 0.055, z), tw = Math.min(1, Math.max(0, (z - 0.07) / (L2 - 0.11))), g = 1 - f;
    return tw < 0.5 ? [FB, g * (1 - 2 * tw), MB, g * 2 * tw, UB, f] : [MB, g * (2 - 2 * tw), EB, g * (2 * tw - 1), UB, f];
  }, null, [0.3, 1]);
  C.add(cuffGeo, (c, nl) => (nl.z < -0.9 && c.z < 0.012 ? 6 : 1), () => [FB, 1], null, [0.26, 0.06]);
  C.add(palmGeo, handMat, palmW, SC, [0.24, 0.19]);
  C.add(strapGeo, 5, palmW, SC, [0.18, 0.02]);
  C.add(stitchGeo([2 * Math.PI - SEAM], 0.0013, 0.0010), 8, palmW, SC, [0.01, 0.01]);
  C.add(stitchGeo([seamT], 0.0009, 0.0007), 7, palmW, SC, [0.01, 0.01]);      // thumb side: finer, darker thread, so the fist's edge does not read as a zip
  padGeos.forEach((g, i) => C.add(g, 2, padW(i), padM, [0.03, 0.03]));
  FING.forEach((f, i) => {
    const L = f.l[0] + f.l[1] + f.l[2], m = new T.Matrix4().makeRotationY(f.splay).setPosition(f.x, f.y, f.z).premultiply(SC);
    C.add(fingerGeo(f.r, f.l), (c, nl) => (nl.y < (i === 0 && nl.x < 0 ? -0.8 : -0.3) + 0.6 * ss(-L + 1.8 * f.r, -L + 0.4 * f.r, c.z) ? 3 : 2),      // the palm leather rises gradually round the tip; on the index it stays off the thumb-side face
      chainW([HB, FG(i, 0), FG(i, 1), FG(i, 2)], [0, -f.l[0], -f.l[0] - f.l[1]], [0.010, f.r * 0.85, f.r * 0.7]), m, [0.065, L + 0.03]);
  });
  // the thumb's grip leather covers the pad and rises gently round the tip
  C.add(thumbGeo, (c, nl) => (nl.y < -0.15 + 0.3 * ss(-0.076, -0.104, c.z) ? 3 : 2), chainW([HB, TB(0), TB(1), TB(2)], [0.004, -THUMB.l[0], -THUMB.l[0] - THUMB.l[1]], [0.012, 0.009, 0.008]),
    thumbBasis.clone().setPosition(THUMB.p).premultiply(SC), [0.08, 0.13]);
  { let k = 0, q = 0; C.add(web.g, () => { const n = q++, v = ((n % web.NV) + 0.5) / web.NV; return n < web.NU * web.NV || v > 0.35 ? 2 : 3; }, () => web.W[k++], SC, [1, 1]); }      // fabric outside; leather only on the palm face next to the palm
  const geoR = C.done(false), geoL = C.done(true);

  // contact shadow: dark well past the hand's outline, then fading
  const blobGeo = new T.PlaneGeometry(1, 1), blobTex = (() => {
    const n = 64, cv = document.createElement('canvas'); cv.width = cv.height = n; const cx = cv.getContext('2d'), g = cx.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    g.addColorStop(0, '#fff'); g.addColorStop(0.5, '#ccc'); g.addColorStop(0.8, '#555'); g.addColorStop(1, '#000'); cx.fillStyle = g; cx.fillRect(0, 0, n, n); return new T.CanvasTexture(cv);
  })();
  // Thumb key poses in degrees: [radial abduction away from the index metacarpal, palmar abduction (forward of the palm),
  // nail roll away from the finger nails, MCP flexion, IP flexion]. The metacarpal pivots at the base of the palm; poses blend by slerp.
  const TPOSE = {
    relaxed: [30, 36, 75, 15, 15],      // hanging hand: thumb out from the index with a gap and a web, nail turned to the side
    press: [34, 5, 38, 10, 10],         // palm flat on a slab: thumb spread wide on the rock, nearly straight
    ledge: [22, -4, 30, 30, 45],        // fingers over a lip: thumb along and just under the index, pad on the rock below the lip
    crack: [25, 16, 85, 34, 34],        // jammed up a crack: tucked under the side of the index
    fist: [25.6, 33.9, 100.9, 29.1, 10], // empty fist: lying along the thumb side of the curled index, nearly straight, tip level with its middle knuckle (fitted to a photo)
    fistOut: [25.6, 58.9, 100.9, 4.1, 10], // on the way into a fist the thumb swings out round the fingers, not through them
    shaft: [15, 45, 125, 40, 45],       // round an axe shaft or a rope: wrapped opposite the fingers
  };
  const IDXM = new T.Vector3(-0.011, 0.001, -0.093).normalize();
  function thumbKey(p, sx) {
    const D = Math.PI / 180, up = new T.Vector3(0, 1, 0), dir = IDXM.clone().applyAxisAngle(up, p[0] * D);
    dir.applyAxisAngle(new T.Vector3().crossVectors(dir, up).normalize(), -p[1] * D);
    const nail = up.addScaledVector(dir, -up.dot(dir)).normalize().applyAxisAngle(dir, -p[2] * D), z = dir.clone().negate(), x = new T.Vector3().crossVectors(nail, z);
    const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(x, nail, z));
    return { q: new T.Quaternion(q.x, sx * q.y, sx * q.z, q.w), a1: -p[3] * D, a2: -p[4] * D };      // reflected for the left hand
  }
  const thumbKeys = (sx) => Object.fromEntries(Object.entries(TPOSE).map(([k, p]) => [k, thumbKey(p, sx)]));
  function makeArm(sx) {
    const root = new T.Bone(); root.rotation.order = 'YXZ';                              // the hand: wrist, in camera space
    const fore = new T.Bone(), upper = new T.Bone(); upper.position.set(0, 0, L2);
    const bones = [root, fore, upper], fingers = [];
    for (const f of FING) {
      const b0 = new T.Bone(); b0.rotation.order = 'YXZ'; b0.position.set(sx * f.x, f.y, f.z).multiplyScalar(HS); b0.rotation.y = sx * f.splay; root.add(b0);
      const b1 = new T.Bone(); b1.position.set(0, 0, -f.l[0] * HS); b0.add(b1);
      const b2 = new T.Bone(); b2.position.set(0, 0, -f.l[1] * HS); b1.add(b2);
      bones.push(b0, b1, b2); fingers.push([b0, b1, b2]);
    }
    const tq = new T.Quaternion(thumbQ.x, sx * thumbQ.y, sx * thumbQ.z, thumbQ.w);       // reflected for the left hand
    const t0 = new T.Bone(); t0.position.set(sx * THUMB.p.x, THUMB.p.y, THUMB.p.z).multiplyScalar(HS); t0.quaternion.copy(tq); root.add(t0);
    const t1 = new T.Bone(); t1.position.set(0, 0, -THUMB.l[0] * HS); t0.add(t1);
    const t2 = new T.Bone(); t2.position.set(0, 0, -THUMB.l[1] * HS); t1.add(t2);
    const mid = new T.Bone(), elbow = new T.Bone();                                    // twist bones: the forearm turns progressively from wrist to elbow
    bones.push(t0, t1, t2, mid, elbow);
    scene.add(root, fore, upper, mid, elbow); for (const b of [root, fore, upper, mid, elbow]) b.updateMatrixWorld(true);
    const mesh = new T.SkinnedMesh(sx > 0 ? geoR : geoL, MATS); mesh.frustumCulled = false; scene.add(mesh);
    mesh.bind(new T.Skeleton(bones), new T.Matrix4());
    // things that ride on the forearm and the hand
    put(fore, tabGeo, M.strap, 0, 0, 0, { r: [0, 0, sx < 0 ? 0.95 : 0.25] });                                      // velcro tab of the jacket cuff (to the side under the watch)
    if (sx < 0) {                                                                                                // altimeter watch, worn over the cuff
      put(fore, tube([[0.0275, 0.0434, 0.0397], [0.0375, 0.0436, 0.0399]], { seg: 28, sub: 1 }), M.strap, 0, 0, 0);
      put(fore, new T.CylinderGeometry(0.0120, 0.0127, 0.0066, 24), M.watch, 0, 0.0428, 0.0325);
      put(fore, new T.CylinderGeometry(0.0093, 0.0093, 0.0012, 24), M.face, 0, 0.0464, 0.0325);
      put(fore, new T.TorusGeometry(0.0105, 0.0012, 6, 24), M.watch, 0, 0.0463, 0.0325, { r: [Math.PI / 2, 0, 0] });
    }
    put(root, new T.BoxGeometry(0.013, 0.005, 0.012), M.watch, sx * 0.017, 0.0232, 0.013, { r: [0.05, 0, 0] });         // strap buckle
    // finger pads: soft flesh on the palm side of each segment that fattens as the finger curls; in a fist the index's pads meet and close its curl
    const caps = CAPS.map((cp) => { const c = capGeo(cp, sx), m = new T.Mesh(c.g, M.shell); m.position.set(sx * cp.x * HS, c.y * HS, c.z * HS); m.visible = false; root.add(m); return m; });
    const pads = fingers.map((j, i) => j.map((b, k) => { const m = new T.Mesh(padGeo, M.palm); m.position.set(0, -0.35 * FING[i].r * HS, -0.5 * FING[i].l[k] * HS); m.visible = false; b.add(m); return m; }));
    // soft contact shadow under a hand planted on the rock
    const blob = new T.Mesh(blobGeo, new T.MeshBasicMaterial({ color: 0x000000, alphaMap: blobTex, transparent: true, opacity: 0, depthWrite: false, fog: false }));
    blob.renderOrder = -1; blob.visible = false; scene.add(blob);
    return { sx, root, fore, upper, mid, elbow, blob, pads, caps, fingers, thumb: [t0, t1, t2], tq, cur: new Float32Array(7), tgt: new Float32Array(7),
      hold: { act: false, age: 0, w: 0, dr: 0, sp: 0, ck: 0, type: '', bp: new T.Vector3(), bq: new T.Quaternion(), p0: new T.Vector3(), q0: new T.Quaternion(), c0: 0, p: new T.Vector3(), q: new T.Quaternion(), c: 0 },
      lastP: new T.Vector3(), lastQ: new T.Quaternion(), lastC: 0, tk: thumbKeys(sx) };
  }
  const padGeo = new T.SphereGeometry(1, 12, 8);
  // side caps of a full fist: the outer face of the curled index (thumb side) and little finger, a shallow dome whose outline runs
  // through the joint centres (knuckle, middle joint, end joint, tip, palm under the knuckle) so every edge hides inside a finger
  const CAPS = [{ x: -0.0376, out: -1, poly: [[0.001, -0.093], [-0.041, -0.094], [-0.032, -0.071], [-0.011, -0.076], [-0.012, -0.089]] },
    { x: 0.0364, out: 1, poly: [[-0.003, -0.084], [-0.037, -0.082], [-0.030, -0.063], [-0.011, -0.066], [-0.010, -0.079]] }];
  function capGeo(cp, sx) {
    const n = cp.poly.length, cy = cp.poly.reduce((a, q) => a + q[0], 0) / n, cz = cp.poly.reduce((a, q) => a + q[1], 0) / n, B = [], P = [], U = [], I = [], R = 4;
    for (let k = 0; k < n; k++) { const a = cp.poly[k], b = cp.poly[(k + 1) % n]; for (let s = 0; s < 4; s++) B.push([a[0] + (b[0] - a[0]) * s / 4, a[1] + (b[1] - a[1]) * s / 4]); }
    const push = (y, z, d) => { P.push(sx * cp.out * 0.001 * d * HS, (y - cy) * HS, (z - cz) * HS); U.push(y, z); };
    push(cy, cz, 1);
    for (let r = 1; r <= R; r++) for (const q of B) { const t = r / R; push(cy + (q[0] - cy) * t, cz + (q[1] - cz) * t, 1 - t * t); }
    const m = B.length, at = (r, k) => r === 0 ? 0 : 1 + (r - 1) * m + (k % m);
    for (let k = 0; k < m; k++) I.push(0, at(1, k), at(1, k + 1));
    for (let r = 1; r < R; r++) for (let k = 0; k < m; k++) I.push(at(r, k), at(r + 1, k), at(r + 1, k + 1), at(r, k), at(r + 1, k + 1), at(r, k + 1));
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(U, 2)); g.setIndex(I); g.computeVertexNormals();
    if (g.attributes.normal.getX(0) * sx * cp.out < 0) { const ix = g.index.array; for (let q = 0; q < ix.length; q += 3) { const t = ix[q + 1]; ix[q + 1] = ix[q + 2]; ix[q + 2] = t; } g.computeVertexNormals(); }
    return { g, y: cy, z: cz };
  }
  const R = makeArm(1), Lf = makeArm(-1);

  // finger shapes: c > 0 closes the fist, c < 0 hooks the fingers over an edge with the knuckles near straight
  const qT = new T.Quaternion();
  // dr > 0 drapes them over a ledge instead: bent hard at the knuckles, the rest near flat on the tread
  // sp > 0 spreads the fingers, as on a palm pressed flat
  const FTIGHT = [[-0.262, -0.211], [-0.222, -0.211], [-0.130, -0.176], [-0.020, -0.141]];      // full fist: middle joints about 113, 113, 110, 106 degrees, end joints 82, 82, 80, 78
  function curl(arm, c, dr = 0, sp = 0, shaft = false, ck = 0) {
    const s = arm.sx;
    for (let i = 0; i < 4; i++) {
      let pg = 0;
      const j = arm.fingers[i], f = FING[i], open = Math.max(0, 0.15 - Math.abs(c)) * (i - 1.3) * 0.25 - sp * (1.4 - i) * 0.07;    // a relaxed open hand fans a little
      if (c >= 0) {
        const cc = Math.min(1, c * (1 + 0.08 * i)), tf = shaft ? 0 : ss(0.5, 1, cc);      // a tight empty fist: fingertips folded onto the palm about 2.5 cm below the knuckles
        j[0].rotation.x = -(0.12 + 0.03 * i + cc * 1.42); j[1].rotation.x = -(0.16 + 0.04 * i + cc * 1.55) + FTIGHT[i][0] * tf; j[2].rotation.x = -(0.10 + cc * 1.12) + FTIGHT[i][1] * tf;
        pg = shaft ? 0 : ss(0.3, 1, cc);
      }
      else { const hk = -c; j[0].rotation.x = -(0.12 + hk * (0.30 + 0.05 * i)); j[1].rotation.x = -(0.16 + hk * (1.20 + 0.06 * i)); j[2].rotation.x = -(0.10 + hk * 0.55); }
      j[0].rotation.y = s * (f.splay * (1 - 0.6 * Math.min(1, Math.abs(c))) - open);
      const r = FING[i].r * HS;
      for (let k = 0; k < 3; k++) { const m = arm.pads[i][k], g = c >= 0 ? pg : 0; m.visible = g > 0.01; m.scale.set(0.62 * r, 0.38 * r + (0.09 * r + (k === 1 ? 0.0025 : 0.0038) * HS) * g, 0.42 * FING[i].l[k] * HS); }
      if (dr > 0) { j[0].rotation.x += (-(1.22 + 0.06 * i) - j[0].rotation.x) * dr; j[1].rotation.x += (-(0.38 + 0.05 * i) - j[1].rotation.x) * dr; j[2].rotation.x += (-0.22 - j[2].rotation.x) * dr; }
    }
    // thumb: from the relaxed pose toward the fist (or a shaft grip) as the hand closes, then toward the pose the hold asks for
    const cs = c > 0 && !shaft ? ss(0.8, 1, c) : 0; for (const m of arm.caps) { m.visible = cs > 0.01; m.scale.setScalar(Math.max(cs, 0.001)); }
    const K = arm.tk, t = arm.thumb, F = shaft ? K.shaft : K.fist;
    const wF = ss(0.6, 1, c), wE = Math.max(dr, Math.min(1, -c / 0.7));      // the fingers close first, the thumb wraps over them last
    let a1 = K.relaxed.a1 + (F.a1 - K.relaxed.a1) * wF, a2 = K.relaxed.a2 + (F.a2 - K.relaxed.a2) * wF;
    qT.copy(K.relaxed.q).slerp(F.q, wF);
    if (!shaft && wF > 0 && wF < 1) { const b = 4 * wF * (1 - wF); qT.slerp(K.fistOut.q, b); a1 += (K.fistOut.a1 - a1) * b; a2 += (K.fistOut.a2 - a2) * b; }
    for (const [P, w] of [[K.crack, ck], [K.ledge, wE], [K.press, sp]]) if (w > 0) { qT.slerp(P.q, w); a1 += (P.a1 - a1) * w; a2 += (P.a2 - a2) * w; }
    t[0].quaternion.copy(qT); t[1].rotation.set(a1, 0, 0); t[2].rotation.set(a2, 0, 0);
  }

  // two-bone arm: the shoulder is off screen, the elbow hangs down and out; the wrist is held within what a wrist can do
  const Yp = new T.Vector3(0, 1, 0), vS = new T.Vector3(), vD = new T.Vector3(), vP = new T.Vector3(), vE = new T.Vector3(), vA = new T.Vector3(), vB = new T.Vector3(), vX = new T.Vector3(), vF = new T.Vector3(), mB = new T.Matrix4(), qD = new T.Quaternion();
  const FLEX0 = -1.15, FLEX1 = 1.1, ULN = 0.6, RAD = 0.33;           // wrist limits in radians: flexion (palm-ward), extension, toward the little finger, toward the thumb
  function solve(arm) {
    const W = arm.root.position, Q = arm.root.quaternion, max = (L1 + L2) * 0.997, easy = 0.52;   // straightest the arm goes (about 9 degrees of bend left); comfortable reach (about 45 degrees)
    const ln = lean * lean * (3 - 2 * lean); vS.set(arm.sx * 0.19, -0.25 + 0.01 * ln, 0.10 - 0.07 * ln); vD.subVectors(W, vS); let d = vD.length();     // leaning in to the rock, the shoulders come forward
    if (d > easy) {
      const sh = Math.min(0.07, d - easy); vS.addScaledVector(vD, sh / d); vD.subVectors(W, vS); d = vD.length();    // reaching: the shoulder comes forward first, but only so far
      if (d > max) { W.copy(vS).addScaledVector(vD, max / d); vD.subVectors(W, vS); d = max; }                       // still out of reach: the hand stops short
    }
    vD.multiplyScalar(1 / d);
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const up = ss(-0.25, 0.05, W.y);                                                     // reaching up, the elbow drops in front of you toward the rock instead of back
    vP.set(arm.sx * (0.75 - 0.5 * up), -1, 0.15 - 1.2 * up).normalize();
    vE.set(arm.sx, -0.8, 0.3 - 0.3 * up).normalize(); vP.lerp(vE, ln);                  // on the rock the elbow swings out and down, so the arm shows its bend instead of lining up with the view
    vP.addScaledVector(vD, -vP.dot(vD)).normalize();
    vE.copy(vS).addScaledVector(vD, a).addScaledVector(vP, h);
    vA.subVectors(vE, W).normalize();
    for (let pass = 0; pass < 2; pass++) {
      // forearm frame: z up the bone, x from the hand's own side-to-side axis, so the forearm turns (pronates) with the hand
      vX.set(1, 0, 0).applyQuaternion(Q); vX.addScaledVector(vA, -vX.dot(vA));
      if (vX.lengthSq() < 1e-4) vX.set(0, 1, 0).cross(vA);
      vX.normalize(); vB.crossVectors(vA, vX);
      if (pass) break;
      vF.set(0, 0, -1).applyQuaternion(Q);
      const fl = Math.atan2(vF.dot(vB), -vF.dot(vA)), dv = Math.asin(Math.max(-1, Math.min(1, vF.dot(vX))));
      const fl2 = Math.max(FLEX0, Math.min(FLEX1, fl)), dv2 = arm.sx > 0 ? Math.max(-RAD, Math.min(ULN, dv)) : Math.max(-ULN, Math.min(RAD, dv));
      if (fl2 === fl && dv2 === dv) break;
      vP.copy(vA).multiplyScalar(-Math.cos(fl2)).addScaledVector(vB, Math.sin(fl2)).multiplyScalar(Math.cos(dv2)).addScaledVector(vX, Math.sin(dv2)).normalize();
      Q.premultiply(qD.setFromUnitVectors(vF, vP));
    }
    arm.fore.position.copy(W); arm.fore.quaternion.setFromRotationMatrix(mB.makeBasis(vX, vB, vA));
    // at the elbow the sleeve turns to the hinge (x along the elbow's axis, crook of the elbow at -y); the twist is shared out up the forearm
    vD.subVectors(vS, vE).normalize(); vF.crossVectors(vA, vD);
    let ph = 0; if (vF.lengthSq() > 1e-4) { vF.normalize(); ph = Math.atan2(vP.crossVectors(vX, vF).dot(vA), vX.dot(vF)); ph = Math.max(-1.3, Math.min(1.3, ph)); }
    arm.elbow.position.copy(W); arm.elbow.quaternion.setFromAxisAngle(vA, ph).multiply(arm.fore.quaternion);
    arm.mid.position.copy(W); arm.mid.quaternion.setFromAxisAngle(vA, ph * 0.5).multiply(arm.fore.quaternion);
    arm.upper.position.copy(vE); arm.upper.quaternion.setFromUnitVectors(vA, vD).multiply(arm.elbow.quaternion);
  }

  // ice axe in the right hand: 'swing' grips the shaft, 'cane' rests the palm on the head
  const AXL = 0.5, axe = iceAxe(AXL); axe.rotation.order = 'ZYX'; R.root.add(axe); axe.visible = false;
  const GRIP = new T.Vector3(0, -0.026, -0.078);
  function mountAxe(mode) {
    if (mode === 'swing') { axe.rotation.set(0, Math.PI, Math.PI / 2); axe.position.set(0.11, GRIP.y, GRIP.z); }
    else { axe.rotation.set(0, 0, 0); axe.position.set(0, -0.022 - AXL, -0.056); }
  }
  // abseil rope: down through the guide hand to the belay device, out through the brake hand
  const ropeGeo = new T.CylinderGeometry(0.0055, 0.0055, 1, 8, 1);
  const rope = [0, 1, 2].map(() => { const m = new T.Mesh(ropeGeo, M.rope); m.visible = false; scene.add(m); return m; });
  const dev = put(scene, new T.TorusGeometry(0.02, 0.006, 8, 16), M.watch, 0, 0, 0); dev.visible = false;
  function seg(m, a, b) { m.position.copy(a).add(b).multiplyScalar(0.5); vD.subVectors(b, a); const l = vD.length(); m.scale.set(1, l, 1); m.quaternion.setFromUnitVectors(Yp, vD.multiplyScalar(1 / l)); }

  // A hand on a real hold: where the wrist goes and how the hand turns, for the hold's type. Returns the finger curl.
  // Back of the hand (+y) away from the rock, fingers (-z) up the rock; an edge is hooked, a crack jammed or side-pulled, a face pressed flat.
  const hP = new T.Vector3(), hN = new T.Vector3(), hT = new T.Vector3(), hF = new T.Vector3(), hBk = new T.Vector3(), hX = new T.Vector3(), mH = new T.Matrix4();
  function holdPose(arm, H, outP, outQ) {
    hP.set(H.x, H.y, H.z); hN.set(H.nx, H.ny, H.nz).normalize();
    hF.set(0, 0.8, -0.6).addScaledVector(hN, -0.8 * hN.y + 0.6 * hN.z);            // up the rock, or away over a ledge top
    if (hF.lengthSq() < 1e-4) hF.set(0, 1, 0);
    hF.normalize(); hBk.copy(hN);
    let c = 0.03, back = 0.020, along = 0.052; arm.hold.dr = 0; arm.hold.sp = 0; arm.hold.ck = 0; arm.hold.type = H.type;
    if (H.type === 'edge') {                           // n is the tread behind the lip: palm flat on the riser below, fingers over the lip and down on the tread
      hT.set(H.tx, H.ty, H.tz); hBk.crossVectors(hT, hN); if (hBk.dot(hP) > 0) hBk.negate();       // back of the hand toward you, off the riser
      hF.copy(hN); c = 0.25; along = 0.090; back = 0.019; arm.hold.dr = 1;
    }
    else if (H.type === 'crack') {
      hT.set(H.tx || 0, H.ty || 1, H.tz || 0).normalize(); if (hT.y < 0) hT.negate();
      if (hT.y > 0.5) {                                  // a crack running up the rock: fingers jammed up into it, back of the hand out from the rock
        hF.copy(hT).addScaledVector(hN, -0.3).normalize().applyAxisAngle(hN, arm.sx * 0.25);
        c = 0.45; along = 0.07; back = 0.016; arm.hold.ck = 1;
      } else { hF.addScaledVector(hN, -0.6).normalize(); c = -0.7; along = 0.095; back = 0.012; }     // across the rock: fingers into it like an edge
    } else { hF.applyAxisAngle(hN, arm.sx * 0.15); c = 0.11; arm.hold.sp = 1; }      // flat palm, fingers turned a little in, a little bent and spread
    hBk.addScaledVector(hF, -hBk.dot(hF)).normalize();
    hX.crossVectors(hBk, hF).negate();                    // x = y cross z, with z = -fingers
    mH.makeBasis(hX, hBk, hF.negate()); outQ.setFromRotationMatrix(mH); hF.negate();
    outP.copy(hP).addScaledVector(hF, -along).addScaledVector(hBk, back).addScaledVector(hN, H.type === 'crack' ? 0.004 : 0);
    // where the contact shadow goes: on the rock under the palm and fingers, or on the tread under the fingers
    const b = arm.hold;
    if (H.type === 'edge') b.bp.copy(hP).addScaledVector(hBk, -0.022).addScaledVector(hN, 0.003);
    else b.bp.copy(hP).addScaledVector(hF, 0.012).addScaledVector(hN, 0.002);
    hBk.copy(H.type === 'edge' ? hP.set(0, 0, 0).sub(b.bp).normalize() : hF); hBk.addScaledVector(hN, -hBk.dot(hN)).normalize(); hX.crossVectors(hBk, hN);
    b.bq.setFromRotationMatrix(mH.makeBasis(hX, hBk, hN));
    return c;
  }

  // ── looped animations: [u, x(out), y, z, pitch, yaw, roll, curl], right-hand convention; the left hand mirrors them ──
  const K = {
    rest: [[0, 0.25, -0.46, -0.20, 0.3, 0, -1.3, 0.45]],
    walk: [[0, 0.24, -0.41, -0.20, 0.25, 0, -1.3, 0.5], [0.5, 0.215, -0.275, -0.40, 0.6, 0.1, -1.3, 0.5]],
    run: [[0, 0.25, -0.38, -0.18, 0.2, 0, -1.35, 1], [0.5, 0.17, -0.11, -0.40, 1.05, 0.25, -1.35, 1]],
    air: [[0, 0.27, -0.13, -0.40, 0.75, 0, -0.9, 0.3]],
    scramble: [[0, 0.22, -0.25, -0.40, 0.40, 0.10, -0.25, 0.30], [0.14, 0.245, -0.19, -0.40, 0.65, 0.1, -0.35, 0.12], [0.38, 0.225, -0.10, -0.49, 0.85, 0.1, -0.2, 0.12], [0.5, 0.21, -0.09, -0.52, 0.80, 0.12, -0.15, 0.40]],
    climb: [[0, 0.19, -0.165, -0.44, 0.80, 0.12, -0.15, -0.9], [0.12, 0.225, -0.10, -0.39, 0.70, 0.05, -0.35, -0.12], [0.38, 0.20, 0.115, -0.46, 1.05, 0.10, -0.10, -0.08], [0.5, 0.18, 0.14, -0.52, 1.0, 0.12, -0.05, -0.9]],
    down: [[0, 0.19, -0.03, -0.47, 0.75, 0.12, -0.15, -0.88], [0.12, 0.225, -0.08, -0.41, 0.65, 0.05, -0.3, -0.1], [0.38, 0.205, -0.215, -0.43, 0.55, 0.1, -0.1, -0.08], [0.5, 0.19, -0.235, -0.47, 0.55, 0.12, -0.05, -0.88]],
    tree: [[0, 0.13, -0.17, -0.40, 0.70, 0.45, -0.75, 0.62], [0.12, 0.19, -0.11, -0.37, 0.65, 0.30, -0.85, 0.15], [0.38, 0.16, 0.09, -0.41, 0.95, 0.40, -0.70, 0.12], [0.5, 0.12, 0.11, -0.44, 0.95, 0.50, -0.65, 0.62]],            // hands wrap a trunk or a branch
    axe: [[0, 0.20, -0.235, -0.44, -0.30, 0, -1.5, 1], [0.14, 0.225, -0.17, -0.40, 0.15, 0, -1.5, 1], [0.38, 0.215, -0.07, -0.40, 0.62, 0, -1.5, 1], [0.5, 0.19, -0.10, -0.50, -0.30, 0, -1.5, 1]],
    cane: [[0, 0.265, -0.215, -0.36, 0.12, 0, -0.18, 0.72], [0.3, 0.27, -0.165, -0.42, 0.22, 0, -0.18, 0.72], [0.5, 0.26, -0.20, -0.48, 0.05, 0, -0.18, 0.72]],
    balance: [[0, 0.31, -0.21, -0.37, 0.55, -0.1, -0.7, 0.15], [0.5, 0.33, -0.17, -0.40, 0.65, -0.15, -0.55, 0.2]],
    guide: [[0, 0.024, 0.02, -0.36, 0.05, 0, -1.571, 0.82], [0.5, 0.024, -0.015, -0.36, 0.0, 0, -1.571, 0.9]],
    brake: [[0, 0.175, -0.185, -0.37, 0.35, 0, -1.571, 0.78], [0.5, 0.185, -0.215, -0.36, 0.45, 0, -1.571, 0.92]],
    hold: [[0, 0.165, -0.225, -0.34, 0.6, 0, -1.571, 1]],
    swim: [[0, 0.07, -0.11, -0.42, 0.1, 0.15, -0.15, 0.05], [0.35, 0.30, -0.15, -0.36, 0.1, -0.5, 0.6, 0.1], [0.6, 0.22, -0.26, -0.25, 0.5, -0.2, 0.3, 0.2], [0.8, 0.08, -0.22, -0.30, 0.4, 0.3, 0, 0.15]],      // breaststroke, all within arm's reach
    sink: [[0, 0.21, 0.04, -0.42, 1.2, 0, -0.3, 0.2], [0.5, 0.17, 0.14, -0.44, 1.3, 0.1, -0.2, 0.1]],
    fall: [[0, 0.30, 0.02, -0.42, 1.0, 0, -0.5, 0.1], [0.5, 0.20, -0.14, -0.48, 0.6, 0.2, -0.2, 0.3]],
  };
  function sample(keys, u, out) {
    const n = keys.length; u -= Math.floor(u);
    let i = n - 1; while (i > 0 && keys[i][0] > u) i--;
    const a = keys[i], b = keys[(i + 1) % n], span = n === 1 ? 1 : ((b[0] - a[0] + 1) % 1) || 1;
    let f = n === 1 ? 0 : (u - a[0]) / span; f = f * f * (3 - 2 * f);
    for (let j = 0; j < 7; j++) out[j] = a[j + 1] + (b[j + 1] - a[j + 1]) * f;
  }
  const REACH = 0.19;                                   // seconds for a hand to travel to a new hold (climbing is quick: a hold lasts about half a second)
  let axeMode = '', first = true, sunK = -1, sunBase = 1, lean = 0;
  // in shade the sun does not light the arms: scale it while this scene draws (main.js sets the sun afresh each frame)
  scene.onBeforeRender = () => { sunBase = sun.intensity; sun.intensity = sunBase * Math.max(0, sunK); };
  scene.onAfterRender = () => { sun.intensity = sunBase; };
  // st: { kind, moving, phase, tools, t, dt, sprint, air, slope, faceIn, reach, holds, sunlit (0..1, 1 = in direct sun; assumed 1 if missing) }
  function update(st) {
    const k = st.kind, u = st.phase / 6.2832, t = st.t, tR = R.tgt, tL = Lf.tgt;
    let mode = '', roped = false;
    if (k === 'fall') { sample(K.fall, t * 2.1, tR); sample(K.fall, t * 2.1 + 0.5, tL); }
    else if (k === 'rappel') { roped = true; sample(st.moving ? K.brake : K.hold, u * 0.5, tR); sample(K.guide, st.moving ? u * 0.5 + 0.3 : 0, tL); }
    else if (k === 'swim') { const w = st.moving ? u : t * 0.35; sample(K.swim, w, tR); sample(K.swim, w, tL); }
    else if (k === 'sink') { sample(K.sink, t * 0.6, tR); sample(K.sink, t * 0.6 + 0.5, tL); }
    else if (st.air) { sample(K.air, 0, tR); sample(K.air, 0, tL); }
    else if (k === 'climb') { sample(K.climb, u, tR); sample(K.climb, u + 0.5, tL); if (!st.moving) tR[6] = tL[6] = -0.9; }
    else if (k === 'tree') { sample(K.tree, u, tR); sample(K.tree, u + 0.5, tL); if (!st.moving) tR[6] = tL[6] = 0.62; }
    else if (k === 'scramble') { const q = st.faceIn > 0.4 ? K.down : K.scramble; sample(q, u, tR); sample(q, u + 0.5, tL); if (q === K.down && !st.moving) tR[6] = tL[6] = -0.88; }
    else if (k === 'ice') {
      if (st.tools) { mode = 'swing'; sample(K.axe, u, tR); sample(st.faceIn > 0.4 ? K.down : K.scramble, u + 0.5, tL); tL[6] = 0.9; }
      else if (st.faceIn > 0.4) { sample(K.down, u, tR); sample(K.down, u + 0.5, tL); }
      else { sample(K.balance, t * 0.9, tR); sample(K.balance, t * 0.9 + 0.5, tL); }
    } else {
      if (st.tools) { mode = 'cane'; sample(K.cane, u, tR); } else sample(st.moving ? (st.sprint ? K.run : K.walk) : K.rest, u, tR);
      sample(st.moving ? (st.sprint ? K.run : K.walk) : K.rest, u + 0.5, tL);
    }
    if (mode !== axeMode) { axeMode = mode; axe.visible = !!mode; if (mode) mountAxe(mode); }
    const a = first ? 1 : Math.min(1, st.dt * 11), dt = Math.min(0.1, st.dt || 0);
    const nx = Math.min(1, cam.aspect / 1.45), onRock = k === 'climb' || k === 'scramble', holds = onRock && st.holds ? st.holds : null;
    lean = first ? (holds ? 1 : 0) : holds ? Math.min(1, lean + (st.dt || 0) * 4) : Math.max(0, lean - (st.dt || 0) * 4);      // in and out over a quarter second
    // Without real holds the hands go to the rock itself: each is pushed out or drawn back along its own line of sight until
    // the palm meets the real surface (a ledge top, the face of a step), keeping the lift it has while it reaches for the next hold.
    if (!holds && st.reach && onRock) for (const arm of [R, Lf]) {
      const g = arm.tgt; if (arm === R && mode) continue;
      const L = Math.hypot(g[0], g[1], g[2]), d = st.reach(arm.sx * g[0] * nx, g[1], g[2]);
      if (d > 0) { const q = Math.min(0.80, Math.max(0.30, d * L / 0.5)) / L; g[0] *= q; g[1] *= q; g[2] *= q; }
    }
    const bob = Math.sin(t * 1.7) * 0.003 + (st.moving && !roped ? Math.sin(st.phase * 2) * 0.004 : 0);
    for (const arm of [R, Lf]) {
      const c = arm.cur, g = arm.tgt, s = arm.sx, hs = arm.hold, H = holds ? holds[arm === R ? 0 : 1] : null;
      for (let j = 0; j < 7; j++) c[j] += (g[j] - c[j]) * (first ? 1 : a);
      arm.root.position.set(s * c[0] * (roped ? 1 : nx), c[1] + bob, c[2]); arm.root.rotation.set(c[3], s * c[4], s * c[5]);
      let cl = c[6];
      if (H) {
        const cT = holdPose(arm, H, hs.p, hs.q), age = H.age || 0;
        if (!hs.act || age < hs.age - 1e-4) { hs.p0.copy(arm.lastP); hs.q0.copy(arm.lastQ); hs.c0 = arm.lastC; hs.act = true; }   // a new hold: reach from where the hand is now
        hs.age = age;
        const e = Math.min(1, age / REACH), ee = e * e * (3 - 2 * e), lift = Math.sin(Math.PI * e);
        if (e < 1) {
          hs.p.lerpVectors(hs.p0, hs.p, ee).addScaledVector(hN.set(H.nx, H.ny, H.nz), 0.04 * lift); hs.p.z += 0.01 * lift;    // off the rock and back toward you on the way
          qT.copy(hs.q); hs.q.copy(hs.q0).slerp(qT, ee);
          vF.set(0, -1, 0).applyQuaternion(hs.q); vD.copy(hs.p).normalize().negate();          // palm normal, and the way to the eye
          const pe = vF.dot(vD);
          if (pe > 0.15) { vP.copy(vF).addScaledVector(vD, 0.15 - pe).normalize(); hs.q.premultiply(qD.setFromUnitVectors(vF, vP)); }   // keep the back of the hand to you
          hs.c = e < 0.5 ? hs.c0 + (0.12 - hs.c0) * ss(0, 0.5, e) : 0.12 + (cT - 0.12) * ss(0.5, 1, e);            // the fingers open on the way and shape to the hold at the end
        } else hs.c = cT;
        hs.w = 1;
      } else { hs.act = false; hs.age = 0; hs.w = Math.max(0, hs.w - dt * 5); }
      if (hs.w > 0) {
        const w = hs.w * hs.w * (3 - 2 * hs.w);
        arm.root.position.lerp(hs.p, w); arm.root.quaternion.slerp(hs.q, w); cl += (hs.c - cl) * w;
      }
      const set = hs.w > 0 && hs.act ? hs.w * (hs.age >= REACH ? 1 : ss(0.6, 1, hs.age / REACH)) : 0;      // how far the hand has settled on its hold
      curl(arm, cl, hs.dr * set, hs.sp * set, arm === R && mode === 'swing' || roped, hs.ck * set); solve(arm);
      const bl = arm.blob, bo = hs.act && (hs.type === 'face' || hs.type === 'edge') ? 0.65 * set : 0;
      bl.visible = bo > 0.01; bl.material.opacity = bo;
      if (bl.visible) {
        bl.quaternion.copy(hs.bq); if (hs.type === 'edge') bl.scale.set(0.19, 0.10, 1); else bl.scale.set(0.22, 0.28, 1);
        vF.set(0, 0, 1).applyQuaternion(hs.bq); vD.copy(sun.position).normalize().negate(); vD.addScaledVector(vF, -vD.dot(vF));      // down-light, along the rock
        const vl = vD.length(); if (vl > 1e-3) vD.multiplyScalar(Math.max(0.6, vl) / vl);      // sun near head-on: still a little to one side
        bl.position.copy(hs.bp).addScaledVector(vD, 0.055);
      }
      arm.lastP.copy(arm.root.position); arm.lastQ.copy(arm.root.quaternion); arm.lastC = cl;
    }
    first = false;
    sunK += ((st.sunlit === undefined ? 1 : st.sunlit) - sunK) * (sunK < 0 ? 1 : Math.min(1, dt * 6)); if (sunK < 0) sunK = 0;
    for (const m of rope) m.visible = roped; dev.visible = roped;
    if (roped) {
      Lf.root.updateMatrixWorld(); R.root.updateMatrixWorld();
      const gl = Lf.root.localToWorld(vA.copy(GRIP)), gr = R.root.localToWorld(vB.copy(GRIP));
      vE.set(gl.x, -0.36, gl.z - 0.02); dev.position.copy(vE);
      seg(rope[0], vS.set(gl.x, 0.75, gl.z), vE); seg(rope[1], vE, gr); seg(rope[2], gr, vS.set(gr.x + 0.04, -0.9, gr.z + 0.12));
      if (st.moving) tr.offset.y -= st.dt * 3.2;
    }
    return true;
  }
  return { scene, cam, sun, hemi, fill, update };
}

// ───────────────────────── wildlife ─────────────────────────
// All face +z with their feet at y = 0. Each rigid part is one mesh, coloured per vertex.
// Sheep (a Valais Blacknose) and ibex share a frame: body, a neck that lowers to graze, a head, four legs.
function buildQuad(o) {
  const g = new T.Group(); g.rotation.order = 'YXZ';
  const { h, len, w, col } = o, yb = h, zf = len * 0.36, zh = -len * 0.36, wool = o.wool ? (t, a) => 0.15 * Math.sin(a * 4 + t * 15) * Math.sin(t * 21 + a * 1.5) + 0.05 * Math.sin(a * 9 + t * 43) : null;
  const B = [[tube([[-len * 0.50, w * 0.62, w * 0.72, 0, yb + 0.02], [-len * 0.30, w * 0.92, w * 1.02, 0, yb + 0.01], [0, w, w * 1.12, 0, yb - 0.02], [len * 0.28, w * 0.92, w * 1.14, 0, yb + 0.01], [len * 0.46, w * 0.62, w * 0.86, 0, yb + 0.05]],
    { seg: 14, sub: 5, r0: w * 0.4, r1: w * 0.3, fold: wool }), col.coat]];
  if (col.belly) B.push([tube([[-len * 0.36, w * 0.80, w * 0.9, 0, yb - 0.03], [0, w * 0.94, w * 1.06, 0, yb - 0.04], [len * 0.34, w * 0.80, w * 1.0, 0, yb - 0.02]], { seg: 8, sub: 4, arc: [Math.PI * 1.18, Math.PI * 1.82] }), col.belly]);
  B.push([tube([[0, 0.022 * o.s, 0.022 * o.s], [0.10 * o.s, 0.012 * o.s, 0.012 * o.s]], { seg: 6, sub: 1, r1: 0.01 }), col.tail || col.coat, at(0, yb + w * 0.45, -len * 0.5 - w * 0.25, o.wool ? 2.4 : 2.9)]);
  skin(g, B);
  // neck (pivot at the chest) and head (pivot at the poll)
  const nl = o.neck, neck = pivot(g, 0, yb + w * 0.35, len * 0.40); neck.rotation.order = 'YXZ';
  skin(neck, [[tube([[-0.05, w * 0.62, w * 0.80], [nl * 0.5, w * 0.48, w * 0.58], [nl, w * 0.40, w * 0.46]], { seg: 10, sub: 3, fold: wool, r0: 0.03 }), col.neck || col.coat, at(0, 0, 0, -0.95)]]);
  const head = pivot(neck, 0, nl * Math.sin(0.95), nl * Math.cos(0.95)); head.rotation.order = 'YXZ';
  const s = o.s, H = [[tube([[-0.09 * s, 0.058 * s, 0.066 * s, 0, 0.012 * s], [0.02 * s, 0.066 * s, 0.074 * s], [0.14 * s, 0.047 * s, 0.050 * s, 0, -0.030 * s], [0.235 * s, 0.034 * s, 0.035 * s, 0, -0.052 * s]],
    { seg: 10, sub: 4, r0: 0.04 * s, r1: 0.028 * s }), col.face]];
  H.push([ball(0.022 * s, 8, 6), col.nose, at(0, -0.050 * s, 0.262 * s, 0, 0, 0, 1.2, 0.8, 0.8)]);
  for (const sx of [-1, 1]) {
    H.push([ball(0.012 * s, 6, 5), 0x0a0908, at(sx * 0.056 * s, 0.018 * s, 0.075 * s)]);                                              // eye
    H.push([new T.ConeGeometry(0.03 * s, 0.11 * s, 6), col.ear, at(sx * 0.085 * s, 0.045 * s, -0.035 * s, 0.3, 0, -sx * (o.wool ? 1.75 : 1.15), 0.45, 1, 1)]);
    H.push([horn(o.horn(sx).map((p) => p.map((v) => v * s)), o.hornR[0] * s, o.hornR[1] * s, o.ridges), col.horn]);
  }
  if (o.beard) H.push([new T.ConeGeometry(0.022 * s, 0.11 * s, 5), col.beard, at(0, -0.13 * s, 0.15 * s, Math.PI + 0.25)]);
  if (o.wool) H.push([ball(0.062 * s, 8, 6), col.coat, at(0, 0.062 * s, -0.03 * s, 0, 0, 0, 1.1, 0.75, 1.15)]);                        // forelock
  skin(head, H);
  // legs: one rigid piece each, swinging at the shoulder or the hip
  const leg = (sx, z, front) => {
    const top = yb - w * 0.25, p = pivot(g, sx * w * 0.62, top, z), ll = top, k = o.legR;
    const L = [[tube([[-ll + 0.05 * s, k * 0.52, k * 0.56], [-ll * 0.52, k * 0.56, k * 0.62, 0, front ? 0 : -0.02 * s], [-ll * 0.46, k * 0.70, k * 0.78, 0, front ? 0.004 : -0.025 * s], [-ll * 0.12, k, k * 1.5, 0, front ? 0 : 0.01 * s], [0.06 * s, k * 1.15, k * 1.9]],
      { axis: 'y', seg: 8, sub: 3, r1: 0.03 * s, fold: o.wool ? (t, a) => (t > -ll * 0.5 ? 0.10 * Math.sin(a * 4 + t * 40) : 0) : null }), col.leg]];
    L.push([tube([[-ll, k * 0.66, k * 0.78, 0, 0.004 * s, 2.4], [-ll + 0.06 * s, k * 0.58, k * 0.62, 0, 0, 2.2]], { axis: 'y', seg: 8, sub: 1 }), col.hoof]);
    if (col.sock) L.push([tube([[-ll * 0.60, k * 0.74, k * 0.80], [-ll * 0.40, k * 0.80, k * 0.92]], { axis: 'y', seg: 8, sub: 1 }), col.sock]);     // the Blacknose's black knees
    skin(p, L); return p;
  };
  const legFL = leg(-1, zf, true), legFR = leg(1, zf, true), legHL = leg(-1, zh, false), legHR = leg(1, zh, false);
  return { group: g, neck, head, legs: [legFL, legFR, legHL, legHR], len };
}
export const buildIbex = () => buildQuad({ s: 1, h: 0.76, len: 1.14, w: 0.235, neck: 0.36, legR: 0.052, beard: true, ridges: 9, hornR: [0.044, 0.011],
  horn: (sx) => [[sx * 0.032, 0.065, -0.02], [sx * 0.055, 0.29, -0.07], [sx * 0.085, 0.47, -0.24], [sx * 0.115, 0.52, -0.46], [sx * 0.135, 0.44, -0.66]],
  col: { coat: 0xba9468, belly: 0xe2ceaa, neck: 0xae885e, face: 0xa27e56, nose: 0x2a211a, ear: 0xa27e56, horn: 0x7a7064, beard: 0x4a3828, leg: 0x7e5e40, hoof: 0x221c16, tail: 0x4a3828 } });
export const buildSheep = () => buildQuad({ s: 0.82, h: 0.56, len: 0.98, w: 0.215, neck: 0.25, legR: 0.050, wool: true, ridges: 14, hornR: [0.024, 0.008],
  horn: (sx) => [[sx * 0.045, 0.06, -0.03], [sx * 0.10, 0.11, -0.09], [sx * 0.155, 0.06, -0.13], [sx * 0.175, -0.02, -0.08], [sx * 0.165, -0.06, 0.0], [sx * 0.19, -0.04, 0.06]],
  col: { coat: 0xfbf7ec, face: 0x1c1815, nose: 0x0f0d0b, ear: 0x1c1815, horn: 0xd9cdb2, leg: 0xf3eee2, hoof: 0x1c1815, sock: 0x1c1815 } });

// Alpine marmot: a fat ground squirrel that sits bolt upright to keep watch. `body` tips up about the hind feet.
export function buildMarmot() {
  const g = new T.Group(); g.rotation.order = 'YXZ';
  const body = pivot(g, 0, 0.055, -0.14); body.rotation.order = 'YXZ';
  const C = { coat: 0xb8946a, back: 0x86694a, belly: 0xe6cc9c, dark: 0x3a2e22, nose: 0x1c1612, tooth: 0xf6eed6 };
  const fur = (t, a) => 0.03 * Math.sin(a * 7 + t * 60);
  const B = [[tube([[-0.07, 0.070, 0.066, 0, 0.060], [0.05, 0.112, 0.100, 0, 0.072], [0.21, 0.100, 0.094, 0, 0.076], [0.34, 0.068, 0.068, 0, 0.088]], { seg: 12, sub: 4, r0: 0.05, r1: 0.04, fold: fur }), C.coat]];
  B.push([tube([[-0.02, 0.060, 0.060, 0, 0.066], [0.14, 0.092, 0.088, 0, 0.072], [0.30, 0.062, 0.062, 0, 0.084]], { seg: 8, sub: 3, arc: [Math.PI * 1.15, Math.PI * 1.85] }), C.belly]);
  B.push([tube([[0.0, 0.070, 0.07, 0, 0.066], [0.14, 0.106, 0.098, 0, 0.076], [0.30, 0.070, 0.07, 0, 0.088]], { seg: 8, sub: 3, arc: [Math.PI * 0.3, Math.PI * 0.7] }), C.back]);
  B.push([tube([[0, 0.030, 0.022], [0.10, 0.034, 0.026], [0.17, 0.020, 0.016]], { seg: 8, sub: 2, r1: 0.015, fold: fur }), C.back, at(0, 0.055, -0.09, Math.PI + 0.25)]);       // tail
  B.push([ball(0.022, 6, 5), C.dark, at(0, 0.10, -0.265, 0, 0, 0, 1, 0.8, 1.3)]);
  for (const sx of [-1, 1]) {
    B.push([ball(0.036, 8, 6), C.coat, at(sx * 0.085, 0.022, 0.0, 0, 0, 0, 0.8, 0.7, 1.6)]);                                         // hind foot
    B.push([ball(0.024, 8, 6), C.dark, at(sx * 0.062, 0.018, 0.275, 0.5, 0, 0, 0.8, 0.7, 1.7)]);                                    // forepaw
    B.push([ball(0.03, 8, 6), C.coat, at(sx * 0.07, 0.05, 0.25, 0, 0, 0, 0.8, 1.3, 0.9)]);
  }
  skin(body, B);
  const head = pivot(body, 0, 0.10, 0.36); head.rotation.order = 'YXZ';
  const H = [[tube([[-0.05, 0.056, 0.054], [0.02, 0.060, 0.056], [0.085, 0.040, 0.040, 0, -0.012]], { seg: 10, sub: 3, r0: 0.03, r1: 0.03 }), C.coat]];
  H.push([ball(0.036, 8, 6), C.back, at(0, 0.03, 0.0, 0, 0, 0, 1.2, 0.6, 1.3)]);
  H.push([ball(0.03, 8, 6), C.belly, at(0, -0.028, 0.08, 0, 0, 0, 1.1, 0.7, 1)]);                                                    // muzzle
  H.push([ball(0.012, 6, 5), C.nose, at(0, -0.006, 0.118)]);
  H.push([new T.BoxGeometry(0.012, 0.014, 0.004), C.tooth, at(0, -0.042, 0.105)]);
  for (const sx of [-1, 1]) { H.push([ball(0.009, 6, 5), C.nose, at(sx * 0.044, 0.014, 0.055)]); H.push([ball(0.014, 6, 5), C.back, at(sx * 0.05, 0.035, -0.02, 0, 0, 0, 0.6, 1, 1)]); }
  skin(head, H);
  return { group: g, body, head };
}

// Alpine chough: black, yellow bill, red legs, at home on the wind round huts and summits. The wings hinge at the shoulders.
export function buildChough() {
  const g = new T.Group(); g.rotation.order = 'YXZ';
  const C = { black: 0x0b0c0f, sheen: 0x15171d, bill: 0xf2c21a, leg: 0xd23a1e };
  const B = [[tube([[-0.13, 0.022, 0.020], [-0.02, 0.048, 0.044], [0.07, 0.044, 0.042], [0.14, 0.030, 0.030, 0, 0.012]], { seg: 8, sub: 3, r0: 0.02, r1: 0.025 }), C.black]];
  B.push([new T.ConeGeometry(0.011, 0.045, 5), C.bill, at(0, 0.008, 0.185, Math.PI / 2 + 0.15)]);
  const tail = new T.Shape(); tail.moveTo(-0.018, 0); tail.lineTo(-0.06, -0.15); tail.quadraticCurveTo(0, -0.175, 0.06, -0.15); tail.lineTo(0.018, 0);
  B.push([new T.ShapeGeometry(tail), C.black, at(0, 0.004, -0.11, Math.PI / 2)]);
  for (const sx of [-1, 1]) B.push([new T.CylinderGeometry(0.004, 0.004, 0.06, 4), C.leg, at(sx * 0.016, -0.03, -0.06, 1.3)]);
  skin(g, B, VM2);
  const wing = (sx) => {
    const p = pivot(g, sx * 0.03, 0.022, 0.03), sh = new T.Shape();
    sh.moveTo(0, 0.075); sh.quadraticCurveTo(0.20, 0.11, 0.36, 0.07);                                                                 // leading edge, out to the fingered tip
    sh.lineTo(0.44, 0.045); sh.lineTo(0.385, 0.025); sh.lineTo(0.445, 0.0); sh.lineTo(0.385, -0.018); sh.lineTo(0.43, -0.05); sh.lineTo(0.36, -0.055);
    sh.quadraticCurveTo(0.18, -0.10, 0, -0.07);
    const geo = new T.ShapeGeometry(sh); geo.rotateX(Math.PI / 2); if (sx < 0) geo.scale(-1, 1, 1);
    skin(p, [[geo, C.sheen]], VM2); return p;
  };
  return { group: g, wingL: wing(-1), wingR: wing(1) };
}

// Butterflies: every wing is one instance of a single mesh (two per butterfly), tinted per species, so the whole cloud is one draw.
export function buildButterflies(n) {
  const sh = new T.Shape();
  sh.moveTo(0, -0.004); sh.lineTo(0.004, 0.012); sh.quadraticCurveTo(0.030, 0.034, 0.040, 0.020); sh.quadraticCurveTo(0.042, 0.004, 0.022, -0.002);
  sh.quadraticCurveTo(0.034, -0.014, 0.024, -0.026); sh.quadraticCurveTo(0.010, -0.030, 0.003, -0.016); sh.lineTo(0, -0.004);
  const geo = new T.ShapeGeometry(sh, 5); geo.rotateX(Math.PI / 2);                                                                 // flat, hinge along z, tip toward +x
  const P = geo.attributes.position, col = [];
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), k = x < 0.006 ? 0.12 : x > 0.034 ? 0.55 : 1; col.push(k, k, k); }        // dark body edge, dusky tips
  geo.setAttribute('color', new T.Float32BufferAttribute(col, 3)); geo.computeVertexNormals();
  const mesh = new T.InstancedMesh(geo, new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide }), n * 2);      // unlit: one wing of each pair is a mirror image, and they only fly by day
  mesh.frustumCulled = false; mesh.count = 0;
  return mesh;
}

// A soft dark patch to stand an animal on the ground (they cast no real shadow).
export function buildBlob(r) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const cx = cv.getContext('2d'), gr = cx.createRadialGradient(32, 32, 2, 32, 32, 31);
  gr.addColorStop(0, 'rgba(0,0,0,0.9)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  cx.fillStyle = gr; cx.fillRect(0, 0, 64, 64);
  if (!buildBlob.tex) buildBlob.tex = new T.CanvasTexture(cv);
  const geo = new T.PlaneGeometry(r * 2, r * 2); geo.rotateX(-Math.PI / 2);
  const m = new T.Mesh(geo, new T.MeshBasicMaterial({ map: buildBlob.tex, transparent: true, depthWrite: false, opacity: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.renderOrder = 3; return m;
}
