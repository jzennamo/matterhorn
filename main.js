// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
import * as THREE from './three.module.min.js';
import * as SH from './shaders.js';
import * as SH2 from './shaders2.js';
import { buildClimber, buildYeti, buildCrawler, buildHands, buildIbex, buildSheep, buildMarmot, buildChough, buildButterflies, buildBlob } from './figures.js';
import { makePost } from './post.js';
import { pad, pollPad, connectJoyCon, bluetoothOK, padConnected, padName, parseReport } from './pad.js';
import { WLD, WID, WORLDS, goWorld } from './world.js';
import { makeSea, makeWrecks } from './sea.js';
import { ROVER, buildRover, driveRover, poseRover, groundUnder } from './rover.js';
import { makeModes } from './modes.js';
import { findTrail, setPosts, worstDrop } from './route.js';
import { FINDS, buildFind } from './finds.js';
const MARS = !!WLD.mars, MOON = !!WLD.moon, IO = !!WLD.io, SEA = !!WLD.sea, AIRLESS = MOON || IO, OFF = MARS || AIRLESS || SEA, GRAV = WLD.g;          // which world (OFF: anywhere but Earth, in a suit), and its gravity in Earth gravities

// ───────────────────────── tuning ─────────────────────────
const CFG = {
  walk: 6.0, sprint: 10.5, scramble: 3.6, climb: 2.3,         // m/s along the surface
  scrambleDeg: 33, climbDeg: 48,
  rescueHours: 2, hurtPer: 20, hurtMax: 40,                    // a rescue: hours gone from the day, and stamina off the top (per rescue, at most) until a night in a hut
  highStep: 1.2, jumpStep: 1.6,                                  // metres a rock step rises: above the first it takes a high step (a little strength), above the second a jump for the lip. Both grow in low gravity
  staminaMax: 100, healthMax: 100, anchors: 20,
  ropeLen: 50, timeRate: 1 / 120,                               // game hours per real second
  lod: [240, 750, 1900, 4400],                                   // metres: step ½ (2 m detail) / 1 / 2 / 4 / 8
};
const G = 2049, NC = G - 1, CH = 64, NCH = NC / CH;
const DEG = Math.PI / 180;
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
function mulberry(a) { return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ───────────────────────── data ─────────────────────────
// fetch, with the megabytes counted as they come in, for the line on the title screen
const load = { got: 0, all: 0, show: null };
async function fetchN(url) {
  const res = await fetch(url), n = +res.headers.get('content-length') || 0;
  if (!res.ok || !res.body || !n || typeof TransformStream === 'undefined') return res;
  load.all += n;
  return new Response(res.body.pipeThrough(new TransformStream({ transform(c, out) { load.got += c.byteLength; if (load.show) load.show(); out.enqueue(c); } })), { status: res.status, headers: { 'content-type': res.headers.get('content-type') || '' } });
}
// Minimal PNG reader (8/16-bit, non-interlaced): exact values, no canvas colour handling in the way.
async function decodePNG(url) {
  const res = await fetchN(url);
  if (!res.ok) throw new Error(`Could not load ${url} (${res.status})`);
  const buf = new Uint8Array(await res.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let p = 8, w = 0, h = 0, depth = 8, ctype = 0;
  const idat = [];
  while (p < buf.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
    if (type === 'IHDR') { w = dv.getUint32(p + 8); h = dv.getUint32(p + 12); depth = buf[p + 16]; ctype = buf[p + 17]; }
    else if (type === 'IDAT') idat.push(buf.subarray(p + 8, p + 8 + len));
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const ch = { 0: 1, 2: 3, 4: 2, 6: 4 }[ctype], bpp = (ch * depth) / 8, stride = w * bpp;
  const raw = new Uint8Array(await new Response(new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  const out = new Uint8Array(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], ri = y * (stride + 1) + 1, oi = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[oi + x - bpp] : 0, b = y ? out[oi + x - stride] : 0;
      let v = raw[ri + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const c = x >= bpp && y ? out[oi + x - stride - bpp] : 0;
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[oi + x] = v;
    }
  }
  return { w, h, ch, depth, data: out };
}

let meta, H, cell, SIZE, maps;
let RES = null;                              // optional 2 m detail: 4097² residuals on top of H, 8-bit companded
const RG = 2 * NC + 1, RLUT = new Float32Array(256);
for (let v = 0; v < 256; v++) { const t = (v - 128) / 127; RLUT[v] = Math.sign(t) * Math.pow(Math.abs(t), 1.2) * 14; }
const chunkMin = new Float32Array(NCH * NCH), chunkMax = new Float32Array(NCH * NCH);

function hBase(x, z) {
  let gx = x / cell, gz = z / cell;
  gx = gx < 0 ? 0 : gx > NC - 0.001 ? NC - 0.001 : gx;
  gz = gz < 0 ? 0 : gz > NC - 0.001 ? NC - 0.001 : gz;
  const i = gx | 0, j = gz | 0, fx = gx - i, fz = gz - j, o = j * G + i;
  const h = (H[o] * (1 - fx) + H[o + 1] * fx) * (1 - fz) + (H[o + G] * (1 - fx) + H[o + G + 1] * fx) * fz;
  if (!RES) return h;
  const rx = gx * 2, rz = gz * 2, ri = rx | 0, rj = rz | 0, ax = rx - ri, az = rz - rj, q = rj * RG + ri;
  return h + (RLUT[RES[q]] * (1 - ax) + RLUT[RES[q + 1]] * ax) * (1 - az) + (RLUT[RES[q + RG]] * (1 - ax) + RLUT[RES[q + RG + 1]] * ax) * az;
}
// ── rock relief: bedding ledges and jointed blocks on steep, bare ground. The survey (hBase) is smooth at 2 m; this adds the
// steps you actually climb. relief() is the twin of the shader's (shaders.js, RELIEF): same hash, same numbers.
let REL = null;                              // per cell, 0..255: how much relief the ground carries
const RB = 32, RBN = NC / RB, RELANY = new Uint8Array(RBN * RBN);
const rh21 = (i, j) => ((Math.imul(Math.imul(i, 1597334673) ^ Math.imul(j, -482951495), 1597334673) >>> 0) >>> 8) / 16777215;
function rvn(x, y) {
  const i = Math.floor(x), j = Math.floor(y); let fx = x - i, fy = y - j; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = rh21(i, j), b = rh21(i + 1, j), c = rh21(i, j + 1), d = rh21(i + 1, j + 1);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}
function rpl(x, y, w) {
  const i = Math.floor(x), j = Math.floor(y), fx = sstep(0.5 - w, 0.5 + w, x - i), fy = sstep(0.5 - w, 0.5 + w, y - j);
  const a = rh21(i, j), b = rh21(i + 1, j), c = rh21(i, j + 1), d = rh21(i + 1, j + 1);
  return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
}
const _rel = { f: 0, e: 0, s: 0, joint: 0 };           // where in its bed the last relief() call landed (0.5 is the middle of the riser), and how near a crack line
const slabAt = (x, z) => sstep(0.53, 0.65, rvn(x / 31 + 113, z / 31 + 113) * 0.65 + rvn(x / 11 + 57, z / 11 + 57) * 0.35);          // smooth slab: few ledges, few holds
function relief(x, z, h, ts, slab) {
  const wx = rvn(x / 9 + 5.3, z / 9 + 5.3) - 0.5, wz = rvn(x / 9 + 71.9, z / 9 + 71.9) - 0.5;
  const qx = x * 0.8 - z * 0.6 + wx * 4.2, qz = x * 0.6 + z * 0.8 + wz * 4.2, q2x = x * 0.94 + z * 0.34 - wz * 2.8, q2z = z * 0.94 - x * 0.34 - wx * 2.8;
  const pbx = qx / 5.2 + 3.7, pbz = qz / 7.6 + 3.7;
  const blk = rpl(pbx, pbz, 0.035) * 0.6 + rpl(q2x / 2.1 + 9.4, q2z / 3.1 + 9.4, 0.08) * 0.4;
  const jdx = Math.abs(pbx - Math.floor(pbx) - 0.5) * 5.2, jdz = Math.abs(pbz - Math.floor(pbz) - 0.5) * 7.6;      // metres to the nearest joint between big blocks
  const jwx = sstep(0.50, 0.62, rvn(rh21(Math.floor(pbx), 3) * 40, pbz * 0.37)) * (1 - 0.75 * slab), jwz = sstep(0.50, 0.62, rvn(pbx * 0.37, rh21(Math.floor(pbz), 11) * 40)) * (1 - 0.75 * slab);      // only some joints are open cracks
  _rel.joint = Math.max((1 - sstep(0.3, 0.7, jdx)) * jwx, (1 - sstep(0.3, 0.7, jdz)) * jwz);
  const groove = Math.max((1 - sstep(0, 0.40, jdx)) * jwx, (1 - sstep(0, 0.40, jdz)) * jwz);
  const hw = h + (rvn(h / 5.3, 3.3) - 0.5) * 2.0 + (rvn(h / 19, 8.7) - 0.5) * 3.0;
  const u = (hw + x * 0.30 - z * 0.19 + (rvn(x / 13 + 17, z / 13 + 17) - 0.5) * 3.4 + (rvn(x / 3.9 + 29, z / 3.9 + 29) - 0.5) * 0.8) / 1.7 + blk * 1.37;      // beds dip about 20°, so ledges cut across a face instead of following its contours
  const k = Math.floor(u), f = u - k, s = (0.65 + 0.45 * rh21(k, 7)) * (0.06 + 0.94 * sstep(0.27, 0.53, rvn(qx / 4.5 + k * 3.1, k * 1.7))) * (1 - 0.7 * slab), e = Math.min(Math.max(0.09 + 0.08 * rh21(k, 23), 0.06 * ts), 0.45);
  _rel.f = f; _rel.e = e; _rel.s = s;
  return (sstep(0.5 - e, 0.5 + e, f) - f) * s * 1.7 + (blk - 0.5) * 0.4 - groove * 0.20;
}
function relAmt(x, z) {
  if (!REL) return 0;
  let gx = x / cell, gz = z / cell;
  gx = gx < 0 ? 0 : gx > NC - 0.001 ? NC - 0.001 : gx;
  gz = gz < 0 ? 0 : gz > NC - 0.001 ? NC - 0.001 : gz;
  const i = gx | 0, j = gz | 0, o = j * G + i, a = REL[o], b = REL[o + 1], c = REL[o + G], d = REL[o + G + 1];
  if (!(a | b | c | d)) return 0;
  const fx = gx - i, fz = gz - j;
  return ((a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz) / 255;
}
// the ground itself: survey plus relief. Everything stands on this.
const tanS = (x, z) => Math.hypot(hBase(x + 1, z) - hBase(x - 1, z), hBase(x, z + 1) - hBase(x, z - 1)) * 0.5;
function hAt(x, z) { const hb = hBase(x, z), a = relAmt(x, z); return a > 0 ? hb + a * relief(x, z, hb, tanS(x, z), slabAt(x, z)) : hb; }
// The bed step at a spot: how far its riser rises from the ledge below to the ledge above (metres), and whether the spot is on the riser itself.
const _ris = { h: 0, on: false };
function riserAt(x, z) {
  const a = relAmt(x, z); _ris.h = 0; _ris.on = false;
  if (a > 0.02) { relief(x, z, hBase(x, z), tanS(x, z), slabAt(x, z)); _ris.h = 1.7 * (a * _rel.s * (1 - 2 * _rel.e) + 2 * _rel.e); _ris.on = Math.abs(_rel.f - 0.5) < _rel.e; }
  return _ris;
}
const REACH = SEA ? 9 : 1 / Math.sqrt(GRAV);          // how much higher a step you can take in this gravity (in the sea the thruster pack lifts you over any of them)
// the ground as drawn this frame: the relief is built as geometry only round the climber, so far-off animals stand on the smooth survey
function hDraw(x, z) {
  const hb = hBase(x, z), c = U.uRelC.value; if (!c.z) return hb;
  const f = U.uRelF.value, k = 1 - sstep(f.x, f.y, Math.max(Math.abs(x - c.x), Math.abs(z - c.y))); if (k <= 0) return hb;
  const a = relAmt(x, z); return a > 0 ? hb + a * k * relief(x, z, hb, tanS(x, z), slabAt(x, z)) : hb;
}
function clearRelief(x, z, r0, r1) {            // level ground for huts and arrival spots
  const i0 = Math.max(0, Math.floor((x - r1) / cell)), i1 = Math.min(NC, Math.ceil((x + r1) / cell)), j0 = Math.max(0, Math.floor((z - r1) / cell)), j1 = Math.min(NC, Math.ceil((z + r1) / cell));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const k = j * G + i; REL[k] = Math.min(REL[k], 255 * sstep(r0, r1, Math.hypot(i * cell - x, j * cell - z))); }
}
function buildRelief() {
  const a = new Float32Array(G * G), b = new Float32Array(G * G);
  if (!MOON) for (let j = 8; j < G - 8; j++) for (let i = 8; i < G - 8; i++) {          // the Moon's slopes are regolith: no bedded ledges there
    const k = j * G + i;
    if (lakeId[k]) continue;
    const gx = (H[k + 1] - H[k - 1]) / (2 * cell), gz = (H[k + G] - H[k - G]) / (2 * cell), gl = Math.hypot(gx, gz);
    if (gl < 0.6) continue;
    const h = H[k], inv = 1 / Math.sqrt(1 + gl * gl), ao = maps[k * 3] / 255;
    const snowLine = 3080 - gz * inv * 380 - (1 - ao) * 520, sMax = lerp(0.25, 0.37, sstep(2900, 4300, h)) + 0.07 * gz / gl;
    if (!OFF && h > snowLine && 1 - inv < sMax + 0.04) continue;                    // snow and firn slopes stay smooth
    const turf = OFF ? 0 : 1 - sstep(2450, 2950, h);                                  // down where grass grows, only ground steep enough to be bare rock
    // Ledges from about 40° and whole by the angle where climbing begins (49°): on gentler ground a 1.7 m bed makes a tread two or three
    // metres wide, which reads as farm terraces, not rock. Less on the steepest walls, where steps get too narrow to build.
    a[k] = sstep(lerp(0.84, 0.95, turf), lerp(1.15, 1.28, turf), gl) * (1 - 0.55 * sstep(1.9, 4.0, gl)) * (1 - maps[k * 3 + 2] / 255);
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < G; j++) for (let i = 1; i < NC; i++) { const k = j * G + i; b[k] = (a[k - 1] + 2 * a[k] + a[k + 1]) * 0.25; }
    for (let j = 1; j < NC; j++) for (let i = 0; i < G; i++) { const k = j * G + i; a[k] = (b[k - G] + 2 * b[k] + b[k + G]) * 0.25; }
  }
  REL = new Uint8Array(G * G);
  for (let k = 0; k < G * G; k++) REL[k] = a[k] < 0.02 ? 0 : Math.round(a[k] * 255);
  const P = meta.pois || {};
  if (P.schwarzsee) clearRelief(P.schwarzsee[0], P.schwarzsee[1], 40, 60);
  if (P.hornli) clearRelief(P.hornli[0], P.hornli[1], 34, 52);
  if (P.summit) clearRelief(P.summit[0], P.summit[1], 7, 15);
  if (P.base) clearRelief(P.base[0], P.base[1], 40, 60);
  if (P.rim) clearRelief(P.rim[0], P.rim[1], 7, 15);
  for (let j = 0; j < NC; j++) for (let i = 0; i < NC; i++) if (REL[j * G + i]) RELANY[((j / RB) | 0) * RBN + ((i / RB) | 0)] = 1;
}
const _g = { x: 0, z: 0 };
// the lie of the mountain (which way is up, how hard the ground is): from the survey, so one ledge does not change what kind of ground you are on
function gradAt(x, z) { const e = 2.5; _g.x = (hBase(x + e, z) - hBase(x - e, z)) / (2 * e); _g.z = (hBase(x, z + e) - hBase(x, z - e)) / (2 * e); return _g; }
function mapAt(x, z, c) { const i = clamp(Math.round(x / cell), 0, NC), j = clamp(Math.round(z / cell), 0, NC); return maps[(j * G + i) * 3 + c] / 255; }

// ── lakes: the survey gives a flat water surface; carve a bed under it so the water has depth
const WATER_ON = 100;                 // mask value (0..255) from which a cell counts as lake
let lakeId, lakeLevel = [-1e9], lakes = [];
function carveLakes() {
  lakeId = new Uint8Array(G * G);
  const stack = [];
  for (let s = 0; s < G * G; s++) {
    if (maps[s * 3 + 1] < WATER_ON || lakeId[s]) continue;
    const id = Math.min(254, lakeLevel.length), cells = [];
    lakeId[s] = 255; stack.push(s);                       // 255 marks 'visited, not yet accepted'
    while (stack.length) {
      const k = stack.pop(); cells.push(k);
      const i = k % G, j = (k / G) | 0;
      for (const q of [i > 0 ? k - 1 : -1, i < NC ? k + 1 : -1, j > 0 ? k - G : -1, j < NC ? k + G : -1])
        if (q >= 0 && !lakeId[q] && maps[q * 3 + 1] >= WATER_ON) { lakeId[q] = 255; stack.push(q); }
    }
    if (cells.length < 40) { for (const k of cells) { lakeId[k] = 0; maps[k * 3 + 1] = 0; } continue; }   // puddle-sized: treat as land
    let sum = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const k of cells) { lakeId[k] = id; sum += H[k]; }
    const level = sum / cells.length;
    // the surveyed outline stops short of the bank in places: let the water run over the ground beside it that lies below its level
    for (let it = 0, front = cells.slice(); it < 8 && front.length; it++) {
      const next = [];
      for (const k of front) {
        const i = k % G, j = (k / G) | 0;
        for (const q of [i > 0 ? k - 1 : -1, i < NC ? k + 1 : -1, j > 0 ? k - G : -1, j < NC ? k + G : -1])
          if (q >= 0 && !lakeId[q] && maps[q * 3 + 1] < WATER_ON && H[q] <= level + 0.1 && H[q] > level - 1.2) { lakeId[q] = id; maps[q * 3 + 1] = 255; cells.push(q); next.push(q); }
      }
      front = next;
    }
    for (const k of cells) { const i = k % G, j = (k / G) | 0; x0 = Math.min(x0, i); x1 = Math.max(x1, i); z0 = Math.min(z0, j); z1 = Math.max(z1, j); }
    lakeLevel.push(level);
    lakes.push({ id, level, n: cells.length, x0: (x0 - 2) * cell, x1: (x1 + 2) * cell, z0: (z0 - 2) * cell, z1: (z1 + 2) * cell, cx: ((x0 + x1) / 2) * cell, cz: ((z0 + z1) / 2) * cell });
  }
  // distance to shore (two-pass chamfer), then a bowl-shaped bed
  const D = new Float32Array(G * G);
  for (let k = 0; k < G * G; k++) D[k] = lakeId[k] ? 1e6 : 0;
  const A = 1, B = 1.4142;
  for (let j = 1; j < NC; j++) for (let i = 1; i < NC; i++) { const k = j * G + i; if (D[k]) D[k] = Math.min(D[k], D[k - 1] + A, D[k - G] + A, D[k - G - 1] + B, D[k - G + 1] + B); }
  for (let j = NC - 1; j > 0; j--) for (let i = NC - 1; i > 0; i--) { const k = j * G + i; if (D[k]) D[k] = Math.min(D[k], D[k + 1] + A, D[k + G] + A, D[k + G + 1] + B, D[k + G - 1] + B); }
  for (let k = 0; k < G * G; k++) if (lakeId[k]) {
    const d = D[k] * cell, lvl = lakeLevel[lakeId[k]];
    H[k] = Math.min(H[k], lvl) - Math.max(0.3, Math.min(16, 0.16 * d + 0.014 * d * d));      // shelving shallows, then the deep
  }
  // a rim all the way round, so the water always meets a bank (an outflow would otherwise leave its edge hanging in the air)
  for (let j = 1; j < NC; j++) for (let i = 1; i < NC; i++) {
    const k = j * G + i; if (lakeId[k]) continue;
    let lvl = -1e9;
    for (const q of [k - 1, k + 1, k - G, k + G, k - G - 1, k - G + 1, k + G - 1, k + G + 1]) if (lakeId[q]) lvl = Math.max(lvl, lakeLevel[lakeId[q]]);
    if (lvl > -1e8 && H[k] < lvl + 0.12) H[k] = lvl + 0.12;
  }
}
function waterLevelAt(x, z) {
  const i = clamp(Math.round(x / cell), 0, NC), j = clamp(Math.round(z / cell), 0, NC);
  return lakeLevel[lakeId[j * G + i]];
}

let normBitmap = null;
async function loadData(progress) {
  progress('Loading terrain');
  load.show = () => { if (load.all) progress(`Loading terrain · ${Math.round(load.got / 1e6)} of ${Math.round(load.all / 1e6)} MB`); };
  // 2 m normals are a large texture: desktop only, and optional if it fails to load
  const hiNormals = LITE ? null : fetchN(WLD.dir + 'normal2m.jpg').then((r) => (r.ok ? r.blob() : null)).then((b) => b && createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })).catch(() => null);
  const detP = LITE ? null : decodePNG(WLD.dir + 'detail8.png').catch(() => null);     // optional: 2 m height detail
  const farP = Promise.all([fetch(WLD.dir + 'far.json').then((r) => r.json()), decodePNG(WLD.dir + 'far16.png'), OFF ? fetchBitmap(WLD.dir + 'farcol.jpg').catch(() => null) : null, IO ? fetchBitmap(WLD.dir + 'lava.png').catch(() => null) : null]).then(([m, hp, col, lava]) => ({ m, hp, col, lava })).catch(() => null);   // optional: the mountains beyond the square
  const [m, hp, mp] = await Promise.all([fetch(WLD.dir + 'meta.json').then((r) => r.json()), decodePNG(WLD.dir + 'height16.png'), decodePNG(WLD.dir + 'maps.png')]);
  normBitmap = await hiNormals;
  farData = await farP;
  meta = m; cell = m.cell; SIZE = NC * cell; maps = mp.data;
  load.show = null; progress('Building terrain');
  H = new Float32Array(G * G);
  const d = hp.data;
  for (let i = 0; i < G * G; i++) H[i] = m.hmin + ((d[2 * i] << 8) | d[2 * i + 1]) * m.hscale;
  carveLakes();
  const det = await detP;
  if (det && det.w === RG && det.ch === 1 && det.depth === 8) {
    RES = det.data;
    for (let j = 0; j < RG; j++) for (let i = 0; i < RG; i++) if (lakeId[(j >> 1) * G + (i >> 1)] || lakeId[((j + 1) >> 1) * G + ((i + 1) >> 1)]) RES[j * RG + i] = 128;   // lakes stay flat
  }
  buildRelief();
  chunkMin.fill(1e9); chunkMax.fill(-1e9);
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const v = H[j * G + i];
    for (let cj = Math.max(0, Math.ceil(j / CH) - 1); cj <= Math.min(NCH - 1, (j / CH) | 0); cj++)
      for (let ci = Math.max(0, Math.ceil(i / CH) - 1); ci <= Math.min(NCH - 1, (i / CH) | 0); ci++) {
        const k = cj * NCH + ci;
        if (v < chunkMin[k]) chunkMin[k] = v;
        if (v > chunkMax[k]) chunkMax[k] = v;
      }
  }
}

// ───────────────────────── renderer & shared uniforms ─────────────────────────
const canvas = $('view');
let renderer, scene, camera;
const U = {
  uSun: { value: new THREE.Vector3(0.6, 0.3, -0.5).normalize() },
  uSunCol: { value: new THREE.Vector3(3, 2.8, 2.5) },
  uMoon: { value: new THREE.Vector4(0, -1, 0, 0) }, uMoonCol: { value: new THREE.Vector3() }, uLight: { value: new THREE.Vector3(0.6, 0.3, -0.5).normalize() },
  uTime: { value: 0 },
  uFog: { value: new THREE.Vector2(1.2e-4, 1 / 2500) },
  uStorm: { value: 0 },
  uNoise: { value: null },
  uHeight: { value: null }, uNorm: { value: null }, uMask: { value: null }, uShadow: { value: null },
  uCell: { value: 1 }, uPlayer: { value: new THREE.Vector3() },
  uShake: { value: new THREE.Vector4(-1e6, -1e6, 0, 0) },            // xy: the tree the yeti has hold of (world x, z), zw: push direction × strength
  uCast: { value: [new THREE.Vector4(), new THREE.Vector4()] },      // shadow casters: climber and yeti (xyz feet, w height)
  uCloud: { value: 0.35 }, uWind: { value: new THREE.Vector2(1, 0.3) },
  uHmax: { value: 4500 },
  uRes: { value: null }, uResOn: { value: 0 },
  uRelief: { value: null }, uRelC: { value: new THREE.Vector3() }, uRelF: { value: new THREE.Vector3(15, 23, 1) },      // rock relief: amount map; fine mesh centre (x, z, on); fade distances and map scale
  uRock: { value: null }, uNormMap: { value: new THREE.Vector2(1, 0) }, uSnowAdd: { value: 0 }, uBlow: { value: 0 },
  uCloudQ: { value: 0 }, uOrtho: { value: null }, uOrthoOn: { value: 0 },
  uAurora: { value: 0 }, uStarM: { value: new THREE.Matrix3() }, uPhobos: { value: new THREE.Vector4(0, -1, 0, 0) }, uDeimos: { value: new THREE.Vector4(0, -1, 0, 0) },
  uEuropa: { value: new THREE.Vector4() }, uGanymede: { value: new THREE.Vector4() }, uSunI: { value: 3 }, uPlume: { value: [new THREE.Vector4(), new THREE.Vector4()] }, uPlumeR: { value: new THREE.Vector4() }, uNightGlow: { value: 0 }, uLavaM: { value: null }, uJupMap: { value: null }, uMilky: { value: null }, uMilkyK: { value: 1 }, uJupReal: { value: 0 }, uPing: { value: new THREE.Vector4(0, 0, 0, -99) }, uLamp: { value: new THREE.Vector4() }, uLampDir: { value: new THREE.Vector3(0, 0, 1) },
  uFlare: { value: [0, 1].map(() => new THREE.Vector4(0, 0, 0, 0)) }, uFlareSh: { value: [0, 1, 2, 3, 4, 5].map(() => new THREE.Vector4(0, 0, 0, 0)) },          // flares (modes.js) and what throws shadows in their light
  uHutA: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },      // huts as boxes, for their shadows: x, z, cos, sin
  uHutB: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },      // half length, half depth, floor height, height
};
// every material shares the cloud field (for cloud shadows), the aerial photo and the fresh-snow amount
const pick = (...names) => Object.fromEntries([...names, 'uCloud', 'uWind', 'uCloudQ', 'uOrtho', 'uOrthoOn', 'uSnowAdd', 'uHutA', 'uHutB', 'uStarM', 'uPing', 'uLamp', 'uLampDir', 'uFlare', 'uFlareSh', 'uMoon', 'uMoonCol', 'uLight', 'uRelief', 'uRelC', 'uRelF'].map((n) => [n, U[n]]));
const HP = 'precision highp sampler2D;\n';
// Footprints: the last steps, drawn into the snow by the terrain shader, and filled in again by a storm.
const PRINTS = 64, printAt = { i: 0, stride: 0, x: 0, z: 0 };
U.uPrint = { value: Array.from({ length: PRINTS }, () => new THREE.Vector4(1e7, 1e7, 0, 1)) };
U.uPrintW = { value: new Array(PRINTS).fill(0) };
U.uPrintC = { value: new THREE.Vector3(1e7, 1e7, 0) };
U.uPrintB = { value: Array.from({ length: PRINTS / 8 }, () => new THREE.Vector3(1e7, 1e7, 0)) };
// The shader tests every print for every spot of snow, which is slow. So the prints are kept in eights, each eight inside a circle,
// and all of them inside one more: a spot outside a circle skips what is in it.
function printBounds(P, W, B, C, pad) {
  let ax = 0, az = 0, n = 0;
  for (let c = 0; c < B.length; c++) {
    let x = 0, z = 0, k = 0;
    for (let i = c * 8; i < c * 8 + 8; i++) if (W[i] !== 0) { x += P[i].x; z += P[i].y; k++; }
    if (!k) { B[c].set(1e7, 1e7, 0); continue; }
    x /= k; z /= k;
    let r = 0;
    for (let i = c * 8; i < c * 8 + 8; i++) if (W[i] !== 0) r = Math.max(r, Math.hypot(P[i].x - x, P[i].y - z));
    B[c].set(x, z, r + pad); ax += x * k; az += z * k; n += k;
  }
  if (!n) { C.set(1e7, 1e7, 0); return; }
  ax /= n; az /= n;
  let R = 0;
  for (const b of B) if (b.z > 0) R = Math.max(R, Math.hypot(b.x - ax, b.y - az) + b.z);
  C.set(ax, az, R);
}
function updatePrints(dt) {
  const W = U.uPrintW.value;
  if (S.w.snow > 0.2) for (let i = 0; i < PRINTS; i++) W[i] = Math.sign(W[i]) * Math.max(0, Math.abs(W[i]) - dt * S.w.snow / 40);          // sign: which foot
  printBounds(U.uPrint.value, W, U.uPrintB.value, U.uPrintC.value, 0.45);
  if (S.mode !== 'play' || !climber) return;
  const stride = Math.floor(climber.phase / Math.PI);
  if (stride === printAt.stride) return;
  printAt.stride = stride;
  const dx = S.pos.x - printAt.x, dz = S.pos.z - printAt.z, dl = Math.hypot(dx, dz);
  printAt.x = S.pos.x; printAt.z = S.pos.z;
  if (dl > 60) W.fill(0);          // carried somewhere else: the old trail is out of sight, and one circle round both would cover the whole mountain
  if (!S.moving || S.air || S.fall || (S.moveKind !== 'walk' && S.moveKind !== 'steep') || dl < 0.15 || dl > 3) return;
  const side = stride & 1 ? 1 : -1, fx = dx / dl, fz = dz / dl, j = printAt.i = (printAt.i + 1) % PRINTS;
  U.uPrint.value[j].set(S.pos.x + fz * 0.11 * side, S.pos.z - fx * 0.11 * side, fx, fz);
  W[j] = side * (S.surf === 'ice' ? 0.5 : 1);
}

// The yeti leaves prints too: far bigger, bare, clawed. A ring of its last steps, drawn by the terrain shader like the climber's.
const YPRINTS = 24, yPrintAt = { i: 0, stride: 0, x: 0, z: 0 };
U.uYPrint = { value: Array.from({ length: YPRINTS }, () => new THREE.Vector4(1e7, 1e7, 0, 1)) };
U.uYPrintW = { value: new Array(YPRINTS).fill(0) };
U.uYPrintC = { value: new THREE.Vector3(1e7, 1e7, 0) };
U.uYPrintB = { value: Array.from({ length: YPRINTS / 8 }, () => new THREE.Vector3(1e7, 1e7, 0)) };
U.uLinOut = { value: 1 };
function updateYetiPrints(dt) {
  const W = U.uYPrintW.value;
  if (S.w.snow > 0.2) for (let i = 0; i < YPRINTS; i++) W[i] = Math.sign(W[i]) * Math.max(0, Math.abs(W[i]) - dt * S.w.snow / 90);          // deep: a storm takes longer to fill them
  printBounds(U.uYPrint.value, W, U.uYPrintB.value, U.uYPrintC.value, 1.35);
  if (S.mode !== 'play' || !yeti.placed) return;
  const stride = Math.floor(yeti.phase / Math.PI);
  if (stride === yPrintAt.stride) return;
  yPrintAt.stride = stride;
  const dx = yeti.pos.x - yPrintAt.x, dz = yeti.pos.z - yPrintAt.z, dl = Math.hypot(dx, dz);
  yPrintAt.x = yeti.pos.x; yPrintAt.z = yeti.pos.z;
  if (dl > 60) W.fill(0);          // it has turned up somewhere else: drop the old trail (see updatePrints)
  if (yeti.fall || dl < 0.4 || dl > 8) return;
  const side = stride & 1 ? 1 : -1, fx = dx / dl, fz = dz / dl, j = yPrintAt.i = (yPrintAt.i + 1) % YPRINTS;
  U.uYPrint.value[j].set(yeti.pos.x + fz * 0.46 * side, yeti.pos.z - fx * 0.46 * side, fx, fz);
  W[j] = side;
}

function makeNoiseTexture() {
  const N = 256, rnd = mulberry(1234);
  const fbm = (seedOff) => {
    const out = new Float32Array(N * N);
    let amp = 1, tot = 0;
    for (const per of [4, 8, 16, 32, 64]) {
      const lat = new Float32Array(per * per);
      for (let i = 0; i < lat.length; i++) lat[i] = rnd() + seedOff * 0;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const u = (x / N) * per, v = (y / N) * per, i = u | 0, j = v | 0;
        let fx = u - i, fy = v - j; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
        const i1 = (i + 1) % per, j1 = (j + 1) % per;
        out[y * N + x] += amp * ((lat[j * per + i] * (1 - fx) + lat[j * per + i1] * fx) * (1 - fy) + (lat[j1 * per + i] * (1 - fx) + lat[j1 * per + i1] * fx) * fy);
      }
      tot += amp; amp *= 0.55;
    }
    let mn = 1e9, mx = -1e9;
    for (let i = 0; i < out.length; i++) { out[i] /= tot; mn = Math.min(mn, out[i]); mx = Math.max(mx, out[i]); }
    for (let i = 0; i < out.length; i++) out[i] = (out[i] - mn) / (mx - mn);
    return out;
  };
  const a = fbm(0), b = fbm(1), px = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x, xm = y * N + ((x + N - 1) % N), xp = y * N + ((x + 1) % N), ym = ((y + N - 1) % N) * N + x, yp = ((y + 1) % N) * N + x;
    px[k * 4] = a[k] * 255;
    px[k * 4 + 1] = clamp(0.5 + (a[xp] - a[xm]) * 3.2, 0, 1) * 255;
    px[k * 4 + 2] = clamp(0.5 + (a[yp] - a[ym]) * 3.2, 0, 1) * 255;
    px[k * 4 + 3] = b[k] * 255;
  }
  NOISE = px;
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

// Sharp rock tile: r = ridged multifractal height, gb = its gradient, a = fracture lines (Voronoi cell borders).
function makeRockTexture() {
  const N = 512, rnd = mulberry(77), h = new Float32Array(N * N);
  let amp = 1, tot = 0;
  for (const per of [3, 6, 12, 24, 48, 96]) {
    const lat = new Float32Array(per * per);
    for (let i = 0; i < lat.length; i++) lat[i] = rnd();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x / N) * per, v = (y / N) * per, i = u | 0, j = v | 0;
      let fx = u - i, fy = v - j; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      const i1 = (i + 1) % per, j1 = (j + 1) % per;
      const val = (lat[j * per + i] * (1 - fx) + lat[j * per + i1] * fx) * (1 - fy) + (lat[j1 * per + i] * (1 - fx) + lat[j1 * per + i1] * fx) * fy;
      const r = 1 - Math.abs(2 * val - 1);
      h[y * N + x] += amp * r * r;
    }
    tot += amp; amp *= 0.56;
  }
  let mn = 1e9, mx = -1e9;
  for (let i = 0; i < h.length; i++) { h[i] /= tot; mn = Math.min(mn, h[i]); mx = Math.max(mx, h[i]); }
  for (let i = 0; i < h.length; i++) h[i] = (h[i] - mn) / (mx - mn);
  const cracks = (C, width) => {
    const px = new Float32Array(C * C), py = new Float32Array(C * C), out = new Float32Array(N * N);
    for (let i = 0; i < C * C; i++) { px[i] = rnd(); py[i] = rnd(); }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const wob = (h[y * N + x] - 0.5) * 0.7, u = (x / N) * C + wob, v = (y / N) * C - wob, ci = Math.floor(u), cj = Math.floor(v);
      let f1 = 9, f2 = 9;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const qi = ci + a, qj = cj + b, k = (((qj % C) + C) % C) * C + (((qi % C) + C) % C), d = Math.hypot(qi + px[k] - u, qj + py[k] - v);
        if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
      }
      out[y * N + x] = 1 - sstep(0, width, f2 - f1);
    }
    return out;
  };
  const c1 = cracks(11, 0.05), c2 = cracks(31, 0.07), px = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x, xm = y * N + ((x + N - 1) % N), xp = y * N + ((x + 1) % N), ym = ((y + N - 1) % N) * N + x, yp = ((y + 1) % N) * N + x;
    const cr = Math.max(c1[k], c2[k] * 0.6), hh = h[k] * (1 - 0.5 * cr);
    px[k * 4] = hh * 255;
    px[k * 4 + 1] = clamp(0.5 + (h[xp] - h[xm]) * 5 + (Math.max(c1[xm], c2[xm] * 0.6) - Math.max(c1[xp], c2[xp] * 0.6)) * 0.9, 0, 1) * 255;
    px[k * 4 + 2] = clamp(0.5 + (h[yp] - h[ym]) * 5 + (Math.max(c1[ym], c2[ym] * 0.6) - Math.max(c1[yp], c2[yp] * 0.6)) * 0.9, 0, 1) * 255;
    px[k * 4 + 3] = cr * 255;
  }
  const t = new THREE.DataTexture(px, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true;
  return t;
}

function makeTerrainTextures() {
  const hT = new THREE.DataTexture(H, G, G, THREE.RedFormat, THREE.FloatType);
  hT.minFilter = hT.magFilter = THREE.NearestFilter; hT.needsUpdate = true;
  const msk = new Uint8Array(G * G * 4);
  for (let k = 0; k < G * G; k++) { msk[k * 4] = maps[k * 3 + 1]; msk[k * 4 + 2] = maps[k * 3 + 2]; msk[k * 4 + 3] = 255; }
  let nT;
  if (normBitmap && renderer.capabilities.maxTextureSize >= normBitmap.width) {
    // normals straight from the 2 m survey grid: twice the resolution of the mesh
    nT = new THREE.Texture(normBitmap); nT.flipY = false; nT.colorSpace = THREE.NoColorSpace;
    U.uNormMap.value.set(1 / SIZE, 0);
  } else {
    const nrm = new Uint8Array(G * G * 4);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const k = j * G + i, il = i ? k - 1 : k, ir = i < NC ? k + 1 : k, ju = j ? k - G : k, jd = j < NC ? k + G : k;
      const dx = (H[ir] - H[il]) / ((ir - il) * cell), dz = (H[jd] - H[ju]) / (((jd - ju) / G) * cell);
      const inv = 1 / Math.hypot(dx, 1, dz);
      nrm[k * 4] = (-dx * inv * 0.5 + 0.5) * 255; nrm[k * 4 + 1] = (-dz * inv * 0.5 + 0.5) * 255;
      nrm[k * 4 + 2] = maps[k * 3]; nrm[k * 4 + 3] = 255;
    }
    nT = new THREE.DataTexture(nrm, G, G, THREE.RGBAFormat);
    U.uNormMap.value.set(1 / (cell * G), 0.5 / G);
  }
  nT.minFilter = THREE.LinearMipmapLinearFilter; nT.magFilter = THREE.LinearFilter; nT.generateMipmaps = true;
  nT.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); nT.needsUpdate = true;
  U.uRock.value = makeRockTexture();
  const mT = new THREE.DataTexture(msk, G, G, THREE.RGBAFormat);
  mT.minFilter = mT.magFilter = THREE.LinearFilter; mT.needsUpdate = true;
  if (RES && renderer.capabilities.maxTextureSize >= RG) {
    const rT = new THREE.DataTexture(RES, RG, RG, THREE.RedFormat, THREE.UnsignedByteType); rT.unpackAlignment = 1; rT.minFilter = rT.magFilter = THREE.NearestFilter; rT.needsUpdate = true;
    U.uRes.value = rT; U.uResOn.value = 1;
  } else { RES = null; const rT = new THREE.DataTexture(new Uint8Array([128]), 1, 1, THREE.RedFormat, THREE.UnsignedByteType); rT.needsUpdate = true; U.uRes.value = rT; }
  U.uHeight.value = hT; U.uNorm.value = nT; U.uMask.value = mT; U.uCell.value = cell;
  const lT = new THREE.DataTexture(REL, G, G, THREE.RedFormat, THREE.UnsignedByteType); lT.unpackAlignment = 1; lT.minFilter = lT.magFilter = THREE.LinearFilter; lT.needsUpdate = true;
  U.uRelief.value = lT; U.uRelF.value.z = 1 / (cell * G);
  let mx = 0; for (let i = 0; i < chunkMax.length; i++) mx = Math.max(mx, chunkMax[i]);
  U.uHmax.value = mx + 5;
}

// ───────────────────────── terrain mesh (chunked LOD, heights fetched in the vertex shader) ─────────────────────────
const lods = [];
// ───────────────────────── the wider Alps, out to 40 km ─────────────────────────
let farData = null;
function makeFar() {
  if (!farData) return;
  const { m, hp } = farData, n = m.grid, d = hp.data, Hf = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) Hf[i] = m.hmin + ((d[2 * i] << 8) | d[2 * i + 1]) * m.hscale;
  const hT = new THREE.DataTexture(Hf, n, n, THREE.RedFormat, THREE.FloatType); hT.minFilter = hT.magFilter = THREE.NearestFilter; hT.needsUpdate = true;
  // normals and a valley-depth shade, from the heights
  const nd = new Uint8Array(n * n * 4), at = (i, j) => Hf[clamp(j, 0, n - 1) * n + clamp(i, 0, n - 1)];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const h = at(i, j), sx = (at(i + 1, j) - at(i - 1, j)) / (2 * m.cell), sz = (at(i, j + 1) - at(i, j - 1)) / (2 * m.cell), il = 1 / Math.sqrt(1 + sx * sx + sz * sz);
    const around = (at(i + 4, j) + at(i - 4, j) + at(i, j + 4) + at(i, j - 4) + at(i + 3, j + 3) + at(i - 3, j + 3) + at(i + 3, j - 3) + at(i - 3, j - 3)) / 8;
    const k = (j * n + i) * 4;
    nd[k] = (-sx * il * 0.5 + 0.5) * 255; nd[k + 1] = (-sz * il * 0.5 + 0.5) * 255; nd[k + 2] = clamp(0.86 - (around - h) / 420, 0.3, 1) * 255; nd[k + 3] = 255;
  }
  const nT = new THREE.DataTexture(nd, n, n, THREE.RGBAFormat); nT.minFilter = THREE.LinearMipmapLinearFilter; nT.magFilter = THREE.LinearFilter; nT.generateMipmaps = true; nT.needsUpdate = true;
  const step = LITE ? 4 : 2, c = (n - 1) / step + 1, pos = new Float32Array(c * c * 3), idx = new Uint32Array((c - 1) * (c - 1) * 6);
  for (let j = 0; j < c; j++) for (let i = 0; i < c; i++) { const k = (j * c + i) * 3; pos[k] = i * step; pos[k + 2] = j * step; }
  let q = 0;
  for (let j = 0; j < c - 1; j++) for (let i = 0; i < c - 1; i++) { const a = j * c + i, b = a + 1, e = a + c, f = e + 1; idx[q++] = a; idx[q++] = e; idx[q++] = b; idx[q++] = b; idx[q++] = e; idx[q++] = f; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  let fc = null;
  {          // Io: where the lava is, on the far plains (black everywhere else)
    const lt = farData.lava ? new THREE.Texture(farData.lava) : new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    lt.flipY = false; lt.minFilter = lt.magFilter = THREE.LinearFilter; lt.generateMipmaps = false; lt.needsUpdate = true; U.uLavaM.value = lt;
  }
  if (OFF) {          // the Viking colour mosaic, for the plains and the volcano beyond the map
    fc = farData.col ? new THREE.Texture(farData.col) : new THREE.DataTexture(new Uint8Array([180, 120, 80, 255]), 1, 1);
    fc.flipY = false; fc.colorSpace = THREE.SRGBColorSpace; fc.minFilter = farData.col ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; fc.generateMipmaps = !!farData.col; fc.needsUpdate = true;
  }
  const mat = new THREE.ShaderMaterial({
    vertexShader: HP + SH2.FAR_VS, fragmentShader: HP + SH2.FAR_FS,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uSnowAdd', 'uLavaM', 'uNightGlow'), uFarH: { value: hT }, uFarN: { value: nT }, uFarP: { value: new THREE.Vector4(m.x0, m.cell, n, SIZE) }, ...(OFF ? { uFarC: { value: fc } } : {}) },
  });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = -1; scene.add(mesh);
  if (!OFF) {          // Zermatt and the hamlets down the valley, and the hotels on the ridges, after dark
    const fh = (x, z) => at(Math.round((x - m.x0) / m.cell), Math.round((z - (m.z0 ?? m.x0)) / m.cell)), rnd = mulberry(1865), P = [], K = [], g = () => (rnd() + rnd() + rnd() - 1.5) * 0.9;
    const town = (x, z, n, along, across, dx, dz, up = 14) => { const l = Math.hypot(dx, dz); for (let k = 0; k < n; k++) { const a = g() * along, b = g() * across, px = x + dx / l * a - dz / l * b, pz = z + dz / l * a + dx / l * b; P.push(px, fh(px, pz) + up + rnd() * 12, pz); K.push(0.35 + 0.65 * rnd() * rnd(), rnd(), rnd() < 0.16 ? 1 : 0); } };
    town(9960, 1400, 620, 1150, 420, 0.42, -0.91); town(10250, 400, 170, 700, 260, 0.45, -0.9); town(12500, -3700, 200, 700, 260, 0.3, -0.95); town(13400, -7300, 90, 500, 200, 0.2, -1); town(12730, 5590, 12, 50, 30, 1, 0, 25); town(11900, 3600, 16, 160, 60, 1, 0.3, 25);
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); lg.setAttribute('aK', new THREE.Float32BufferAttribute(K, 3));
    const lm = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: SH2.TOWN_VS, fragmentShader: SH2.TOWN_FS, uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise'), uPx: { value: 1 } } });
    town.mesh = new THREE.Points(lg, lm); town.mesh.frustumCulled = false; town.mesh.renderOrder = 5; scene.add(town.mesh);
  }
  camera.far = Math.max(110000, -m.x0 * 1.6); camera.updateProjectionMatrix();
  farData = null;
}

const TERRAIN_U = ['uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uHeight', 'uRes', 'uResOn', 'uNorm', 'uMask', 'uShadow', 'uCell', 'uPlayer', 'uRock', 'uNormMap', 'uSnowAdd', 'uCast', 'uBlow', 'uPrint', 'uPrintW', 'uPrintC', 'uPrintB', 'uYPrint', 'uYPrintW', 'uYPrintC', 'uYPrintB'];
// The fine rock mesh: a square of closely spaced posts that travels with the climber and carries the relief as real geometry.
// The chunked terrain leaves a hole exactly where it lies.
const rock = { mesh: null, half: 0, hole: { value: new THREE.Vector3() }, snap: 0.48 };
function makeRock() {
  const step = LITE ? 0.24 : 0.16, n = LITE ? 120 : 300, half = (n * step) / 2, m = n + 3;
  const pos = new Float32Array(m * m * 3), idx = new Uint32Array((m - 1) * (m - 1) * 6);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const k = (j * m + i) * 3, skirt = i === 0 || j === 0 || i === m - 1 || j === m - 1;
    pos[k] = clamp(i - 1, 0, n) * step - half; pos[k + 1] = skirt ? 1.2 : 0; pos[k + 2] = clamp(j - 1, 0, n) * step - half;
  }
  let q = 0;
  for (let j = 0; j < m - 1; j++) for (let i = 0; i < m - 1; i++) { const a = j * m + i, b = a + 1, c = a + m, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const mat = new THREE.ShaderMaterial({ vertexShader: HP + SH.ROCK_VS, fragmentShader: HP + SH2.TERRAIN_FS, uniforms: { ...pick(...TERRAIN_U), uHole: { value: new THREE.Vector3() }, uRockStep: { value: step }, uTerr: { value: new THREE.Vector2(half, 0.5) } } });
  const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh);
  rock.mesh = mesh; rock.half = half; rock.tris = (m - 1) * (m - 1) * 2;
  U.uRelF.value.x = half * 0.62; U.uRelF.value.y = half * 0.95;
}
function updateRock() {
  const c = grassCenter.value, sn = rock.snap, cx = Math.round(c.x / sn) * sn, cz = Math.round(c.z / sn) * sn;
  let on = false;
  if (cx > 0 && cz > 0 && cx < SIZE && cz < SIZE && c.y - hBase(c.x, c.z) < 150) {
    const bi = (cx / cell / RB) | 0, bj = (cz / cell / RB) | 0;
    for (let j = Math.max(0, bj - 1); j <= Math.min(RBN - 1, bj + 1); j++) for (let i = Math.max(0, bi - 1); i <= Math.min(RBN - 1, bi + 1); i++) if (RELANY[j * RBN + i]) on = true;
  }
  U.uRelC.value.set(cx, cz, on ? 1 : 0); rock.hole.value.set(cx, cz, on ? rock.half - 0.25 : 0); rock.mesh.visible = on;          // the ground runs a hand's width in under its rim: no seam to fall between
}
function makeTerrain() {
  // Three builds of the one ground shader. The graphics card pays for every line a shader has, even on pixels where the line is skipped,
  // so the rings further out get builds with the close-up work left out: stones, footprints and glitter beyond 240 m, and the rock
  // steps and the sward beyond 750 m, where all of them have long faded to nothing anyway.
  // The two nearer rings also come without the rock steps (when no stepped rock lies within reach of the eye) and without the footprints
  // (when no trail does): see pickTerrainMats.
  const terrMat = (defines) => new THREE.ShaderMaterial({ defines, vertexShader: HP + SH.TERRAIN_VS, fragmentShader: HP + SH2.TERRAIN_FS, uniforms: { ...pick(...TERRAIN_U), uHole: rock.hole } });
  for (const rel of [1, 0]) for (const fp of [1, 0]) {
    const d = {}; if (!rel) d.T_NOREL = 1; if (!fp) d.T_NOPRINT = 1;
    terrMats[`0${rel}${fp}`] = terrMat(d);
    if (fp) terrMats[`1${rel}`] = terrMat(rel ? { T_MID: 1 } : { T_MID: 1, T_NOREL: 1 });
  }
  terrMats['2'] = terrMat({ T_FAR: 1 });
  const mats = [terrMats['011'], terrMats['11'], terrMats['2']];
  makeRock();
  for (const step of [0.5, 1, 2, 4, 8]) {
    const mat = mats[step < 1 ? 0 : step < 2 ? (RES ? 1 : 0) : 2];          // the rings are 0-240 m, 240-750 m, then on out (without the 2 m detail the 1 m ring starts at your feet)
    const n = CH / step, m = n + 3, pos = new Float32Array(m * m * 3), idx = new Uint16Array((m - 1) * (m - 1) * 6);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const k = (j * m + i) * 3, skirt = i === 0 || j === 0 || i === m - 1 || j === m - 1;
      pos[k] = clamp(i - 1, 0, n) * step; pos[k + 1] = skirt ? 8 + 10 * step : 0; pos[k + 2] = clamp(j - 1, 0, n) * step;
    }
    let q = 0;
    for (let j = 0; j < m - 1; j++) for (let i = 0; i < m - 1; i++) {
      const a = j * m + i, b = a + 1, c = a + m, d = c + 1;
      idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d;
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const off = new THREE.InstancedBufferAttribute(new Float32Array(NCH * NCH * 2), 2);
    off.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aOff', off);
    geo.instanceCount = 0;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    lods.push({ geo, off, mesh, ring: step < 1 ? 0 : step < 2 ? (RES ? 1 : 0) : 2, count: 0, tris: (m - 1) * (m - 1) * 2 });
  }
}
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4(), _box = new THREE.Box3();
let lodScale = 1, triCount = 0, terrState = '';
const terrMats = {};
let relKey = '', relNear = true, terrWarm = 0;
// Is there stepped rock (see RELANY) within r metres of (x, z)? Asked again only when the eye has moved 32 m.
function reliefNear(x, z, r) {
  const key = `${Math.round(x / 32)},${Math.round(z / 32)}`;
  if (key === relKey) return relNear;
  relKey = key; relNear = false;
  const bs = RB * cell, R = r + 48;
  const i0 = Math.max(0, Math.floor((x - R) / bs)), i1 = Math.min(RBN - 1, Math.floor((x + R) / bs)), j0 = Math.max(0, Math.floor((z - R) / bs)), j1 = Math.min(RBN - 1, Math.floor((z + R) / bs));
  for (let j = j0; j <= j1 && !relNear; j++) for (let i = i0; i <= i1; i++) {
    if (!RELANY[j * RBN + i]) continue;
    const dx = Math.max(i * bs - x, 0, x - (i + 1) * bs), dz = Math.max(j * bs - z, 0, z - (j + 1) * bs);
    if (dx * dx + dz * dz < R * R) { relNear = true; break; }
  }
  return relNear;
}
// Each ring of the ground gets the leanest build of its shader that still draws everything in reach. The first frames after loading
// draw each build once (it is only the title screen), so that switching later does not stall while one is compiled.
const TERR_WARM = [['010', '10'], ['001', '11'], ['000', '10']];
function pickTerrainMats() {
  const cp = camera.position, pc = U.uPrintC.value, yc = U.uYPrintC.value;
  let rel = reliefNear(cp.x, cp.z, 730) ? 1 : 0;
  const fp = (pc.z > 0 && Math.hypot(pc.x - cp.x, pc.y - cp.z) < pc.z + 250) || (yc.z > 0 && Math.hypot(yc.x - cp.x, yc.y - cp.z) < yc.z + 250) ? 1 : 0;
  let k0 = `0${rel}${fp}`, k1 = `1${rel}`;
  if (terrWarm < TERR_WARM.length) [k0, k1] = TERR_WARM[terrWarm++];
  for (const l of lods) l.mesh.material = l.ring === 0 ? terrMats[k0] : l.ring === 1 ? terrMats[k1] : terrMats['2'];
  return k0;
}
function updateTerrainLOD() {
  updateRock();
  terrState = pickTerrainMats();
  _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _fr.setFromProjectionMatrix(_pm);
  for (const l of lods) l.count = 0;
  const cs = CH * cell, cp = camera.position;
  for (let cj = 0; cj < NCH; cj++) for (let ci = 0; ci < NCH; ci++) {
    const k = cj * NCH + ci;
    _box.min.set(ci * cs, chunkMin[k] - 60, cj * cs); _box.max.set((ci + 1) * cs, chunkMax[k] + 16, (cj + 1) * cs);
    if (!_fr.intersectsBox(_box)) continue;
    const dx = Math.max(_box.min.x - cp.x, 0, cp.x - _box.max.x), dy = Math.max(chunkMin[k] - cp.y, 0, cp.y - chunkMax[k]), dz = Math.max(_box.min.z - cp.z, 0, cp.z - _box.max.z);
    const d = Math.hypot(dx, dy, dz) / lodScale;
    const l = lods[d < CFG.lod[0] && RES ? 0 : d < CFG.lod[1] ? 1 : d < CFG.lod[2] ? 2 : d < CFG.lod[3] ? 3 : 4];
    l.off.array[l.count * 2] = ci * CH; l.off.array[l.count * 2 + 1] = cj * CH; l.count++;
  }
  // which ground mesh the fine rock square sits in, so its rim can follow that mesh's triangles
  if (rock.mesh.visible) {
    const hx = rock.hole.value.x, hz = rock.hole.value.y, ci = Math.min(NCH - 1, Math.max(0, Math.floor(hx / cs))), cj = Math.min(NCH - 1, Math.max(0, Math.floor(hz / cs))), k = cj * NCH + ci;
    const dx = Math.max(ci * cs - cp.x, 0, cp.x - (ci + 1) * cs), dy = Math.max(chunkMin[k] - cp.y, 0, cp.y - chunkMax[k]), dz = Math.max(cj * cs - cp.z, 0, cp.z - (cj + 1) * cs);
    const d = Math.hypot(dx, dy, dz) / lodScale;
    rock.mesh.material.uniforms.uTerr.value.y = [0.5, 1, 2, 4, 8][d < CFG.lod[0] && RES ? 0 : d < CFG.lod[1] ? 1 : d < CFG.lod[2] ? 2 : d < CFG.lod[3] ? 3 : 4];
  }
  triCount = 0;
  for (const l of lods) { l.geo.instanceCount = l.count; l.off.needsUpdate = true; triCount += l.count * l.tris; }
  if (rock.mesh.visible) triCount += rock.tris;
}

// ───────────────────────── sun shadows (GPU heightfield march into a texture) ─────────────────────────
let shadowRT, shadowScene, shadowCam;
const lastShadowSun = new THREE.Vector3();
function makeShadow() {
  const size = renderer.capabilities.maxTextureSize >= 4096 && !LITE ? 2048 : 1024;
  shadowRT = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  U.uShadow.value = shadowRT.texture;
  shadowScene = new THREE.Scene(); shadowCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: SH.SHADOW_VS, fragmentShader: HP + SH.SHADOW_FS, uniforms: { ...pick('uHeight', 'uCell', 'uHmax'), uSun: U.uLight }, depthTest: false, depthWrite: false }));
  q.frustumCulled = false; shadowScene.add(q);
}
function updateShadow(force) {
  const L = U.uLight.value;                                            // the sun, or the moon at night
  if (!force && lastShadowSun.dot(L) > (L === U.uSun.value || U.uMoon.value.w <= 0 ? 0.99997 : 0.9997)) return;   // ~0.45°; moon shadows are soft and the night runs fast, 1.4° will do
  lastShadowSun.copy(L);
  renderer.setRenderTarget(shadowRT); renderer.render(shadowScene, shadowCam);
  if (treeShadowScene && L.y > 0.02) { const ac = renderer.autoClear; renderer.autoClear = false; renderer.render(treeShadowScene, shadowCam); renderer.autoClear = ac; }
  renderer.setRenderTarget(null);
}
function sunVisible(x, y, z) {   // CPU check, used to light the climber
  const s = U.uLight.value; if (s.y <= 0) return 0;
  let t = 3;
  for (let i = 0; i < 70; i++) {
    const px = x + s.x * t, pz = z + s.z * t, py = y + 1 + s.y * t;
    if (px < 0 || pz < 0 || px > SIZE || pz > SIZE || py > U.uHmax.value) return 1;
    if (hAt(px, pz) > py) return 0;
    t += Math.max(4, t * 0.06);
  }
  return 1;
}

// ───────────────────────── sky, trees, snow ─────────────────────────
// Jupiter's face, painted on the graphics card once, into a map the sky shader wraps round the planet
function makeJupiterMap() {
  const rt = new THREE.WebGLRenderTarget(2048, 1024, { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, wrapS: THREE.RepeatWrapping, depthBuffer: false });
  rt.texture.wrapS = THREE.RepeatWrapping; rt.texture.anisotropy = 8;
  const sc = new THREE.Scene(), cam = new THREE.Camera();
  sc.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ vertexShader: SH.JUPMAP_VS, fragmentShader: SH.JUPMAP_FS, depthTest: false, depthWrite: false })));
  renderer.setRenderTarget(rt); renderer.render(sc, cam); renderer.setRenderTarget(null);
  U.uJupMap.value = rt.texture;
  // then the real thing: Cassini's colour map of the whole planet, December 2000 (NASA/JPL/Space Science Institute, PIA07782)
  fetch(WLD.dir + 'jupiter.jpg').then((r) => { if (!r.ok) throw new Error('jupiter.jpg'); return r.blob(); })
    .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }))
    .then((bm) => {
      const t = new THREE.Texture(bm); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
      U.uJupMap.value = t; U.uJupReal.value = 1;
    }).catch(() => {});
}
// The Milky Way in galactic coordinates: all of longitude, 50° either side of the plane, stored as square roots for the faint end. It is the light
// of the stars too faint for the catalogue, from NASA's Deep Star Maps 2020 (made from ESA's Gaia survey). If it cannot be had, one is painted.
function makeMilkyWay() {
  const t0 = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1); t0.needsUpdate = true; U.uMilky.value = t0;
  fetch('./milkyway.jpg').then((r) => { if (!r.ok) throw new Error('milkyway.jpg'); return r.blob(); })
    .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'flipY', ...(LITE ? { resizeWidth: 2048, resizeHeight: 569, resizeQuality: 'high' } : {}) }))
    .then((bm) => { const t = new THREE.Texture(bm); t.flipY = false; t.wrapS = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; U.uMilky.value = t; U.uMilkyK.value = 1; })
    .catch(() => paintMilkyWay());
}
function paintMilkyWay() {
  const rt = new THREE.WebGLRenderTarget(LITE ? 2048 : 4096, LITE ? 512 : 1024, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, depthBuffer: false });
  const sc = new THREE.Scene(), cam = new THREE.Camera(), mat = new THREE.ShaderMaterial({ vertexShader: SH.JUPMAP_VS, fragmentShader: SH.MILKY_FS, depthTest: false, depthWrite: false, toneMapped: false, defines: { MWW: rt.width.toFixed(1), MWH: rt.height.toFixed(1) } });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); q.frustumCulled = false; sc.add(q);
  renderer.setRenderTarget(rt); renderer.render(sc, cam); renderer.setRenderTarget(null); mat.dispose(); q.geometry.dispose();
  U.uMilky.value = rt.texture; U.uMilkyK.value = 0;
}
function makeSky() {
  if (!SEA) makeMilkyWay();
  if (IO) makeJupiterMap();
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), new THREE.ShaderMaterial({
    vertexShader: SH.SKY_VS, fragmentShader: SH.SKY_FS, side: THREE.BackSide, depthWrite: false,
    uniforms: pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uCloud', 'uWind', 'uAurora', 'uPhobos', 'uDeimos', 'uEuropa', 'uGanymede', 'uSunI', 'uPlume', 'uPlumeR', 'uJupMap', 'uJupReal', 'uMilky', 'uMilkyK'),
  }));
  m.frustumCulled = false; m.renderOrder = 10; scene.add(m);
}

// Unit-height conifer. Near trees get many drooping, star-shaped tiers whose rims the shader cuts into
// needles; far trees get three plain tiers.
function treeGeometry(detail) {
  const P = [], Nn = [], K = [], T = [], I = [];
  const ring = (y0, r0, y1, r1, sides, kind, star, droop) => {
    const base = P.length / 3, ny = (r0 - r1) / (y1 - y0), il = 1 / Math.hypot(1, ny);
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), rr = r0 * (s % 2 ? 1 - star : 1);
      P.push(c * rr, y0 - (s % 2 ? 0 : droop), sn * rr, c * r1, y1, sn * r1);
      Nn.push(c * il, ny * il, sn * il, c * il, ny * il, sn * il); K.push(kind, kind); T.push(s / sides, 1, s / sides, 0);
    }
    for (let s = 0; s < sides; s++) { const a = base + s * 2; I.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  };
  if (detail) {
    ring(0, 0.026, 0.5, 0.012, 7, 0, 0, 0);
    const tiers = 7;
    for (let t = 0; t < tiers; t++) {
      const f = t / (tiers - 1), y0 = 0.11 + 0.72 * f, y1 = Math.min(1, y0 + 0.30 - 0.10 * f);
      ring(y0, 0.30 * (1 - 0.80 * f) + 0.012, y1, 0.012 * (1 - f), 12, 1, 0.30, 0.035 * (1 - f));
    }
  } else {
    ring(0, 0.022, 0.3, 0.016, 5, 0, 0, 0);
    ring(0.12, 0.25, 0.55, 0.04, 7, 1, 0, 0); ring(0.38, 0.19, 0.80, 0.025, 7, 1, 0, 0); ring(0.64, 0.115, 1.0, 0.0, 7, 1, 0, 0);
  }
  return { P, Nn, K, T, I };
}
const treeLOD = [], treeGrid = new Map(), TG = 8;            // trees by 8 m cell, for climbing them
function nearestTree(x, z, maxD) {
  let best = null, bd = maxD;
  const cx = Math.floor(x / TG), cz = Math.floor(z / TG);
  for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
    const b = treeGrid.get(j * 4096 + i); if (!b) continue;
    for (const t of b) { const d = Math.hypot(t.x - x, t.z - z) - t.h * 0.026; if (d < bd) { bd = d; best = t; } }
  }
  return best;
}
let treeShadowScene = null;
function updateTreeLOD() {
  const c = camera.position, far = LITE ? 350 : 700;
  for (const t of treeLOD) { const near = Math.hypot(t.x - c.x, t.z - c.z) - t.r < far; t.hi.visible = near; t.lo.visible = !near; }
}
function makeTrees() {
  const gHi = treeGeometry(true), gLo = treeGeometry(false);
  const rnd = mulberry(99), RG = 16, buckets = Array.from({ length: RG * RG }, () => []);
  for (let j = 2; j < NC - 2; j += 2) for (let i = 2; i < NC - 2; i += 2) {
    const f = maps[(j * G + i) * 3 + 2] / 255;
    if (f < 0.08 || rnd() > f * 0.62) continue;
    const x = (i + rnd() * 2 - 1) * cell, z = (j + rnd() * 2 - 1) * cell;
    buckets[Math.min(RG - 1, (z / SIZE * RG) | 0) * RG + Math.min(RG - 1, (x / SIZE * RG) | 0)].push(x, hAt(x, z) - 0.3, z, 7 + rnd() * 9 + f * 4, rnd(), rnd() * 6.283);
  }
  const mat = new THREE.ShaderMaterial({ vertexShader: SH2.TREE_VS, fragmentShader: SH2.TREE_FS, side: THREE.DoubleSide, uniforms: pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uShadow', 'uCell', 'uShake') });
  let total = 0;
  for (const b of buckets) {
    const n = b.length / 6; if (!n) continue; total += n;
    for (let k = 0; k < b.length; k += 6) { const key = Math.floor(b[k + 2] / TG) * 4096 + Math.floor(b[k] / TG); let c = treeGrid.get(key); if (!c) treeGrid.set(key, c = []); c.push({ x: b[k], z: b[k + 2], h: b[k + 3] }); }
    const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(b), 6);
    const bb = new THREE.Box3();
    for (let k = 0; k < b.length; k += 6) bb.expandByPoint(_v1.set(b[k], b[k + 1], b[k + 2]));
    bb.max.y += 22;
    const sphere = bb.getBoundingSphere(new THREE.Sphere());
    const build = (g) => {
      const geo = new THREE.InstancedBufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(g.P, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.Nn, 3));
      geo.setAttribute('aKind', new THREE.Float32BufferAttribute(g.K, 1));
      geo.setAttribute('aTuv', new THREE.Float32BufferAttribute(g.T, 2));
      geo.setIndex(g.I);
      geo.setAttribute('aPos', new THREE.InterleavedBufferAttribute(ib, 3, 0));
      geo.setAttribute('aPar', new THREE.InterleavedBufferAttribute(ib, 3, 3));
      geo.instanceCount = n; geo.boundingSphere = sphere; geo.boundingBox = bb;
      const mesh = new THREE.Mesh(geo, mat); scene.add(mesh); return mesh;
    };
    treeLOD.push({ hi: build(gHi), lo: build(gLo), x: sphere.center.x, z: sphere.center.z, r: sphere.radius });
  }
  // one tapered quad per tree, laid along the sun direction in shadow-map space
  const all = new Float32Array(total * 6); let o = 0;
  for (const b of buckets) { all.set(b, o); o += b.length; }
  const sg = new THREE.InstancedBufferGeometry(), sib = new THREE.InstancedInterleavedBuffer(all, 6);
  sg.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3)); sg.setIndex([0, 1, 2, 2, 1, 3]);
  sg.setAttribute('aPos', new THREE.InterleavedBufferAttribute(sib, 3, 0)); sg.setAttribute('aPar', new THREE.InterleavedBufferAttribute(sib, 3, 3));
  sg.instanceCount = total;
  const sm = new THREE.Mesh(sg, new THREE.ShaderMaterial({ vertexShader: SH2.TREESHADOW_VS, fragmentShader: SH2.TREESHADOW_FS, uniforms: { ...pick('uCell'), uSun: U.uLight }, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor }));
  sm.frustumCulled = false; treeShadowScene = new THREE.Scene(); treeShadowScene.add(sm);
  return total;
}

function makeWater() {
  if (!lakes.length) return;
  const pos = [], idx = [];
  lakes.forEach((l, q) => {
    const y = l.level + 0.04;
    pos.push(l.x0, y, l.z0, l.x1, y, l.z0, l.x0, y, l.z1, l.x1, y, l.z1);
    idx.push(q * 4, q * 4 + 2, q * 4 + 1, q * 4 + 1, q * 4 + 2, q * 4 + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({ vertexShader: SH2.WATER_VS, fragmentShader: HP + SH2.WATER_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uHeight', 'uMask', 'uShadow', 'uCell', 'uNorm', 'uNormMap') });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.renderOrder = 15; scene.add(m);
}

const grassCenter = { value: new THREE.Vector3() };
// The grass and the flowers stop at about 3170 m (see gAlt in GRASS_VS). Above that, over the whole climb, they are not drawn at all:
// their vertex work runs whether a blade stands or not.
const meadowMeshes = [];
function updateMeadow() {
  const c = grassCenter.value;
  let lo = 1e9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) lo = Math.min(lo, hBase(c.x + i * 32, c.z + j * 32));
  const grass = !OFF && lo < 3260;
  for (const m of meadowMeshes) m.visible = grass;
  // Four samples a pixel are for the blades, which break into dots without them. High smooths edges in a pass of its own (FXAA), and up on the rock
  // that does alone: a tenth of the frame saved. (40 m between on and off: each change makes the picture's buffers anew.)
  if (post) { if (grass || !post.fxaa) post.samples = 4; else if (OFF || lo > 3300) post.samples = 0; }
}
function makeGrass() {
  const n = LITE ? 60000 : 170000, seed = new Float32Array(n * 3), rnd = mulberry(21);
  for (let i = 0; i < n * 3; i++) seed[i] = rnd();
  const rnd4 = new Float32Array(n * 4), rndB = mulberry(4021);          // its own dice for everything that is not where the blade stands
  for (let i = 0; i < n * 4; i++) rnd4[i] = rndB();
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -0.65, 0.5, 0, 0.65, 0.5, 0, 0, 1, 0], 3));
  geo.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 3));
  geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd4, 4));
  geo.instanceCount = n;
  const mat = new THREE.ShaderMaterial({ vertexShader: HP + SH.GRASS_VS, fragmentShader: SH.GRASS_FS, side: THREE.DoubleSide,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uHeight', 'uRes', 'uResOn', 'uNorm', 'uMask', 'uShadow', 'uCell'), uCenter: grassCenter } });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; scene.add(m); meadowMeshes.push(m);
}

// Wildflowers: one small plant (stem, two leaves, six petals, an eye), instanced around the walker.
function makeFlowers() {
  const n = LITE ? 6000 : 22000, seed = new Float32Array(n * 3), rnd = mulberry(77);
  for (let i = 0; i < n * 3; i++) seed[i] = rnd();
  const pos = [], part = [], idx = [];
  const v = (x, y, z, p) => { pos.push(x, y, z); part.push(p); return part.length - 1; };
  { const a = v(-1, 0, 0, 0), b = v(1, 0, 0, 0), c = v(-1, 1, 0, 0), d = v(1, 1, 0, 0); idx.push(a, b, c, b, d, c); }      // stem
  for (const sx of [1, -1]) { const a = v(0, 0, 0, 3), l = v(sx * 0.5, 0.5, 0.3, 3), t = v(sx, 0.3, 0, 3), r = v(sx * 0.5, 0.5, -0.3, 3); idx.push(a, l, t, a, t, r); }      // leaves
  const c0 = v(0, 0, 0, 1);
  for (let i = 0; i < 6; i++) {            // petals, cupped a little
    const a = i * Math.PI / 3, w = 0.44;
    const l = v(Math.cos(a - w) * 0.58, 0.10, Math.sin(a - w) * 0.58, 1), t = v(Math.cos(a), 0.24, Math.sin(a), 1), r = v(Math.cos(a + w) * 0.58, 0.10, Math.sin(a + w) * 0.58, 1);
    idx.push(c0, l, t, c0, t, r);
  }
  const e0 = v(0, 0.17, 0, 2), rim = [];
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.5; rim.push(v(Math.cos(a) * 0.27, 0.09, Math.sin(a) * 0.27, 2)); }
  for (let i = 0; i < 6; i++) idx.push(e0, rim[i], rim[(i + 1) % 6]);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  geo.setIndex(idx);
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 3));
  geo.instanceCount = n;
  const mat = new THREE.ShaderMaterial({ vertexShader: HP + SH.FLOWER_VS, fragmentShader: SH.FLOWER_FS, side: THREE.DoubleSide,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uHeight', 'uRes', 'uResOn', 'uNorm', 'uMask', 'uShadow', 'uCell'), uCenter: grassCenter } });
  const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; scene.add(m); meadowMeshes.push(m);
}

let snowMat;
// The banner of the Matterhorn: in a wind, snow and cloud stream off the summit to leeward.
let banner = null;
function makeBanner() {
  if (OFF) return;
  const n = 420, P = new Float32Array(n * 3), K = new Float32Array(n * 4), rnd = mulberry(44); for (let i = 0; i < n * 4; i++) K[i] = rnd();
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(P, 3)); geo.setAttribute('aS', new THREE.BufferAttribute(K, 4));
  const s = meta.pois.summit;
  banner = new THREE.Points(geo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, vertexShader: SH2.BANNER_VS, fragmentShader: SH2.BANNER_FS,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise'), uTop: { value: new THREE.Vector3(s[0], s[2], s[1]) }, uDir: { value: new THREE.Vector2(1, 0.3) }, uAmt: { value: 0 }, uPhase: { value: 0 }, uScr: { value: 900 } } }));
  banner.frustumCulled = false; banner.renderOrder = 15; scene.add(banner);
}
function makeSnow() {
  // every flake is a quad drawn as a streak along its own motion; see SNOW_VS
  const n = LITE ? 9000 : 28000, seed = new Float32Array(n * 4), rnd = mulberry(5);
  for (let i = 0; i < n * 4; i++) seed[i] = rnd();
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
  geo.setIndex([0, 1, 2, 1, 3, 2]);
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geo.instanceCount = n;
  snowMat = new THREE.ShaderMaterial({ vertexShader: HP + SH.SNOW_VS, fragmentShader: SH.SNOW_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uHeight', 'uRes', 'uResOn', 'uCell'), uWindV: { value: new THREE.Vector3(9, 0, 3) }, uDrift: { value: new THREE.Vector3() },
      uAmount: { value: 0 }, uSpin: { value: 0 }, uView: { value: new THREE.Vector2(1.6, 900) } } });
  const m = new THREE.Mesh(geo, snowMat); m.frustumCulled = false; m.renderOrder = 20; scene.add(m);
}

// ───────────────────────── graphics tiers, aerial photo ─────────────────────────
let post = null, autoTier = null, orthoWant = 0;
const gfxTier = () => (PREF.quality !== 'auto' ? PREF.quality : autoTier || (LITE ? 'low' : isTouch ? 'medium' : 'high'));
function applyGfx() {
  const t = gfxTier();
  U.uCloudQ.value = t === 'high' ? 1 : 0;
  if (post) { post.shafts = t === 'high'; post.fxaa = t === 'high'; }
  if (t === 'high' && orthoWant === 4) loadOrtho8();
  if (starPts) starPts.geometry.setDrawRange(0, t === 'low' ? 3200 : Infinity);        // Low keeps the stars to about magnitude 5.5
}
function setOrtho(bm, res) {
  const t = new THREE.Texture(bm); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true;
  const old = U.uOrtho.value; U.uOrtho.value = t; orthoWant = res;
  if (old) { old.dispose(); if (old.image && old.image.close) old.image.close(); }
}
const fetchBitmap = (url, size) => fetchN(url).then((r) => { if (!r.ok) throw new Error(url); return r.blob(); })
  .then((b) => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none', ...(size ? { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' } : {}) }));
// SWISSIMAGE aerial photo, 2 m per pixel (1.3 m on High). Arrives after the game is up and fades in.
function loadOrtho() {
  const max = renderer.capabilities.maxTextureSize;
  fetchBitmap(WLD.dir + 'ortho4k.jpg', LITE || max < 4096 ? 2048 : 0).then((bm) => { setOrtho(bm, 4); applyGfx(); }).catch(() => {});
}
let ortho8Asked = false;
function loadOrtho8() {
  if (OFF || ortho8Asked || isTouch || renderer.capabilities.maxTextureSize < 6144 || (navigator.deviceMemory || 8) < 8) return;
  ortho8Asked = true;
  fetchBitmap('./orthoHi.jpg').then((bm) => setOrtho(bm, 8)).catch(() => {});
}

// ───────────────────────── real stars ─────────────────────────
// The Yale Bright Star Catalogue (8,404 stars to magnitude 6.5), brightest first: right ascension, declination, magnitude, colour.
// The game's sun sits at declination +15°, which is mid August: its right ascension then is about 142°.
const SUN_RA = 142 * DEG, LAT = (OFF ? WLD.lat : 45.98) * DEG;
let starPts = null;
function makeStars() {
  if (SEA) return;
  import('./stars.js').then((m) => Uint8Array.from(atob(m.STARS), (c) => c.charCodeAt(0)).buffer).then((buf) => {
    const dv = new DataView(buf), n = Math.floor(buf.byteLength / 8), pos = new Float32Array(n * 3), inf = new Float32Array(n * 3), rnd = mulberry(4242);
    for (let i = 0; i < n; i++) {
      const ra = (dv.getUint16(i * 8, true) / 65536) * Math.PI * 2, dec = (dv.getInt16(i * 8 + 2, true) / 32767) * Math.PI / 2, cd = Math.cos(dec);
      pos[i * 3] = cd * Math.cos(ra); pos[i * 3 + 1] = Math.sin(dec); pos[i * 3 + 2] = cd * Math.sin(ra);      // x: RA 0, y: celestial north pole, z: RA 6 h
      inf[i * 3] = dv.getInt16(i * 8 + 4, true) / 1000; inf[i * 3 + 1] = dv.getUint16(i * 8 + 6, true) / 1000 - 1; inf[i * 3 + 2] = rnd();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aInfo', new THREE.BufferAttribute(inf, 3));
    const mat = new THREE.ShaderMaterial({ vertexShader: SH.STAR_VS, fragmentShader: SH.STAR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uPhobos'), uStarPx: { value: 1 } } });
    starPts = new THREE.Points(geo, mat); starPts.frustumCulled = false; starPts.renderOrder = 11; scene.add(starPts);
    applyGfx();
  }).catch(() => {});
}
// Turn the sky to the hour: local sidereal time is the sun's right ascension plus its hour angle.
// Mars turns about a pole in Cygnus (RA 317.7°, Dec +52.9°), near Deneb: the catalogue is first turned so that pole is up.
const WORLD_POLE = (() => {          // Mars turns about a pole in Cygnus; the Moon about one near the ecliptic pole, in Draco
  const [ra, de] = WLD.pole || [0, 90], a = ra * DEG, d = de * DEG, Y = new THREE.Vector3(Math.cos(d) * Math.cos(a), Math.sin(d), Math.cos(d) * Math.sin(a));
  const X = new THREE.Vector3().crossVectors(Y, new THREE.Vector3(0, 1, 0)).normalize(), Z = new THREE.Vector3().crossVectors(X, Y);
  return new THREE.Matrix3().set(X.x, X.y, X.z, Y.x, Y.y, Y.z, Z.x, Z.y, Z.z);
})();
const _hm = new THREE.Matrix3(), _mv = new THREE.Vector3(), _ms = new THREE.Vector3();
// The day on an airless world: on the Moon the sun goes round once in 29.53 Earth days, on Io once in 1.77 (42.5 hours, the time Io takes to go round Jupiter).
// A new climb starts in the morning, the sun 12–15° up.
const SYNODIC = WLD.day || 29.530589, MOON_T0 = SYNODIC * (2 - (WLD.t0 || 77) / 360);
const lunarW = () => 2 * Math.PI * (S.moonT / SYNODIC % 1);          // the sun's hour angle, 0 at lunar noon
function updateStars() {
  const th = SUN_RA + (AIRLESS ? lunarW() : (S.hour - 12) * 15 * DEG), st = Math.sin(th), ct = Math.cos(th), sp = Math.sin(LAT), cp = Math.cos(LAT);
  U.uStarM.value.set(-st, 0, ct, cp * ct, sp, cp * st, sp * ct, -cp, sp * st);      // rows: east (+x), up (+y), south (+z)
  if (OFF) {
    _hm.copy(U.uStarM.value); U.uStarM.value.multiply(WORLD_POLE);
    // Phobos and Deimos: circles in Mars's equator, seen from a point on its surface, so Phobos rises in the west and crosses
    // the sky in about four hours while Deimos creeps from east to west over more than two sols. Drawn four times life size, as the Moon is.
    if (!(S.moonT > 1)) S.moonT = AIRLESS ? MOON_T0 : moonNow();
    if (AIRLESS) {          // Earth hangs almost still in the lunar sky, nodding a few degrees a month (libration); it shows the phase opposite the Moon's
      // (on Io the planet is Jupiter, held almost exactly still: Io's orbit is so nearly round that it nods only half a degree)
      const P = WLD.planet, lo = (-WLD.lon + P.libL[0] * Math.sin(2 * Math.PI * S.moonT / P.libL[1])) * DEG, la = WLD.lat * DEG, lb = P.libB[0] * Math.sin(2 * Math.PI * S.moonT / P.libB[1] + 1) * DEG;
      const up = Math.cos(la) * Math.cos(lb) * Math.cos(lo) + Math.sin(la) * Math.sin(lb), east = Math.cos(lb) * Math.sin(lo), north = Math.sin(lb) * Math.cos(la) - Math.cos(lb) * Math.sin(la) * Math.cos(lo);
      U.uPhobos.value.set(east, up, -north, 0).normalize(); U.uPhobos.value.w = P.r;          // Earth four times life size, as our Moon is drawn from Earth; Jupiter as it is, 20° across
      if (IO) { U.uDeimos.value.set(0, Math.sin(la), -Math.cos(la), 2 * Math.PI * ((S.moonT * 24 / 9.925) % 1)); galileans(); }          // Jupiter's pole (parallel to Io's), and how far it has turned
      else U.uDeimos.value.set(0, -1, 0, 0);
    } else {
    const hrs = S.moonT * 24.66, O = [cp * ct, sp, cp * st];
    _ms.copy(U.uSun.value).applyMatrix3(_hm.clone().transpose());          // the sun, in Mars's own frame
    for (const [u, a, per, l0, r] of [[U.uPhobos, 9376 / 3396, 7.653, 1.3, 11.1], [U.uDeimos, 23463 / 3396, 30.312, 4.1, 6.2]]) {
      const l = l0 + 2 * Math.PI * ((hrs / per) % 1), mx = a * Math.cos(l), mz = a * Math.sin(l);
      const along = mx * _ms.x + mz * _ms.z, off2 = a * a - along * along - 0, dark = along < 0 && off2 < 1;          // inside Mars's shadow: eclipsed
      _mv.set(mx - O[0], -O[1], mz - O[2]);
      const km = _mv.length() * 3396;
      _mv.applyMatrix3(_hm).normalize();
      u.value.set(_mv.x, _mv.y, _mv.z, (dark ? -4 : 4) * r / km);          // a negative size marks an eclipse
    }
    }
  }
  if (starPts) starPts.material.uniforms.uStarPx.value = renderer.getPixelRatio() * clamp(innerHeight / 800, 0.85, 1.6);
}

// ───────────────────────── controllers ─────────────────────────
// pad.js reads the hardware; this maps it onto the game. Buttons are numbered as on a standard gamepad (0 bottom, 1 right, 2 left, 3 top...).
let padRunLock = false, padRep = 0, padDir = null, padFocus = null;
const padRun = () => pad.btn[7] || padRunLock;
const padHints = [[/Press X for/, () => `Press ${padName(3)} for`], [/press X\b/, () => `press ${padName(3)}`], [/\(X\)/, () => `(${padName(3)})`], [/\(E\)/, () => `(${padName(1)})`], [/\(Space\)/, () => `(${padName(0)})`],
  [/Abseil with R\./, () => `Abseil with ${padName(2)}.`], [/J switches/, () => `${padName(5)} switches`], [/Press C to/, () => `Press ${padName(6)} to`], [/\(C\)/, () => `(${padName(6)})`], [/C gets out/, () => `${padName(6)} gets out`], [/bivouac \(B\)/, () => `bivouac (${padName(6)})`]];
// The key plate bottom right and the Controls buttons name the controller's buttons while it is the thing being used.
let keysFor = '';
function syncKeyLabels() {
  const usePad = padConnected() && pad.last, want = usePad ? pad.family : 'keys';
  if (want === keysFor) return;
  keysFor = want;
  const k = (t) => `<kbd>${t}</kbd>`;
  $('keys').innerHTML = usePad
    ? `${k(padName(8))}<span>all controls</span>${k(padName(3))}<span>crampons and ice axe</span>${k(`${padName(1)} · ${padName(2)}`)}<span>anchor · abseil</span>`
    : SEA ? `${k('K')}<span>all controls</span>${k('M')}<span>sonar</span>${k('Space')}<span>thrusters</span>${k('Q')}<span>visor</span>` : OFF ? `${k('K')}<span>all controls</span>${k('C')}<span>rover: drive, or call it</span>${k('Q')}<span>visor</span>${k('E · R')}<span>anchor · abseil</span>`
    : `${k('K')}<span>all controls</span>${k('X')}<span>crampons and ice axe</span>${k('E · R')}<span>anchor · abseil</span>`;
  const help = usePad ? padName(8) : 'K';
  $('helpBtn').textContent = `? Controls (${help})`; $('pHelp').textContent = `Controls (${help})`;
}
const padHint = (msg) => { for (const [re, fn] of padHints) msg = msg.replace(re, fn); return msg; };
function menuRoot() { return $('help').classList.contains('on') ? $('help') : $('summit').classList.contains('on') ? $('summit') : S.paused ? $('pause') : S.mode === 'title' ? $('title') : null; }
function padSetFocus(el) {
  if (padFocus && padFocus !== el) padFocus.classList.remove('padfocus');
  padFocus = el || null;
  if (el) { el.classList.add('padfocus'); try { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' }); } catch (e) { /* not focusable just now */ } }
}
function padAdjust(el, d, wrap) {
  if (el.type === 'range') { if (d > 0) el.stepUp(); else el.stepDown(); el.dispatchEvent(new Event('input', { bubbles: true })); }
  else if (el.tagName === 'SELECT') { const n = el.options.length; el.selectedIndex = wrap ? (el.selectedIndex + d + n) % n : clamp(el.selectedIndex + d, 0, n - 1); el.dispatchEvent(new Event('change', { bubbles: true })); }
}
// Menus: d-pad or left stick moves the highlight, left and right change a slider or a list, confirm presses it, back closes.
function padMenu(root, down, dt) {
  const ok = pad.family === 'nintendo' ? 1 : 0, back = 1 - ok;
  if (root.id === 'help') {
    const sh = root.querySelector('.sheet'); if (sh) sh.scrollTop -= (pad.mz + pad.ly) * 900 * dt;
    if (down.some((i) => i === 0 || i === 1 || i === 8 || i === 9)) toggleHelp(false);
    return;
  }
  const els = [...root.querySelectorAll('button, input, select')].filter((e) => !e.disabled && !e.hidden && e.offsetParent !== null);
  if (!els.length) return;
  let dir = down.includes(12) ? 'u' : down.includes(13) ? 'd' : down.includes(14) ? 'l' : down.includes(15) ? 'r' : null;
  const sd = Math.abs(pad.mz) > 0.6 ? (pad.mz > 0 ? 'u' : 'd') : Math.abs(pad.mx) > 0.6 ? (pad.mx > 0 ? 'r' : 'l') : null;
  if (!dir && sd) { padRep -= dt; if (sd !== padDir) { padRep = 0.38; dir = sd; } else if (padRep <= 0) { padRep = 0.13; dir = sd; } }
  padDir = sd;
  const first = () => els.find((e) => e.id === 'resume' || e.id === 'again' || e.id === 'continue') || els.find((e) => e.id === 'start') || els[0];
  let cur = els.includes(padFocus) ? padFocus : null;
  if (dir) {
    if (!cur) cur = first();
    else if ((dir === 'l' || dir === 'r') && (cur.type === 'range' || cur.tagName === 'SELECT')) padAdjust(cur, dir === 'r' ? 1 : -1, false);
    else cur = els[(els.indexOf(cur) + (dir === 'd' || dir === 'r' ? 1 : -1) + els.length) % els.length];
    padSetFocus(cur);
  }
  if (down.includes(ok)) { const el = cur || first(); padSetFocus(el); if (el.tagName === 'SELECT') padAdjust(el, 1, true); else if (el.type !== 'range') el.click(); }
  else if (down.includes(back) || down.includes(9)) { if (root.id === 'pause') setPause(false); else if (root.id === 'summit') $('again').click(); else if (down.includes(9)) { const el = first(); if (el) el.click(); } }
}
function padAction(i) {
  if (i === 9) return setPause(true);
  if (i === 8) return toggleHelp();
  if (i === 15) return toggleFly();
  if (i === 14) return cycleWeather();
  if (i === 13) return toggleGPS();
  if (S.mode !== 'play') return;
  if (i === 0) jump();
  else if (i === 1) placeAnchor();
  else if (i === 2) toggleRappel();
  else if (i === 3) toggleTools();
  else if (i === 4) toggleGait();
  else if (i === 5) toggleLamp();
  else if (i === 6) { if (MODE.kind !== 'climb') MODE.action(); else if (S.tree || S.nearTree || S.drive || roverNear()) toggleTree(); else bivouac(); }
  else if (i === 10) { padRunLock = !padRunLock; toast(padRunLock ? 'Running' : 'Walking', 1200); }
  else if (i === 11 || i === 12) toggleView();
}
function padStep(dt) {
  const down = pollPad();
  syncKeyLabels();
  if (!padConnected()) return;
  const root = menuRoot();
  if (root) return padMenu(root, down, dt);
  if (padFocus) padSetFocus(null);
  if (pad.lx || pad.ly) {          // right stick looks; a soft curve so small movements aim finely
    const c = (v) => Math.sign(v) * Math.pow(Math.abs(v), 1.6), k = 2.7 * PREF.sens * dt;
    S.lookT = S.t; S.yaw -= c(pad.lx) * k; S.pitch = clamp(S.pitch + c(pad.ly) * k * 0.72 * (PREF.invert ? -1 : 1), -1.45, 1.3);
  }
  for (const i of down) padAction(i);
}
function padStatus(msg) {
  const names = [...pad.joycons.map((j) => j.name)];
  try { for (const g of (navigator.getGamepads ? navigator.getGamepads() : [])) if (g && g.connected) names.push(g.id.replace(/\s*\(.*\)\s*$/, '')); } catch (e) { /* not allowed here */ }
  const el = $('padNote');
  if (el) el.textContent = msg || (names.length ? `Controller${names.length > 1 ? 's' : ''}: ${names.join(', ')}.`
    : bluetoothOK() ? 'Joy-Con 2: HOLD its small round sync button for about three seconds, until the lights run back and forth (a plain button press only makes it call its console). Then press Connect, pick it from the list and press Pair. Once per Joy-Con. Shift-click Connect lists every Bluetooth device. Any other controller: pair it with the computer, then press a button.'
      : 'Controllers paired with this computer work after a button press. Joy-Con 2 need Chrome or Edge, which can reach them over Bluetooth.');
}
async function padConnect(ev) {
  try {
    let name;
    try { name = await connectJoyCon(!!(ev && ev.shiftKey)); } catch (e) { if (e && e.name === 'TypeError') name = await connectJoyCon(true); else throw e; }
    padStatus(pad.status || undefined);
  } catch (e) {
    if (e && e.name === 'NotFoundError') return padStatus();                 // the chooser was closed
    padStatus(e && e.name === 'SecurityError' ? 'This page is not allowed to use Bluetooth. Open the game from its own folder instead (play.command), in Chrome.' : `Could not connect: ${(e && e.message) || e}`);
  }
}

// ───────────────────────── the moon ─────────────────────────
// Where the moon is against the sun comes from the real orbits: mean motions plus the largest corrections (equation of the centre, evection,
// variation, annual equation), good to a fraction of a degree. A new climb starts on today's real date; from there S.moonT, in days since
// J2000.0, runs on with game time, so the moon rises some 50 minutes later every game day and goes through its phases in 29.5 of them.
// The game's sun stays in mid August, so the moon is placed at its real distance along the ecliptic from that sun.
const ECL = 23.44 * DEG, SUN_LON = Math.atan2(Math.sin(SUN_RA) * Math.cos(ECL) + Math.tan(15 * DEG) * Math.sin(ECL), Math.cos(SUN_RA));
const moon = { dir: new THREE.Vector3(0, -1, 0), elong: 0, lit: 0 };
const moonNow = () => Date.now() / 86400000 - 10957.5;
// How much of the sun is behind Jupiter (0 to 1), seen from Io: Jupiter is flattened, 6.5% shorter pole to pole
const _jx = new THREE.Vector3(), _jy = new THREE.Vector3();
// Europa and Ganymede, on their real orbits in the plane of Jupiter's equator, locked to Io in the Laplace resonance
// (Io − 3 Europa + 2 Ganymede = 180°, so the three never line up on one side). Drawn two and a half times life size, so their phases read.
const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _gd = new THREE.Vector3(), _gr = new THREE.Vector3();
function galileans() {
  const J = U.uPhobos.value, P = U.uDeimos.value, Sn = U.uSun.value, aI = 421700, RJ = 71492;
  _e1.set(-J.x, -J.y, -J.z); _e2.set(P.x, P.y, P.z).cross(_e1).normalize();          // from Jupiter out to Io, and the way Io is going
  const lI = 2 * Math.PI * S.moonT / 1.769138;
  for (const [u, a, per, ph, r] of [[U.uEuropa, 671034, 3.551181, 0, 1560.8], [U.uGanymede, 1070412, 7.154553, Math.PI / 2, 2634.1]]) {
    const d = 2 * Math.PI * S.moonT / per + ph - lI;          // how far ahead of Io it is round Jupiter
    _gr.copy(_e1).multiplyScalar(a * Math.cos(d)).addScaledVector(_e2, a * Math.sin(d));          // from Jupiter
    _gd.copy(_gr).addScaledVector(_e1, -aI);          // from Io
    const km = _gd.length(), al = _gr.dot(Sn), shadow = al < 0 && _gr.lengthSq() - al * al < RJ * RJ;
    _gd.normalize();
    const near = km < aI && _gd.dot(_e1) < 0;          // between Io and Jupiter: drawn over the planet
    u.value.set(_gd.x, _gd.y, _gd.z, (shadow ? -1 : 1) * (2.5 * Math.asin(r / km) + (near ? 10 : 0)));
  }
  // Pelé's plume, 550 km east-south-east: its foot is 80 km below the horizon, its umbrella of sulfur gas and frost rises 330 km and spreads 600 km.
  // Pillan's (as it was in 1997, 140 km high) only just shows its top, further east.
  if (!U.uPlume.value[0].x) {
    for (const [i, x, z, h, w] of [[0, 484156, 285619, 330000, 600000], [1, 838231, 75785, 140000, 200000]]) {
      const dx = x - SIZE / 2, dz = z - SIZE / 2;
      U.uPlume.value[i].set(x, -(dx * dx + dz * dz) / (2 * 1821600), z, h); U.uPlumeR.value.setComponent(i, w);
    }
  }
}
// Io: skip ahead to the afternoon, an hour before the sun reaches Jupiter's edge. It slides behind the planet about 10° up,
// stays hidden for two hours while Jupiter's air glows round the rim, and sets while still behind it.
function waitForEclipse() {
  S.yaw = -Math.PI / 2; S.pitch = 0.08;          // west, to Jupiter
  const w = ((lunarW() / DEG) % 360 + 360) % 360, start = WLD.lon - 18, end = WLD.lon + 2;
  if (w >= start && w <= end) { toast(w < WLD.lon - 10 ? 'The sun is nearly at Jupiter' : 'The sun is behind Jupiter', 2600); return; }
  S.moonT += ((start - w + 360) % 360) / 360 * SYNODIC;
  S.eclipseHint = true;
  toast('Io afternoon. In about an hour the sun slides behind Jupiter: look west', 6000);
}
function jupiterCover() {
  if (!IO) return 0;
  const J = U.uPhobos.value, Sn = U.uSun.value, j = _mv.set(J.x, J.y, J.z);
  if (j.dot(Sn) < 0.5) return 0;
  _jy.set(0, 1, 0).addScaledVector(j, -j.y).normalize(); _jx.crossVectors(j, _jy);
  const qx = Sn.dot(_jx) / J.w, qy = Sn.dot(_jy) / (J.w * 0.935), r = Math.hypot(qx, qy);
  return 1 - sstep(1 - 0.006 / J.w, 1 + 0.006 / J.w, r);
}
function updateMoon(sunU, st, cloud) {
  if (IO) {          // Jupiter-light: the planet's lit crescent or gibbous disc, low in the west, lights the ground faintly when the sun is down or behind it
    const J = U.uPhobos.value, lit = (1 - (J.x * U.uSun.value.x + J.y * U.uSun.value.y + J.z * U.uSun.value.z)) / 2, up = sstep(-J.w, J.w, J.y);
    const dark = Math.max(1 - sstep(-0.05, 0.02, sunU), jupiterCover()), I = 0.10 * lit * up * dark;
    U.uNightGlow.value = dark;
    moon.lit = 0; U.uMoon.value.set(J.x, Math.max(J.y, 0.03), J.z, 0).normalize(); U.uMoon.value.w = 0; U.uMoonCol.value.set(I, I * 0.93, I * 0.80);
    U.uLight.value.copy(dark > 0.5 && up > 0 ? _mv.set(J.x, Math.max(J.y, 0.03), J.z).normalize() : U.uSun.value);
    return;
  }
  if (OFF) { moon.lit = 0; U.uMoon.value.set(0, -1, 0, 0); U.uMoonCol.value.set(0, 0, 0); U.uLight.value.copy(U.uSun.value); return; }          // Phobos and Deimos give no light to speak of
  if (!(S.moonT > 1)) S.moonT = moonNow();                              // a new climb: today's real moon
  const d = S.moonT, sin = Math.sin, cos = Math.cos;
  const Lm = 218.316 + 13.176396 * d, Ls = 280.460 + 0.9856474 * d;
  const Mm = (134.963 + 13.064993 * d) * DEG, Ms = (357.528 + 0.9856003 * d) * DEG, F = (93.272 + 13.229350 * d) * DEG, D = (Lm - Ls) * DEG;
  const lm = Lm + 6.289 * sin(Mm) + 1.274 * sin(2 * D - Mm) + 0.658 * sin(2 * D) - 0.186 * sin(Ms) - 0.114 * sin(2 * F);
  const ls = Ls + 1.915 * sin(Ms) + 0.020 * sin(2 * Ms);
  moon.elong = (((lm - ls) % 360) + 360) % 360;                        // 0 new, 90 first quarter, 180 full, 270 last quarter
  const lam = SUN_LON + moon.elong * DEG, beta = 5.128 * DEG * sin(F + (lm - Lm) * DEG);
  const x = cos(beta) * cos(lam), y = cos(beta) * sin(lam) * cos(ECL) - sin(beta) * sin(ECL), z = cos(beta) * sin(lam) * sin(ECL) + sin(beta) * cos(ECL);
  moon.dir.set(x, z, y).applyMatrix3(U.uStarM.value).normalize();      // the catalogue frame has the pole on y
  moon.lit = (1 - moon.dir.dot(U.uSun.value)) / 2;                     // the lit fraction of the disc
  // moonlight: far stronger at full than the lit fraction alone would give, as in life
  const dark = 1 - sstep(-0.14, -0.07, sunU), amt = Math.pow(moon.lit, 1.6) * sstep(-0.02, 0.20, moon.dir.y) * (1 - 0.9 * st) * (1 - 0.5 * cloud) * dark, I = 0.17 * amt;
  U.uMoon.value.set(moon.dir.x, moon.dir.y, moon.dir.z, amt);
  U.uMoonCol.value.set(I * 0.62, I * 0.76, I);
  U.uLight.value.copy(sunU < -0.07 && moon.dir.y > 0 ? moon.dir : U.uSun.value);
}
function moonName() {
  const e = moon.elong, pc = Math.round(moon.lit * 100);
  const n = e < 6 || e > 354 ? 'new moon' : e < 84 ? 'waxing crescent' : e < 96 ? 'first quarter' : e < 174 ? 'waxing gibbous' : e < 186 ? 'full moon' : e < 264 ? 'waning gibbous' : e < 276 ? 'last quarter' : 'waning crescent';
  return `${n}, ${pc}% lit`;
}

// ───────────────────────── headlamp ─────────────────────────
let lampSpot = null;
function makeLamp() {            // the shaders light the ground themselves; this spot is for the figures (the yeti, caught in the beam)
  lampSpot = new THREE.SpotLight(0xfff0d4, 0, 60, 0.50, 0.7, 1.6);
  scene.add(lampSpot); scene.add(lampSpot.target);
  if (SEA) {          // the suit's own small floodlights, so you can see yourself; and the water swallows everything past a few tens of metres
    suitGlow = new THREE.PointLight(0xdfefff, 0, 7, 1.4); scene.add(suitGlow);
    scene.fog = new THREE.FogExp2(0x010407, 0.05);
  }
}
// Sonar: a ping goes out from the suit at the speed of sound in sea water and paints the ground it reaches with depth contours
let suitGlow = null, pingT = -99, sea = null, wrecks = null, seaLook = 0;
const seen = new Set();
function updateSea(dt) {
  const play = S.mode === 'play', c = play ? S.pos : camera.position;
  sea.update(dt, U.uTime.value, c, !play ? 0 : S.air && S.vy > 0.3 ? 2 : S.moving ? 1 : 0, S.mode === 'play' && !S.lamp);
  if (!play) { if (U.uTime.value > 0.8 && U.uTime.value - pingT > 6.5) sonarPing(true); return; }          // on the title screen the sonar shows the trench
  if ((seaLook -= dt) > 0) return;
  seaLook = 0.4;
  camera.getWorldDirection(_vd);
  const site = wrecks && wrecks.sites.find((q) => !seen.has(q.name) && Math.hypot(q.x - S.pos.x, q.z - S.pos.z) < q.r * 0.7);
  if (site) { seen.add(site.name); toast(site.info, 6500); return; }
  const sp = sea.spotted(camera.position, _vd);
  if (sp && !seen.has(sp.name)) { seen.add(sp.name); toast(`${sp.info} · ${sea.species.filter((q) => seen.has(q.name)).length} of ${sea.species.length} kinds seen`, 5200); }
}
const blip = { x: 0, y: 0, z: 0, t: -99 };
function updateBlip() {          // the echo stays on the visor for a while: a ring on the thing itself, or an arrow at the edge
  const el = $('blip'), on = SEA && S.mode === 'play' && S.t - blip.t < 14; if (!on) { if (el.style.opacity !== '0') { el.style.opacity = 0; $('blipEdge').style.opacity = 0; } return; }
  if (!visorPlace(el, blip.x, blip.y, blip.z, innerWidth, innerHeight, $('blipEdge'))) return;
  el.style.opacity = 0.35 + 0.65 * Math.abs(Math.cos((S.t - blip.t) * 2.4)); el.lastElementChild.textContent = fmtDist(Math.hypot(blip.x - S.pos.x, blip.z - S.pos.z));
}
function sonarPing(quiet) {
  const t = U.uTime.value;
  if (t - pingT < 1.2) return;
  pingT = t; if (S.mode === 'play') S.pings = (S.pings || 0) + 1;
  const o = S.mode === 'play' ? S.pos : camera.position;
  U.uPing.value.set(o.x, o.y + 1.5, o.z, t);
  if (quiet) return;
  sfx.ping(1180, 1.1, 0.13); sfx.ping(1180, 0.7, 0.035, 0.55); sfx.ping(1180, 0.5, 0.012, 1.3);          // the ping, and its echoes off the walls
  if (sea && S.mode === 'play' && S.toldPing) {          // something out there answers
    const near = [...finds.list.filter((f) => !finds.seen.has(f.id)).map((f) => ({ n: 'Something man-made or strange', x: f.x, z: f.z })), ...POI.filter((q) => wrecks && wrecks.sites.some((w) => w.name === q.name) && !seen.has(q.name)).map((q) => ({ n: 'Something big', x: q.x, z: q.z }))].map((q) => ({ ...q, d: Math.hypot(q.x - o.x, q.z - o.z) })).sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 1500 && near.d > 12) { let a = Math.atan2(near.x - o.x, near.z - o.z) - S.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)) / DEG; blip.x = near.x; blip.z = near.z; blip.y = hAt(near.x, near.z) + 1.5; blip.t = S.t; toast(`Echo: ${near.n.toLowerCase()}, ${fmtDist(near.d)} ${Math.abs(a) < 25 ? 'ahead' : Math.abs(a) > 150 ? 'behind you' : a > 0 ? 'to your left' : 'to your right'}. ${seen.size} of ${sea.species.length} kinds of animal seen`, 4200); }
  }
  if (!S.toldPing) { S.toldPing = true; toast('Sonar: contours every 20 m, brighter every 100 m, out to about 3 km', 3600); }
}
function toggleLamp() {
  if (S.mode !== 'play') return;
  S.lamp = !S.lamp; $('bLamp').classList.toggle('active', S.lamp); sfx.clink();
  if (SEA && !S.lamp && !S.toldDark) { S.toldDark = true; return toast('Lamp off. Wait for your eyes: a good deal down here makes its own light.', 4200); }
  toast(S.lamp ? 'Headlamp on' : 'Headlamp off', 1400);
}
function updateLamp() {
  const dark = S.drive && (U.uSun.value.y < 0.03 || !sunVisible(S.pos.x, S.pos.y + 1, S.pos.z)), on = (S.lamp || dark) && S.mode === 'play' && !S.deep, LW = SEA ? 11 : 8;
  U.uLamp.value.w = on ? LW : 0;
  if (lampSpot) lampSpot.intensity = on ? (SEA ? 35 : 260) : 0;
  if (suitGlow) { suitGlow.intensity = S.mode === 'play' ? (S.fp ? 9 : 26) * (S.lamp ? 1 : 0.08) : 0; if (S.fp) suitGlow.position.set(S.pos.x, S.pos.y + 1.4, S.pos.z); else suitGlow.position.set(S.pos.x + (camera.position.x - S.pos.x) * 0.3, S.pos.y + 2.6, S.pos.z + (camera.position.z - S.pos.z) * 0.3); }
  if (!on) return;
  const d = U.uLampDir.value;
  if (S.drive) { const c = Math.cos(-0.10); d.set(Math.sin(rover.yaw) * c, 0, Math.cos(rover.yaw) * c); d.y = -0.13 - (rover.n.x * d.x + rover.n.z * d.z); d.normalize(); U.uLamp.value.set(rover.x + d.x * 1.7, rover.y + 1.0, rover.z + d.z * 1.7, LW * 3); }          // the rover's own headlights: on by themselves in the dark
  else if (S.fp) { camera.getWorldDirection(d); U.uLamp.value.set(camera.position.x, camera.position.y + 0.08, camera.position.z, LW); }
  else {
    const pt = S.moveKind === 'climb' ? 0.25 : -0.20, c = Math.cos(pt);       // on a wall you look up it
    d.set(Math.sin(S.heading) * c, Math.sin(pt), Math.cos(S.heading) * c);
    U.uLamp.value.set(S.pos.x + d.x * 0.25, S.pos.y + 1.72, S.pos.z + d.z * 0.25, LW);
  }
  if (lampSpot) { lampSpot.position.set(U.uLamp.value.x, U.uLamp.value.y, U.uLamp.value.z); lampSpot.target.position.copy(lampSpot.position).addScaledVector(d, 10); lampSpot.target.updateMatrixWorld(); }
}

// ───────────────────────── boulders, huts, summit cross ─────────────────────────
// Boulders are laid out by the game, 40 m cell by cell, so it knows where each one stands: they are solid.
let boulderMesh = null, boulderShade = null, boulderN = 0, boulderKey = '';
const BC = 40, BR = 3, BMAX = 4200, boulderCells = new Map();
function boulderCell(cx, cz) {
  const key = cz * 4096 + cx;
  let c = boulderCells.get(key);
  if (c) return c;
  if (boulderCells.size > 500) boulderCells.clear();
  c = [];
  const rnd = mulberry((Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) + 977);
  for (let i = 0; i < 84; i++) {
    const x = (cx + rnd()) * BC, z = (cz + rnd()) * BC, pick = rnd(), r1 = rnd(), s0 = rnd(), s1 = rnd(), s2 = rnd();
    if (x < 40 || z < 40 || x > SIZE - 40 || z > SIZE - 40) continue;
    const h = hAt(x, z), g = gradAt(x, z), sl = Math.hypot(g.x, g.z);
    if (sl > 0.78 || mapAt(x, z, 1) > 0.12 || waterLevelAt(x, z) > h - 0.3) continue;
    const field = sstep(0.42, 0.60, noiseA(x, z, 310)), alt = sstep(2150, 2650, h + (noiseA(x + 900, z, 620) - 0.5) * 300);      // fields clump; few in the meadows, many on the moraines
    const dens = lerp(0.05, 0.80, Math.max(field * alt, 0.6 * sstep(0.60, 0.72, noiseA(x, z, 55)))) * (1 - 0.8 * mapAt(x, z, 2)) * (1 - sstep(0.50, 0.78, sl));
    if (pick > dens) continue;
    if (huts.some((q) => { const dx = x - q.x, dz = z - q.z; return Math.abs(dx * q.c + dz * q.s) < q.hw + 2.5 && Math.abs(-dx * q.s + dz * q.c) < q.hd + 2.5; })) continue;
    if (POI.some((q) => q.hut && Math.hypot(x - q.x - 8, z - q.z - 8) < 5)) continue;          // keep the arrival spots clear
    const sz = lerp(0.16, 1.45, r1 * r1 * r1 * r1);
    if (sz > 0.3 && ROUTE.path && onTrail(x, z)) continue;          // cleared from the trail
    c.push({ x, z, y: h, sz, s0, s1, s2, r: sz * (0.80 + 0.25 * s1 + 0.25 * ((s1 * 7) % 1)) * 0.95, top: sz * (0.14 + 0.5 + 0.35 * s2) });
  }
  boulderCells.set(key, c);
  return c;
}
function makeBoulders() {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.IcosahedronGeometry(1, isTouch ? 1 : 2).attributes.position);
  const aPos = new THREE.InstancedBufferAttribute(new Float32Array(BMAX * 4), 4), aSeed = new THREE.InstancedBufferAttribute(new Float32Array(BMAX * 3), 3);
  aPos.setUsage(THREE.DynamicDrawUsage); aSeed.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPos', aPos); geo.setAttribute('aSeed', aSeed);
  geo.instanceCount = 0;
  const mat = new THREE.ShaderMaterial({ vertexShader: SH2.BOULDER_VS, fragmentShader: SH2.BOULDER_FS,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uNorm', 'uShadow', 'uCell'), uCenter: grassCenter } });
  boulderMesh = new THREE.Mesh(geo, mat); boulderMesh.frustumCulled = false; scene.add(boulderMesh);
  // the patch of shade and contact shadow under each one: a disc of two rings that takes the shape of the ground
  const sg = new THREE.InstancedBufferGeometry(), sp = [0, 0, 0], si = [], RN = 14;
  for (const r of [0.55, 1]) for (let k = 0; k < RN; k++) sp.push(Math.cos(k / RN * Math.PI * 2) * r, Math.sin(k / RN * Math.PI * 2) * r, 0);
  for (let k = 0; k < RN; k++) { const a = 1 + k, b = 1 + (k + 1) % RN, c = a + RN, d = b + RN; si.push(0, a, b, a, c, b, b, c, d); }
  sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3)); sg.setIndex(si);
  sg.setAttribute('aPos', aPos); sg.setAttribute('aSeed', aSeed); sg.instanceCount = 0;
  boulderShade = new THREE.Mesh(sg, new THREE.ShaderMaterial({ vertexShader: HP + SH2.BSHADOW_VS, fragmentShader: SH2.BSHADOW_FS, side: THREE.DoubleSide,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uShadow', 'uCell', 'uHeight', 'uRes', 'uResOn', 'uLinOut'), uCenter: grassCenter },
    transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  boulderShade.frustumCulled = false; boulderShade.renderOrder = 1; scene.add(boulderShade);
}
// Refill the instance buffers when the walker crosses into another cell.
function updateBoulders() {
  if (!boulderMesh) return;
  U.uLinOut.value = post && gfxTier() !== 'low' ? 1 : 0;
  const cx = Math.floor(grassCenter.value.x / BC), cz = Math.floor(grassCenter.value.z / BC), low = gfxTier() === 'low', key = `${cx},${cz},${low}`;
  if (key === boulderKey) return;
  boulderKey = key;
  const geo = boulderMesh.geometry, P = geo.attributes.aPos, Sd = geo.attributes.aSeed;
  let n = 0;
  for (let j = cz - BR; j <= cz + BR; j++) for (let i = cx - BR; i <= cx + BR; i++) for (const b of boulderCell(i, j)) {
    if (n >= BMAX || (low && b.sz < 0.30)) continue;        // Low keeps the ones you can bump into and drops the pebbles
    P.array[n * 4] = b.x; P.array[n * 4 + 1] = b.y; P.array[n * 4 + 2] = b.z; P.array[n * 4 + 3] = b.sz;
    Sd.array[n * 3] = b.s0; Sd.array[n * 3 + 1] = b.s1; Sd.array[n * 3 + 2] = b.s2; n++;
  }
  P.needsUpdate = true; Sd.needsUpdate = true; geo.instanceCount = boulderN = n; boulderShade.geometry.instanceCount = n;
}
// Stones from knee height up are solid: whoever walks into one is moved back to its edge. Jump high enough and you clear it.
function boulderPush(p, pr, min = 0.42) {
  let hit = false;
  const cx = Math.floor(p.x / BC), cz = Math.floor(p.z / BC), fx = p.x / BC - cx, fz = p.z / BC - cz;
  for (let j = cz - (fz < 0.08 ? 1 : 0); j <= cz + (fz > 0.92 ? 1 : 0); j++) for (let i = cx - (fx < 0.08 ? 1 : 0); i <= cx + (fx > 0.92 ? 1 : 0); i++) for (const b of boulderCell(i, j)) {
    if (b.sz < min) continue;
    const dx = p.x - b.x, dz = p.z - b.z, rr = b.r + pr, d2 = dx * dx + dz * dz;
    if (d2 >= rr * rr || p.y > b.y + b.top - 0.1) continue;
    const d = Math.sqrt(d2) || 1e-3;
    p.x = b.x + (dx / d) * rr; p.z = b.z + (dz / d) * rr; hit = true;
  }
  return hit;
}

const huts = [];
function trailDist(x, z) {          // how far a spot is from the line of the trail
  let m = 1e9, a = { x: POI[0].x + 8, z: POI[0].z + 8 };
  for (const b of [...ROUTE, POI[3]]) { const dx = b.x - a.x, dz = b.z - a.z, t = clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1); m = Math.min(m, Math.hypot(a.x + dx * t - x, a.z + dz * t - z)); a = b; }
  return m;
}
function makeHuts() {
  const pos = [], col = [], glow = [], loc = [], eav = [], M = new THREE.Matrix4(), R = new THREE.Matrix4(), v = new THREE.Vector3();
  let eave = [0, 0];          // the building in hand: the height of its eaves' edge above its floor, and how far they overhang (0, 0: no roof to speak of)
  const C = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
  const tri = (a, b, c, k, g = 0) => { for (const p of [a, b, c]) { v.set(p[0], p[1], p[2]).applyMatrix4(M); pos.push(v.x, v.y, v.z); loc.push(v.x - M.elements[12], v.y - M.elements[13], v.z - M.elements[14]); col.push(k[0], k[1], k[2]); glow.push(g); eav.push(eave[0], eave[1]); } };
  const quad = (a, b, c, d, k, g) => { tri(a, b, c, k, g); tri(a, c, d, k, g); };
  const box = (x0, y0, z0, x1, y1, z1, k, g) => {
    const p = [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]];
    quad(p[0], p[1], p[5], p[4], k, g); quad(p[1], p[2], p[6], p[5], k, g); quad(p[2], p[3], p[7], p[6], k, g); quad(p[3], p[0], p[4], p[7], k, g); quad(p[4], p[5], p[6], p[7], k, g); quad(p[3], p[2], p[1], p[0], k, g);
  };
  const stone = C(0x77726b), glass = C(0x1c2630), wood = C(0x2e2117), white = C(0xe8e6e0), red = C(0xb01818), steel = C(0x8d9196), orange = C(0xe8601c), panel = C(0x16233f);
  const hut = (q, o) => {
    // site: the flattest dry footprint near the waypoint, long side along the contour
    let best = null;
    for (let k = 0; k < 32; k++) for (const dist of [o.far, o.far + 4, o.far + 8, o.far + 12, o.far + 16]) {
      const a = (k / 32) * Math.PI * 2, cx = q.x + Math.cos(a) * dist, cz = q.z + Math.sin(a) * dist;
      if (Math.hypot(cx - q.x - 8, cz - q.z - 8) < o.hw + 6) continue;          // keep the arrival spot clear
      const g = gradAt(cx, cz), yaw = Math.atan2(g.x, -g.z + 1e-6), c = Math.cos(yaw), s = Math.sin(yaw);
      let lo = 1e9, hi = -1e9, wet = 0;
      for (const [lx, lz] of [[0, 0], [-o.hw, -o.hd], [o.hw, -o.hd], [o.hw, o.hd], [-o.hw, o.hd], [0, -o.hd], [0, o.hd]]) {
        const x = cx + lx * c - lz * s, z = cz + lx * s + lz * c, hh = hBase(x, z);
        lo = Math.min(lo, hh); hi = Math.max(hi, hh); if (waterLevelAt(x, z) > hh - 0.4) wet = 1;
      }
      const near = trailDist(cx, cz), keep = Math.hypot(o.hw, o.hd) + 2.5;          // and never across the trail
      const cost = hi - lo + wet * 100 + (near < keep ? 30 + (keep - near) : 0) + (dist - o.far) * 0.08;
      if (!best || cost < best.cost) best = { cost, cx, cz, yaw, lo, hi };
    }
    const { cx, cz, yaw, lo, hi } = best, y0 = Math.min(hi - 0.25, lo + 2.2), hw = o.hw, hd = o.hd, top = o.h2 || o.h1, e = 0.6;      // on steep ground the back of the hut is dug into the slope
    M.makeTranslation(cx, y0, cz).multiply(R.makeRotationY(-yaw));
    eave = o.hab ? [0, 0] : [top - (e * o.rise) / hd, e];
    if (o.hab) {          // Mars: a white habitat module on legs, an airlock, a solar array, a mast
      const legH = lo - y0 - 1.2;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(sx * (hw - 0.6) - 0.16, legH, sz * (hd - 0.5) - 0.16, sx * (hw - 0.6) + 0.16, 0.7, sz * (hd - 0.5) + 0.16, steel);
      box(-hw, 0.7, -hd, hw, o.h1, hd, o.wall1);
      box(-hw - 0.08, o.h1, -hd - 0.08, hw + 0.08, o.h1 + 0.3, hd + 0.08, o.roof, 2);
      box(-hw - 0.03, 1.1, -hd - 0.03, hw + 0.03, 1.45, hd + 0.03, orange);                          // a band of safety orange round it
      const gs = gradAt(cx, cz), up = gs.x * -Math.sin(yaw) + gs.z * Math.cos(yaw), front = up > 0 ? -1 : 1;
      const nW = Math.max(1, Math.floor((hw * 2 - 2) / 3));
      for (const sz of [-1, 1]) for (let i = 0; i < nW; i++) { const x = (i - (nW - 1) / 2) * ((hw * 2 - 2) / nW); if (sz === front && Math.abs(x) < 1.8) continue; box(x - 0.45, 1.9, sz * hd - 0.05, x + 0.45, 2.5, sz * hd + 0.05, glass, 1); }
      box(-1.3, 0.7, front * hd, 1.3, 2.9, front * (hd + 2.2), o.wall1);                             // airlock
      box(-0.55, 0.75, front * (hd + 2.2) - 0.02, 0.55, 2.4, front * (hd + 2.2) + 0.06, steel);        // its hatch
      box(-0.9, Math.min(0, lo - y0), front * (hd + 2.2), 0.9, 0.7, front * (hd + 3.4), steel);       // step
      if (o.solar) for (const k of [0, 1]) {          // two panels on posts, off the far end
        const px = hw + 3 + k * 5.2;
        box(px - 0.08, lo - y0 - 1, -0.08, px + 0.08, 1.5, 0.08, steel);
        const a = [px - 2.4, 1.3, -hd], b = [px + 2.4, 1.3, -hd], c = [px + 2.4, 2.4, hd], d = [px - 2.4, 2.4, hd];
        quad(a, b, c, d, panel, 0); quad(d, c, b, a, panel, 0);
      }
      const mx = -hw + 0.8;
      box(mx - 0.06, o.h1, -0.06, mx + 0.06, o.h1 + (o.solar ? 6 : 3.5), 0.06, steel);                // mast
      box(mx - 0.14, o.h1 + (o.solar ? 6 : 3.5), -0.14, mx + 0.14, o.h1 + (o.solar ? 6 : 3.5) + 0.28, 0.14, orange, 1);      // its beacon
      U.uHutA.value[huts.length].set(cx, cz, Math.cos(yaw), Math.sin(yaw)); U.uHutB.value[huts.length].set(hw, hd, y0, o.h1 + 0.3);
      huts.push({ name: q.name, x: cx, z: cz, c: Math.cos(yaw), s: Math.sin(yaw), hw: hw + 0.3, hd: hd + 0.3, y0, top: y0 + o.h1 + 0.3 });
      return;
    }
    box(-hw - 0.3, lo - y0 - 1.5, -hd - 0.3, hw + 0.3, 0.35, hd + 0.3, stone);                      // plinth, down to the lowest corner
    box(-hw, 0.35, -hd, hw, o.h1, hd, o.wall1);
    if (o.h2) box(-hw, o.h1, -hd, hw, o.h2, hd, o.wall2);
    const wg = o.h2 ? o.wall2 : o.wall1;
    for (const sx of [-1, 1]) tri([sx * hw, top, -hd], [sx * hw, top, hd], [sx * hw, top + o.rise, 0], wg);       // gable ends
    for (const sz of [-1, 1]) {
      const y1 = top - (e * o.rise) / hd;
      quad([-hw - e, y1, sz * (hd + e)], [hw + e, y1, sz * (hd + e)], [hw + e, top + o.rise + 0.02, 0], [-hw - e, top + o.rise + 0.02, 0], o.roof, 2);
      quad([-hw - e, y1 - 0.14, sz * (hd + e)], [hw + e, y1 - 0.14, sz * (hd + e)], [hw + e, y1, sz * (hd + e)], [-hw - e, y1, sz * (hd + e)], wood);       // eaves board
    }
    // windows with shutters on the long sides and the gable ends; the door faces the waypoint
    const gs = gradAt(cx, cz), up = gs.x * -Math.sin(yaw) + gs.z * Math.cos(yaw);
    const front = hi - lo > 2 ? (up > 0 ? -1 : 1) : (q.x - cx) * -Math.sin(yaw) + (q.z - cz) * Math.cos(yaw) > 0 ? 1 : -1;      // door downhill on a slope, else towards the path
    for (let f = 0, yc = 1.75; yc + 0.9 < top; f++, yc += 2.7) {
      const nW = Math.max(1, Math.floor((hw * 2 - 1) / 2.5));
      for (const sz of [-1, 1]) for (let i = 0; i < nW; i++) {
        const x = (i - (nW - 1) / 2) * ((hw * 2 - 1) / nW), z = sz * hd;
        if (f === 0 && sz === front && Math.abs(x) < 1.3) continue;
        box(x - 0.42, yc - 0.55, z - 0.05, x + 0.42, yc + 0.55, z + 0.05, glass, 1);
        for (const sh of [-1, 1]) box(x + sh * 0.44, yc - 0.6, z + sz * 0.02, x + sh * 0.84, yc + 0.6, z + sz * 0.09, o.shutter);
      }
      const nG = hd > 4 ? 2 : 1;
      for (const sx of [-1, 1]) for (let i = 0; i < nG; i++) { const z = (i - (nG - 1) / 2) * hd * 0.9; box(sx * hw - 0.05, yc - 0.55, z - 0.42, sx * hw + 0.05, yc + 0.55, z + 0.42, glass, 1); }
    }
    box(-0.6, 0.35, front * hd - 0.06, 0.6, 2.45, front * hd + 0.10, wood);                           // door
    box(-1.1, 0.0, front * hd, 1.1, 0.35, front * (hd + 1.4), stone);                                  // step
    box(hw * 0.45, top + o.rise * 0.3, -0.4, hw * 0.45 + 0.8, top + o.rise + 0.9, 0.4, stone);         // chimney
    if (o.flag) {
      const fx = hw + 2.2, fz = front * (hd + 1.5);
      box(fx - 0.05, -1.5, fz - 0.05, fx + 0.05, 6.2, fz + 0.05, white);
      box(fx + 0.05, 4.9, fz - 0.02, fx + 1.35, 6.2, fz + 0.02, red);
      box(fx + 0.58, 5.12, fz - 0.035, fx + 0.82, 5.98, fz + 0.035, white); box(fx + 0.27, 5.43, fz - 0.035, fx + 1.13, 5.67, fz + 0.035, white);
    }
    U.uHutA.value[huts.length].set(cx, cz, Math.cos(yaw), Math.sin(yaw)); U.uHutB.value[huts.length].set(hw, hd, y0, top + o.rise * 0.55);
    huts.push({ name: q.name, x: cx, z: cz, c: Math.cos(yaw), s: Math.sin(yaw), hw: hw + 0.3, hd: hd + 0.3, y0, top: y0 + top + o.rise });
  };
  if (OFF) {
    hut(POI[0], { hab: true, solar: true, hw: 7, hd: 3, h1: 3.6, far: 22, wall1: C(0xe9e7e2), roof: C(0xb9bcc0) });
    hut(POI[1], { hab: true, solar: true, hw: 5, hd: 2.6, h1: 3.2, far: 18, wall1: C(0xe9e7e2), roof: C(0xb9bcc0) });
    hut(POI[2], { hab: true, hw: 2.6, hd: 1.8, h1: 2.6, far: 8, wall1: C(0xe2ded6), roof: C(0xb9bcc0) });
  } else {
  hut(POI[0], { hw: 8, hd: 5, h1: 3.2, h2: 6.2, rise: 2.6, far: 22, wall1: C(0xd6d0c2), wall2: C(0x4a3423), roof: C(0x3b3d42), shutter: C(0x8f1d1d), flag: true });
  hut(POI[1], { hw: 10, hd: 5.5, h1: 3.4, h2: 8.8, rise: 2.8, far: 22, wall1: C(0x8a8580), wall2: C(0x6a665f), roof: C(0x2f3338), shutter: C(0xa32020), flag: true });
  hut(POI[2], { hw: 2.8, hd: 2.0, h1: 2.6, rise: 1.3, far: 6, wall1: C(0x6b4a2c), roof: C(0x3a3a3a), shutter: C(0x3a2a1a) });
  }
  eave = [0, 0];
  if (OFF) {          // the rim: a survey beacon in bands of orange and white
    const q = POI[3], x = q.x + 2.5, z = q.z + 1.5;
    M.makeTranslation(x, hAt(x, z) - 0.3, z);
    for (let i = 0; i < 6; i++) box(-0.08, i * 0.6, -0.08, 0.08, i * 0.6 + 0.6, 0.08, i % 2 ? white : orange);
    box(-0.22, 3.6, -0.22, 0.22, 3.95, 0.22, orange, 1);
    for (const a of [0, 2.094, 4.189]) { const ex = Math.sin(a) * 1.4, ez = Math.cos(a) * 1.4; tri([0, 2.2, 0.03], [0, 2.2, -0.03], [ex, -0.3, ez], steel); tri([0.03, 2.2, 0], [-0.03, 2.2, 0], [ex, -0.3, ez], steel); }
  }
  if (MOON) {          // Falcon's descent stage as it was left in 1971, and the flag (the rover parked to the east is the one you can drive)
    const P0 = meta.pois.lm, gold = C(0xc8a038), goldD = C(0x7a5a1c), black = C(0x141414), foil = C(0xd9d2b0), grey = C(0x6c6f73);
    { const x = P0[0], z = P0[1]; M.makeTranslation(x, hAt(x, z), z).multiply(R.makeRotationY(0.4));
      const r = 2.1, n = 8, oct = (a) => [Math.cos(a) * r, Math.sin(a) * r];
      for (let i = 0; i < n; i++) { const [x0, z0] = oct((i + 0.5) / n * 6.2832), [x1, z1] = oct((i + 1.5) / n * 6.2832); quad([x0, 0.95, z0], [x1, 0.95, z1], [x1, 2.55, z1], [x0, 2.55, z0], i % 2 ? gold : black); tri([0, 2.55, 0], [x1, 2.55, z1], [x0, 2.55, z0], grey); tri([0, 0.95, 0], [x0, 0.95, z0], [x1, 0.95, z1], goldD); }
      box(-0.9, 0.35, -0.9, 0.9, 0.95, 0.9, goldD);                                         // the engine bell and skirt
      for (let i = 0; i < 4; i++) { const a = i * 1.5708 + 0.785, cx = Math.cos(a), sz = Math.sin(a), fx = cx * 4.6, fz = sz * 4.6;
        tri([cx * 1.9, 2.2, sz * 1.9 + 0.08], [cx * 1.9, 2.2, sz * 1.9 - 0.08], [fx, 0.4, fz], foil); tri([cx * 1.9 + 0.08, 2.2, sz * 1.9], [cx * 1.9 - 0.08, 2.2, sz * 1.9], [fx, 0.4, fz], foil);       // legs
        tri([cx * 1.6, 1.0, sz * 1.6], [cx * 1.7, 1.1, sz * 1.7 + 0.05], [fx, 0.5, fz], steel);                                                              // struts
        box(fx - 0.45, -0.1, fz - 0.45, fx + 0.45, 0.12, fz + 0.45, foil); }                                                                                 // pads
      box(-0.5, 0.95, 2.05, 0.5, 1.9, 2.25, steel);                                         // the porch and ladder side
      for (let k = 0; k < 6; k++) box(-0.4, 0.2 + k * 0.28, 4.1 - k * 0.32, 0.4, 0.24 + k * 0.28, 4.16 - k * 0.32, steel);
    }
    { const x = P0[0] + 9, z = P0[1] - 6; M.makeTranslation(x, hAt(x, z), z);            // the flag
      box(-0.03, 0, -0.03, 0.03, 2.4, 0.03, steel); box(0.03, 2.33, -0.02, 1.4, 2.37, 0.02, steel);
      const red2 = C(0xb3192a), white2 = C(0xeeeeee), blue = C(0x1d2a6e);
      for (let k = 0; k < 7; k++) box(0.03, 1.55 + k * 0.11, 0, 1.4, 1.55 + (k + 1) * 0.11, 0.01, k % 2 ? white2 : red2);
      box(0.03, 1.88, 0.005, 0.62, 2.32, 0.015, blue); }
  }
  if (!OFF)
  // summit cross, a few steps off the highest point
  { const q = POI[3], x = q.x + 2.5, z = q.z + 1.5, iron = C(0x2a2c30);
    M.makeTranslation(x, hAt(x, z) - 0.3, z);
    box(-0.07, 0, -0.07, 0.07, 3.1, 0.07, iron); box(-0.85, 2.15, -0.06, 0.85, 2.29, 0.06, iron); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aGlow', new THREE.Float32BufferAttribute(glow, 1));
  geo.setAttribute('aEave', new THREE.Float32BufferAttribute(eav, 2));
  geo.setAttribute('aLocal', new THREE.Float32BufferAttribute(loc, 3));         // metres from the building's own corner: exact where world coordinates are not
  const m = new THREE.Mesh(geo, new THREE.ShaderMaterial({ vertexShader: SH2.PROP_VS, fragmentShader: SH2.PROP_FS, side: THREE.DoubleSide,
    uniforms: pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise', 'uShadow', 'uCell') }));
  m.frustumCulled = false; scene.add(m);
}
// Rover tracks: two chevron-printed ribbons 1.8 m apart, from where the rover is parked out round Falcon and south toward the foot of Hadley Delta,
// the way the first drive went. With no wind they will stay for a million years.
function treadMat() {
  const cv = document.createElement('canvas'); cv.width = 16; cv.height = 16; const g = cv.getContext('2d');          // the chevron tread of the wire-mesh wheels
  g.fillStyle = '#888'; g.fillRect(0, 0, 16, 16); g.strokeStyle = '#fff'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(2, 0); g.lineTo(9, 8); g.lineTo(2, 16); g.stroke();
  const tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: tex, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });          // pressed regolith is darker
}
function makeRoverTracks() {
  const L = meta.pois.lm, pos = [], uv = [];
  let x = L[0] + 92, z = L[1] + 10, a = -1.2 + Math.PI;
  const legs = [[60, 0.02], [70, 0.035], [90, 0.0], [400, -0.004], [700, 0.002], [900, -0.003], [1200, 0.001]];
  const path = [];
  for (const [len, turn] of legs) for (let i = 0; i < len; i += 2) {
    a += turn * 2 + 0.012 * Math.sin(path.length * 0.07) * Math.sin(path.length * 0.013);
    if (path.length > 120) { const tr = Math.atan2(meta.pois.rim[0] - x, meta.pois.rim[1] - z), d = Math.atan2(Math.sin(tr - a), Math.cos(tr - a)); a += d * 0.004; }          // then bear for the mountain
    x += Math.sin(a) * 2; z += Math.cos(a) * 2; path.push([x, z]);
  }
  let run = 0;
  for (let i = 1; i < path.length; i++) {
    const [x0, z0] = path[i - 1], [x1, z1] = path[i], dx = x1 - x0, dz = z1 - z0, l = Math.hypot(dx, dz), nx = dz / l, nz = -dx / l;
    for (const off of [-0.9, 0.9]) {
      const q = [[x0 + nx * (off - 0.12), z0 + nz * (off - 0.12)], [x0 + nx * (off + 0.12), z0 + nz * (off + 0.12)], [x1 + nx * (off + 0.12), z1 + nz * (off + 0.12)], [x1 + nx * (off - 0.12), z1 + nz * (off - 0.12)]];
      const y = q.map(([qx, qz]) => hAt(qx, qz) + 0.07), u = [run, run, run + l, run + l];
      for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(q[k][0], y[k], q[k][1]); uv.push(u[k] / 0.25, k === 1 || k === 2 ? 1 : 0); }
    }
    run += l;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, treadMat());
  m.renderOrder = 1; scene.add(m);
}
// ───────────────────────── the rover (the Moon, Mars, Io) ─────────────────────────
let rover = null;
const TREAD = 420, tread = { mesh: null, i: 0, n: 0, x: 0, z: 0, run: 0, last: null };          // the wheel marks it leaves: a ring of the last few hundred metres
const roverSlope = (x, z) => { const g = gradAt(x, z); return Math.atan(Math.hypot(g.x, g.z)) / DEG; };
const roverEnv = { hAt, slopeAt: (x, z) => roverSlope(x, z) - (onTrail(x, z) ? 20 : 0), g: 19 * GRAV, get size() { return SIZE; }, push: (p) => { const a = hutPush(p, 1.5), b = boulderPush(p, 1.0, 0.72); return a || b; } };          // it rides over stones up to its axles
let graded = null;          // the cells the trail runs through: it is graded for the rover, which holds on there where the open slope would stop it
const onTrail = (x, z) => {
  if (!graded) { graded = new Set(); const P = ROUTE.path; for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 4)); for (let k = 0; k <= n; k++) { const u = Math.floor((a.x + (b.x - a.x) * k / n) / 6), v = Math.floor((a.z + (b.z - a.z) * k / n) / 6); for (let p = -2; p <= 2; p++) for (let q = -2; q <= 2; q++) graded.add((v + q) * 8192 + u + p); } } }
  return graded.has(Math.floor(z / 6) * 8192 + Math.floor(x / 6));
};
function parkRover(q, near = 12) {          // level, dry of boulders, and not on top of you or a hut
  let best = null;
  for (let k = 0; k < 48; k++) {
    const a = k / 16 * Math.PI * 2, d = near + (k >> 4) * 4, x = q.x + 8 + Math.sin(a) * d, z = q.z + 8 + Math.cos(a) * d, t = { x, y: hAt(x, z), z };
    let c = roverSlope(x, z) + (k >> 4) * 2; if (hutPush(t, 3.5)) c += 200; if (boulderPush(t, 2.4, 0.4)) c += 60;
    if (ROUTE.some((r) => Math.hypot(r.x - x, r.z - z) < 3)) c += 60;
    if (!best || c < best.c) best = { c, x, z };
  }
  setRover(best.x, best.z, Math.atan2(POI[3].x - best.x, POI[3].z - best.z));
}
function setRover(x, z, yaw) { Object.assign(rover, { x, z, yaw, v: 0, vy: 0, steer: 0, air: false }); rover.y = groundUnder(rover, hAt); poseRover(rover, 1); tread.last = null; }
function makeRoverCar() {
  rover = buildRover(MOON ? 0xb98a34 : 0xe8601c); scene.add(rover.group);
  rover.blob = buildBlob(1); rover.blob.scale.set(2.0, 1, 2.6); rover.blob.material.opacity = 0.75; rover.group.add(rover.blob); rover.blob.position.y = 0.06;
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TREAD * 36), 3).setUsage(THREE.DynamicDrawUsage)); geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(TREAD * 24), 2).setUsage(THREE.DynamicDrawUsage)); geo.setDrawRange(0, 0);
  tread.mesh = new THREE.Mesh(geo, treadMat()); tread.mesh.frustumCulled = false; tread.mesh.renderOrder = 1; scene.add(tread.mesh);
  rover.maxDeg = IO ? 44 : MARS ? 36 : 33; rover.ceil = POI[2].y + 15;          // the last stretch, above the high cache, is for boots
  resetRover();
}
function resetRover() { if (MOON) setRover(meta.pois.lm[0] + 92, meta.pois.lm[1] + 10, -1.2 + Math.PI); else parkRover(POI[0]); }
const roverNear = () => !!rover && Math.hypot(rover.x - S.pos.x, rover.z - S.pos.z) < ROVER.reach && Math.abs(rover.y - S.pos.y) < 2.5;
function leaveRover() {
  const s = Math.sin(rover.yaw), c = Math.cos(rover.yaw); S.drive = false; rover.v = 0; motor(0);
  S.pos.set(rover.x + c * 2.1, 0, rover.z - s * 2.1); S.pos.y = hAt(S.pos.x, S.pos.z); S.camPos.set(0, 0, 0); S.heading = rover.yaw; S.vy = 0; S.moving = false;
}
function toggleRover() {          // C: into the rover you stand beside, or out of it; at a hut, have it brought to you
  if (S.mode !== 'play' || S.fall || S.rap || S.air || S.lunge || S.tumble) return;
  if (S.drive) {
    if (rover.air || Math.abs(rover.v) > 3) return toast('Stop the rover first', 1600);
    leaveRover(); toast('Out of the rover', 1400); saveGame(); return;
  }
  if (!roverNear()) {
    const hut = POI.find((q) => q.hut && Math.hypot(q.x - S.pos.x, q.z - S.pos.z) < 30) || (S.pos.y < rover.ceil && ROUTE.some((q) => Math.hypot(q.x - S.pos.x, q.z - S.pos.z) < 6) ? { x: S.pos.x - 8, z: S.pos.z - 8 } : null);
    if (hut && Math.hypot(rover.x - S.pos.x, rover.z - S.pos.z) > 40) { parkRover(hut, 5); if (roverSlope(rover.x, rover.z) > rover.maxDeg - 6) { resetRover(); return toast('The ground here is too steep for the rover. It waits at the start.', 3200); } return toast('The rover has driven itself to you', 2800); }
    const rd = Math.hypot(rover.x - S.pos.x, rover.z - S.pos.z); if (rd < 60) { let a = Math.atan2(rover.x - S.pos.x, rover.z - S.pos.z) - S.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)) / DEG; return toast(`The rover is ${Math.round(rd)} m away, ${Math.abs(a) < 35 ? 'ahead' : Math.abs(a) > 145 ? 'behind you' : a > 0 ? 'to your left' : 'to your right'}`, 2600); }
    return toast('No rover within reach. Stand beside it, or call it (C) from a trail post or a hut.', 2600);
  }
  S.drive = true; S.stance = false; S.faceHold = 0; S.risk = 0; S.yaw = rover.yaw; S.pitch = -0.12; S.camPos.set(0, 0, 0); motor(0.01);
  toast(isTouch ? 'Stick drives and steers, Run is fast, Jump brakes. Drive button gets out' : 'W and S drive, A and D steer, Shift is fast, Space brakes. C gets out', 4600);
}
let wayI = 0;
function wayAhead(r, look) {          // on the marked trail: how far to turn (radians, + is left) to keep to it, the way the car is facing; null when off it
  const P = ROUTE.path, D = (i) => Math.hypot(P[i].x - r.x, P[i].z - r.z); let b = 1e9, bi = -1;
  for (let i = Math.max(0, wayI - 12); i < Math.min(P.length, wayI + 13); i++) if (D(i) < b) { b = D(i); bi = i; }
  if (b > 30) for (let i = 0; i < P.length; i++) if (D(i) < b) { b = D(i); bi = i; }
  if (bi < 0) return null; wayI = bi; if (b > 13) return null;
  const a = P[Math.max(0, bi - 1)], c = P[Math.min(P.length - 1, bi + 1)], dir = (c.x - a.x) * Math.sin(r.yaw) + (c.z - a.z) * Math.cos(r.yaw) >= 0 ? 1 : -1; let i = bi, run = 0;
  while (P[i + dir] && run < look) { run += Math.hypot(P[i + dir].x - P[i].x, P[i + dir].z - P[i].z); i += dir; }
  if (i === bi) return null;
  const e = Math.atan2(P[i].x - r.x, P[i].z - r.z) - r.yaw; return Math.atan2(Math.sin(e), Math.cos(e));
}
function stepRover(dt) {          // at the wheel. The suit plugs into the rover: you rest, and the cold cannot reach you
  S.cold = false; S.coldAt = 101;
  const r = rover, y0 = r.yaw, ax = (a, b) => (keys.has(a) || keys.has(b) ? 1 : 0);
  let th = clamp(ax('KeyW', 'ArrowUp') - ax('KeyS', 'ArrowDown') + touch.mz + pad.mz, -1, 1), turn = clamp(ax('KeyD', 'ArrowRight') - ax('KeyA', 'ArrowLeft') + touch.mx + pad.mx, -1, 1);
  if (Math.abs(turn) < 0.12 && th > 0.1 && !r.air) {          // hands off the wheel on the trail: it follows the trail, and slows for the bends
    const e = wayAhead(r, 9 + Math.abs(r.v) * 0.75);
    if (e !== null && Math.abs(e) < 1.9) { turn = clamp(-e * 2.6, -1, 1); if (Math.abs(e) > 0.22 && r.v > 6) th *= clamp(1.15 - Math.abs(e) * 1.4, 0.3, 1); if (!S.toldWay) { S.toldWay = true; toast('On the trail the rover steers itself while you hold forward', 3000); } }
  }
  const flat = MODE.kind === 'hunted' && !MODE.drive(dt, Math.abs(r.v) > 0.5 || Math.abs(th) > 0.1); if (flat) th = 0;          // Hunted: the rover runs on what charge it has
  driveRover(r, { throttle: th, turn, brake: flat || keys.has('Space') || !!pad.btn[0] || S.t < (S.brakeT || 0), fast: keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.run || padRun() }, roverEnv, dt);
  S.yaw += Math.atan2(Math.sin(r.yaw - y0), Math.cos(r.yaw - y0));          // the view turns with the car; the mouse looks round from there
  S.pos.set(r.x, r.y, r.z); S.heading = r.yaw; S.slopeDeg = roverSlope(r.x, r.z); S.moveKind = 'drive'; S.moving = Math.abs(r.v) > 0.3; S.sprinting = false; S.surf = ''; S.grade = ''; S.stance = false; S.risk = 0; S.faceIn = 0;
  S.stamina = Math.min(stMax(), S.stamina + 14 * dt); S.health = Math.min(CFG.healthMax, S.health + 0.5 * dt);
  if (r.air) { if (!S.hopT) { S.hopT = S.t; S.hopX = r.x; S.hopZ = r.z; } }
  else if (S.hopT) { const T = S.t - S.hopT, d = Math.hypot(r.x - S.hopX, r.z - S.hopZ); S.hopT = 0; if (T > 1.1 && d > 6) { const best = +(store.get(`mh-hop-${WID}`) || 0); if (d > best) store.set(`mh-hop-${WID}`, d.toFixed(1)); toast(`${T.toFixed(1)} s in the air, ${Math.round(d)} m${d > best ? (best ? '. Your longest jump here' : '') : `. Your best is ${Math.round(best)} m`}`, 2600); } }
  if (!r.air && Math.abs(r.v) > 3 || r.landed > 2) kickDust(r, r.landed > 2 ? 14 : 2);
  if (r.landed) { if (r.landed > 3) sfx.step('land', clamp(r.landed / 4, 0.8, 2)); r.landed = 0; }
  if (r.stop === 'steep' && S.t - S.warnSteep > 6) { S.warnSteep = S.t; toast(isTouch ? 'Too steep for the rover here. It holds best on the trail: back off, or get out (Drive).' : 'Too steep for the rover here. It holds best on the trail: back off (S), or get out (C).', 3000); }
  if (r.stop === 'high' && S.t - S.warnSteep > 6) { S.warnSteep = S.t; toast(isTouch ? 'End of the radio link: the rover goes no higher. Get out (Drive): the last stretch is on foot.' : 'End of the radio link: the rover goes no higher. Get out (C): the last stretch is on foot.', 3600); }
  motor(0.012 + 0.03 * Math.min(1, Math.abs(r.v) / 18), 55 + Math.abs(r.v) * 9);
  treadMark();
}
function treadMark() {
  const r = rover, d = Math.hypot(r.x - tread.x, r.z - tread.z); if (tread.last && d < 0.9) return;
  const s = Math.sin(r.yaw), c = Math.cos(r.yaw), row = [];
  for (const off of [-ROVER.track - 0.13, -ROVER.track + 0.13, ROVER.track - 0.13, ROVER.track + 0.13]) { const x = r.x + c * off, z = r.z - s * off; row.push([x, hAt(x, z) + 0.07, z]); }
  const L = tread.last; tread.last = r.air || d > 6 ? null : row; tread.x = r.x; tread.z = r.z;
  if (!L || r.air || d > 6) { if (!r.air) tread.last = row; return; }
  const P = tread.mesh.geometry.attributes.position, V = tread.mesh.geometry.attributes.uv, a = tread.run / 0.25, b = (tread.run + d) / 0.25; let o = tread.i * 12; tread.run += d;
  for (const k of [0, 2]) for (const [q, u, v] of [[L[k], a, 0], [L[k + 1], a, 1], [row[k + 1], b, 1], [L[k], a, 0], [row[k + 1], b, 1], [row[k], b, 0]]) { P.setXYZ(o, q[0], q[1], q[2]); V.setXY(o, u, v); o++; }
  P.needsUpdate = V.needsUpdate = true; tread.i = (tread.i + 1) % TREAD; tread.n = Math.min(TREAD, tread.n + 1); tread.mesh.geometry.setDrawRange(0, tread.n * 12);
}
const DUST = 260, dust = { mesh: null, p: [], i: 0 };          // grains thrown up by the wheels: they fly in clean arcs, as nothing slows them here
function kickDust(r, n) {
  const s = Math.sin(r.yaw), c = Math.cos(r.yaw);
  for (let k = 0; k < n; k++) {
    const side = Math.random() < 0.5 ? -1 : 1, b = side * ROVER.track + (Math.random() - 0.5) * 0.3, a = -ROVER.base / 2 * (Math.random() < 0.7 ? 1 : -1) - 0.3, x = r.x + s * a + c * b, z = r.z + c * a - s * b, v = Math.min(9, Math.abs(r.v) * 0.45 + 1);
    dust.p[dust.i] = { x, y: hAt(x, z) + 0.15, z, vx: -s * v * (0.3 + Math.random() * 0.7) + s * r.v * 0.35 + (Math.random() - 0.5) * 1.4, vy: 0.6 + Math.random() * v * 0.42, vz: -c * v * (0.3 + Math.random() * 0.7) + c * r.v * 0.35 + (Math.random() - 0.5) * 1.4, on: true }; dust.i = (dust.i + 1) % DUST;
  }
}
function updateDust(dt) {
  if (!dust.mesh) {
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(DUST * 3).fill(-1e5), 3).setUsage(THREE.DynamicDrawUsage));
    const cv = document.createElement('canvas'); cv.width = cv.height = 32; const g = cv.getContext('2d'), gr = g.createRadialGradient(16, 16, 1, 16, 16, 15); gr.addColorStop(0, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
    dust.mesh = new THREE.Points(geo, new THREE.PointsMaterial({ color: MOON ? 0x9a9691 : IO ? 0xc9b25a : 0xb8683a, size: 0.42, map: new THREE.CanvasTexture(cv), transparent: true, opacity: 0.55, depthWrite: false })); dust.mesh.frustumCulled = false; scene.add(dust.mesh);
  }
  const A = dust.mesh.geometry.attributes.position; let any = false;
  for (let i = 0; i < dust.p.length; i++) { const q = dust.p[i]; if (!q || !q.on) continue; any = true; q.vy -= 9.81 * GRAV * dt; if (MARS) { const k = Math.exp(-1.2 * dt); q.vx *= k; q.vz *= k; } q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; if (q.y < hAt(q.x, q.z)) { q.on = false; A.setXYZ(i, 0, -1e5, 0); } else A.setXYZ(i, q.x, q.y, q.z); }
  if (any || dust.was) A.needsUpdate = true; dust.was = any;
  const l = Math.min(1, 0.12 + 0.9 * Math.max(0, U.uSun.value.y * 2)); dust.mesh.material.opacity = 0.55 * l;
}
let hum = null;
function motor(vol, freq = 55) {          // the wheel motors, felt through the seat: there is little or no air to carry them
  const ctx = wind.ctx; if (!ctx || !wind.master) return;
  try {
    if (!hum) { if (!vol) return; const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain(); o.type = 'sawtooth'; f.type = 'lowpass'; f.frequency.value = 260; g.gain.value = 0; o.connect(f); f.connect(g); g.connect(wind.master); o.start(); hum = { o, g }; }
    hum.g.gain.setTargetAtTime(vol, ctx.currentTime, 0.12); hum.o.frequency.setTargetAtTime(freq, ctx.currentTime, 0.1);
  } catch (e) { /* audio is optional */ }
}
function roverPush(p) {          // on foot you walk round it
  if (!rover || S.drive || Math.abs(p.y - rover.y) > 1.6) return false;
  const dx = p.x - rover.x, dz = p.z - rover.z, s = Math.sin(rover.yaw), c = Math.cos(rover.yaw), a = dx * s + dz * c, b = dx * c - dz * s, ox = 1.7 - Math.abs(b), oz = 2.0 - Math.abs(a);
  if (ox <= 0 || oz <= 0) return false;
  let na = a, nb = b; if (ox < oz) nb = (b < 0 ? -1 : 1) * 1.7; else na = (a < 0 ? -1 : 1) * 2.0;
  p.x = rover.x + s * na + c * nb; p.z = rover.z + c * na - s * nb; return true;
}
// Walls are solid: anything standing inside a hut's footprint is moved to the nearest wall.
function hutPush(p, r) {
  let hit = false;
  for (const h of huts) {
    const dx = p.x - h.x, dz = p.z - h.z;
    if (Math.abs(dx) + Math.abs(dz) > 40 || p.y > h.top + 1) continue;
    const lx = dx * h.c + dz * h.s, lz = -dx * h.s + dz * h.c, ox = h.hw + r - Math.abs(lx), oz = h.hd + r - Math.abs(lz);
    if (ox <= 0 || oz <= 0) continue;
    let nx = lx, nz = lz;
    if (ox < oz) nx = (lx < 0 ? -1 : 1) * (h.hw + r); else nz = (lz < 0 ? -1 : 1) * (h.hd + r);
    p.x = h.x + nx * h.c - nz * h.s; p.z = h.z + nx * h.s + nz * h.c; hit = true;
  }
  return hit;
}

// ───────────────────────── climber, anchors, markers ─────────────────────────
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();
let sunLight, hemi;
const climber = { group: null, armL: null, armR: null, legL: null, legR: null, phase: 0 };
let fpRig = null;
// From the eye along the line through a point in view space: how far to the ground, if it is within arm's reach (0 if not).
function handReach(x, y, z) {
  _v2.set(x, y, z).normalize().applyQuaternion(camera.quaternion);
  const c = camera.position, under = (t) => c.y + _v2.y * t < hAt(c.x + _v2.x * t, c.z + _v2.z * t);
  if (under(0.2)) return 0.2;
  for (let t = 0.28; t <= 0.97; t += 0.08) if (under(t)) { let a = t - 0.08, b = t; for (let n = 0; n < 4; n++) { const m = (a + b) / 2; if (under(m)) b = m; else a = m; } return Math.max(0.2, b - 0.03); }
  return 0;
}

// ───────────────────────── handholds ─────────────────────────
// On rock each hand looks for something real to hold within reach: the lip of a ledge (a steep riser with a flatter tread above it) or a
// crack between blocks. A hand keeps its hold, fixed in the rock, while the climber moves past it, and looks for the next one when its
// stroke comes round or the hold slides out of reach. Good holds in both hands (S.grip, 0..1) spare the arms: see the stamina rules.
const HOLD = [0, 1].map(() => ({ on: false, p: new THREE.Vector3(), n: new THREE.Vector3(), t: new THREE.Vector3(), type: 'face', q: 0, age: 0, cyc: -1, wait: 0,
  v: { x: 0, y: 0, z: 0, nx: 0, ny: 1, nz: 0, tx: 1, ty: 0, tz: 0, type: 'face', q: 0, age: 0 } }));
const _holdOut = [null, null], _hEye = new THREE.Vector3(), _hq = new THREE.Quaternion(), _hv = new THREE.Vector3();
const _hs = { x: 0, y: 0 };
function holdScreen(x, y, z, side) {                    // where a point of rock shows in the first-person view: x towards this hand's side, y up, ±1 at the edges
  _hv.set(x - camera.position.x, y - camera.position.y, z - camera.position.z).applyQuaternion(_hq);
  const d = -_hv.z * Math.tan(camera.fov * DEG / 2);
  if (d < 0.02) { _hs.x = 9; _hs.y = -9; return _hs; }
  _hs.x = side * _hv.x / (d * camera.aspect); _hs.y = _hv.y / d; return _hs;
}
function pickHold(i, eye, down, ux, uz, gl, qw) {      // (ux, uz): the way the climber faces the rock; gl: how steeply it rises that way
  const H = HOLD[i], side = i === 0 ? 1 : -1, p = S.pos;
  const rx = -uz * side, rz = ux * side, db = 0.04, joints = relAmt(p.x, p.z) > 0.05;      // (rx, rz): out to this hand's side, for someone facing the slope
  const ideal = eye.y + (down ? -0.30 : 0.20), fp = S.fp, top = fp ? 0.60 : 0.46, wy = down ? -0.50 : S.moving ? 0.45 : 0.05;      // in first person a new hold is taken high in the view (low when climbing down), so it stays in sight as the body moves past it
  let best = -1e9, bx = 0, by = 0, bz = 0, bq = 0, edge = true;
  for (let a = fp ? 0.08 : 0.14, da = fp ? 0.075 : 0.065; a <= (fp ? 0.54 : 0.41); a += da) {
    const ox = p.x + rx * a, oz = p.z + rz * a;
    let hp = hAt(ox + ux * 0.10, oz + uz * 0.10), hc = hAt(ox + ux * 0.14, oz + uz * 0.14), jc = joints ? _rel.joint : 0, run = 0;
    for (let b = 0.18; b <= 2.0 && hc < eye.y + top; b += db) {
      const hn = hAt(ox + ux * b, oz + uz * b), jn = joints ? _rel.joint : 0;
      const s1 = (hc - hp) / db, s2 = (hn - hc) / db;                 // how steeply the rock rises just below this point, and just above
      run = s1 > 2.2 ? run + (hc - hp) : 0;                           // the height of the riser under it
      const cx = ox + ux * (b - db), cz = oz + uz * (b - db), dy = hc - eye.y;
      if (dy > -0.50 && dy < top - 0.04) {
        const qe = sstep(0.05, 0.26, run) * sstep(0.8, 2.6, s1 - s2) * (s2 < 1.3 ? 1 : 0.4), qc = 0.75 * sstep(0.55, 0.95, jc), q = Math.max(qe, qc);
        let sc = qw * q;
        if (fp) { const w = holdScreen(cx, hc, cz, side); sc -= 0.45 * Math.abs(w.y - wy) + 0.3 * Math.abs(w.x - 0.42) + (S.moving ? 2.5 : 5) * (Math.max(0, wy - 0.5 - w.y, w.y - wy - 0.25) + Math.max(0, 0.14 - w.x, w.x - 0.78)); }
        else sc -= 1.1 * Math.abs(hc - ideal) + 0.5 * Math.abs(a - 0.24);
        if (sc > best) { best = sc; bx = cx; by = hc; bz = cz; bq = q; edge = qe >= qc; }
      }
      hp = hc; hc = hn; jc = jn;
    }
  }
  if (best < -1e8) { H.on = false; H.wait = 0.15; return; }
  H.on = true; H.q = bq; H.type = bq < 0.2 ? 'face' : edge ? 'edge' : 'crack'; H.p.set(bx, by, bz);
  const e = 0.05, sx = bx + (H.type === 'edge' ? ux * 0.05 : 0), sz = bz + (H.type === 'edge' ? uz * 0.05 : 0);      // an edge is held from on top: the lie of the tread behind the lip
  H.n.set(-(hAt(sx + e, sz) - hAt(sx - e, sz)) / (2 * e), 1, -(hAt(sx, sz + e) - hAt(sx, sz - e)) / (2 * e)).normalize();
  if (H.type === 'edge') H.t.set(rx * side, 0, rz * side); else H.t.set(ux, gl, uz);                                 // along the lip, or up the rock
  H.t.addScaledVector(H.n, -H.t.dot(H.n)).normalize();
}
function updateHolds(dt) {
  const k = S.moveKind, rock = (k === 'climb' || k === 'scramble') && S.mode === 'play' && !S.fall && !S.rap && !S.air && !S.tree && !S.deep;
  if (!rock) { HOLD[0].on = HOLD[1].on = false; S.grip = (S.grip || 0) * Math.max(0, 1 - dt * 4); return null; }
  const eye = S.fp ? _hEye.copy(camera.position) : _hEye.set(S.pos.x, S.pos.y + 1.6, S.pos.z), u = climber.phase / 6.2832, down = S.faceIn > 0.4;
  // the hands go to the rock in front of the climber: uphill, turned towards where the eyes look when that is still into the slope
  const g = gradAt(S.pos.x, S.pos.z), g0 = Math.hypot(g.x, g.z) || 1; let ux = g.x / g0, uz = g.z / g0;
  if (S.fp) { camera.getWorldDirection(_hv); const fl = Math.hypot(_hv.x, _hv.z); if (fl > 0.2 && (_hv.x * ux + _hv.z * uz) / fl > 0) { ux = ux * 0.35 + _hv.x / fl; uz = uz * 0.35 + _hv.z / fl; const l = Math.hypot(ux, uz); ux /= l; uz /= l; } }
  const gl = Math.max(0.3, g.x * ux + g.z * uz);
  const fr = Math.tan(29 * DEG) / Math.tan(camera.fov * DEG / 2);       // the arm rig has its own 58° camera: keep the hold where it shows on screen
  _hq.copy(camera.quaternion).invert();
  let grip = 0;
  for (let i = 0; i < 2; i++) {
    const H = HOLD[i], cyc = Math.floor(u + (i ? 0.5 : 0) - 0.12);      // this hand starts a new reach each time its stroke passes 0.12
    let pick = cyc !== H.cyc && (H.cyc = cyc, true) && !(S.fp && H.on);      // (in first person a hand keeps its hold until that has slid out of view)
    if (H.on && !pick) { const dy = H.p.y - eye.y, lat = ((H.p.x - S.pos.x) * -uz + (H.p.z - S.pos.z) * ux) * (i ? -1 : 1); pick = dy < -0.68 || dy > (S.fp ? 0.66 : 0.50) || lat < 0.03 || lat > 0.62;      // slid out of reach
      if (!pick && S.fp && H.age > 0.14) { const w = holdScreen(H.p.x, H.p.y, H.p.z, i ? -1 : 1), O = HOLD[1 - i], free = H.age > 0.25 && !(O.on && O.age < 0.2);      // or out of sight: the hands take turns
        pick = w.y < -1.15 || w.y > 1.2 || w.x < -0.1 || w.x > 1.1 || free && (down ? w.y > 0.55 : w.y < -0.66); } }
    if (!H.on && !pick) { H.wait -= dt; pick = H.wait <= 0; }
    H.still = S.moving ? 0 : (H.still || 0) + dt;
    const settle = !pick && !H.settled && H.still > 0.22 + 0.12 * i && (H.q < 0.5 || S.fp && H.on && holdScreen(H.p.x, H.p.y, H.p.z, i ? -1 : 1).y > 0.3);      // (or with a hand left high: at rest the hands come down in front of the chest)      // stopped on a poor hold: feel about for a better one, once
    if (S.moving) H.settled = false; else if (settle) H.settled = true;
    if (pick || settle) {
      const was = H.on, ox = H.p.x, oy = H.p.y, oz = H.p.z;
      pickHold(i, eye, down, ux, uz, gl, settle ? (H.q < 0.5 ? 3.2 : 2.0) : 1.4);
      if (was && H.on && Math.abs(H.p.x - ox) + Math.abs(H.p.y - oy) + Math.abs(H.p.z - oz) < 0.07) H.age += dt; else H.age = 0;      // the same hold again: the hand stays on it
    } else H.age += dt;
    if (H.on && H.age > 0.1) grip += H.q * 0.9;
    if (H.on && S.fp) {
      const o = H.v; _hv.copy(H.p).sub(camera.position).applyQuaternion(_hq); _hv.x *= fr; _hv.y *= fr;
      const hl = _hv.length(); if (hl > 0.70) _hv.multiplyScalar(0.70 / hl); else if (hl < 0.42) _hv.multiplyScalar(0.42 / Math.max(hl, 0.01));      // the view stands upright over the feet, so the rock can be past arm's length: the hand goes on the line of sight to its hold
      { const d = -_hv.z * Math.tan(29 * DEG), dx = d * camera.aspect, sd = i ? -1 : 1;      // and never quite leaves the view
        if (d > 0.02) { _hv.y = Math.min(0.75 * d, Math.max(-0.72 * d, _hv.y)); _hv.x = sd * Math.min(0.85 * dx, Math.max(0.04 * dx, sd * _hv.x)); } }
      { const sx = i ? -0.19 : 0.19, sy = -0.24, sz = 0.03, L = _hv.length(), ds = (_hv.x * sx + _hv.y * sy + _hv.z * sz) / L;      // an arm is only so long: the hand comes back along
        const t = Math.max(0.40, ds + Math.sqrt(Math.max(0, ds * ds - (sx * sx + sy * sy + sz * sz) + 0.58 * 0.58)));                     // the line of sight until its shoulder can reach it with the elbow still bent (0.58 m)
        if (L > t) _hv.multiplyScalar(t / L); }
      o.x = _hv.x; o.y = _hv.y; o.z = _hv.z;
      _hv.copy(H.n).applyQuaternion(_hq); o.nx = _hv.x; o.ny = _hv.y; o.nz = _hv.z; _hv.copy(H.t).applyQuaternion(_hq); o.tx = _hv.x; o.ty = _hv.y; o.tz = _hv.z;
      o.type = H.type; o.q = H.q; o.age = H.age; _holdOut[i] = o;
    } else _holdOut[i] = null;
  }
  S.grip = (S.grip || 0) + (Math.min(1, grip) - (S.grip || 0)) * Math.min(1, dt * 3);
  if (S.grip > 0.5 && k === 'climb' && !S.toldHolds) { S.toldHolds = true; toast('Good handholds: edges and cracks within reach spare your arms.', 3600); }
  return _holdOut;
}
const _q1 = new THREE.Quaternion(), _v3 = new THREE.Vector3();
function makeClimber() {
  Object.assign(climber, buildClimber(OFF)); scene.add(climber.group);
  fpRig = buildHands(OFF);
  if (MARS) fpRig.hemi.color.set(0xe2b48a); else if (MOON) fpRig.hemi.color.set(0x8a8784); else if (IO) fpRig.hemi.color.set(0x9a8c5c); else if (SEA) fpRig.hemi.color.set(0x1c2a30);
  sunLight = new THREE.DirectionalLight(0xffffff, 1); scene.add(sunLight); scene.add(sunLight.target);
  hemi = SEA ? new THREE.HemisphereLight(0x0a1820, 0x0a0c0c, 1) : IO ? new THREE.HemisphereLight(0x100f0c, 0x8f7f4a, 1) : MOON ? new THREE.HemisphereLight(0x101012, 0x8a8580, 1) : MARS ? new THREE.HemisphereLight(0xe2b48a, 0x5a3a28, 1) : new THREE.HemisphereLight(0x9fc4ff, 0x4a4238, 1); scene.add(hemi);
}

const anchors = [];
let rope, anchorMesh, flagMesh;
// The rope: a ribbon RN points long, at least a pixel and a half wide however far off, pulled taut from the anchor to your harness.
// Taut, it lies over every bulge of the ground between (the upper convex hull of the slope) and hangs straight across hollows.
const RN = 72, _rs = new Float32Array(RN), _rh = new Float32Array(RN), _hull = new Int16Array(RN);
function makeRope() {
  const g = new THREE.BufferGeometry(), pos = new Float32Array(RN * 6), oth = new Float32Array(RN * 6), side = new Float32Array(RN * 2), u = new Float32Array(RN * 2), idx = [];
  for (let i = 0; i < RN; i++) { side[2 * i] = -1; side[2 * i + 1] = 1; if (i < RN - 1) { const a = 2 * i; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aOther', new THREE.BufferAttribute(oth, 3));
  g.setAttribute('aSide', new THREE.BufferAttribute(side, 1)); g.setAttribute('aU', new THREE.BufferAttribute(u, 1)); g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: SH.ROPE_VS, fragmentShader: SH.ROPE_FS, side: THREE.DoubleSide,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime'), uRes: { value: new THREE.Vector2(1, 1) } },
  }));
  m.frustumCulled = false; m.visible = false; return m;
}
function updateRope(a, p) {
  const ax = a.x, ay = a.y + 0.3, az = a.z, bx = p.x, by = p.y + 1.0, bz = p.z, L = Math.hypot(bx - ax, bz - az);
  for (let i = 0; i < RN; i++) {
    const t = i / (RN - 1); _rs[i] = t * L;
    _rh[i] = i === 0 ? ay : i === RN - 1 ? by : hAt(ax + (bx - ax) * t, az + (bz - az) * t) + 0.06;
  }
  let n = 0;          // upper hull, left to right (Andrew's monotone chain)
  for (let i = 0; i < RN; i++) {
    while (n >= 2) { const o = _hull[n - 2], q = _hull[n - 1]; if ((_rs[q] - _rs[o]) * (_rh[i] - _rh[o]) - (_rh[q] - _rh[o]) * (_rs[i] - _rs[o]) >= 0) n--; else break; }
    _hull[n++] = i;
  }
  const g = rope.geometry, P = g.attributes.position.array, O = g.attributes.aOther.array, Ua = g.attributes.aU.array;
  let k = 0, along = 0, px = ax, py = ay, pz = az;
  for (let i = 0; i < RN; i++) {
    while (k < n - 2 && _hull[k + 1] < i) k++;
    const i0 = _hull[k], i1 = _hull[Math.min(k + 1, n - 1)], f = i1 === i0 ? 0 : (i - i0) / (i1 - i0);
    const t = i / (RN - 1), x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = _rh[i0] + (_rh[i1] - _rh[i0]) * f;
    along += Math.hypot(x - px, y - py, z - pz); px = x; py = y; pz = z;
    for (let s = 0; s < 2; s++) { const j = (2 * i + s) * 3; P[j] = x; P[j + 1] = y; P[j + 2] = z; Ua[2 * i + s] = along; }
  }
  for (let i = 0; i < RN; i++) {          // each point's neighbour, for which way the ribbon runs on screen
    const o = i < RN - 1 ? i + 1 : i - 1, sg = i < RN - 1 ? 0 : 1;
    for (let s = 0; s < 2; s++) { const j = (2 * i + s) * 3, jo = (2 * o) * 3; O[j] = sg ? 2 * P[j] - P[jo] : P[jo]; O[j + 1] = sg ? 2 * P[j + 1] - P[jo + 1] : P[jo + 1]; O[j + 2] = sg ? 2 * P[j + 2] - P[jo + 2] : P[jo + 2]; }
  }
  g.attributes.position.needsUpdate = true; g.attributes.aOther.needsUpdate = true; g.attributes.aU.needsUpdate = true;
  renderer.getDrawingBufferSize(rope.material.uniforms.uRes.value);
}
function makeProps(route) {
  anchorMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.22), new THREE.MeshLambertMaterial({ color: 0xff7a1a, emissive: 0x331400 }), CFG.anchors + 4);
  anchorMesh.count = 0; anchorMesh.frustumCulled = false; scene.add(anchorMesh);
  rope = makeRope(); scene.add(rope);
  // route poles in the Swiss alpine-route colours
  const pole = new THREE.CylinderGeometry(0.07, 0.07, 2.4, 6); pole.translate(0, 1.2, 0);
  flagMesh = new THREE.InstancedMesh(pole, new THREE.MeshLambertMaterial({ color: 0xffffff }), route.length);
  const m4 = new THREE.Matrix4(), c = new THREE.Color();
  route.forEach((p, i) => { m4.makeTranslation(p.x, p.y - 0.2, p.z); flagMesh.setMatrixAt(i, m4); flagMesh.setColorAt(i, c.set(i % 2 ? (OFF ? 0xff6a14 : 0x1f6fd0) : 0xffffff)); });
  flagMesh.frustumCulled = false; scene.add(flagMesh);
}

// Every trail post says where it leads. On top, an arrow that points at the next post up the route, whatever the slope; under it a plate: the
// side you read climbing names the next hut (or the top) and how far it is, the side you read coming down names the last one.
function makeSigns(route) {
  const n = route.length, along = [0]; for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y, route[i].z - route[i - 1].z));
  const stops = POI.slice(0, 4).map((q) => { let k = 0, b = 1e9; route.forEach((p, i) => { const d = Math.hypot(p.x - q.x, p.z - q.z); if (d < b) { b = d; k = i; } }); return { name: q.name, at: along[k] + (k === 0 ? -b : k === n - 1 ? b : 0) }; });
  const far = (m) => (m < 950 ? `${Math.max(1, Math.round(m / STEP)) * STEP} m` : m < 3000 || !OFF ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`);
  const CW = 512, CH2 = 96, STEP = OFF ? 100 : 50, labels = new Map(), up = OFF ? '#ff6a14' : '#1f6fd0';
  const cellOf = (text, climb) => { const k = (climb ? '^' : 'v') + text; if (!labels.has(k)) labels.set(k, labels.size); return labels.get(k); };
  const plates = route.map((p, i) => {
    const hi = stops.find((q) => q.at > along[i] + 12) || stops[stops.length - 1], lo = [...stops].reverse().find((q) => q.at < along[i] - 12) || stops[0];
    return [cellOf(`${hi.name}|${far(Math.abs(hi.at - along[i]))}`, true), cellOf(`${lo.name}|${far(Math.abs(along[i] - lo.at))}`, false)];
  });
  const cols = labels.size > 90 ? 8 : 4, rows = Math.ceil(labels.size / cols), cv = document.createElement('canvas'); cv.width = CW * cols; cv.height = CH2 * rows;
  const g = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const paint = () => {
    for (const [key, c] of labels) {
      const x = (c % cols) * CW, y = Math.floor(c / cols) * CH2, climb = key[0] === '^', [name, d] = key.slice(1).split('|'), ink = climb ? (OFF ? '#1a0d04' : '#ffffff') : '#15181b';
      g.fillStyle = climb ? up : '#f1efe9'; g.fillRect(x, y, CW, CH2); g.strokeStyle = ink; g.lineWidth = 5; g.strokeRect(x + 6, y + 6, CW - 12, CH2 - 12);
      g.fillStyle = ink; g.textBaseline = 'middle';
      const ax = x + 38, ay = y + CH2 / 2, s = climb ? -1 : 1; g.beginPath(); g.moveTo(ax, ay + s * 24); g.lineTo(ax - 18, ay - s * 2); g.lineTo(ax - 6, ay - s * 2); g.lineTo(ax - 6, ay - s * 24); g.lineTo(ax + 6, ay - s * 24); g.lineTo(ax + 6, ay - s * 2); g.lineTo(ax + 18, ay - s * 2); g.closePath(); g.fill();          // up the route, or down it
      g.font = '700 46px "Barlow Condensed", "Arial Narrow", Arial, sans-serif'; g.textAlign = 'right'; g.fillText(d, x + CW - 24, ay + 3); const w = g.measureText(d).width;
      g.textAlign = 'left'; g.fillText(name, x + 70, ay + 3, CW - 70 - 24 - w - 20);
    }
    tex.needsUpdate = true;
  };
  paint(); if (document.fonts) document.fonts.load('700 46px "Barlow Condensed"').then(paint).catch(() => {});          // again in the right letters once they have come
  const pos = [], uv = [], nor = [], W2 = 0.62, H2 = 0.1165, y0 = 1.62;
  const arrow = new THREE.InstancedMesh((() => {          // a shaft and a head along +z
    const s = new THREE.CylinderGeometry(0.035, 0.035, 0.46, 8).toNonIndexed(), h = new THREE.ConeGeometry(0.105, 0.28, 12).toNonIndexed(); s.translate(0, 0.02, 0); h.translate(0, 0.38, 0);
    const a = new THREE.BufferGeometry(); for (const k of ['position', 'normal']) { const A = s.attributes[k].array, B = h.attributes[k].array, C = new Float32Array(A.length + B.length); C.set(A); C.set(B, A.length); a.setAttribute(k, new THREE.BufferAttribute(C, 3)); }
    a.rotateX(Math.PI / 2); return a; })(), new THREE.MeshLambertMaterial({ color: OFF ? 0xff6a14 : 0xf5c400, emissive: OFF ? 0x3a1400 : 0x2a2000 }), n);
  const o = new THREE.Object3D(), end = POI[3];
  route.forEach((p, i) => {
    const q = route[i + 1] || { x: end.x, y: end.y, z: end.z }, b = route[i - 1] || p, base = p.y - 0.2;
    o.position.set(p.x, base + 2.43, p.z); o.lookAt(q.x, q.y + 2.3, q.z); o.updateMatrix(); arrow.setMatrixAt(i, o.matrix);
    let fx = q.x - b.x, fz = q.z - b.z; const l = Math.hypot(fx, fz) || 1; fx /= l; fz /= l;          // the way the route runs here
    for (const [side, c] of [[-1, plates[i][0]], [1, plates[i][1]]]) {          // side -1: the face towards whoever is coming up
      const nx = fx * side, nz = fz * side, rx = nz, rz = -nx, cx = p.x + nx * 0.085, cz = p.z + nz * 0.085, u0 = (c % cols) / cols, u1 = u0 + 1 / cols, v1 = 1 - Math.floor(c / cols) / rows, v0 = v1 - 1 / rows;          // r: to the reader's right
      const P = [[-1, -1, u0, v0], [1, -1, u1, v0], [1, 1, u1, v1], [-1, 1, u0, v1]];
      for (const k of [0, 1, 2, 0, 2, 3]) { const [a, h, u, v] = P[k]; pos.push(cx + rx * a * W2, base + y0 + h * H2, cz + rz * a * W2); uv.push(u, v); nor.push(nx * 0.6, 0.8, nz * 0.6); }
    }
  });
  arrow.frustumCulled = false; scene.add(arrow);
  // positions are kept from the first post, so that the plates do not shake far from the corner of the map
  const O = route[0]; for (let i = 0; i < pos.length; i += 3) { pos[i] -= O.x; pos[i + 1] -= O.y; pos[i + 2] -= O.z; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.10 })); m.position.set(O.x, O.y, O.z); m.frustumCulled = false; scene.add(m);          // a little of their own light: reflective paint
  signs = { arrow, plates: m, labels, tex };
}
let signs = null;

// The marked trail. On the Matterhorn: from Schwarzsee by the footpath to the Hörnli hut, then the Hörnligrat. Elsewhere: from base to the top.
function toTheBrink(P) {          // the top of the escarpment is a gentle roll: put the finish where the ground really falls away
  let best = null;
  for (let r = 0; r <= 900; r += 60) for (let k = 0; k < (r ? 20 : 1); k++) {
    const a = k / 20 * 6.2832, x = P.rim[0] + Math.sin(a) * r, z = P.rim[1] + Math.cos(a) * r; if (x < 400 || z < 400 || x > SIZE - 400 || z > SIZE - 400) continue;
    const h = hBase(x, z), g = gradAt(x, z); if (Math.hypot(g.x, g.z) > 0.36 || h < P.rim[2] - 260) continue;
    let drop = 0; for (let b = 0; b < 6.28; b += 0.3927) { const f = (d) => h - hBase(x + Math.sin(b) * d, z + Math.cos(b) * d), d1 = f(70), d2 = f(220), d3 = f(480); drop = Math.max(drop, d1 * 1.6 + d2 + d3 * 0.7); }
    const c = drop - r * 0.12 + (h - P.rim[2]) * 0.2; if (!best || c > best.c) best = { c, x, z, h };
  }
  if (best) P.rim = [best.x, best.z, hAt(best.x, best.z)];
}
function buildRoute() {
  if (MARS) toTheBrink(meta.pois);
  const P = meta.pois, slope = (x, z) => { const g = gradAt(x, z); return Math.atan(Math.hypot(g.x, g.z)) / DEG; }, env = { h: hBase, slope, wet: (x, z) => waterLevelAt(x, z) > hBase(x, z) + 0.05, trail: () => 0, size: SIZE };
  if (OFF) {
    const step = Math.max(8, SIZE / 2048), hold = (IO ? 44 : MARS ? 36 : 33) - 6;          // the trail is graded for the rover as far as the ground allows
    if (!SEA) env.off = (x, z) => Math.max(0, slope(x, z) - hold) * 1.1;
    const t = findTrail(P.base, P.rim, env, step, SEA ? 1500 : 2200);
    return finishRoute(setPosts(t, env, 90, 24, 9), 0, t);
  }
  const on = new Uint8Array((SIZE / 4 + 1) ** 2), TW = SIZE / 4 + 1;          // the mapped footpaths, on a 4 m grid
  for (const w of TRAILS) for (let i = 2; i < w.p.length; i += 2) { const l = Math.hypot(w.p[i] - w.p[i - 2], w.p[i + 1] - w.p[i - 1]), n = Math.ceil(l / 2); for (let k = 0; k <= n; k++) { const x = Math.round((w.p[i - 2] + (w.p[i] - w.p[i - 2]) * k / n) / 4), z = Math.round((w.p[i - 1] + (w.p[i + 1] - w.p[i - 1]) * k / n) / 4); if (x >= 0 && z >= 0 && x < TW && z < TW) on[z * TW + x] = 1; } }
  env.trail = (x, z) => on[clamp(Math.round(z / 4), 0, TW - 1) * TW + clamp(Math.round(x / 4), 0, TW - 1)];
  const path0 = env.trail; env.trail = (x, z) => (slope(x, z) < 34 ? path0(x, z) : 0);
  env.off = (x, z) => { const q = slope(x, z); return q > 34 ? (q - 34) * 1.6 : 0; };          // a hiking path: round the slabs, not over them
  const pathA = findTrail([P.schwarzsee[0] + 8, P.schwarzsee[1] + 8], P.hornli, env, 4, 900), walk = setPosts(pathA, env, 60, 14, 6); env.trail = path0;
  // the ridge: held to its crest by a price on standing below the ground 40 m to either side
  const a = P.hornli, b = P.summit, l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l, nz = (b[0] - a[0]) / l;
  env.off = (x, z) => { const y = hBase(x, z); return clamp(Math.max(hBase(x + nx * 40, z + nz * 40), hBase(x - nx * 40, z - nz * 40)) - y, 0, 60) * 0.06 + Math.max(0, slope(x, z) - 60) * 1.2; };
  const pathB = findTrail(a, b, env, 4, 180), ridge = setPosts(pathB, env, 45, 11, 5);
  return finishRoute([...walk.slice(1), ...ridge.slice(1)], walk.length - 1, [...pathA, ...pathB.slice(1)]);
}
function finishRoute(R, ridgeAt, path) { R = R.slice(0, -1).map((p) => ({ x: p.x, z: p.z, y: hAt(p.x, p.z) })); R.ridgeAt = ridgeAt; R.path = path; return R; }

// ── the ground of the trail: a trodden line, fixed ropes where it is steepest, and the things to find beside it ──
const fixed = [], finds = { list: [], seen: new Set(), group: null };
function makeTrail(route) {
  const P = route.path, slope = (x, z) => { const g = gradAt(x, z); return Math.atan(Math.hypot(g.x, g.z)) / DEG; };
  // trodden ground: a soft-edged ribbon laid on the surface
  const pos = [], uv = [], w = OFF ? 0.55 : 0.75; let run = 0, prev = null;
  const step = (x, z, tx, tz) => {
    const s = slope(x, z), a = s < 38 && !(waterLevelAt(x, z) > hBase(x, z)) && !huts.some((q) => Math.hypot(q.x - x, q.z - z) < q.hw), L = [x - tz * w, z + tx * w], Rr = [x + tz * w, z - tx * w], q = a ? [[L[0], hAt(...L) + 0.06, L[1]], [Rr[0], hAt(...Rr) + 0.06, Rr[1]], run] : null;
    if (q && prev) for (const [v, u, k] of [[prev[0], 0, prev[2]], [prev[1], 1, prev[2]], [q[1], 1, run], [prev[0], 0, prev[2]], [q[1], 1, run], [q[0], 0, run]]) { pos.push(...v); uv.push(u, k / 6); }
    prev = q;
  };
  if (!SEA) for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, n = Math.max(1, Math.round(l / 2)), tx = (b.x - a.x) / l, tz = (b.z - a.z) / l; for (let k = 0; k < n; k++) { step(a.x + (b.x - a.x) * k / n, a.z + (b.z - a.z) * k / n, tx, tz); run += l / n; } }
  if (pos.length) {
    const cv = document.createElement('canvas'); cv.width = 32; cv.height = 64; const g = cv.getContext('2d'), im = g.createImageData(32, 64), rnd = mulberry(77);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 32; x++) { const e = Math.sin(Math.PI * (x + 0.5) / 32), v = Math.pow(e, 0.8) * (0.55 + 0.45 * rnd()) * (0.8 + 0.2 * Math.sin(y / 64 * 6.283 + x * 0.4)), o = (y * 32 + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255 * v; im.data[o + 3] = 255; }
    g.putImageData(im, 0, 0); const tex = new THREE.CanvasTexture(cv); tex.wrapT = THREE.RepeatWrapping;
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: MOON ? 0x1a1a1b : IO ? 0x3a2c10 : MARS ? 0x3a1a0c : 0x3b2a18, alphaMap: tex, transparent: true, opacity: OFF ? 0.34 : 0.55, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    m.frustumCulled = false; m.renderOrder = 1; scene.add(m); wayMesh = m; m.userData.c = m.material.color.clone();
  }
  // fixed ropes: from post to post where the rock between them is steepest
  const all = [...route, { x: POI[3].x, z: POI[3].z }], sticks = [];
  if (!SEA) for (let i = 1; i < all.length; i++) {
    const a = all[i - 1], b = all[i], l = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(l / 1.5); let steep = 0;
    for (let k = 1; k < n; k++) if (slope(a.x + (b.x - a.x) * k / n, a.z + (b.z - a.z) * k / n) > (!OFF && i > route.ridgeAt && hAt(a.x, a.z) > 4030 ? 41 : 54)) steep++;
    if (steep * 1.5 < 5) continue;
    fixed.push({ ax: a.x, az: a.z, dx: b.x - a.x, dz: b.z - a.z, l2: l * l });
    let p0 = null; for (let k = 0; k <= n; k++) { const x = a.x + (b.x - a.x) * k / n, z = a.z + (b.z - a.z) * k / n, g = gradAt(x, z), nl = Math.hypot(g.x, g.z, 1), ex = -(b.z - a.z) / l * 0.75, ez = (b.x - a.x) / l * 0.75, p = new THREE.Vector3(x + ex - g.x / nl * 0.10, hAt(x + ex, z + ez) + 0.10 / nl + 0.05, z + ez - g.z / nl * 0.10); if (p0) sticks.push([p0, p]); p0 = p; }
  }
  if (sticks.length) {
    const geo = new THREE.CylinderGeometry(0.013, 0.013, 1, 6), im = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: OFF ? 0xffa060 : 0xd8c79a, emissive: 0x1c160a }), sticks.length), o = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3();
    sticks.forEach(([a, b], i) => { v.copy(b).sub(a); o.position.copy(a).add(b).multiplyScalar(0.5); o.scale.set(1, v.length() * 1.03, 1); o.quaternion.setFromUnitVectors(up, v.normalize()); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
    im.frustumCulled = false; scene.add(im);
  }
  // the finds, spread evenly along the way, a few steps off it
  const F = FINDS[WID] || [], cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z));
  F.forEach(([kind, name, text], i) => {
    const want = cum[cum.length - 1] * (i + 0.45) / F.length; let k = 1; while (k < P.length - 2 && cum[k] < want) k++;
    let best = null;
    for (let j = Math.max(2, k - 14); j < Math.min(P.length - 2, k + 14); j++) for (const side of kind === 'crater' || kind === 'boulder' || kind === 'vent' ? [-7, 7] : [-4.2, 4.2, -5, 5]) {
      const a = P[j - 1], b = P[j + 1], l = Math.hypot(b.x - a.x, b.z - a.z) || 1, x = P[j].x - (b.z - a.z) / l * side, z = P[j].z + (b.x - a.x) / l * side, sl = slope(x, z), t = { x, y: hAt(x, z), z };
      let c = sl + Math.abs(j - k) * 0.4; if (waterLevelAt(x, z) > t.y - 0.2) c += 300; if (hutPush(t, 4)) c += 200; if (boulderPush(t, 1.8)) c += 25; if (route.some((q) => Math.hypot(q.x - x, q.z - z) < 3)) c += 40; if (OFF && !SEA && sl > 30) c += 10;
      if (!best || c < best.c) best = { c, x, z, yaw: Math.atan2(P[j].x - x, P[j].z - z) };
    }
    if (!best) return;
    const g = buildFind(THREE, kind, SEA), gr = gradAt(best.x, best.z), y = hAt(best.x, best.z); g.position.set(best.x, y, best.z);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(-gr.x * 0.7, 1, -gr.z * 0.7).normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), best.yaw));
    scene.add(g); finds.list.push({ id: i, kind, name, text, x: best.x, y, z: best.z, g, r: kind === 'crater' || kind === 'boulder' || kind === 'vent' ? 7 : 5.5 });
  });
}
let wayMesh = null;
function markFind(f, on) { f.g.userData.tip.color.set(on ? 0x5a6a68 : 0x35e0c0); }
function updateFinds() {
  const p = S.pos;
  if (showFind.at && Math.hypot(showFind.at.x - p.x, showFind.at.z - p.z) > 90) { showFind.at = null; $('find').classList.remove('on'); }
  for (const f of finds.list) {
    const d = Math.hypot(f.x - p.x, f.z - p.z); f.g.visible = d < 900;
    if (d < 300) { const u = f.g.userData; u.lamp.scale.setScalar((finds.seen.has(f.id) ? 0.7 : 1 + 0.35 * Math.sin(S.t * 3.5)) * (1 + d / 60)); }          // it grows with distance, so the light can be seen from the trail
    if (S.mode !== 'play' || S.fall || finds.seen.has(f.id) || d > f.r + (S.drive ? 5 : 0) || Math.abs(f.y - p.y) > 6) continue;
    finds.seen.add(f.id); markFind(f, true); sfx.ping(880, 0.5, 0.05); sfx.ping(1320, 0.7, 0.04, 0.12);
    let gain = ''; showFind.at = { x: p.x, z: p.z };
    if (f.kind === 'cache') { S.health = CFG.healthMax; S.stamina = stMax(); const n = Math.min(CFG.anchors, S.anchorsLeft + 6) - S.anchorsLeft; S.anchorsLeft += n; S.respawn.copy(p); S.safe.copy(p); gain = `Health and stamina full${n ? `, ${n} anchors more` : ''}. A rescue now brings you back here.`; }
    showFind(f.name, f.text, gain || `${finds.seen.size} of ${finds.list.length} found on this trail`); saveGame(); break;
  }
}
function showFind(title, text, foot) { const el = $('find'); $('findT').textContent = title; $('findP').textContent = text; $('findF').textContent = foot; el.classList.add('on'); clearTimeout(showFind.t); showFind.t = setTimeout(() => el.classList.remove('on'), 5000 + text.length * 45); }
const onFixed = () => { const p = S.pos; for (const f of fixed) { const t = clamp(((p.x - f.ax) * f.dx + (p.z - f.az) * f.dz) / f.l2, 0, 1); if (Math.hypot(f.ax + f.dx * t - p.x, f.az + f.dz * t - p.z) < 2.6) return true; } return false; };

// ───────────────────────── game state ─────────────────────────
const isTouch = matchMedia('(pointer: coarse)').matches;
// A phone, or a tablet that does not say it has the memory: the light build (coarser ground, fewer blades, no 2 m normals, Low graphics).
// A touch device that reports 8 GB and a tablet's screen gets the full one, at Medium. (iPads do not report memory, so they stay light.)
const LITE = isTouch && !((navigator.deviceMemory || 0) >= 8 && Math.min(screen.width, screen.height) >= 600);
const S = {
  mode: 'title',            // title | play | fly
  pos: new THREE.Vector3(), heading: 0, moveKind: 'walk', slopeDeg: 0, moving: false,
  stamina: CFG.staminaMax, health: CFG.healthMax, anchorsLeft: CFG.anchors,
  real: false, fatigue: 0, fatY: 0, stPrev: CFG.staminaMax, spentOut: false, fatWarn: 100,      // real-fatigue mode: effort takes capacity off the top of the bar until you sleep
  started: false, paused: false, playMs: 0, moonT: 0, safe: new THREE.Vector3(), atHut: true, anchorsBack: 0, saveT: 0, saveOk: true, day: null, dayPrev: new THREE.Vector3(),
  wxQ: [], gust: 0, gustT: 4, gustLeft: 0, gustDur: 1, gustAmp: 0, gustDir: 0, verglas: 0, verg: false, iceT: 0, buzz: 0, boltT: 12, warnGust: -99, warnVerg: -99, warnPick: -99,
  breath: 0, breathPh: 0, stride: 0, wasAir: false,
  fall: null, respawn: new THREE.Vector3(), summited: false, startClock: 0,
  expo: 1,          // the eye's adaptation: 1 is the exposure as tuned
  drive: false, toldPost: false, toldRover: false, warnSteep: -99,
  jumped: false,          // used 1-5 on this climb: it does not go in the logbook
  hurt: 0, rescues: 0,          // stamina off the top since the last night in a hut; times rescued this climb
  toldAnchor: false, warnSleep: -999,
  lunge: null, lipT: -99, lipDx: 0, lipDz: 1, warnLip: -99, stepX: 1e9, stepZ: 1e9, toldStep: false,          // high steps: the jump for a lip in flight; when a step last stopped you; where the last high step was paid for
  air: false, vy: 0, fp: true, bob: 0, sprinting: false,
  yaw: 0, pitch: -0.18, dist: 9, camPos: new THREE.Vector3(), flyPos: new THREE.Vector3(),
  hour: 7.1, hud: true, t: 0, orbit: 0,
  sunk: false, deep: false, under: false, rap: null,
  tools: false, lamp: false, warnLamp: false, upright: false, tumble: null, risk: 0, slips: 0, warnSlip: -99, slipT: 0, surf: '', grade: '', stance: false, falls: 0, anchorsUsed: 0, done: false, nights: 0, nightSeen: false, summitMs: 0,
  warnYetiTree: -99, tree: null, nearTree: null, treeT: 0, warnTree: -99, near: 0.3, downT: 0, warnDown: -99, faceIn: 0, faceHold: 0, faceYaw: 0, faceSign: 1, warnVI: -99, warnLoose: -99, warnIce: -99, warnNight: false,
  wx: 'clear', wxTimer: 150, snowAdd: 0, w: AIRLESS || SEA ? { cloud: 0, dim: 0, fog: Math.log(1e-9), ff: 1 / 11000, snow: 0, wind: 0 } : OFF ? { cloud: 0.06, dim: 0, fog: Math.log(4.5e-5), ff: 1 / 11000, snow: 0, wind: 0.2 } : { cloud: 0.12, dim: 0, fog: Math.log(1.1e-4), ff: 1 / 2500, snow: 0, wind: 0.2 },
};
// Weather states. fog is ln(density at sea level), ff its falloff per metre: 'sea' is a cloud layer you can climb out of.
const WX = {
  clear:    { name: 'Clear',     cloud: 0.12, dim: 0,    fog: Math.log(1.1e-4), ff: 1 / 2500, snow: 0, wind: 0.2,  msg: 'The sky is clearing' },
  fair:     { name: 'Fair',      cloud: 0.5,  dim: 0.06, fog: Math.log(1.4e-4), ff: 1 / 2500, snow: 0, wind: 0.35, msg: 'Fair-weather clouds are drifting in' },
  overcast: { name: 'Overcast',  cloud: 1,    dim: 0.55, fog: Math.log(4.5e-4), ff: 1 / 4000, snow: 0, wind: 0.5,  msg: 'The sky is closing in' },
  sea:      { name: 'Cloud sea', cloud: 0.2,  dim: 0.04, fog: Math.log(109),    ff: 1 / 250,  snow: 0, wind: 0.1,  msg: 'Fog is filling the valleys' },
  storm:    { name: 'Snowstorm', cloud: 1,    dim: 0.93, fog: Math.log(0.03),   ff: 1 / 9000, snow: 1, wind: 1,    msg: 'A snowstorm is moving in' },
};
if (MARS) Object.assign(WX, {          // dust instead of snow; water-ice fog lying on the plains at dawn
  clear:    { name: 'Clear',      cloud: 0.06, dim: 0,    fog: Math.log(4.5e-5), ff: 1 / 11000, snow: 0,    wind: 0.2,  msg: 'The dust is settling' },
  fair:     { name: 'Hazy',       cloud: 0.30, dim: 0.07, fog: Math.log(8.5e-5), ff: 1 / 11000, snow: 0,    wind: 0.35, msg: 'Dust haze is thickening' },
  overcast: { name: 'Dusty',      cloud: 0.12, dim: 0.35, fog: Math.log(2.4e-4), ff: 1 / 11000, snow: 0.25, wind: 0.55, msg: 'A dusty wind is rising' },
  sea:      { name: 'Plains fog', cloud: 0.10, dim: 0.03, fog: Math.log(1.2e-4), ff: 1 / 250,   snow: 0,    wind: 0.1,  msg: 'Water-ice fog is lying on the plains' },
  storm:    { name: 'Dust storm', cloud: 0.25, dim: 0.85, fog: Math.log(0.014),  ff: 1 / 11000, snow: 1,    wind: 1,    msg: 'A dust storm is rolling in' },
});
if (SEA) {          // no weather down here, but the tide moves even the deepest water, and a slope can let go
  const c = (name, wind, msg) => ({ name, cloud: 0, dim: 0, fog: Math.log(1e-9), ff: 1 / 11000, snow: 0, wind, msg });
  WX.clear = c('Still water', 0, 'The water has gone still'); WX.fair = c('Slack current', 0.2, 'A slow current is feeling its way along the slope'); WX.overcast = c('Current', 0.75, 'A current is picking up along the wall');
  WX.sea = c('Slack current', 0.2, 'The current is easing'); WX.storm = c('Strong current', 1, 'A strong current is coming down the wall. Stand still to brace');
}
else if (AIRLESS) for (const k in WX) WX[k] = { name: 'Vacuum', cloud: 0, dim: 0, fog: Math.log(1e-9), ff: 1 / 11000, snow: 0, wind: 0, msg: `There is no weather on ${WLD.body}` };          // no air: no weather, no haze
const WX_ORDER = ['clear', 'fair', 'overcast', 'sea', 'storm'];
const WX_NEXT = { clear: ['fair', 'fair', 'sea'], fair: ['clear', 'clear', 'overcast'], overcast: ['fair', 'storm', 'storm'], sea: ['clear', 'fair'], storm: ['overcast', 'fair'] };
function setWeather(k, manual, dur) { S.wx = k; S.wxTimer = dur || (manual ? 400 : 100 + Math.random() * 160); if (manual) S.wxQ.length = 0; wxFill(); if (AIRLESS) { if (manual) toast(WX[k].msg); } else if (!(MARS && k === 'sea' && S.pos.y > 300)) toast(WX[k].msg); }
const cycleWeather = () => SEA ? sonarPing() : MODE.no('weather') ? null : setWeather(WX_ORDER[(WX_ORDER.indexOf(S.wx) + 1) % WX_ORDER.length], true);
const keys = new Set();
const touch = { run: false, mx: 0, mz: 0, moveId: null, lookId: null, ox: 0, oy: 0, lx: 0, ly: 0 };
let POI = [], TP = [];

function teleport(p, face) {
  S.pos.set(p[0], hAt(p[0], p[1]), p[1]); S.respawn.copy(S.pos); S.safe.copy(S.pos); S.dayPrev.copy(S.pos); S.fall = null; S.tumble = null; S.stamina = stMax(); S.health = CFG.healthMax;
  if (face) S.yaw = Math.atan2(face[0] - p[0], face[1] - p[1]);
  S.heading = S.yaw; S.camPos.set(0, 0, 0); S.rap = null; S.tree = null; S.lunge = null; if (S.drive) { S.drive = false; rover.v = 0; motor(0); }
}
function toast(msg, ms = 2600) { if ($('summit').classList.contains('on')) return; toast.at = S.t; const el = $('toast'); if (pad.last) msg = padHint(msg); el.textContent = msg; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), ms); }

function syncAnchors() {
  const m4 = new THREE.Matrix4(); anchors.forEach((p, i) => { m4.makeTranslation(p.x, p.y + 0.25, p.z); anchorMesh.setMatrixAt(i, m4); });
  anchorMesh.count = anchors.length; anchorMesh.instanceMatrix.needsUpdate = true;
}
// a trail post within reach (the posts are fixed in the rock, on every world), not already holding the rope
function postNear() {
  if (!ROUTE) return null;
  let best = null, bd = 2.2;
  for (const q of ROUTE) { const d = Math.hypot(q.x - S.pos.x, q.z - S.pos.z); if (d < bd && Math.abs(q.y - S.pos.y) < 2.5 && !anchors.some((a) => a.post && Math.hypot(a.x - q.x, a.z - q.z) < 0.3)) { bd = d; best = q; } }
  return best;
}
function placeAnchor(auto) {
  if (S.mode !== 'play' || S.fall || S.deep || S.tree || S.air || S.lunge || S.drive) return;
  if (auto !== true && !S.rap) {             // standing at one of your own: take it with you instead
    let bi = -1, bd = 2.5; anchors.forEach((q, i) => { const d = Math.hypot(q.x - S.pos.x, q.z - S.pos.z) + Math.abs(q.y - (q.post ? 0.9 : 0) - S.pos.y) * 0.5; if (d < bd) { bd = d; bi = i; } });
    if (bi >= 0) {
      const steep = S.slopeDeg >= 40 && !S.stance, only = !anchors.some((q, i) => i !== bi && q.distanceTo(S.pos) < CFG.ropeLen);
      if (S.t - (anchors[bi].t || 0) < 2.5) return toast('You are on this anchor', 1400);
      if (steep && only && !(S.t - (S.untieT || -9) < 4)) { S.untieT = S.t; return toast(isTouch ? 'This is all that holds you. Tap Anchor again to take it out.' : 'This is all that holds you. Press E again to take it out.', 3000); }
      const wasPost = anchors[bi].post; anchors.splice(bi, 1);
      if (!wasPost) { S.anchorsLeft = Math.min(CFG.anchors, S.anchorsLeft + 1); S.anchorsBack++; if (S.day) S.day.back++; }
      S.respawn.copy(lastAnchor() || S.safe); syncAnchors(); sfx.clink();
      toast(wasPost ? 'Rope untied from the post' : `Anchor recovered. ${S.anchorsLeft} in hand`); saveGame(); return;
    }
  }
  const post = postNear();
  if (post) {          // the trail posts are bolted in: tie the rope to one and keep your anchors
    const a = new THREE.Vector3(post.x, post.y + 0.9, post.z); a.t = S.t; a.post = true; anchors.push(a); if (anchors.length > CFG.anchors + 4) anchors.shift();
    S.respawn.set(post.x, hAt(post.x, post.z), post.z); syncAnchors(); sfx.clink();
    toast('Rope tied to the trail post. No anchor used'); if (!S.rap) saveGame(); return;
  }
  if (S.anchorsLeft <= 0) return toast(isTouch ? 'No anchors left. Take one back out (Anchor, beside it) or restock at a hut.' : 'No anchors left. Take one back out (E beside it) or restock at a hut.', 3600);
  S.anchorsUsed++; if (S.day) S.day.placed++;
  const a = S.pos.clone(); a.t = S.t; anchors.push(a); if (anchors.length > CFG.anchors + 4) anchors.shift();
  S.anchorsLeft--; S.respawn.copy(a); syncAnchors(); sfx.clink();
  toast(`Anchor placed. ${S.anchorsLeft} left`); if (!S.rap) saveGame();
}
function toggleRappel() {
  if (S.mode !== 'play' || S.fall || S.deep || S.air || S.tree || S.drive) return;
  if (S.rap) { S.rap = null; return toast('Off the rope', 1600); }
  const p = S.pos, g = gradAt(p.x, p.z), gl = Math.hypot(g.x, g.z);
  let dx = 0, dz = 0, ok = Math.atan(gl) / DEG >= 30;
  if (ok) { dx = -g.x / gl; dz = -g.z / gl; }
  else {                         // standing on top of something: find the edge
    let best = 5;
    for (let a = 0; a < 6.28; a += 0.3927) { const d = p.y - hAt(p.x + Math.sin(a) * 12, p.z + Math.cos(a) * 12); if (d > best) { best = d; dx = Math.sin(a); dz = Math.cos(a); ok = true; } }
  }
  if (!ok) return toast('Nothing steep enough to abseil here', 2200);
  const near = lastAnchor() && lastAnchor().distanceTo(p) < 4;
  if (!near) { if (S.anchorsLeft <= 0 && !postNear()) return toast('No anchors left to hang the rope from.', 2600); placeAnchor(true); }
  S.rap = { dx, dz, steep: false, walk: 0, y0: p.y, v: 0 };
  toast(isTouch ? 'On the rope. Push forward to brake, Rope to let go' : 'On the rope. W brakes, R lets go', 3200);
}
function toggleTree() {            // C: onto the trunk of the tree you are standing at, or let go of it
  if (S.mode === 'play' && !SEA && MODE.no('tree')) return;
  if (rover) return toggleRover();
  if (SEA) return;
  if (S.mode !== 'play' || S.fall || S.deep || S.rap || S.air) return;
  if (S.tree) {
    const up = S.tree.up; S.tree = null;
    if (up > 1.2) { S.air = true; S.vy = 0; toast(up > 4 ? `You let go, ${up.toFixed(0)} m up!` : 'You dropped off the tree', 2200); }
    return;
  }
  const t = nearestTree(S.pos.x, S.pos.z, 1.8);
  if (!t) return toast('No tree within reach. Stand at a trunk.', 2200);
  S.tree = { x: t.x, z: t.z, h: t.h, up: 0.4, ang: Math.atan2(S.pos.x - t.x, S.pos.z - t.z), top: false };
  toast(isTouch ? 'On the trunk. Stick up and down, sideways goes round, Jump lets go' : 'On the trunk. W/S up and down, A/D round it, Space jumps off', 3600);
}
const shakeWave = () => Math.sin(S.t * 13) * 0.6 + Math.sin(S.t * 8.3 + 1.3) * 0.4;
const _sk = { x: 0, z: 0 };
function treeShake(t) {                 // how hard, and which way, this tree is being shaken right now
  const u = U.uShake.value, on = Math.hypot(u.x - t.x, u.y - t.z) < 0.6;
  _sk.x = on ? u.z : 0; _sk.z = on ? u.w : 0; return _sk;
}
// A jump on rock with a high step above you goes for its lip: strength spent at once, and tired arms can miss. Lands you on the ledge above.
function lungeForLip() {
  const kind = S.moveKind; if (S.lunge || (kind !== 'climb' && kind !== 'scramble' && kind !== 'steep')) return false;
  const p = S.pos, gx = (hBase(p.x + 0.6, p.z) - hBase(p.x - 0.6, p.z)) / 1.2, gz = (hBase(p.x, p.z + 0.6) - hBase(p.x, p.z - 0.6)) / 1.2, gl = Math.hypot(gx, gz);
  if (gl < 0.3 || riserAt(p.x, p.z).on) return false;
  const held = S.t - S.lipT < 1.5, ux = held ? S.lipDx : gx / gl, uz = held ? S.lipDz : gz / gl; let d0 = -1, H = 0;
  for (let d = 0.08; d <= 1.0; d += 0.08) { const r = riserAt(p.x + ux * d, p.z + uz * d); if (r.on) { d0 = d; H = r.h; break; } }          // the riser straight above, within arm's reach
  if (d0 < 0 || H < CFG.highStep * REACH) return held;          // nothing to go for (stopped at a step a moment ago: no letting go by mistake)
  let d1 = d0; while (d1 < d0 + 1.4 && riserAt(p.x + ux * d1, p.z + uz * d1).on) d1 += 0.06;
  d1 += 0.16;
  const cost = 6 + 6 * clamp((H / REACH - CFG.highStep) / (2.0 - CFG.highStep), 0, 1);
  if (S.stamina < cost) { toast('Too tired for that move. Rest on the ledge first.', 2600); return true; }
  S.stamina -= cost;
  if (Math.random() < clamp((22 - S.stamina) / 55, 0, 0.4)) { startFall(roped() ? 'You missed the lip!' : 'You missed the lip, and there is no rope!'); return true; }
  const x1 = p.x + ux * d1, z1 = p.z + uz * d1;
  S.lunge = { x0: p.x, y0: p.y, z0: p.z, x1, y1: hAt(x1, z1), z1, t: 0, T: 0.42 }; S.lipT = -99; sfx.step('rock', 1.4);
  return true;
}
function jump() {
  if (SEA) {          // the thruster pack: a kick up off the bottom, and holding Space keeps it firing (it runs on your suit power)
    if (S.mode !== 'play' || S.fall || S.rap || S.deep || S.stamina < 3) return;
    S.air = true; S.vy = Math.max(S.vy, 2.2); S.stamina -= 3; S.thrustT = 0.6; return;
  }
  if (S.mode !== 'play' || S.fall || S.air || S.deep || S.rap) return;
  if (S.drive) { S.brakeT = S.t + 0.5; return; }          // the Jump button brakes
  if (S.tree) { const t = S.tree; S.tree = null; S.air = true; S.vy = 4.5; S.pos.x += Math.sin(t.ang) * 0.6; S.pos.z += Math.cos(t.ang) * 0.6; return; }
  if (lungeForLip()) return;
  if (S.moveKind === 'climb' || (S.moveKind === 'ice' && S.slopeDeg >= 40)) return startFall(roped() ? 'You jumped off the wall!' : 'You jumped off the wall, and there is no rope!');
  if (S.stamina < 5) return;
  S.air = true; S.vy = 6.8; S.stamina -= 5;
}
// Dying is being rescued, and a rescue costs: hours gone from the day (so the dark and the weather come sooner), and a hurt that takes
// strength off the top until a night in a hut. Without a price, nothing the mountain does to you matters.
function die(msg) {
  const firstHurt = S.real && !S.hurt, game = MODE.kind !== 'climb';          // in Rescue and Hunted there is no one to come for you, and no hours to lose
  S.rescues++; if (S.real && !game) S.hurt = Math.min(CFG.hurtMax, S.hurt + CFG.hurtPer);          // the hurt is part of Real fatigue: Forgiving keeps its promise of a full bar
  if (!game) { S.moonT += CFG.rescueHours / 24; S.hour = (S.hour + CFG.rescueHours) % 24; }
  toast(game ? msg : `${msg} The rescue cost you ${CFG.rescueHours} hours${!S.real ? '' : firstHurt ? ', and you are hurt: less strength until you sleep at a hut' : ', and you are hurt again'}.`, firstHurt ? 7500 : 5200);
  S.lunge = null; S.sunk = false; S.rap = null; S.tree = null; S.tumble = null; S.pos.copy(S.respawn);
  { const q = ROUTE.find((o) => Math.hypot(o.x - S.pos.x, o.z - S.pos.z) < 3); if (q && !anchors.some((a) => a.distanceTo(S.pos) < 3)) { const a = new THREE.Vector3(q.x, q.y + 0.9, q.z); a.t = S.t; a.post = true; anchors.push(a); if (anchors.length > CFG.anchors + 4) anchors.shift(); syncAnchors(); } }          // they leave you tied to the post
  S.health = CFG.healthMax * 0.7; S.stamina = stMax(); S.air = false; S.vy = 0; S.camPos.set(0, 0, 0); flash(1);
  if (game) MODE.died();
}
function toggleView() { if (S.mode !== 'play') return; S.fp = !S.fp; PREF.third = !S.fp; applyPrefs(); S.camPos.set(0, 0, 0); toast(S.fp ? (isTouch ? 'First person · GPS button shows where you are' : 'First person · Q takes out the GPS') : 'Third person', S.fp ? 3200 : 1400); }
function toggleFly() { if (S.mode === 'play' && MODE.no('fly')) return; if (S.mode === 'play') { S.mode = 'fly'; S.flyPos.copy(camera.position); } else if (S.mode === 'fly') { S.mode = 'play'; S.camPos.set(0, 0, 0); } }
const lastAnchor = () => anchors[anchors.length - 1];
const roped = () => { const a = lastAnchor(); return a && a.distanceTo(S.pos) < CFG.ropeLen ? a : null; };

// ───────────────────────── what is underfoot ─────────────────────────
let NOISE = null;
function noiseUV(tu, tv, ch) {            // the shader's own noise tile, read the same way (ch: 0 red .. 3 alpha)
  if (!NOISE) return 0;
  const u = tu * 256 - 0.5, v = tv * 256 - 0.5, i = Math.floor(u), j = Math.floor(v), fx = u - i, fy = v - j;
  const at = (a, b) => NOISE[((((b % 256) + 256) % 256) * 256 + (((a % 256) + 256) % 256)) * 4 + ch];
  return ((at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy) / 255;
}
const noiseA = (x, z, scale) => noiseUV(x / scale, z / scale, 3);
// Rock is loose where it looks loose: the twin of looseQ in the terrain shader (shaders2.js). Bands of rotten strata, dipping with the beds.
function looseAt(x, z) {
  const s = x * 0.535 + z * 0.845, b = hBase(x, z) + x * 0.30 - z * 0.19;
  return noiseUV(s / 110, b / 64, 3) + (noiseUV(s / 900 + 0.23, b / 380 + 0.23, 0) - 0.5) * 0.12;
}
const surf = { snow: false, ice: false, loose: false };
function surfaceAt(x, z, g, slopeDeg) {
  const h = hAt(x, z), gl = Math.hypot(g.x, g.z), inv = 1 / Math.sqrt(1 + gl * gl), slope = 1 - inv, ao = mapAt(x, z, 0), aspect = gl > 0.05 ? -g.z / gl : 0;
  const snowLine = 3080 - 950 * S.snowAdd - g.z * inv * 380 - (1 - ao) * 520;
  const sMax = lerp(0.25, 0.37, sstep(2900, 4300, h)) - 0.07 * aspect + 0.10 * S.snowAdd;
  surf.snow = !OFF && h > snowLine && slope < sMax + 0.04 && waterLevelAt(x, z) < h;
  surf.ice = surf.snow && slopeDeg >= 30;                    // steep snow is hard firn or ice: crampons and axe
  surf.loose = !surf.snow && slopeDeg >= CFG.scrambleDeg && looseAt(x, z) > 0.615;
  return surf;
}
function localSlope(x, z) { const e = 0.9, dx = (hAt(x + e, z) - hAt(x - e, z)) / (2 * e), dz = (hAt(x, z + e) - hAt(x, z - e)) / (2 * e); return Math.atan(Math.hypot(dx, dz)) / DEG; }
// slide: lost footing on ground you can still stop on. Friction and your own scrabbling can end it; a wall below turns it into a fall.
function startFall(msg, slide = false) {
  if (onFixed() && !S.fall) { S.lunge = null; S.stamina = Math.max(S.stamina, 30); S.slipT = 0; S.downT = 0; S.iceT = 0; if (S.t - (S.heldT || -9) > 3) { S.heldT = S.t; flash(0.2); toast('You slipped, and the fixed rope held you', 2200); } return; }
  const a = roped(), p = S.pos; S.lunge = null; S.fall = { v: slide ? 3 : 2, drop: 0, path: 0, rope: !!a, limit: a ? clamp(2 * a.distanceTo(p) + 4, 6, 60) : 0, slide, snowy: S.surf === 'snow' || S.surf === 'ice' }; S.falls++; S.slipT = 0; S.tumble = null; toast(msg, 3000); }
// Steep ground can be taken on foot or with hands on the rock.
function toggleGait() {
  if (S.mode !== 'play' || S.drive) return;
  S.upright = !S.upright; $('bGait').classList.toggle('active', S.upright);
  const firn = S.surf === 'ice';
  toast(S.upright ? (firn && !S.tools ? (isTouch ? 'On foot on hard snow needs crampons: tap Axe' : 'On foot on hard snow needs crampons: press X') : firn && S.slopeDeg >= 45 ? 'Too steep to walk here: on foot again where the snow eases below 45°' : 'On foot on steep ground: quicker, but you can slip')
    : firn ? 'Front-pointing with the axe on steep snow: slower, surer' : 'Hands on the rock on steep ground: slower, surer', 2800);
}
// A foot goes. Mostly you stumble and catch yourself; on steep ground, at a run or on bad footing it can turn into a slide.
function slip(kind, slopeDeg, sf) {
  const ropedNow = !!roped(), run = S.sprinting, snowy = sf.snow || sf.ice;
  let bad = clamp((slopeDeg - 30) / 30, 0, 0.6) * (run ? 1.5 : 1) * (kind === 'scramble' ? 0.35 : 1) * (sf.loose ? 1.3 : 1);
  if (S.tools && snowy) bad *= 0.15;              // the axe is in your hand: self-arrest
  S.slips++; S.stamina = Math.max(0, S.stamina - (run ? 18 : 12)); sfx.burst('bandpass', 900, 0.8, 0.22, 0.12);
  if (slopeDeg >= 30 && Math.random() < bad) return startFall(ropedNow ? 'Your feet went from under you!' : 'Your feet went from under you, and there is no rope!', true);
  S.health -= (run ? 5 : 2) + Math.random() * 3; flash(0.22);
  S.tumble = { t: 0.85, T: 0.85, v: (run ? 5.5 : 3) + slopeDeg * 0.06, dx: Math.sin(S.heading), dz: Math.cos(S.heading) };
  if (S.health <= 0) return die('One stumble too many. Back to your last anchor or post.');
  toast(S.tools && snowy ? 'You slipped. The axe held.' : run ? 'You went down running on the slope' : 'You slipped and caught yourself', 2200);
}
function toggleTools() {
  if (S.mode !== 'play' || S.fall || S.deep || S.drive) return;
  S.tools = !S.tools; $('bAxe').classList.toggle('active', S.tools);
  toast(S.tools ? 'Crampons on, ice axe in hand' : 'Crampons off, axe back on the pack', 1800);
}
const stMax = () => Math.max(20, CFG.staminaMax - (S.real ? S.fatigue + S.hurt : 0));
function updateFatigue(dt) {            // every effort takes a little off the top of the bar; only a night at a hut gives it all back
  const spent = S.stPrev - S.stamina; S.stPrev = S.stamina;
  const rise = S.pos.y - S.fatY; S.fatY = S.pos.y;
  if (!S.real || S.mode !== 'play') return;
  if (rise > 0 && rise < 1.5 && !S.fall && !S.drive) S.fatigue += rise * 0.008;                      // the day's height gain adds up: about 1% per 125 m climbed
  if (spent > 0 && spent < 40) S.fatigue += spent * (S.stamina < 25 ? 0.016 : 0.008);       // working deep in the red costs double
  if (S.stamina <= 0.5 && !S.spentOut) { S.spentOut = true; S.fatigue += 1; } else if (S.stamina > 15) S.spentOut = false;
  if (!S.moving && !S.fall && !S.rap && !S.tree && !S.air && S.moveKind === 'walk') {       // a sit-down helps a little, a hut bench helps more
    const atHut = POI.some((q) => q.hut && Math.hypot(q.x - S.pos.x, q.z - S.pos.z) < 30);
    S.fatigue -= (atHut ? 0.12 : 0.02) * dt;
  }
  S.fatigue = clamp(S.fatigue, 0, 65);
  const cap = stMax(); if (S.stamina > cap) S.stamina = cap;
  for (const th of [75, 50, 36]) if (cap < th && S.fatWarn > th) {
    S.fatWarn = th;
    toast(th === 75 ? 'You are tiring: stamina now tops out at 75%. Only a night at a hut brings it all back.' : th === 50 ? 'Half your strength is spent for the day. Pace yourself, or turn back for a hut.' : 'You are close to exhausted. Stamina barely refills now.', 4600);
  }
  if (cap > S.fatWarn + 8) S.fatWarn = cap > 75 ? 100 : cap > 50 ? 75 : 50;
}
function setStaminaMode(real, save = true) {
  S.real = !!real;
  $('modeEasy').classList.toggle('on', !real); $('modeReal').classList.toggle('on', !!real);
  $('modeEasy').setAttribute('aria-checked', String(!real)); $('modeReal').setAttribute('aria-checked', String(!!real));
  $('modeNote').textContent = real ? 'Every effort wears you down. The bar stops refilling to full until you sleep at a hut.' : 'The bar always refills to full when you rest.';
  if (save) try { localStorage.setItem('mh-real-fatigue', real ? '1' : '0'); } catch (e) { /* storage may be unavailable */ }
}
function toSunChange() {          // on the Moon and Io: on to the next sunset or sunrise, and a little past it
  const lat = WLD.lat * DEG, dec = (MOON ? 1.2 : 0) * DEG, h = () => { const w = lunarW(); return Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(w); }, up = h() > 0;
  for (let i = 0; i < 2000 && h() > 0 === up; i++) S.moonT += SYNODIC / 1500;
  S.moonT += SYNODIC * (up ? 0.03 : 0.075);
}
function bivouac() {
  if (S.mode !== 'play' || S.fall || S.rap) return;
  if (MODE.no('sleep')) return;
  if (S.drive) return toast('Get out of the rover first', 1800);
  const hut = POI.find((q) => q.hut && Math.hypot(q.x - S.pos.x, q.z - S.pos.z) < 30);
  const night = U.uSun.value.y < -0.03 && !SEA;
  if (!hut) {          // dug in where you stand: cold, and no cure for tiredness, but alive in the morning
    if (!night) return toast('By day you can only sleep at a hut. At night you can dig in anywhere you can stand.', 3000);
    if (S.air || S.slopeDeg > 38 && !S.stance && !S.fixed && !roped()) return toast('Too steep to dig in here. Find a ledge, or tie on.', 2200);
    if (AIRLESS) toSunChange(); else { S.moonT += ((6 - S.hour + 24) % 24) / 24; S.hour = 6; }
    S.health = Math.max(Math.min(S.health, 40), S.health - 5); S.stamina = stMax() * 0.7; S.nights++; S.respawn.copy(S.pos); S.safe.copy(S.pos); S.cold = false; flash(1); saveGame();
    return toast('A cold night in the open. You are stiff, but you are alive.', 4200);
  }
  if (AIRLESS) {          // days last for days here: a rest takes you to the next change of light
    const up = U.uSun.value.y > 0; toSunChange(); S.fatigue = 0; S.hurt = 0; S.fatWarn = 100; S.health = CFG.healthMax; S.stamina = CFG.staminaMax; S.respawn.copy(S.pos); S.safe.copy(S.pos); if (!up) S.nights++; flash(1);
    const n = S.day ? S.day.n : 1, text = daySummary(hut, Math.round(stMax())); S.day = newDay(n + 1); S.dayPrev.copy(S.pos);
    showCard(`${hut.name} · ${up ? 'sunset' : 'sunrise'}`, up ? 'Rested until sunset' : 'Rested until sunrise', `${text}\n${up ? 'The stars are out. Rest again to go on to sunrise.' : 'The sun is back on the ridge.'}`, 'Go on'); saveGame(); return;
  }
  if (!SEA && S.hour > 5.5 && S.hour < 16) return toast('Too early to sleep. The huts take you in from 16:00.', 2800);
  const cap = Math.round(stMax()), n = S.day ? S.day.n : 1;
  const mended = S.hurt > 0;
  S.fatigue = 0; S.hurt = 0; S.fatWarn = 100; S.spentOut = false;
  S.moonT += ((6 - S.hour + 24) % 24) / 24; S.hour = 6; S.health = CFG.healthMax; S.stamina = CFG.staminaMax; S.respawn.copy(S.pos); S.safe.copy(S.pos); S.nights++; flash(1);
  const text = daySummary(hut, cap) + (mended ? '\nA night in a bunk has mended your hurts.' : '');
  S.day = newDay(n + 1); S.dayPrev.copy(S.pos);
  showCard(`${hut.name} · 06:00`, `Day ${n} done`, text, `Start day ${n + 1}`);
  saveGame();
}
// ── the logbook: every climb that reached the top, kept on this device, world by world. The best round trip leaves its line on the mountain.
const LOG_KEY = WID === 'matterhorn' ? 'mh-log-v1' : `mh-log-${WID}-v1`;
function readLog() { try { const d = JSON.parse(store.get(LOG_KEY) || 'null'); if (d && d.v === 1 && Array.isArray(d.climbs)) return d; } catch (e) { /* a fresh book */ } return { v: 1, climbs: [], best: {}, ghost: null }; }
function logSummit() {            // on top: a line for this climb. Returns what to tell the climber
  if (S.jumped) return 'You jumped part of the way (1–5), so this climb is not in the logbook.';
  const L = readLog(), was = L.best.summit;
  L.climbs.push({ at: Date.now(), summit: Math.round(S.summitMs), round: 0, falls: S.falls, rescues: S.rescues, anchors: S.anchorsUsed, nights: S.nights, real: S.real }); if (L.climbs.length > 40) L.climbs.shift();
  if (!was || S.summitMs < was) L.best.summit = Math.round(S.summitMs);
  store.set(LOG_KEY, JSON.stringify(L));
  return !was ? 'Your first time on top here: it is in your logbook.' : S.summitMs < was ? `Your fastest ascent here: the best was ${fmtTime(was)}.` : `Your best to the top here is ${fmtTime(was)}.`;
}
function logDone() {              // down safe: the climb is whole
  if (S.jumped) return 'You jumped part of the way (1–5), so this round trip is not in the logbook.';
  const L = readLog(), was = L.best.round, c = L.climbs[L.climbs.length - 1], ms = Math.round(S.playMs);
  if (c && !c.round) { c.round = ms; c.falls = S.falls; c.rescues = S.rescues; c.anchors = S.anchorsUsed; c.nights = S.nights; c.dark = !!(S.nightSeen || S.nights); }
  const clean = S.falls === 0 && S.rescues === 0, best = !was || ms < was;
  if (best) {
    L.best.round = ms;
    const P = track.pts, step = Math.max(1, Math.ceil(P.length / 1400)), g = [];          // the line you took, thinned to fit
    let carry = false;          // a break in the track (a rescue, a rope) must survive the thinning, or the line jumps across it
    for (let i = 0; i < P.length; i++) { carry = carry || !!P[i].brk; if (i % step === 0 || i === P.length - 1) { g.push(Math.round(P[i].x * 10), Math.round(P[i].y * 10), Math.round(P[i].z * 10), carry ? 1 : 0); carry = false; } }
    L.ghost = { ms, pts: g };
  }
  if (clean) L.best.clean = (L.best.clean | 0) + 1;
  store.set(LOG_KEY, JSON.stringify(L)); if (best) setGhost(L.ghost);
  return `${!was ? 'Your first full climb here' : best ? `Your fastest round trip here: the best was ${fmtTime(was)}` : `Your best round trip here is ${fmtTime(was)}`}.${clean ? ' No falls and no rescue: a clean climb.' : ''}${best && L.ghost.pts.length >= 8 ? ' Your line is kept: next time it shows beside your track (L).' : ''}`;
}
function logLine() {              // for the title screen
  const L = readLog(), n = L.climbs.length; if (!n) return '';
  const full = L.climbs.filter((c) => c.round).length;
  return `Logbook: ${n} summit${n > 1 ? 's' : ''}${full ? `, ${full} down safe` : ''} · fastest to the top ${fmtTime(L.best.summit)}${L.best.round ? ` · up and back ${fmtTime(L.best.round)}` : ''}${L.best.clean ? ` · ${L.best.clean} clean` : ''}`;
}
// The ghost: the line of your best round trip, drawn pale beside your own track (L) so you can see where you went then.
const ghost = { line: null };
function setGhost(g) {
  if (ghost.line) { scene.remove(ghost.line); ghost.line.geometry.dispose(); ghost.line.material.dispose(); ghost.line = null; }
  if (!g || !Array.isArray(g.pts) || g.pts.length < 8) return;
  const pos = [], q = g.pts;
  for (let i = 0; i + 7 < q.length; i += 4) { if (q[i + 7]) continue; pos.push(q[i] / 10, q[i + 1] / 10 + 0.35, q[i + 2] / 10, q[i + 4] / 10, q[i + 5] / 10 + 0.35, q[i + 6] / 10); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  ghost.line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.75, fog: false, depthWrite: false }));
  ghost.line.frustumCulled = false; ghost.line.renderOrder = 2; ghost.line.visible = track.show; scene.add(ghost.line);
}
function showCard(sign, title, text, button, eclipse = false) { $('eclipse').hidden = !eclipse; $('share').hidden = true; $('sumSign').textContent = sign; $('sumH').textContent = title; $('sumP').textContent = text; $('again').textContent = button; $('summit').classList.add('on'); $('toast').classList.remove('on'); $('find').classList.remove('on'); keys.clear(); if (document.exitPointerLock) document.exitPointerLock(); }
const fmtTime = (ms) => { const t = ms / 1000; return `${Math.floor(t / 60)} min ${Math.floor(t % 60)} s`; };

function updatePlayer(dt) {
  const p = S.pos;
  const g = gradAt(p.x, p.z), gl = Math.hypot(g.x, g.z), slopeDeg = Math.atan(gl) / DEG;
  S.slopeDeg = slopeDeg;
  if (S.drive) return stepRover(dt);
  const storm = S.w.snow;
  S.faceHold = Math.max(0, S.faceHold - dt);            // descending steep ground: turn in and face the slope
  S.faceIn += ((S.faceHold > 0 && !S.fall && !S.rap && !S.air ? 1 : 0) - S.faceIn) * Math.min(1, dt * 4.5);

  if (S.fall) {
    const f = S.fall, sl = Math.atan(gl);
    if (f.slide && slopeDeg >= CFG.climbDeg + 4) f.slide = false;                       // slid over an edge
    const fr = f.slide ? (f.snowy ? 0.24 : 0.52) : 0;
    f.v = clamp(f.v + 9.8 * GRAV * (Math.sin(sl) - fr * Math.cos(sl)) * dt, 0, 42);
    const hs = f.v * Math.cos(sl) * dt, y0 = p.y;
    if (gl > 1e-4) { p.x -= (g.x / gl) * hs; p.z -= (g.z / gl) * hs; }
    p.x = clamp(p.x, 30, SIZE - 30); p.z = clamp(p.z, 30, SIZE - 30); p.y = hAt(p.x, p.z);
    f.drop += Math.max(0, y0 - p.y); f.path += f.v * dt;
    const caught = f.rope && f.path >= f.limit;
    const stopped = f.slide && f.path > 2.5 && (f.v < 1.2 || Math.random() < (S.tools && f.snowy ? 1.8 : f.snowy ? 0.16 : 0.32) * dt);      // dug in, or the axe bit
    if (caught || stopped || slopeDeg < 30 || f.path > 900) {
      const dmg = f.drop * (f.rope ? 0.3 : f.slide ? 0.6 : 1.25) * (OFF ? Math.min(1, GRAV * 1.45) : 1);          // on Mars a fall hits a little over a third as hard
      S.health -= dmg; S.fall = null; S.stamina = Math.max(S.stamina, 25);
      if (S.health <= 0) die(`Fatal fall of ${f.drop.toFixed(0)} m. Back to your last anchor or post.`);
      else if (f.drop < 2.5) flash(0.15); else { toast(caught ? `The rope caught you after ${f.drop.toFixed(0)} m` : f.slide ? (stopped ? `You stopped yourself after sliding ${f.drop.toFixed(0)} m down` : `You slid ${f.drop.toFixed(0)} m down`) : `You fell ${f.drop.toFixed(0)} m`); flash(0.5); }
    }
    S.moveKind = 'fall'; S.moving = true;
    return;
  }

  if (S.tumble) {                  // a stumble: a second on the ground, carried a little way down the slope
    const tb = S.tumble, hs = tb.v * (tb.t / tb.T) * dt;
    tb.t -= dt;
    if (gl > 0.12) { p.x -= (g.x / gl) * hs; p.z -= (g.z / gl) * hs; } else { p.x += tb.dx * hs; p.z += tb.dz * hs; }
    p.x = clamp(p.x, 30, SIZE - 30); p.z = clamp(p.z, 30, SIZE - 30); p.y = hAt(p.x, p.z);
    S.moveKind = 'fall'; S.moving = true; S.sprinting = false; S.risk = 0;
    if (waterLevelAt(p.x, p.z) - p.y > 0.5) S.tumble = null;
    else if (slopeDeg >= CFG.climbDeg) startFall(roped() ? 'You tumbled over the edge!' : 'You tumbled over the edge, and there is no rope!');
    else if (tb.t <= 0) S.tumble = null;
    return;
  }

  if (S.lunge) {                   // going for a lip: up and over in a moment
    const L = S.lunge; L.t += dt; const k = Math.min(1, L.t / L.T), e = k * k * (3 - 2 * k);
    p.x = lerp(L.x0, L.x1, e); p.z = lerp(L.z0, L.z1, e); p.y = lerp(L.y0, L.y1, Math.min(1, e * 1.25)) + 0.12 * Math.sin(Math.PI * k);
    S.moveKind = 'climb'; S.moving = true; S.sprinting = false; S.stance = false; climber.phase += dt * 7;
    if (k >= 1) { S.lunge = null; p.y = hAt(p.x, p.z); }
    return;
  }
  if (S.tree) {                    // on a trunk: up, down and round it; branches make it a ladder, so it is easy but not free
    const t = S.tree, base = hAt(t.x, t.z), maxUp = t.h * 0.8;
    const fz = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) + touch.mz + pad.mz;
    const fx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) + touch.mx + pad.mx;
    const sk = treeShake(t), shaken = Math.hypot(sk.x, sk.z) > 0.3;      // the yeti has hold of this trunk
    const tired = (S.stamina <= 0.5 ? 0.4 : 1) * (shaken ? 0.4 : 1);
    if (Math.abs(fz) > 0.15) t.up = clamp(t.up + fz * (fz > 0 ? 1.3 * tired : 1.7 * (shaken ? 0.5 : 1)) * dt, 0, maxUp);
    if (Math.abs(fx) > 0.15) t.ang -= fx * 1.3 * dt;
    S.moving = Math.abs(fz) > 0.15 || Math.abs(fx) > 0.15; S.moveKind = 'tree'; S.sprinting = false; S.deep = false; S.surf = ''; S.grade = ''; S.stance = false;
    if (S.moving) climber.phase += (Math.abs(fz) * 1.3 + Math.abs(fx) * 0.8) * dt * 2.6;
    const r = t.h * Math.max(0.006, 0.026 - 0.028 * (t.up / t.h)) + 0.34;
    const sw = shakeWave() * 0.022 * t.h * Math.pow(t.up / t.h, 1.5);      // the same whip the tree shader draws
    p.set(t.x + Math.sin(t.ang) * r + sk.x * sw, base + t.up, t.z + Math.cos(t.ang) * r + sk.z * sw);
    let dh = t.ang + Math.PI - S.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); S.heading += dh * Math.min(1, dt * 10);
    S.stamina = clamp(S.stamina + (shaken ? -(S.moving ? 12 : 2.5 + 5 * t.up / maxUp) : fz > 0.15 ? -1.6 : S.moving ? 0.5 : 5) * dt, 0, stMax());
    if (shaken && S.stamina <= 0) { S.tree = null; S.air = true; S.vy = 0; toast('The yeti shook you out of the tree!', 3600); flash(0.5); return; }
    if (t.up >= maxUp - 0.05 && !t.top) { t.top = true; toast(`Top of the tree, ${maxUp.toFixed(0)} m up. Quite a view.`, 3200); }
    if (t.up <= 0.02 && fz < -0.15) { S.tree = null; toast('Back on the ground', 1400); }
    return;
  }

  if (S.rap) {                     // on the rope: walk backwards down the fall line, braking with W
    const r = S.rap, sl = Math.atan(gl), steepHere = slopeDeg >= 30;
    let dx = r.dx, dz = r.dz;
    if (steepHere && gl > 1e-4) { r.steep = true; const k = Math.min(1, dt * 3); dx = r.dx + (-g.x / gl - r.dx) * k; dz = r.dz + (-g.z / gl - r.dz) * k; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l; r.dx = dx; r.dz = dz; }          // swing round to the fall line, not snap
    const brake = keys.has('KeyW') || keys.has('ArrowUp') || touch.mz + pad.mz > 0.4;
    const side = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) + touch.mx + pad.mx;
    // the rope runs through your brake hand: you pick up speed gently and slow down harder than you speed up
    const want = brake ? 0 : steepHere ? 4 : 2.2;
    r.v = (r.v || 0) + clamp(want - (r.v || 0), -7 * dt, 2.2 * dt);
    S.moveKind = 'rappel'; S.moving = r.v > 0.25; S.sprinting = false; S.deep = false;
    const gnd0 = hAt(p.x, p.z), hang = p.y - gnd0;
    if (r.v > 0.01) {
      const hs = r.v * Math.cos(sl) * dt * (hang > 0.4 ? 0.2 : 1);          // hanging free below a lip: mostly lowered, only a little outwards
      p.x = clamp(p.x + dx * hs - dz * side * 1.5 * dt, 30, SIZE - 30); p.z = clamp(p.z + dz * hs + dx * side * 1.5 * dt, 30, SIZE - 30);
      if (!steepHere) r.walk += hs;
      climber.phase += r.v * dt * 1.3;
    }
    const gnd = hAt(p.x, p.z);
    p.y = gnd >= p.y ? gnd : Math.max(gnd, p.y - Math.max(r.v, 0) * dt);          // over a step you are lowered at rope speed, not dropped
    if (gl > 0.01) { let dh = Math.atan2(g.x, g.z) - S.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); S.heading += dh * Math.min(1, dt * 3.5); }
    S.stamina = Math.min(stMax(), S.stamina + 6 * dt);
    const a = lastAnchor(), drop = Math.round(r.y0 - p.y);
    if (waterLevelAt(p.x, p.z) - p.y > 0.5) { S.rap = null; toast('Off the rope at the water', 2000); }
    else if (r.steep && slopeDeg < 27) { S.rap = null; toast(`Off the rope. ${drop} m descended`, 2400); }
    else if (!r.steep && r.walk > 16) { S.rap = null; toast('Nothing steep enough to abseil here', 2400); }
    else if (!a || a.distanceTo(p) >= CFG.ropeLen - 1.5) {
      if (S.anchorsLeft > 0) { placeAnchor(true); toast(`Rope pulled down, new anchor set. ${S.anchorsLeft} left`, 2400); }
      else { S.rap = null; toast('End of the rope and no anchors left. Climb down from here.', 3800); }
    }
    return;
  }

  // input → desired horizontal direction
  let ix = 0, iz = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) iz += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) iz -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) ix += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) ix -= 1;
  ix += touch.mx + pad.mx; iz += touch.mz + pad.mz;
  const il = Math.hypot(ix, iz);
  // water: wade in the shallows, swim where it is deep, sink once the cold has taken your strength
  const wl = waterLevelAt(p.x, p.z), wd = wl - hAt(p.x, p.z), deep = wd > 1.3;
  if (deep && !S.deep) toast('The water is ice cold. Swimming drains you fast.', 3200);
  S.deep = deep; if (!deep) S.sunk = false;
  const sf = surfaceAt(p.x, p.z, g, slopeDeg), ropedNow = !!roped() || onFixed();
  // 'steep': scramble ground taken upright, on foot (the player's choice): quicker, and far easier to slip on
  // On hard snow up to 45° the same choice holds with crampons on: flat-footed with the axe as a cane, instead of front-pointing on all fours.
  const kind = deep ? (S.sunk ? 'sink' : 'swim') : sf.ice ? (S.upright && S.tools && slopeDeg < 45 ? 'steep' : 'ice') : slopeDeg < CFG.scrambleDeg ? 'walk' : slopeDeg < CFG.climbDeg ? (S.upright ? 'steep' : 'scramble') : 'climb';
  // reading the rock: a smooth slab has few holds and climbs a grade harder; a crack line between blocks has plenty and climbs easier
  let slabK = 0, jointK = 0;
  if ((kind === 'climb' || kind === 'scramble') && relAmt(p.x, p.z) > 0.3) { hAt(p.x, p.z); jointK = _rel.joint; slabK = sf.loose ? 0 : slabAt(p.x, p.z) * (1 - jointK); }
  S.fixed = (kind === 'climb' || kind === 'scramble' || kind === 'steep' || kind === 'ice') && fixed.length > 0 && onFixed();          // a fixed rope to pull on: easier, quicker, and it holds you
  if (S.fixed && !S.toldFixed) { S.toldFixed = true; toast('A fixed rope. Keep beside it: it takes your weight, and you cannot fall far.', 4200); }
  const hardDeg = kind === 'climb' ? (slopeDeg + 8 * slabK - 4 * jointK) * (S.fixed ? 0.8 : 1) : slopeDeg;
  S.surf = deep ? 'water' : sf.ice ? 'ice' : sf.snow ? 'snow' : sf.loose ? 'loose' : slabK > 0.5 ? 'slab' : jointK > 0.5 ? 'crack' : '';
  const quiet = toast.at == null || S.t - toast.at > 6;          // one thing at a time: a new lesson waits for the last to be read
  if (kind === 'climb' && !S.toldAnchor && !anchors.length && !S.fall && quiet) { S.toldAnchor = true; toast(isTouch ? 'Steep rock. Tap Anchor to place one: on the rope a fall is caught, and a bad one takes you back to your last anchor, not to the valley.' : 'Steep rock. Place an anchor (E): on the rope a fall is caught, and a bad one takes you back to your last anchor, not to the valley.', 6500); }
  else if (S.surf === 'slab' && !S.toldSlab && quiet) { S.toldSlab = true; toast('Smooth slab: few holds, harder going. Stepped rock and dark crack lines are easier.', 4200); }
  else if (S.surf === 'crack' && kind === 'climb' && !S.toldCrack && S.toldSlab) { S.toldCrack = true; toast('A crack line: good holds, easier climbing.', 3000); }
  S.grade = kind === 'climb' ? (hardDeg < 55 ? 'II' : hardDeg < 62 ? 'III' : hardDeg < 68 ? 'IV' : hardDeg < 74 ? 'V' : 'VI') : '';
  S.stance = false; S.downT = Math.max(0, S.downT - dt * 0.5);
  if ((S.treeT -= dt) <= 0) {            // is there a trunk within reach?
    S.treeT = 0.25; S.nearTree = deep || S.air ? null : nearestTree(p.x, p.z, 1.8);
    if (rover && roverNear() && !S.toldRover && quiet) { S.toldRover = true; toast(isTouch ? 'The rover. Tap Drive to get in' : 'The rover. Press C to drive', 3200); }
    if (S.nearTree && !isTouch && S.t - S.warnTree > 90) { S.warnTree = S.t; toast('Press C to climb this tree', 2400); }
  }
  S.moveKind = kind; S.moving = il > 0.1;
  if (S.fp && S.moving && !S.air && iz > 0 && slopeDeg > 24 && S.t - (S.lookT || -9) > 1.5) { const up = clamp((slopeDeg - 24) / 60, 0, 0.42); if (S.pitch < up) S.pitch += (up - S.pitch) * Math.min(1, dt * 0.9); }          // left alone, the eyes go up the slope to where you are going
  const altF = OFF ? 1 : 1 - 0.45 * sstep(2600, 4500, p.y);          // on Mars the suit carries the air
  const nearAnchor = lastAnchor() && lastAnchor().distanceTo(p) < 4;
  let dSt = 0;
  if (S.moving) {
    const s = Math.min(1, il); ix /= il; iz /= il;
    const sy = Math.sin(S.yaw), cy = Math.cos(S.yaw);
    const dx = sy * iz - cy * ix, dz = cy * iz + sy * ix;
    const grade = deep ? 0 : g.x * dx + g.z * dz;
    const sprint = (keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.run || padRun()) && wd < 0.3;
    S.sprinting = sprint && (kind === 'walk' || kind === 'steep') && S.stamina > 1;
    let v = kind === 'swim' ? 1.7 : kind === 'sink' ? 0.9 : kind === 'walk' ? (S.sprinting ? CFG.sprint : CFG.walk) : kind === 'steep' ? (S.sprinting ? CFG.sprint * 0.62 : CFG.walk * 0.80) : kind === 'scramble' ? CFG.scramble : CFG.climb;
    if (kind === 'scramble' && grade < -0.3) v *= 1.4;                    // quicker on the way down
    v *= MODE.speedK();                                                   // roped to someone hurt: their pace
    if (kind === 'ice') v = S.tools ? 2.0 : 1.1;
    else if (kind === 'steep' && sf.ice) v *= 0.70;                       // crampons on firn: steady, not quick
    else if (S.tools && (kind === 'scramble' || kind === 'climb' || (kind === 'steep' && !sf.snow))) v *= 0.75;        // crampons skate on rock
    else if (S.tools && kind === 'walk' && !sf.snow) v *= 0.88;
    if (kind === 'climb' && hardDeg >= 62) v *= hardDeg >= 74 ? 0.5 : 0.72;
    if (kind === 'climb' || kind === 'scramble') v *= 1 - 0.22 * slabK;
    if (SEA) v *= S.air ? 0.85 : 0.7;          // wading through water
    if (S.fixed && kind !== 'steep') v *= 1.35;
    if (kind === 'climb' && hardDeg >= 74 && !ropedNow && !S.fixed && grade > 0.2) {              // grade VI: not without a rope
      v = 0;
      if (S.t - S.warnVI > 6) { S.warnVI = S.t; toast(isTouch ? 'Too hard to solo. Place an anchor and climb on the rope.' : 'Too hard to solo. Place an anchor (E) and climb on the rope.', 3200); }
    }
    if ((kind === 'scramble' || kind === 'ice') && grade < -0.3 && !S.air && gl > 0.01) {      // down-climbing facing in
      const wall = Math.atan2(g.x, g.z); let dl = Math.atan2(dx, dz) - (wall + Math.PI); dl = Math.atan2(Math.sin(dl), Math.cos(dl));
      let dy = wall - 0.4 * dl - S.faceYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      if (S.faceIn < 0.05 && S.faceHold <= 0) { S.faceYaw = wall - 0.4 * dl; let d0 = S.faceYaw - S.yaw; d0 = Math.atan2(Math.sin(d0), Math.cos(d0)); S.faceSign = d0 < 0 ? -1 : 1; }
      else S.faceYaw += dy * Math.min(1, dt * 5);
      S.faceHold = 1.4;
    }
    if ((kind === 'climb' || (kind === 'ice' && slopeDeg >= 42)) && grade < -0.45 && !S.air) {      // nobody walks down a wall: abseil, or come off
      S.downT += dt * 1.5; v *= 0.4;
      if (S.t - S.warnDown > 4) { S.warnDown = S.t; toast(isTouch ? 'Too steep to climb down. Abseil with the Rope button.' : 'Too steep to climb down. Abseil with R.', 2600); }
      if (S.downT > 1.1) { S.downT = 0; startFall(ropedNow ? 'You lost your footing climbing down!' : 'You lost your footing climbing down, and there is no rope!'); }
    }
    if (sf.loose && (kind === 'climb' || kind === 'scramble') && !S.air) {            // holds break on loose rock
      if (S.t - S.warnLoose > 150) { S.warnLoose = S.t; toast('Loose rock. Holds can break here.', 2600); }
      if (Math.random() < (kind === 'climb' ? 0.045 : 0.02) * v * s * dt) {
        S.stamina = Math.max(0, S.stamina - 22);
        if (kind === 'climb' && (slopeDeg > 58 || S.stamina <= 0)) startFall(ropedNow ? 'A hold broke!' : 'A hold broke, and there is no rope!');
        else { S.health -= 4; flash(0.25); toast('A hold broke. You caught yourself (−4 health)', 2200); }
      }
    }
    // footing: the chance per metre that a foot goes. Slope, speed, gait, surface, weather and tiredness all count.
    let risk = 0;
    if (!S.air && !deep && wd < 0.1 && kind !== 'climb' && kind !== 'ice') {
      const ts = sf.ice ? clamp((slopeDeg - 30) / 15, 0, 1) : clamp((slopeDeg - CFG.scrambleDeg) / (CFG.climbDeg - CFG.scrambleDeg), 0, 1);
      if (kind === 'steep') risk = (0.003 + 0.020 * ts * ts) * (S.sprinting ? 2.6 : 1);
      else if (kind === 'walk') risk = S.sprinting ? 0.006 * sstep(18, CFG.scrambleDeg, slopeDeg) : 0.0012 * sstep(24, CFG.scrambleDeg, slopeDeg);
      else if (kind === 'scramble') risk = 0.0010;
      const glaze = S.verglas > 0.3 && p.y > 3000 && !sf.snow ? S.verglas : 0;
      risk *= (1 + 0.8 * storm + 1.6 * glaze) * (sf.loose ? 2.2 : sf.snow ? (S.tools ? 0.3 : 1.5) : S.tools ? 1.25 : 1) * (grade < -0.25 ? 1.7 : 1) * (S.stamina < 15 ? 1.6 : 1);
      if (POI.some((q) => q.hut && Math.hypot(q.x - p.x, q.z - p.z) < 30)) risk = 0;
    }
    S.risk = lerp(S.risk, risk * v * s, Math.min(1, dt * 4));          // per second, for the HUD
    if (risk > 0 && Math.random() < risk * v * s * dt) { slip(kind, slopeDeg, sf); return; }
    if (!deep && wd > 0.1) v *= 1 - 0.55 * clamp(wd / 1.3, 0, 1);
    if (S.stamina <= 0.5 && !deep) v *= 0.45;
    v *= 1 - 0.3 * storm;
    let gm = grade, step = 1;
    if (!deep && !S.air && relAmt(p.x, p.z) > 0.02) step = 0, gm = clamp((hAt(p.x + dx * 0.22, p.z + dz * 0.22) - hAt(p.x - dx * 0.06, p.z - dz * 0.06)) / 0.28, -5, 5);      // real steps: quick across the ledge, slow up the riser
    // A step you cannot simply walk up: from the ledge below, a high one takes a heave (strength, once); a very high one stops you
    // until you jump for its lip, or follow the ledge along to where the step runs out.
    if (!step && grade > 0.15 && v > 0 && (kind === 'climb' || kind === 'scramble' || kind === 'steep') && !riserAt(p.x, p.z).on) {
      const r = riserAt(p.x + dx * 0.25, p.z + dz * 0.25), H = r.on ? r.h / REACH : 0;
      if (H >= CFG.jumpStep) {
        v = 0; S.lipT = S.t; S.lipDx = dx; S.lipDz = dz;
        if (S.t - S.warnLip > 7) { S.warnLip = S.t; toast(isTouch ? 'Too high to step up. Tap Jump to go for the lip, or follow the ledge to where the step runs out.' : 'Too high to step up. Jump for the lip (Space), or follow the ledge to where the step runs out.', 4200); }
      } else if (H >= CFG.highStep && Math.hypot(p.x - S.stepX, p.z - S.stepZ) > 0.6) {
        S.stepX = p.x; S.stepZ = p.z; S.stamina = Math.max(0, S.stamina - (1.5 + 3 * (H - CFG.highStep) / (CFG.jumpStep - CFG.highStep)));
        if (!S.toldStep) { S.toldStep = true; toast('A high step: each one takes a little strength. Lower steps are free.', 3400); }
      }
    }
    S.scree = OFF && !SEA && kind === 'walk' && slopeDeg > 22 && !S.air ? clamp((slopeDeg - 22) / 11, 0, 1) : 0;          // loose ground off Earth: near the angle at which it lies, it goes with you
    if (S.scree && gl > 0.01) { const w = S.scree * (S.sprinting ? 3.4 : grade < 0 ? 1.8 : 0.7) * dt; p.x -= (g.x / gl) * w; p.z -= (g.z / gl) * w; if (S.scree > 0.35 && !S.toldScree && quiet) { S.toldScree = true; toast(grade < 0 ? 'Loose ground: it slides with you. Let it carry you, or slow down.' : 'Loose ground: every step slides back a little.', 3200); } }
    const hs = (v * s) / Math.sqrt(1 + gm * gm);
    p.x = clamp(p.x + dx * hs * dt, 30, SIZE - 30); p.z = clamp(p.z + dz * hs * dt, 30, SIZE - 30);
    climber.phase += v * s * dt * (kind === 'climb' ? 2.6 : 1.9);
    const want = (kind === 'climb' || S.faceHold > 0) && gl > 0.01 ? Math.atan2(g.x, g.z) : Math.atan2(dx, dz);
    let dh = want - S.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); S.heading += dh * Math.min(1, dt * 9);
    if (S.air || kind === 'sink') dSt = 0;
    else if (kind === 'swim') dSt = -5.5;
    else if (kind === 'walk') dSt = sprint ? -9 : 7 * altF;
    else if (kind === 'steep') dSt = S.sprinting ? -13 : -1.4;
    else if (kind === 'scramble') dSt = -0.6;
    else if (kind === 'ice') dSt = S.tools ? -1.3 : -5;
    else dSt = -(1.6 + 4.6 * clamp((hardDeg - CFG.climbDeg) / 27, 0, 1)) * (1 + 0.45 * slabK - 0.25 * jointK) * (1 + 0.5 * storm) * (step ? 1 : lerp(0.35, 1, sstep(0.6, 2.2, Math.abs(gm)))) * (1 - 0.45 * (S.grip || 0));      // crossing a ledge costs little; hauling up a riser is the work; good handholds spare the arms
  } else {
    S.sprinting = false; S.risk = 0;
    S.stance = (kind === 'climb' || kind === 'scramble' || kind === 'steep' || kind === 'ice') && localSlope(p.x, p.z) < 40;          // a ledge to stand on
    if (S.stance && kind === 'climb' && !S.toldLedge && S.stamina < stMax() - 8) { S.toldLedge = true; toast('A ledge to stand on. Rest here and your strength comes back.', 3400); }
    dSt = kind === 'swim' ? -4 : kind === 'sink' ? 0 : nearAnchor ? 16 : S.stance ? 11 : kind === 'walk' ? 18 * altF : kind === 'scramble' || kind === 'steep' ? 5 * altF : kind === 'ice' ? (S.tools ? 1.5 : -2) : (slopeDeg < 60 ? 0.8 : -1.8) + 1.6 * (S.grip || 0);      // hanging on good holds, you can nearly rest
    if (kind === 'walk' && !S.cold) S.health = Math.min(CFG.healthMax, S.health + 1.5 * dt);
  }
  if (S.fixed && dSt < 0) dSt *= 0.5;
  if (SEA && S.air) dSt = Math.min(dSt, 0);          // no getting your breath back while the thrusters are carrying you
  S.stamina = clamp(S.stamina + dSt * dt, 0, stMax());
  const ground = hAt(p.x, p.z);
  if (deep) {
    S.air = false; S.vy = 0;
    if (!S.sunk && S.stamina <= 0) { S.sunk = true; toast('Your strength is gone. You are sinking!', 3600); }
    if (S.sunk) {
      p.y = Math.max(ground, p.y - 1.4 * dt); S.health -= 15 * dt;
      if (S.health <= 0) die('You sank and drowned. Back to your last anchor or post.');
    } else p.y = Math.max(ground, lerp(p.y, wl - 1.42, Math.min(1, dt * 5)));
  } else if (S.air) {
    if (SEA) {          // in water: you sink slowly, the thrusters push you up, and the water brakes both
      S.thrustT = Math.max(0, (S.thrustT || 0) - dt);
      const th = (keys.has('Space') || pad.btn[0] || S.thrustT > 0) && S.stamina > 0 && p.y - ground < 60;
      S.vy += ((th ? 5.6 : 0) - 19 * GRAV) * dt; S.vy *= Math.exp(-1.6 * dt);
      if (th) S.stamina = Math.max(0, S.stamina - 6 * dt);
    } else S.vy -= 19 * GRAV * dt;
    p.y += S.vy * dt;
    if (p.y <= ground) {
      const hit = -S.vy; p.y = ground; S.air = false; S.vy = 0;
      if (hit > 12) { S.health -= (hit - 12) * 5; flash(0.4); if (S.health <= 0) die('That landing was too hard. Back to your last anchor or post.'); else toast('Hard landing'); }
    }
  } else { const dy = ground - p.y; p.y = Math.abs(dy) > 1.6 ? ground : p.y + dy * Math.min(1, dt * 16); }
  const inHut = POI.some((q) => q.hut && Math.hypot(q.x - p.x, q.z - p.z) < 30);
  if (kind === 'ice' && !S.tools && !S.air && !inHut) {                 // boots alone do not hold on hard snow
    S.slipT += dt * (S.moving ? 1 : 0.35);
    if (S.t - S.warnIce > 15) { S.warnIce = S.t; toast(isTouch ? 'Hard, steep snow. Tap Axe for crampons and ice axe.' : 'Hard, steep snow. Press X for crampons and ice axe.', 3600); }
    if (S.slipT > 1.8 && !S.fall) startFall(ropedNow ? 'Your boots slipped on the hard snow!' : 'Your boots slipped on the hard snow, and there is no rope!');
  } else S.slipT = Math.max(0, S.slipT - dt);
  if (S.stamina <= 0 && (kind === 'climb' || kind === 'ice') && !S.air && !S.fall) startFall(ropedNow ? 'You slipped!' : 'You slipped, and there is no rope!');
  // night out in the open is cold
  const night = U.uSun.value.y < -0.03;
  if (U.uSun.value.y > 0.1 || SEA) S.warnLamp = false;
  else if (U.uSun.value.y < 0.0 && !S.lamp && !S.warnLamp) { S.warnLamp = true; toast(isTouch ? 'It is getting dark. Tap Lamp for your headlamp.' : 'It is getting dark. J switches your headlamp on.', 4200); }
  if (night && S.summited && !S.done && !SEA) S.nightSeen = true;
  if (night && !inHut && !SEA && MODE.kind !== 'hunted' && (OFF || p.y > 2400)) {          // the hunted have other worries than the cold
    S.health -= 0.38 * (1 + storm) * dt;
    if (!S.warnNight) { S.warnNight = true; toast(OFF ? (isTouch ? `Night: ${WLD.night}. Your suit heater is draining you: get to a shelter.` : `Night: ${WLD.night}. Your suit heater is draining you: get to a shelter and rest (B).`) : isTouch ? 'Night. The cold is draining you: get to a hut.' : 'Night. The cold is draining you: get to a hut and bivouac (B).', 4600); }
    if (S.health <= 0) die(OFF ? 'Your suit heater gave out in the night. Back to your last anchor or post.' : 'You froze in the night. Back to your last anchor or post.');
    else if (S.health < (S.coldAt ?? 101) && S.health < 75) { S.coldAt = S.health > 50 ? 50 : S.health > 25 ? 25 : 0; const h = POI.filter((q) => q.hut).sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0]; toast(`The cold is taking your health. ${h.name} is ${fmtDist(Math.hypot(h.x - p.x, h.z - p.z))} away; or ${isTouch ? 'tap Sleep' : 'press B'} to dig in here until ${AIRLESS ? 'sunrise' : 'morning'}.`, 5200); }
    S.cold = true;
  } else if (!night) S.warnNight = false;
  if (!night || inHut) { S.cold = false; S.coldAt = 101; }
  // huts restock, summit ends the route
  for (const q of POI) {
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (q.hut && d < 30 && S.anchorsLeft < CFG.anchors) { S.anchorsLeft = CFG.anchors; S.respawn.copy(p); S.safe.copy(p); }
    if (q.hut && d < 30 && (AIRLESS ? U.uSun.value.y < 0 : !SEA && (S.hour >= 16 || S.hour <= 5.5)) && S.t - S.warnSleep > 240 && !S.fall) { S.warnSleep = S.t; toast(`${q.name}. ${isTouch ? 'Tap Sleep' : 'Press B'} to sleep until ${AIRLESS ? 'sunrise' : '06:00'}: rested${S.hurt ? ', mended' : ''} and restocked.`, 5200); }
    if (q.summit && d < 14 && !S.summited) {
      S.summited = true; S.summitMs = S.playMs; { let v = [p.x - 1000, p.z], low = 1e9; if (!IO) for (let a = 0; a < 6.28; a += 0.26) { let m = 0; for (const d of [150, 400, 900, 1800]) { const x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d; m += x < 0 || z < 0 || x > SIZE || z > SIZE ? 0 : (hAt(x, z) - p.y) / d; } if (m < low) { low = m; v = [p.x + Math.sin(a), p.z + Math.cos(a)]; } } S.yaw = Math.atan2(v[0] - p.x, v[1] - p.z); S.pitch = IO ? 0.06 : -0.14; }          // turned to the view the card talks about
      S.respawn.copy(p); const logged = logSummit();
      if (SEA) showCard(`Inner-wall crest · ${Math.round(-q.y).toLocaleString('en').replace(',', ' ')} m deep`, 'Top of the climb', `You climbed out of the Challenger Deep in ${fmtTime(S.summitMs)}: ${Math.round(q.y - POI[0].y).toLocaleString('en').replace(',', ' ')} m up the inner wall of the Mariana Trench. Above you is still ${(-q.y / 1000).toFixed(1)} km of water. To the north the wall keeps rising, all the way to the Mariana Islands and Guam. On the way you found ${sea ? sea.species.filter((q) => seen.has(q.name)).length : 0} of the ${sea ? sea.species.length : 15} kinds of animal that live down here. Now get back down to the lander base.`, 'Start down');
      else if (IO) showCard(`Boösaule · ${Math.round(q.y).toLocaleString('en').replace(',', ' ')} m`, 'Summit', `You climbed the highest mountain on Io in ${fmtTime(S.summitMs)}: ${Math.round(q.y - POI[0].y).toLocaleString('en').replace(',', ' ')} m from base camp, ${Math.round(q.y / 1000)} km above the plains. Look west: Jupiter, which was hidden behind the mountain the whole way up, now stands clear of the horizon. Every Io afternoon the sun sets behind it: stay, and watch it go.`, 'Start down', true);
      else if (MOON) showCard(`Hadley Delta · ${Math.round(q.y).toLocaleString('en').replace(',', ' ')} m`, 'Summit', `You climbed Hadley Delta in ${fmtTime(S.summitMs)}: ${Math.round(q.y - POI[0].y).toLocaleString('en').replace(',', ' ')} m up from Falcon's landing site. Below you Hadley Rille winds across the plain; over it stands Mons Hadley, and above everything hangs the Earth. Now get back down to Hadley Base. The rover can take you: call it from the high cache.`, 'Start down');
      else if (OFF) showCard(`Rim · ${Math.round(q.y).toLocaleString('en').replace(',', ' ')} m`, 'Top of the escarpment', `You climbed the Olympus Mons escarpment in ${fmtTime(S.summitMs)}: ${Math.round(q.y - POI[0].y).toLocaleString('en').replace(',', ' ')} m up from the plains. Behind you the volcano keeps rising, gently, for another 250 km to the caldera at 21 km. Now get back down to base camp before the night cold.`, 'Start down');
      else showCard('Gipfel · 4 476 m', 'Summit', `You stood on top of the Matterhorn after ${fmtTime(S.summitMs)}. That is half the climb: now get back down to the Hörnli hut before dark. The rope (${isTouch ? 'Rope button' : 'R'}) gets you down the steep steps.`, 'Start down');
      $('sumP').textContent += `\n${logged}`;
    }
    if (q === (OFF ? POI[0] : POI[1]) && S.summited && !S.done && d < 30) {
      S.done = true; const ms = S.playMs, logged = logDone();
      showCard(OFF ? `${POI[0].name} · ${Math.round(SEA ? -POI[0].y : POI[0].y).toLocaleString('en').replace(',', ' ')} m${SEA ? ' deep' : ''}` : 'Hörnlihütte · 3 260 m', 'Down safe', `Up and back in ${fmtTime(ms)} (summit after ${fmtTime(S.summitMs)}). Falls: ${S.falls}. Rescues: ${S.rescues}. Anchors placed: ${S.anchorsUsed}. ${SEA ? 'Sonar pings: ' + (S.pings || 0) : `Back before dark: ${S.nightSeen || S.nights ? 'no' : 'yes'}`}${S.nights ? `, after ${S.nights} night${S.nights > 1 ? 's' : ''} in a hut` : ''}.\n${logged}`, 'Keep exploring');
    }
  }
}

function animateClimber(dt) {
  const c = climber, g = c.group, p = S.pos;
  g.visible = S.mode !== 'title' && !(S.fp && S.mode === 'play');
  g.position.copy(p); g.rotation.y = S.heading;
  const fov = PREF.fov + (S.sprinting && S.mode === 'play' ? 8 : 0);
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = lerp(camera.fov, fov, Math.min(1, dt * 5)); camera.updateProjectionMatrix(); }
  const k = S.moveKind === 'steep' ? 'walk' : S.moveKind, sw = Math.sin(c.phase), amp = S.moving ? 1 : 0;
  let lean = 0, armBase = 0, armAmp = 0.55, legAmp = 0.65;
  if (k === 'climb') { lean = clamp((90 - S.slopeDeg) * DEG - 0.06, 0.05, 0.72); armBase = -2.5; armAmp = 0.45; legAmp = 0.5; }            // body lies along the wall, not into it
  else if (k === 'tree') { lean = 0.06; armBase = -2.3; armAmp = 0.5; legAmp = 0.55; }
  else if (k === 'scramble') { lean = 0.3; armBase = -0.9; armAmp = 0.5; }
  else if (k === 'fall') { lean = -0.6; armBase = -2.2; }
  else if (k === 'ice') { lean = clamp((90 - S.slopeDeg) * DEG - 0.25, 0.1, 0.7); armBase = -2.2; armAmp = 0.5; legAmp = 0.45; }
  else if (k === 'rappel') { lean = -0.45; armBase = -1.1; armAmp = 0.08; legAmp = 0.45; }
  else if (k === 'swim') { lean = 1.2; armBase = -2.7; armAmp = 0.9; legAmp = 0.35; }
  else if (k === 'sink') { lean = 0.1; armBase = -2.9; armAmp = 0.2; legAmp = 0.2; }
  else if (k === 'drive') { armBase = -0.75; armAmp = 0; legAmp = 0; }
  const moveAmp = k === 'swim' ? 1 : amp;
  if (k === 'swim' && !S.moving) c.phase += dt * 3;
  g.rotation.x = lerp(g.rotation.x, lean, Math.min(1, dt * 8));
  c.off = lerp(c.off || 0, k === 'climb' ? 0.34 * clamp((S.slopeDeg - 50) / 22, 0, 1) : 0, Math.min(1, dt * 8));          // stand off steep rock so the body is not buried in it
  g.position.x -= Math.sin(S.heading) * c.off; g.position.z -= Math.cos(S.heading) * c.off;
  c.armL.rotation.x = lerp(c.armL.rotation.x, armBase + sw * armAmp * moveAmp, 0.3); c.armR.rotation.x = lerp(c.armR.rotation.x, armBase - sw * armAmp * moveAmp, 0.3);
  const legBase = k === 'rappel' ? -0.95 : k === 'drive' ? -1.45 : 0, cw = Math.cos(c.phase);
  c.legL.rotation.x = legBase - sw * legAmp * moveAmp; c.legR.rotation.x = legBase + sw * legAmp * moveAmp;
  c.shinL.rotation.x = 0.1 + Math.max(0, cw) * legAmp * 1.2 * moveAmp; c.shinR.rotation.x = 0.1 + Math.max(0, -cw) * legAmp * 1.2 * moveAmp;
  const eb = k === 'climb' || k === 'ice' || k === 'tree' ? 0.9 : k === 'rappel' ? 1.1 : k === 'scramble' ? 0.7 : k === 'swim' ? 0.3 : 0.45;
  c.foreL.rotation.x = -(eb + sw * 0.35 * moveAmp); c.foreR.rotation.x = -(eb - sw * 0.35 * moveAmp);
  if (k === 'drive') { c.shinL.rotation.x = c.shinR.rotation.x = 1.25; }
  c.axeHand.visible = S.tools; c.axePack.visible = !S.tools;
  if (k === 'fall') g.rotation.z += dt * 5; else g.rotation.z = 0;
  if (k === 'drive' && S.drive) { g.quaternion.copy(rover.group.quaternion); g.position.set(0.38, 0.02, -0.25).applyQuaternion(g.quaternion).add(rover.group.position); }          // in the left-hand seat
  U.uPlayer.value.copy(p);
  U.uCast.value[0].set(p.x, p.y, p.z, S.mode === 'title' ? 0 : 1.8);
  U.uCast.value[1].set(yeti.pos.x, yeti.pos.y, yeti.pos.z, yeti.placed && !yeti.stun ? 3.2 : 0);
  const a = S.mode === 'play' && roped();
  rope.visible = !!a;
  if (a) updateRope(a, p);
}

// Keep a camera off the rock: on a wall a point can be well above the ground below it and still be inside the face,
// so step it out along the fall line until it has real clearance. Otherwise the near plane cuts into the mountain.
function keepOff(v, min) {
  for (let i = 0; i < 4; i++) {
    const cg = gradAt(v.x, v.z), cl = Math.hypot(cg.x, cg.z); if (cl < 0.3) return;
    const nl = Math.sqrt(1 + cl * cl), perp = (v.y - hAt(v.x, v.z)) / nl; if (perp >= min) return;
    const d = Math.min(1.5, (min - perp) * nl / cl + 0.02); v.x -= (cg.x / cl) * d; v.z -= (cg.z / cl) * d;
  }
}
function updateCamera(dt) {
  const p = S.pos;
  if (S.mode === 'title') {
    if (IO) {          // off the summit, looking past it to the west, where Jupiter sits on the horizon
      const P = meta.pois, a = S.orbit, rx = P.rim[0], rz = P.rim[1];
      camera.position.set(rx + 5200 + Math.sin(a) * 1600, 17400 + Math.sin(a * 0.7) * 300, rz + 3800 + Math.cos(a) * 1200);
      camera.position.y = Math.max(camera.position.y, hAt(camera.position.x, camera.position.z) + 200);
      camera.lookAt(rx - 30000, 17400, rz - 400);
      return;
    }
    if (MOON) {          // over the plain beside Falcon, looking up at Hadley Delta with the Earth above
      const P = meta.pois, a = S.orbit, bx = P.base[0], bz = P.base[1];
      camera.position.set(bx - 1800 + Math.sin(a) * 1500, -1100 + Math.sin(a * 0.7) * 250, bz - 2600 + Math.cos(a) * 600);
      camera.position.y = Math.max(camera.position.y, hAt(camera.position.x, camera.position.z) + 150);
      camera.lookAt(P.rim[0], 900, P.rim[1]);
      return;
    }
    if (SEA && wrecks) {          // drift slowly round the wreck; the sonar pings paint it out of the dark
      const w = wrecks.sites[2], a = S.orbit * 0.6;
      camera.position.set(w.x + Math.sin(a) * 60, 0, w.z + Math.cos(a) * 60);
      camera.position.y = Math.max(w.y + 14 + Math.sin(a * 1.3) * 4, hAt(camera.position.x, camera.position.z) + 6);
      camera.lookAt(w.x, w.y + 3, w.z);
      return;
    }
    if (OFF) {          // swing along the foot of the escarpment, looking up the face
      const P = meta.pois, a = S.orbit, cx = (P.base[0] + P.rim[0]) / 2, cz = (P.base[1] + P.rim[1]) / 2;
      camera.position.set(cx - 7200 + Math.sin(a) * 2600, 2300 + Math.sin(a * 0.7) * 400, cz - 7200 - Math.sin(a) * 2600);
      camera.position.y = Math.max(camera.position.y, hAt(camera.position.x, camera.position.z) + 300);
      camera.lookAt(cx + 600, 2900, cz + 600);
      return;
    }
    const s = meta.pois.summit, a = S.orbit, R = 2500;
    camera.position.set(s[0] + 500 + Math.sin(a) * R, 3650 + Math.sin(a * 0.7) * 150, s[1] - 500 + Math.cos(a) * R * 0.8 - 700);
    camera.position.y = Math.max(camera.position.y, hAt(camera.position.x, camera.position.z) + 120);
    camera.lookAt(s[0], 3950, s[1]);
    return;
  }
  const cp = Math.cos(S.pitch), fx = Math.sin(S.yaw) * cp, fy = Math.sin(S.pitch), fz = Math.cos(S.yaw) * cp;
  if (S.mode === 'fly') {
    let ix = 0, iz = 0, iy = 0;
    if (keys.has('KeyW')) iz += 1; if (keys.has('KeyS')) iz -= 1; if (keys.has('KeyD')) ix += 1; if (keys.has('KeyA')) ix -= 1;
    if (keys.has('Space') || pad.btn[0]) iy += 1; if (keys.has('KeyC') || pad.btn[1]) iy -= 1;
    ix += touch.mx + pad.mx; iz += touch.mz + pad.mz;
    const v = (keys.has('ShiftLeft') || pad.btn[7] ? 420 : 110) * dt, f = S.flyPos;
    f.x += (fx * iz - Math.cos(S.yaw) * ix) * v; f.y += (fy * iz + iy) * v; f.z += (fz * iz + Math.sin(S.yaw) * ix) * v;
    f.x = clamp(f.x, -1500, SIZE + 1500); f.z = clamp(f.z, -1500, SIZE + 1500);
    f.y = clamp(f.y, hAt(f.x, f.z) + 2.5, 7500);
    camera.position.copy(f); camera.lookAt(f.x + fx, f.y + fy, f.z + fz);
    return;
  }
  if (S.fp && S.drive) {          // from the left-hand seat; the view leans with the car
    const q = rover.group.quaternion; _v1.set(0.38, 1.66, -0.32).applyQuaternion(q).add(rover.group.position);
    camera.position.copy(_v1); camera.up.set(0, 1, 0).lerp(_v2.copy(rover.n), 0.6).normalize();
    const side = Math.sin(S.yaw) * rover.n.x + Math.cos(S.yaw) * rover.n.z;          // nose up or down with the slope
    camera.lookAt(_v1.x + fx, _v1.y + fy - side * cp / Math.max(rover.n.y, 0.5), _v1.z + fz); camera.up.set(0, 1, 0);
    S.near += (0.12 - S.near) * Math.min(1, dt * 6); if (Math.abs(camera.near - S.near) > 0.004) { camera.near = S.near; camera.updateProjectionMatrix(); }
    return;
  }
  if (S.fp) {            // eyes of the climber, with a step bob
    S.bob = lerp(S.bob, S.moving && !S.air && !S.fall ? 1 : 0, Math.min(1, dt * 8));
    const k = S.bob * (S.moveKind === 'climb' ? 0.6 : S.sprinting ? 1.7 : 1);
    const by = Math.sin(climber.phase * 2) * 0.055 * k, bx = Math.cos(climber.phase) * 0.04 * k;
    let ex = p.x - Math.cos(S.yaw) * bx, ez = p.z + Math.sin(S.yaw) * bx, ey = p.y + 1.68 + by, vx = fx, vy = fy, vz = fz;
    const fi = S.faceIn * S.faceIn * (3 - 2 * S.faceIn);
    if (fi > 0.001) {            // facing in: the view swings round to the slope and the body leans onto it, hands on the rock
      let d = S.faceYaw - S.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      if (S.faceSign > 0 && d < -1) d += 6.2832; else if (S.faceSign < 0 && d > 1) d -= 6.2832;
      const yaw = S.yaw + d * fi, pitch = lerp(S.pitch, -0.34 + 0.3 * S.pitch, fi), c2 = Math.cos(pitch);
      vx = Math.sin(yaw) * c2; vy = Math.sin(pitch); vz = Math.cos(yaw) * c2;
      ex += Math.sin(S.faceYaw) * 0.8 * fi; ez += Math.cos(S.faceYaw) * 0.8 * fi;
      const fy0 = hAt(ex, ez); S.faceY = Math.abs(fy0 - (S.faceY || 0)) > 2.5 ? fy0 : lerp(S.faceY, fy0, Math.min(1, dt * 9));      // eased, so a step ahead does not jolt the view
      ey = lerp(ey, S.faceY + 0.78 + by * 0.5, fi);
    }
    ey = Math.max(ey, hAt(ex, ez) + 0.45);
    _v1.set(ex, ey, ez); keepOff(_v1, 0.4); ex = _v1.x; ez = _v1.z;
    const nr = S.slopeDeg > 38 || fi > 0.01 || S.fall || S.rap || S.tree || S.deep ? 0.1 : 0.3;      // (and in the water, which laps just under your chin)            // steep ground is at arm's length: pull the near plane in
    S.near += (nr - S.near) * Math.min(1, dt * 6);
    if (Math.abs(camera.near - S.near) > 0.004) { camera.near = S.near; camera.updateProjectionMatrix(); }
    camera.position.set(ex, ey, ez); camera.lookAt(ex + vx, ey + vy, ez + vz); camera.rotateZ(bx * 0.35);
    return;
  }
  const nr3 = S.slopeDeg > 38 ? 0.2 : 0.5; S.near += (nr3 - S.near) * Math.min(1, dt * 6);
  if (Math.abs(camera.near - S.near) > 0.004) { camera.near = S.near; camera.updateProjectionMatrix(); }
  const tx = p.x, ty = p.y + 1.55, tz = p.z;
  let d = S.dist;
  for (let i = 1; i <= 10; i++) {            // pull in if the mountain is in the way
    const t = (S.dist * i) / 10, y = ty - fy * t;
    if (hAt(tx - fx * t, tz - fz * t) + 0.5 > y) { d = Math.max(1.2, t - S.dist / 10); break; }
  }
  _v1.set(tx - fx * d, ty - fy * d, tz - fz * d);
  _v1.y = Math.max(_v1.y, hAt(_v1.x, _v1.z) + 0.6);
  if (!S.sunk) _v1.y = Math.max(_v1.y, waterLevelAt(_v1.x, _v1.z) + 0.35);
  if (S.camPos.lengthSq() === 0) S.camPos.copy(_v1); else S.camPos.lerp(_v1, Math.min(1, dt * 14));
  camera.position.copy(S.camPos); keepOff(camera.position, 0.55); camera.position.y = Math.max(camera.position.y, hAt(camera.position.x, camera.position.z) + 0.6);
  camera.lookAt(tx, ty, tz);
}

// ───────────────────────── the wanderers: planets, satellites, shooting stars, northern lights ─────────────────────────
// Planets from their orbits (JPL's approximate elements, good to a fraction of a degree in our century): semi-major axis, eccentricity,
// inclination, mean longitude, longitude of perihelion, node; then how each changes per century. Like the moon, a planet is placed at its
// real distance along the ecliptic from the game's mid-August sun, for the date the climb has reached.
const PLANETS = [
  { name: 'Mercury', el: [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593], rate: [0, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081], bv: 0.9 },
  { name: 'Venus', el: [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255], rate: [0, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418], bv: 0.75 },
  { name: 'Mars', el: [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891], rate: [0, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343], bv: 1.45 },
  { name: 'Jupiter', el: [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], rate: [0, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106], bv: 0.85 },
  { name: 'Saturn', el: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], rate: [0, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794], bv: 1.0 },
];
const EARTH = { el: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], rate: [0, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0] };
function helio(p, T, o) {      // where a planet is around the sun, in AU, in the plane of the ecliptic
  const a = p.el[0], e = p.el[1] + p.rate[1] * T, I = (p.el[2] + p.rate[2] * T) * DEG, wb = p.el[4] + p.rate[4] * T, Om = (p.el[5] + p.rate[5] * T) * DEG;
  const M = ((((p.el[3] + p.rate[3] * T - wb) % 360) + 540) % 360 - 180) * DEG;
  let E = M; for (let i = 0; i < 7; i++) E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E), w = wb * DEG - Om;
  const cw = Math.cos(w), sw = Math.sin(w), cO = Math.cos(Om), sO = Math.sin(Om), cI = Math.cos(I), sI = Math.sin(I);
  o[0] = (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp;
  o[1] = (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp;
  o[2] = sw * sI * xp + cw * sI * yp;
}
const _he = [0, 0, 0], _hp = [0, 0, 0];
function planetsAt(d) {        // d: days since J2000.0. Fills in each planet's elongation from the sun (degrees, east positive), latitude and magnitude
  const T = d / 36525;
  helio(EARTH, T, _he);
  const R = Math.hypot(_he[0], _he[1], _he[2]), ls = Math.atan2(-_he[1], -_he[0]);
  for (const p of PLANETS) {
    helio(p, T, _hp);
    const r = Math.hypot(_hp[0], _hp[1], _hp[2]), gx = _hp[0] - _he[0], gy = _hp[1] - _he[1], gz = _hp[2] - _he[2], D = Math.hypot(gx, gy, gz);
    p.elong = ((((Math.atan2(gy, gx) - ls) / DEG) % 360) + 360) % 360; p.beta = Math.asin(gz / D);
    const al = Math.acos(clamp((r * r + D * D - R * R) / (2 * r * D), -1, 1)) / DEG, m5 = 5 * Math.log10(r * D);      // phase angle: how much of the lit side faces us
    p.mag = p.name === 'Mercury' ? -0.42 + m5 + 0.0380 * al - 0.000273 * al * al + 0.000002 * al * al * al
      : p.name === 'Venus' ? -4.40 + m5 + 0.0009 * al + 0.000239 * al * al - 0.00000065 * al * al * al
      : p.name === 'Mars' ? -1.52 + m5 + 0.016 * al : p.name === 'Jupiter' ? -9.40 + m5 + 0.005 * al : -9.2 + m5 + 0.044 * al;
  }
}
function planetLine() {        // for the evening's journal
  planetsAt(S.moonT);
  const up = PLANETS.filter((p) => p.mag < 1.6 && p.elong > 16 && p.elong < 344), nm = (a) => a.map((p) => p.name).join(', ');
  const eve = up.filter((p) => p.elong < 150), all = up.filter((p) => p.elong >= 150 && p.elong <= 210), morn = up.filter((p) => p.elong > 210);
  const parts = [];
  if (eve.length) parts.push(`${nm(eve)} after dusk`); if (all.length) parts.push(`${nm(all)} all night`); if (morn.length) parts.push(`${nm(morn)} before dawn`);
  return parts.length ? `Planets: ${parts.join('; ')}.` : '';
}
// Satellites: low orbits a few hundred kilometres up, each crossing in a few minutes. One shows only while it is still in sunlight and the
// climber is in the dark, so they belong to the hours after dusk and before dawn, and fade out in mid-sky as they enter the Earth's shadow.
const RE = 6371, NW = PLANETS.length + 2;
const sats = [0, 1].map(() => ({ on: false, c: new THREE.Vector3(), t: new THREE.Vector3(), phi: 0, h: 550, m0: 2 }));
let wanderPts = null, satWait = 20, planetD = -1e9;
const meteors = []; let meteorWait = 6;
const _w1 = new THREE.Vector3(), _w2 = new THREE.Vector3(), _w3 = new THREE.Vector3();
function makeWanderers() {
  const geo = new THREE.BufferGeometry(), pos = new Float32Array(NW * 3), inf = new Float32Array(NW * 3);
  for (let i = 0; i < NW; i++) { pos[i * 3 + 1] = -1; inf[i * 3] = 30; inf[i * 3 + 1] = i < PLANETS.length ? PLANETS[i].bv : 0.55; inf[i * 3 + 2] = -1; }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aInfo', new THREE.BufferAttribute(inf, 3));
  wanderPts = new THREE.Points(geo, new THREE.ShaderMaterial({ vertexShader: SH.STAR_VS, fragmentShader: SH.STAR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise'), uStarPx: { value: 1 } } }));
  wanderPts.frustumCulled = false; wanderPts.renderOrder = 11; scene.add(wanderPts);
  const mg = new THREE.BufferGeometry();
  mg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3)); mg.setIndex([0, 1, 2, 0, 2, 3]);
  for (let i = 0; i < 2; i++) {
    const mesh = new THREE.Mesh(mg, new THREE.ShaderMaterial({ vertexShader: SH.METEOR_VS, fragmentShader: SH.METEOR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { ...pick('uSun', 'uSunCol', 'uTime', 'uFog', 'uStorm', 'uNoise'), uHead: { value: new THREE.Vector3(0, 1, 0) }, uTail: { value: new THREE.Vector3(0, 1, 0) }, uRes: { value: new THREE.Vector2(1, 1) },
        uI: { value: 0 }, uW: { value: 2 }, uCol: { value: new THREE.Vector3(1, 1, 1) } } }));
    mesh.frustumCulled = false; mesh.renderOrder = 11; mesh.visible = false; scene.add(mesh);
    meteors.push({ mesh, on: false, a: new THREE.Vector3(), b: new THREE.Vector3(), t: 0, dur: 0.5, I: 1 });
  }
}
function spawnSat(s) {
  const g = Math.pow(Math.random(), 1.5) * 13 * DEG, ps = Math.random() * Math.PI * 2;      // how far off overhead the pass comes, and on which side
  s.c.set(Math.sin(g) * Math.cos(ps), Math.cos(g), Math.sin(g) * Math.sin(ps)); s.t.set(-Math.sin(ps), 0, Math.cos(ps));
  if ((s.t.x < 0) === (Math.random() < 0.8)) s.t.negate();                                  // most go west to east
  s.h = 420 + 500 * Math.random(); s.phi = -0.8 * Math.acos(RE / (RE + s.h)); s.m0 = 0.1 + 2.3 * Math.random(); s.on = true;
}
function spawnMeteor(m, bright) {
  // mid August is the Perseids: most streaks run away from a point in Perseus, the rest come from anywhere
  const rad = _w1.set(Math.cos(58 * DEG) * Math.cos(48 * DEG), Math.sin(58 * DEG), Math.cos(58 * DEG) * Math.sin(48 * DEG)).applyMatrix3(U.uStarM.value);
  const a = m.a, fw = camera.getWorldDirection(_w2);
  for (let i = 0; i < 12; i++) {
    a.set(Math.random() * 2 - 1, Math.random(), Math.random() * 2 - 1); if (a.lengthSq() > 1 || a.lengthSq() < 0.01) continue;
    a.normalize(); if (i < 6 && fw.y > -0.3) a.addScaledVector(fw, 1.1).normalize();      // more often than not, somewhere the climber is looking
    if (a.y > 0.14) break;
  }
  if (a.y <= 0.14) a.set(0.3, 0.8, -0.5).normalize();
  const perseid = Math.random() < 0.7 && rad.y > -0.1, tg = _w3;
  if (perseid) tg.copy(a).multiplyScalar(a.dot(rad)).sub(rad); else tg.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5), tg.addScaledVector(a, -a.dot(tg));
  const sl = tg.length(); if (sl < 0.05) tg.set(a.z, 0, -a.x).normalize(); else tg.multiplyScalar(1 / sl);
  const len = (perseid ? (7 + 15 * Math.random()) * Math.max(0.3, sl) : 5 + 11 * Math.random()) * DEG;
  m.b.copy(a).multiplyScalar(Math.cos(len)).addScaledVector(tg, Math.sin(len)).normalize();
  m.t = 0; m.dur = 0.3 + 0.55 * Math.random(); m.I = bright || 0.5 + 5.5 * Math.pow(Math.random(), 4); m.on = true; m.mesh.visible = true;
  const k = Math.random(); m.mesh.material.uniforms.uCol.value.set(lerp(0.85, 1.0, k), 1.0, lerp(0.92, 0.80, k));
}
function updateWanderers(dt, u, st) {
  if (!wanderPts) return;
  const geo = wanderPts.geometry, pos = geo.attributes.position.array, inf = geo.attributes.aInfo.array, np = PLANETS.length;
  wanderPts.material.uniforms.uStarPx.value = renderer.getPixelRatio() * clamp(innerHeight / 800, 0.85, 1.6);
  if (Math.abs(S.moonT - planetD) > 0.004) {
    planetD = S.moonT; planetsAt(planetD);
    for (let i = 0; i < np; i++) {
      const p = PLANETS[i], lam = SUN_LON + p.elong * DEG, cb = Math.cos(p.beta), sb = Math.sin(p.beta);
      pos[i * 3] = cb * Math.cos(lam); pos[i * 3 + 1] = cb * Math.sin(lam) * Math.sin(ECL) + sb * Math.cos(ECL); pos[i * 3 + 2] = cb * Math.sin(lam) * Math.cos(ECL) - sb * Math.sin(ECL);      // the catalogue's frame: pole on y
      inf[i * 3] = p.mag;
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.aInfo.needsUpdate = true;
  }
  // satellites
  const dark = u < -0.09 && st < 0.5, sun = U.uSun.value, e = U.uStarM.value.elements;
  satWait -= dt;
  if (satWait <= 0) { satWait = 35 + 70 * Math.random(); const s = dark && S.mode !== 'title' && sats.find((q) => !q.on); if (s) spawnSat(s); }
  for (let i = 0; i < sats.length; i++) {
    const s = sats[i], j = (np + i) * 3; let mag = 30;
    if (s.on) {
      const r = RE + s.h; s.phi += dt * (PREF.nightFast ? 7 : 2.5) * Math.sqrt(398600 / (r * r * r));      // faster than life, to suit the game's short nights
      const cp = Math.cos(s.phi) * r, sp = Math.sin(s.phi) * r, px = s.c.x * cp + s.t.x * sp, py = s.c.y * cp + s.t.y * sp, pz = s.c.z * cp + s.t.z * sp;
      const dx = px, dy = py - RE, dz = pz, dist = Math.hypot(dx, dy, dz), wx = dx / dist, wy = dy / dist, wz = dz / dist;
      if (wy < 0.05 && s.phi > 0) s.on = false;
      const ps = px * sun.x + py * sun.y + pz * sun.z, lit = ps > 0 ? 1 : sstep(RE - 10, RE + 30, Math.sqrt(Math.max(0, r * r - ps * ps)));      // out of the Earth's shadow?
      mag = s.m0 + 5 * Math.log10(dist / 600) + (1 - lit) * 15;
      pos[j] = e[0] * wx + e[1] * wy + e[2] * wz; pos[j + 1] = e[3] * wx + e[4] * wy + e[5] * wz; pos[j + 2] = e[6] * wx + e[7] * wy + e[8] * wz;      // back into the catalogue's frame, which the star shader turns
      geo.attributes.position.needsUpdate = true;
    }
    if (inf[j] !== mag) { inf[j] = mag; geo.attributes.aInfo.needsUpdate = true; }
  }
  // shooting stars
  const nightK = (1 - sstep(-0.2, -0.1, u)) * (1 - st);
  meteorWait -= dt * nightK;
  if (meteorWait <= 0) { meteorWait = 5 - 14 * Math.log(1 - Math.random() * 0.98); const m = !reduceMotion && S.mode !== 'title' && meteors.find((q) => !q.on); if (m) spawnMeteor(m); }
  for (const m of meteors) {
    if (!m.on) continue;
    m.t += dt;
    const un = m.mesh.material.uniforms, k = m.t / m.dur, fade = 0.28;
    if (k > 1 + fade / m.dur) { m.on = false; m.mesh.visible = false; un.uI.value = 0; continue; }
    const kh = Math.min(1, k), kt = clamp(k - 0.42 + Math.max(0, k - 1) * 1.6, 0, kh);
    un.uHead.value.copy(m.a).lerp(m.b, kh).normalize(); un.uTail.value.copy(m.a).lerp(m.b, kt).normalize();
    un.uI.value = m.I * nightK * Math.min(1, k * 5) * (k > 1 ? Math.max(0, 1 - (m.t - m.dur) / fade) : 1);
    renderer.getDrawingBufferSize(un.uRes.value); un.uW.value = renderer.getPixelRatio() * clamp(1.3 + 0.35 * m.I, 1.4, 3.2);
  }
  // northern lights: a storm strong enough to reach Zermatt comes on about one night in twelve, for a couple of hours around midnight
  const hp = (S.hour + 12) % 24, id = Math.round(S.moonT - hp / 24);                         // the same number from noon to noon
  const on = !OFF && (S.auroraForce || rh21(id, 777) < 0.08);
  U.uAurora.value = on ? Math.exp(-Math.pow((hp - (10.3 + 3.5 * rh21(id, 5))) / 1.4, 2)) * (0.65 + 0.35 * rh21(id, 9)) : 0;
  if (U.uAurora.value > 0.4 && u < -0.15 && st < 0.3 && S.mode === 'play' && S.auroraTold !== id) { S.auroraTold = id; toast('Northern lights! A rare solar storm glows red and green low in the north.', 6500); }
}

// ───────────────────────── sun, weather ─────────────────────────
const clockRate = (sunY) => PREF.time / 3600 * (sunY < -0.08 && PREF.nightFast ? 14 : 1);       // game hours per real second: the nights run fast
function updateSky(dt) {
  if (S.mode !== 'title' || !reduceMotion) {
    let rate = clockRate(U.uSun.value.y);
    if (MODE.kind !== 'climb') rate = MODE.rate(rate); else { if (keys.has('KeyT')) rate = 1.6; if (keys.has('KeyG')) rate = -1.6; }
    if (S.mode === 'title') rate = 0;
    S.hour = (S.hour + rate * dt + 24) % 24; S.moonT += rate * dt / 24;
  }
  if (AIRLESS && !(S.moonT > 1)) S.moonT = MOON_T0;
  const lat = (OFF ? WLD.lat : 45.98) * DEG, dec = (MOON ? 1.2 : IO ? 0 : 15) * DEG, w = AIRLESS ? lunarW() : (S.hour - 12) * 15 * DEG;
  const e = -Math.cos(dec) * Math.sin(w), n = Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(w), u = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(w);
  U.uSun.value.set(e, u, -n).normalize();
  const W = S.w, T = WX[S.wx], kw = Math.min(1, dt * 0.22);
  for (const key in W) W[key] = lerp(W[key], T[key], kw);
  if (S.mode !== 'title') { S.wxTimer -= dt * wxSpeed(); if (S.wxTimer <= 0) { wxFill(); const n = S.wxQ.shift(); setWeather(n.k, false, n.d); } }
  // fresh snow builds up in a storm and melts back in the sun
  S.snowAdd = OFF ? 0 : clamp(S.snowAdd + dt * (W.snow > 0.6 ? 1 / 140 : -(0.3 + Math.max(0, u)) / 500), 0, 1);
  U.uSnowAdd.value = S.snowAdd;
  const st = W.dim, day = sstep(-0.06, 0.08, u), warm = Math.pow(sstep(0, 0.6, u), 0.8), I = 3.3 * day * (1 - 0.9 * st);
  if (SEA) U.uSunCol.value.set(0, 0, 0);          // no daylight gets below about 1 000 m
  else if (AIRLESS) { const J = (IO ? 3.0 * (1 - jupiterCover()) : 3.6) * sstep(-0.012, 0.012, u); U.uSunCol.value.set(J, J * 0.985, J * 0.96); }          // (on Io the sun is five times further off, but your eyes adjust; it goes out when it passes behind Jupiter)          // no air at all: a white sun from the moment it clears the horizon
  else if (OFF) U.uSunCol.value.set(I * 0.92, I * lerp(0.80, 0.88, warm), I * lerp(0.70, 0.80, warm));          // thin air: a whiter sun, even low down
  else U.uSunCol.value.set(I, I * lerp(0.36, 0.95, warm), I * lerp(0.12, 0.86, warm));
  U.uStorm.value = st;
  U.uFog.value.set(Math.exp(W.fog) * (1 + W.snow * (0.9 * S.gust + 0.3 * Math.sin(S.t * 0.23) * Math.sin(S.t * 0.071))), W.ff);      // in a storm the murk thickens with every gust
  U.uCloud.value = W.cloud;
  S.shaft = AIRLESS || SEA ? 0 : sstep(0.0, 0.14, u) * (1 - st) * (1 - 0.55 * W.cloud);          // shafts need air to show in
  updateStars(); updateMoon(u, st, W.cloud); updateWanderers(dt, u, st);
  // snowfall: the wind carries it, so its drift is summed here: a gust then bends the streaks instead of jumping the flakes
  const wg = W.wind + 0.6 * S.gust, ws = 2 + 13 * wg, SU = snowMat.uniforms;
  if (SEA) SU.uWindV.value.set(0.05, 0, 0.02); else SU.uWindV.value.set(ws * 0.95, 0, ws * 0.31);          // in the Deep only a slow current moves the water
  SU.uDrift.value.addScaledVector(SU.uWindV.value, dt);
  SU.uAmount.value = SEA ? 0.34 : sstep(0.08, 0.85, W.snow);
  SU.uView.value.set(camera.aspect, renderer.domElement.height);
  U.uBlow.value = sstep(0.55, 1.05, wg);                                     // loose snow runs over the surface in a gale
  SU.uSpin.value = U.uBlow.value * Math.max(sstep(0.1, 0.4, S.snowAdd), sstep(2850, 3050, camera.position.y));
  if (wayMesh) wayMesh.material.color.copy(wayMesh.userData.c).multiplyScalar(clamp(Math.max(U.uSunCol.value.y / 3, 0) + 0.02, 0, 1));          // trodden earth, lit like the rest
  if (banner) { const q = banner.material.uniforms, w = clamp((W.wind - 0.12) / 0.5, 0, 1) * (1 - W.snow), v = U.uWind.value, l = Math.hypot(v.x, v.y) || 1; q.uAmt.value += (w * 0.9 + 0.1 * (1 - W.snow) - q.uAmt.value) * Math.min(1, dt * 0.3); q.uDir.value.set(v.x / l, v.y / l); q.uPhase.value += dt * (0.02 + 0.05 * W.wind); q.uScr.value = renderer.domElement.height; }
  if (sunLight) {
    const vis = sunVisible(S.pos.x, S.pos.y, S.pos.z);
    const mc = U.uMoonCol.value;
    sunLight.position.copy(S.pos).addScaledVector(U.uLight.value, 50); sunLight.target.position.copy(S.pos);
    sunLight.color.setRGB(U.uSunCol.value.x + mc.x, U.uSunCol.value.y + mc.y, U.uSunCol.value.z + mc.z); sunLight.intensity = vis * 0.9;
    hemi.intensity = SEA ? 0.04 : AIRLESS ? 0.05 + 0.25 * sstep(-0.01, 0.2, u) : 0.25 + 1.9 * day * (1 - 0.5 * st) + 0.3 * U.uMoon.value.w;          // the Moon: no sky light, only what bounces off the ground
  }
  if (AIRLESS || SEA) wind.set(SEA ? 0.025 : 0); else wind.set(0.03 + 0.10 * (OFF ? 0.5 : sstep(2500, 4400, camera.position.y)) + 0.45 * Math.max(0, W.wind - 0.2) + 0.5 * S.gust);
}

const wind = {
  ctx: null, gain: null, master: null, noise: null, bf: null, bg: null, muted: false,
  volume() { if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : PREF.volume, this.ctx.currentTime, 0.05); },
  start() {
    if (this.ctx) return;
    try {
      const C = window.AudioContext || window.webkitAudioContext, ctx = new C();
      const buf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), d = buf.getChannelData(0);
      let b = 0; for (let i = 0; i < d.length; i++) { b = b * 0.985 + (Math.random() * 2 - 1) * 0.12; d[i] = b; }
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 420; bp.Q.value = 0.5;
      const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.13; lg.gain.value = 180; lfo.connect(lg); lg.connect(bp.frequency); lfo.start();
      this.master = ctx.createGain(); this.master.gain.value = this.muted ? 0 : PREF.volume; this.master.connect(ctx.destination);
      this.gain = ctx.createGain(); this.gain.gain.value = 0;
      src.connect(bp); bp.connect(this.gain); this.gain.connect(this.master); src.start();
      const nb = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      this.noise = nb;                       // white noise: footsteps, thunder and breath are all cut from it
      const bs = ctx.createBufferSource(); bs.buffer = nb; bs.loop = true;
      this.bf = ctx.createBiquadFilter(); this.bf.type = 'bandpass'; this.bf.frequency.value = 900; this.bf.Q.value = 1.3;
      this.bg = ctx.createGain(); this.bg.gain.value = 0; bs.connect(this.bf); this.bf.connect(this.bg); this.bg.connect(this.master); bs.start();
      this.ctx = ctx;
    } catch (e) { /* audio is optional */ }
  },
  set(v) { if (this.gain) this.gain.gain.setTargetAtTime(this.muted ? 0 : v * 1.6, this.ctx.currentTime, 0.5); },
};

// ───────────────────────── wildlife ─────────────────────────
// Marmots and butterflies on the meadows, Valais Blacknose sheep on the pasture, ibex on the rock, choughs on the wind.
// They live around the climber: put down out of sight as you move, and they keep their own distance.
const fauna = { list: [], t: 0, k: 0, seen: {}, flock: new THREE.Vector3(), flockOn: false, bf: null, bfs: [], callT: 5 };
const angD = (a, b) => { let d = (a - b) % 6.2832; return d > Math.PI ? d - 6.2832 : d < -Math.PI ? d + 6.2832 : d; };
const _fa = new THREE.Vector3(), _fb = new THREE.Vector3(), _fm = new THREE.Matrix4(), _fq = new THREE.Quaternion(), _fe = new THREE.Euler(0, 0, 0, 'YXZ'), _fs = new THREE.Vector3(), _fUp = new THREE.Vector3(0, 1, 0);
function makeFauna() {
  const add = (kind, n, build, blobR) => {
    for (let i = 0; i < n; i++) {
      const a = build(); a.group.visible = false; scene.add(a.group);
      if (blobR) { a.blob = buildBlob(blobR); a.blob.visible = false; scene.add(a.blob); }
      fauna.list.push(Object.assign(a, { kind, on: false, pos: a.group.position, heading: Math.random() * 6.28, state: 'graze', t: 0, phase: Math.random() * 6, v: 0, hx: 0, hz: 0, tx: 0, tz: 0, seed: Math.random(), nk: 0.3, up: 0, out: 0, pitch: 0 }));
    }
  };
  add('sheep', isTouch ? 4 : 6, buildSheep, 0.62); add('ibex', 3, buildIbex, 0.75); add('marmot', isTouch ? 3 : 5, buildMarmot, 0.3); add('chough', isTouch ? 4 : 7, buildChough, 0);
  for (const a of fauna.list) if (a.kind === 'marmot') { a.hole = buildBlob(0.2); a.hole.material.opacity = 0.9; a.hole.visible = false; scene.add(a.hole); }
  const nb = isTouch ? 10 : 18, tints = [0xf4f1e6, 0x5b8fe8, 0xf08a1c, 0xf4f1e6, 0xf2d21f, 0xffffff];      // apollos, blues, fritillaries, clouded yellows
  fauna.bf = buildButterflies(nb); scene.add(fauna.bf);
  for (let i = 0; i < nb; i++) fauna.bfs.push({ on: false, x: 0, y: 0, z: 0, hx: 0, hz: 0, h: 0, seed: Math.random() * 100, col: new THREE.Color(tints[i % tints.length]), rest: 0, size: 1.2 + Math.random() * 0.7 });
}
// where each kind is at home
function faunaSpot(kind, x, z, moving) {
  if (x < 80 || z < 80 || x > SIZE - 80 || z > SIZE - 80 || isWater(x, z)) return false;
  const y = hAt(x, z), g = gradAt(x, z), sl = Math.atan(Math.hypot(g.x, g.z)) / DEG, snow = surfaceAt(x, z, g, sl).snow;
  if (snow) return false;
  if (moving) return sl < (kind === 'ibex' ? 50 : 33);
  for (const h of huts) if (Math.hypot(h.x - x, h.z - z) < 28) return false;
  if (kind === 'sheep') return y > 1900 && y < 2760 && sl < 22;
  if (kind === 'marmot') return y > 2050 && y < 2860 && sl < 27;
  if (kind === 'ibex') return y > 2450 && y < 3550 && sl > 13 && sl < 44;
  return false;
}
function faunaHide(a) { a.on = false; a.group.visible = false; if (a.blob) a.blob.visible = false; if (a.hole) a.hole.visible = false; }
// one animal a turn: retire it if it is far behind, or find it a new place out of sight
function faunaManage() {
  const pl = S.pos, a = fauna.list[fauna.k++ % fauna.list.length];
  if (a.kind === 'chough') {
    if (!fauna.flockOn) { if (a.on) faunaHide(a); return; }
    if (!a.on) { a.on = true; a.group.visible = true; a.fresh = true; a.ang = Math.random() * 6.283; a.w = (0.24 + Math.random() * 0.26) * (Math.random() < 0.5 ? -1 : 1); a.r = 9 + Math.random() * 20; a.dy = -4 + Math.random() * 14; }
    return;
  }
  if (a.on && Math.hypot(a.pos.x - pl.x, a.pos.z - pl.z) > 340) faunaHide(a);
  if (a.on || S.mode === 'title') return;
  const marmot = a.kind === 'marmot', mate = marmot ? null : fauna.list.find((b) => b !== a && b.on && b.kind === a.kind);
  camera.getWorldDirection(_fa);
  for (let i = 0; i < 8; i++) {
    const an = Math.random() * 6.283;
    let x, z;
    if (mate) { const r = 3 + Math.random() * (a.kind === 'sheep' ? 11 : 24); x = mate.hx + Math.sin(an) * r; z = mate.hz + Math.cos(an) * r; }      // sheep keep to a flock, ibex to a small band
    else { const r = marmot ? 38 + Math.random() * 90 : 95 + Math.random() * 150; x = pl.x + Math.sin(an) * r; z = pl.z + Math.cos(an) * r; }
    const dx = x - pl.x, dz = z - pl.z, r = Math.hypot(dx, dz);
    if (r < (marmot ? 34 : 60) || (!marmot && r < 150 && (dx * _fa.x + dz * _fa.z) / r > 0.35)) continue;      // never out of thin air in plain view (a marmot comes up out of its burrow)
    if (!faunaSpot(a.kind, x, z)) continue;
    a.pos.set(x, hAt(x, z), z); a.hx = a.tx = x; a.hz = a.tz = z; a.on = true; a.v = 0; a.out = marmot ? 0 : 1; a.up = 0;
    a.state = marmot ? 'down' : 'graze'; a.t = 1 + Math.random() * 6; a.heading = Math.random() * 6.283;
    a.group.visible = !marmot; if (a.blob) a.blob.visible = !marmot;
    if (a.hole) { const g = gradAt(x, z); a.hole.position.set(x, a.pos.y + 0.03, z); a.hole.quaternion.setFromUnitVectors(_fUp, _fb.set(-g.x, 1, -g.z).normalize()); a.hole.visible = true; }
    return;
  }
}
function animalCall(kind, p) {
  const ctx = wind.ctx; if (!ctx || wind.muted || !wind.master) return;
  const d = p.distanceTo(camera.position); if (d > 230) return;
  const vol = Math.min(1, 14 / Math.max(14, d));
  try {
    const t0 = ctx.currentTime;
    const note = (type, f0, f1, at, dur, gain, ring) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + at;
      o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(gain * vol, t + (ring ? 0.004 : 0.03));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(wind.master); o.start(t); o.stop(t + dur + 0.05);
    };
    if (kind === 'marmot') { note('sine', 3150, 2950, 0, 0.28, 0.20); note('sine', 6300, 5900, 0, 0.2, 0.03); }
    else if (kind === 'bell') { note('sine', 1180, 1172, 0, 0.8, 0.06, true); note('sine', 1795, 1783, 0, 0.5, 0.035, true); note('sine', 2630, 2622, 0, 0.22, 0.02, true); }
    else if (kind === 'sheep') { note('sawtooth', 410, 330, 0, 0.55, 0.035); note('triangle', 820, 660, 0, 0.5, 0.05); }
    else if (kind === 'chough') { note('triangle', 3000, 2150, 0, 0.15, 0.07); note('triangle', 3150, 2300, 0.21, 0.13, 0.055); }
  } catch (e) { /* audio is optional */ }
}
function faunaSeen(kind, msg) { if (fauna.seen[kind] || S.mode !== 'play') return; fauna.seen[kind] = true; toast(msg, 4200); }
function faunaGround(a, len) {            // stand on the slope, with a patch of shade underneath
  const p = a.pos, s = Math.sin(a.heading), c = Math.cos(a.heading), g = gradAt(p.x, p.z);
  a.pitch += (-Math.atan(g.x * s + g.z * c) - a.pitch) * 0.2;
  a.group.rotation.set(a.pitch * 0.85, a.heading, 0);
  if (a.blob) { a.blob.position.set(p.x, p.y + 0.04, p.z); a.blob.quaternion.setFromUnitVectors(_fUp, _fb.set(-g.x, 1, -g.z).normalize()); a.blob.material.opacity = U.uSun.value.y > 0 ? 0.42 : 0.16; }
}
function stepQuad(a, dt, near) {
  const p = a.pos, pl = S.pos, ibex = a.kind === 'ibex';
  a.t -= dt;
  if (near < (ibex ? 17 : 5.5) && Math.abs(p.y - pl.y) < 14 && a.state !== 'flee') {
    const an = Math.atan2(p.x - pl.x, p.z - pl.z) + (Math.random() - 0.5) * 0.9;
    a.state = 'flee'; a.t = ibex ? 4.5 : 2.4; a.tx = p.x + Math.sin(an) * 60; a.tz = p.z + Math.cos(an) * 60;
    if (!ibex) animalCall('sheep', p);
  }
  if (a.t <= 0) {
    if (a.state === 'walk' || a.state === 'flee') { if (a.state === 'flee') { a.hx = p.x; a.hz = p.z; } a.state = Math.random() < (ibex ? 0.45 : 0.8) ? 'graze' : 'look'; a.t = 4 + Math.random() * 9; }
    else { const an = Math.random() * 6.283, r = 3 + Math.random() * (ibex ? 16 : 9); a.state = 'walk'; a.t = 3 + Math.random() * 6; a.tx = a.hx + Math.sin(an) * r; a.tz = a.hz + Math.cos(an) * r; }
  }
  if (near < 60 && a.state === 'graze' && ibex) { a.state = 'look'; a.t = 3; }                  // an ibex has seen you long before you see it
  let v = a.state === 'flee' ? (ibex ? 5.4 : 3.3) : a.state === 'walk' ? (ibex ? 0.9 : 0.55) : 0;
  if (v) {
    const ax = a.tx - p.x, az = a.tz - p.z, l = Math.hypot(ax, az);
    if (l < 0.8) { a.t = 0; v = 0; }
    else {
      a.heading += angD(Math.atan2(ax, az), a.heading) * Math.min(1, dt * (a.state === 'flee' ? 6 : 2.2));
      const nx = p.x + Math.sin(a.heading) * v * dt, nz = p.z + Math.cos(a.heading) * v * dt;
      if (faunaSpot(a.kind, nx, nz, true)) { p.x = nx; p.z = nz; }
      else { v = 0; if (a.state === 'flee') { a.tx = p.x + (Math.random() - 0.5) * 60; a.tz = p.z + (Math.random() - 0.5) * 60; } else a.t = 0; }
    }
    if (!ibex && a.state === 'walk' && Math.random() < dt * 0.22) animalCall('bell', p);
  }
  a.v += (v - a.v) * Math.min(1, dt * 5);
  p.y = hDraw(p.x, p.z);
  faunaGround(a, a.len);
  a.phase += a.v * dt * (ibex ? 4.0 : 6.4);
  const sw = Math.sin(a.phase) * Math.min(1, a.v / (ibex ? 0.9 : 0.55)) * (a.state === 'flee' ? 0.75 : 0.42), L = a.legs;
  L[0].rotation.x = sw; L[1].rotation.x = -sw; L[2].rotation.x = -sw; L[3].rotation.x = sw;
  const nk = a.state === 'graze' ? (ibex ? 1.45 : 1.25) : a.state === 'look' ? -0.12 : a.state === 'flee' ? 0.0 : 0.3;
  a.nk += (nk - a.nk) * Math.min(1, dt * 2.5);
  a.neck.rotation.x = a.nk;
  a.head.rotation.x = a.state === 'graze' ? 0.25 - a.nk * 0.35 + 0.06 * Math.sin(S.t * 7 + a.seed * 9) : 0.38 - a.nk * 0.2;
  const hy = a.state === 'look' && near < 90 ? clamp(angD(Math.atan2(pl.x - p.x, pl.z - p.z), a.heading), -1.3, 1.3) : 0;
  a.neck.rotation.y += (hy * 0.6 - a.neck.rotation.y) * Math.min(1, dt * 3); a.head.rotation.y = a.neck.rotation.y * 0.6;
  if (near < (ibex ? 75 : 28)) faunaSeen(a.kind, ibex ? 'Ibex. They hold their ground until you are close, then they are gone.' : 'Valais Blacknose sheep, up on their summer pasture.');
}
function stepMarmot(a, dt, near) {
  const p = a.pos, pl = S.pos;
  a.t -= dt;
  let up = 0, v = 0;
  if (a.state === 'down') {
    if (a.t <= 0 && near > 26) { a.state = 'watch'; a.t = 3 + Math.random() * 4; p.x = a.hx; p.z = a.hz; }
  } else if (a.state === 'bolt') {
    const ax = a.hx - p.x, az = a.hz - p.z, l = Math.hypot(ax, az);
    if (l < 0.45) { a.state = 'down'; a.t = 14 + Math.random() * 20; } else { a.heading = Math.atan2(ax, az); v = Math.min(5.5, l / dt); }
  } else if (near < 16) {
    animalCall('marmot', p); faunaSeen('marmot', 'A marmot whistles the alarm, and they bolt for their burrows.');
    for (const b of fauna.list) if (b.kind === 'marmot' && b.on && b.state !== 'down' && b.pos.distanceTo(p) < 70) { b.state = 'bolt'; b.t = 0; }
  } else if (near < 50) {
    a.state = 'watch'; a.t = 2; up = 1; a.heading += angD(Math.atan2(pl.x - p.x, pl.z - p.z), a.heading) * Math.min(1, dt * 5);
  } else if (a.state === 'watch') {
    up = 1;
    if (a.t <= 0) { const an = Math.random() * 6.283, r = 1 + Math.random() * 6; a.state = 'forage'; a.t = 2 + Math.random() * 5; a.tx = a.hx + Math.sin(an) * r; a.tz = a.hz + Math.cos(an) * r; }
  } else {
    const ax = a.tx - p.x, az = a.tz - p.z, l = Math.hypot(ax, az);
    if (l > 0.4) { a.heading += angD(Math.atan2(ax, az), a.heading) * Math.min(1, dt * 6); v = 1.3; }
    if (a.t <= 0) { a.state = Math.random() < 0.4 ? 'watch' : 'forage'; a.t = 2 + Math.random() * 5; const an = Math.random() * 6.283, r = 1 + Math.random() * 6; a.tx = a.hx + Math.sin(an) * r; a.tz = a.hz + Math.cos(an) * r; }
  }
  if (v) { const nx = p.x + Math.sin(a.heading) * v * dt, nz = p.z + Math.cos(a.heading) * v * dt; if (a.state === 'bolt' || faunaSpot('marmot', nx, nz, true)) { p.x = nx; p.z = nz; } else a.t = 0; }
  a.phase += v * dt * 7;
  a.out += ((a.state === 'down' ? 0 : 1) - a.out) * Math.min(1, dt * 6);
  a.up += (up - a.up) * Math.min(1, dt * 5);
  const show = a.out > 0.03;
  a.group.visible = show; a.blob.visible = show;
  p.y = hDraw(p.x, p.z) - (1 - a.out) * 0.4 + (v ? Math.abs(Math.sin(a.phase)) * 0.05 : 0);
  faunaGround(a, 0.5);
  a.body.rotation.x = -1.22 * a.up; a.head.rotation.x = 1.05 * a.up + (a.up > 0.8 ? 0 : 0.12 * Math.sin(S.t * 9 + a.seed * 20));
  a.head.rotation.y = a.up > 0.8 ? 0.5 * Math.sin(S.t * 0.7 + a.seed * 30) : 0;
}
function stepChough(a, dt) {
  const f = fauna.flock, p = a.pos, t = S.t;
  a.ang += a.w * dt;
  const r = a.r * (1 + 0.3 * Math.sin(t * 0.11 + a.seed * 40)), x = f.x + Math.cos(a.ang) * r, z = f.z + Math.sin(a.ang) * r * 0.75;
  const y = Math.max(f.y + a.dy + 4 * Math.sin(t * 0.31 + a.seed * 17), hAt(x, z) + 4);
  if (a.fresh) { a.fresh = false; p.set(x, y, z); }
  const k = Math.min(1, dt * 1.6), vx = (x - p.x) * k, vy = (y - p.y) * k, vz = (z - p.z) * k;
  p.x += vx; p.y += vy; p.z += vz;
  const hs = Math.hypot(vx, vz);
  if (hs > 1e-4) a.heading += angD(Math.atan2(vx, vz), a.heading) * Math.min(1, dt * 5);
  const glide = Math.sin(t * 0.45 + a.seed * 30) > 0.15 && vy <= 0.02;
  a.phase += dt * 16;
  const fl = glide ? 0.14 + 0.05 * Math.sin(t * 2 + a.seed * 9) : Math.sin(a.phase) * 0.8 + 0.1;
  a.up += (fl - a.up) * Math.min(1, dt * 14);
  a.wingR.rotation.z = a.up; a.wingL.rotation.z = -a.up;
  a.group.rotation.set(clamp(-Math.atan2(vy, hs + 1e-4), -0.6, 0.6), a.heading, -Math.sign(a.w) * 0.38);
}
function stepButterflies(dt) {
  const pl = S.pos, day = U.uSun.value.y > 0.08 && U.uStorm.value < 0.35 && S.mode !== 'title', m = fauna.bf;
  let n = 0;
  for (const b of fauna.bfs) {
    if (b.on && (!day || Math.hypot(b.x - pl.x, b.z - pl.z) > 46)) b.on = false;
    if (!b.on && day && Math.random() < dt * 0.9) {                                                  // the next one drifts in ahead of you
      const an = S.yaw + (Math.random() - 0.5) * 3.0, r = 7 + Math.random() * 26, x = pl.x + Math.sin(an) * r, z = pl.z + Math.cos(an) * r;
      if (faunaSpot('marmot', x, z)) { b.on = true; b.hx = b.x = x; b.hz = b.z = z; b.y = hAt(x, z) + 0.7; b.h = Math.random() * 6.283; b.rest = 0; }
    }
    if (!b.on) continue;
    const t = S.t + b.seed, ground = hAt(b.x, b.z);
    let flap;
    if (b.rest > 0) { b.rest -= dt; b.y += (ground + 0.24 - b.y) * Math.min(1, dt * 5); flap = 0.95 + 0.45 * Math.sin(t * 1.6); }            // settled on a flower, wings opening and closing
    else {
      b.h += (Math.sin(t * 1.7) * 1.6 + Math.sin(t * 4.3) * 2.4) * dt;
      const hd = Math.hypot(b.hx - b.x, b.hz - b.z);
      if (hd > 7) b.h += angD(Math.atan2(b.hx - b.x, b.hz - b.z), b.h) * Math.min(1, dt * 1.6);
      b.x += Math.sin(b.h) * 1.35 * dt; b.z += Math.cos(b.h) * 1.35 * dt;
      b.y += (ground + 0.8 + 0.45 * Math.sin(t * 2.3) + 0.14 * Math.sin(t * 9.1) - b.y) * Math.min(1, dt * 4);
      flap = 0.12 + 1.15 * Math.abs(Math.sin(t * 13));
      if (Math.random() < dt * 0.07) b.rest = 2 + Math.random() * 5;
    }
    for (const sx of [1, -1]) {
      _fq.setFromEuler(_fe.set(b.rest > 0 ? 0 : 0.25, b.h, sx * flap));
      _fm.compose(_fa.set(b.x, b.y, b.z), _fq, _fs.set(sx * b.size, b.size, b.size));
      m.setMatrixAt(n, _fm); m.setColorAt(n, b.col); n++;
    }
  }
  m.material.color.setScalar(clamp(0.45 + 0.9 * U.uSun.value.y, 0.45, 1) * (1 - 0.4 * U.uStorm.value));
  m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
}
function updateFauna(dt) {
  const pl = S.pos, play = S.mode === 'play';
  fauna.t -= dt; if (fauna.t <= 0) { fauna.t = 0.3; faunaManage(); }
  // choughs keep to the high ground, and hang about the huts and the summit
  const flockOn = S.mode !== 'title' && pl.y > 2350 && U.uStorm.value < 0.6 && U.uSun.value.y > -0.02;
  if (flockOn) {
    camera.getWorldDirection(_fa);
    _fb.set(pl.x + _fa.x * 26, pl.y + 20, pl.z + _fa.z * 26);
    for (let i = 1; i <= 3; i++) { const q = POI[i]; if (q && Math.hypot(q.x - pl.x, q.y - pl.y, q.z - pl.z) < 330) { _fb.set(q.x, q.y + 20, q.z); break; } }
    if (!fauna.flockOn) fauna.flock.copy(_fb); else fauna.flock.lerp(_fb, Math.min(1, dt * 0.22));
  }
  fauna.flockOn = flockOn;
  let nearBird = 1e9, bird = null;
  for (const a of fauna.list) {
    if (!a.on) continue;
    const near = play ? Math.hypot(a.pos.x - pl.x, a.pos.z - pl.z) : 1e9;
    if (a.kind === 'chough') { stepChough(a, dt); const d = a.pos.distanceTo(camera.position); if (d < nearBird) { nearBird = d; bird = a; } }
    else if (a.kind === 'marmot') stepMarmot(a, dt, near);
    else stepQuad(a, dt, near);
  }
  if (bird) {
    fauna.callT -= dt;
    if (fauna.callT <= 0) { fauna.callT = 4 + Math.random() * 9; animalCall('chough', bird.pos); }
    if (nearBird < 45) faunaSeen('chough', 'Alpine choughs, riding the wind.');
  }
  stepButterflies(dt);
}

// ───────────────────────── the yeti ─────────────────────────
// One abominable snowman lives on the snow. It hunts the climber on foot: it cannot get up steep rock,
// will not go near water, and does not watch its step, so a ledge can send it tumbling.
const yeti = { group: null, pos: new THREE.Vector3(), heading: 0, state: 'wander', phase: 0, fall: null, stun: 0, cool: 0, tx: 0, tz: 0, retarget: 0, dist: 1e9, placed: false, el: null, wait: 0, amp: 0, atTrunk: false };
const isWater = (x, z) => waterLevelAt(x, z) > -1e8;
function makeYeti() {
  Object.assign(yeti, buildYeti()); yeti.group.visible = false; scene.add(yeti.group);
  const el = document.createElement('div'); el.className = 'tag yeti'; el.innerHTML = '<b>Yeti</b><span></span>'; el.style.opacity = 0; $('tags').appendChild(el); yeti.el = el;
}
function yetiPlace(cx, cz, rMin, rMax) {
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 400; i++) {
    const a = Math.random() * 6.283, r = rMin + Math.random() * (rMax - rMin);
    const x = clamp(cx + Math.sin(a) * r, 60, SIZE - 60), z = clamp(cz + Math.cos(a) * r, 60, SIZE - 60), g = gradAt(x, z);
    if (Math.hypot(g.x, g.z) > 0.4 || isWater(x, z) || (pass === 0 && hAt(x, z) < 2950)) continue;
    yeti.pos.set(x, hAt(x, z), z); yeti.tx = x; yeti.tz = z; yeti.fall = null; yeti.stun = 0; yeti.state = 'wander'; yeti.placed = true;
    return;
  }
}
function roar(pan = 0, vol = 1) {          // pan: -1 from the left … 1 from the right
  const ctx = wind.ctx; if (!ctx || wind.muted) return;
  try {
    const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(), t = ctx.currentTime;
    o.type = 'sawtooth'; o.frequency.setValueAtTime(96, t); o.frequency.exponentialRampToValueAtTime(40, t + 1.4);
    f.type = 'lowpass'; f.frequency.value = 420;
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.35 * vol, t + 0.12); g.gain.exponentialRampToValueAtTime(0.001, t + 1.6);
    o.connect(f); f.connect(g);
    if (pan && ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = clamp(pan, -1, 1); g.connect(pn); pn.connect(wind.master || ctx.destination); } else g.connect(wind.master || ctx.destination);
    o.start(t); o.stop(t + 1.7);
  } catch (e) { /* audio is optional */ }
}
// ground steeper than 40° stops it unless it is heading down the fall line (and then it may well fall)
function yetiBlocked(x, z, ax, az) {
  const g = gradAt(x, z), gl = Math.hypot(g.x, g.z);
  return gl > 0.84 && (g.x * ax + g.z * az) > -0.6 * gl;
}
const GRIP_Z = 0.5;
function updateYeti(dt) {
  const y = yeti, p = y.pos, pl = S.pos;
  if (S.mode === 'title' || !y.placed) return;
  y.cool = Math.max(0, y.cool - dt);
  const d = Math.hypot(pl.x - p.x, pl.z - p.z);
  y.dist = Math.hypot(d, pl.y - p.y);
  const g = gradAt(p.x, p.z), gl = Math.hypot(g.x, g.z), slopeDeg = Math.atan(gl) / DEG;
  let speed = 0, shaking = false, atTrunk = false;
  if (y.fall) {
    const f = y.fall, sl = Math.atan(gl);
    f.v = Math.min(f.v + 9.8 * Math.sin(sl) * dt, 40);
    const hs = f.v * Math.cos(sl) * dt, y0 = p.y;
    if (gl > 1e-4) { p.x -= (g.x / gl) * hs; p.z -= (g.z / gl) * hs; }
    p.x = clamp(p.x, 40, SIZE - 40); p.z = clamp(p.z, 40, SIZE - 40); p.y = hDraw(p.x, p.z);
    f.drop += Math.max(0, y0 - p.y); f.path += f.v * dt;
    if (slopeDeg < 30 || f.path > 900) {
      y.fall = null; y.stun = clamp(f.drop / 5, 3, 18); y.state = 'wander';
      if (y.dist < 600 && f.drop > 8) toast(`The yeti tumbled ${f.drop.toFixed(0)} m off a ledge`, 3600);
    }
  } else if (y.stun > 0) y.stun -= dt;
  else {
    const hunting = S.mode === 'play' && y.cool <= 0 && d < (y.state === 'chase' ? 700 : 420);
    if (hunting && y.state !== 'chase') { y.state = 'chase'; toast('Something big is moving on the snow…', 3600); roar(); }
    if (!hunting && y.state === 'chase') y.state = 'wander';
    if (y.state !== 'chase') {
      y.retarget -= dt;
      if (y.retarget <= 0 || Math.hypot(y.tx - p.x, y.tz - p.z) < 6) {
        const a = Math.random() * 6.283, r = 40 + Math.random() * 140;
        y.tx = clamp(p.x + Math.sin(a) * r, 60, SIZE - 60); y.tz = clamp(p.z + Math.cos(a) * r, 60, SIZE - 60); y.retarget = 6 + Math.random() * 10;
      }
    }
    const treed = y.state === 'chase' && S.tree && S.tree.up > 4.5 ? S.tree : null;      // out of reach: it goes for the trunk instead
    const tx = y.state !== 'chase' ? y.tx : treed ? treed.x : pl.x, tz = y.state !== 'chase' ? y.tz : treed ? treed.z : pl.z, want = Math.atan2(tx - p.x, tz - p.z);
    atTrunk = !!treed && Math.hypot(tx - p.x, tz - p.z) < 1.75;
    if (!atTrunk) y.wait = 0;
    let dir = null;
    if (atTrunk) {                                             // both hands on the trunk: shakes in bouts, glares up in between, gives up in the end
      if (y.wait === 0) { toast('The yeti has hold of your tree! Keep still and hang on. The top whips hardest.', 4600); roar(); }
      const b0 = (y.wait - 0.9) % 7; y.wait += dt; const b1 = (y.wait - 0.9) % 7;
      shaking = y.wait > 0.9 && b1 < 4;
      if (shaking && b1 < b0 && y.wait > 2) roar();
      let dh = want - y.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); y.heading += dh * Math.min(1, dt * 8);
      if (y.wait > 38) {
        y.state = 'wander'; y.cool = 30; y.wait = 0; y.retarget = 14; atTrunk = false; shaking = false;
        const a = y.heading + Math.PI + (Math.random() - 0.5); y.tx = clamp(p.x + Math.sin(a) * 160, 60, SIZE - 60); y.tz = clamp(p.z + Math.cos(a) * 160, 60, SIZE - 60);
        toast('The yeti gives up and lumbers off.', 3600);
      }
    } else {
    for (const off of [0, 0.45, -0.45, 0.9, -0.9, 1.5, -1.5, 2.3, -2.3, Math.PI]) {
      const a = want + off, ax = Math.sin(a), az = Math.cos(a);
      if (yetiBlocked(p.x + ax * 4, p.z + az * 4, ax, az) || yetiBlocked(p.x + ax * 9, p.z + az * 9, ax, az)) continue;   // too steep to get up or across
      if (isWater(p.x + ax * 6, p.z + az * 6) || isWater(p.x + ax * 16, p.z + az * 16)) continue;        // afraid of water
      dir = a; break;
    }
    if (dir === null) {                                        // cornered: stands and rages, or loses its footing on steep ground
      dir = want; y.phase += dt * 3;
      if (slopeDeg > 40) y.fall = { v: 2, drop: 0, path: 0 };
    }
    else speed = (y.state === 'chase' ? 7.6 : 1.8) * (slopeDeg < 25 ? 1 : slopeDeg < 38 ? 0.6 : 0.4);
    let dh = dir - y.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); y.heading += dh * Math.min(1, dt * 6);
    if (speed > 0) {
      const ax = Math.sin(y.heading), az = Math.cos(y.heading), grade = g.x * ax + g.z * az, hs = speed / Math.sqrt(1 + grade * grade);
      const nx = clamp(p.x + ax * hs * dt, 40, SIZE - 40), nz = clamp(p.z + az * hs * dt, 40, SIZE - 40);
      if (!isWater(nx, nz) && !yetiBlocked(nx, nz, ax, az)) { p.x = nx; p.z = nz; p.y = hDraw(nx, nz); y.phase += speed * dt * 1.1; }
      else { speed = 0; y.phase += dt * 3; if (slopeDeg > 40 && !isWater(nx, nz)) y.fall = { v: 2, drop: 0, path: 0 }; }
      // it does not look where it steps: a drop under its feet sends it tumbling
      const g2 = gradAt(p.x, p.z);
      if (Math.atan(Math.hypot(g2.x, g2.z)) / DEG > 50 && g2.x * ax + g2.z * az < 0) y.fall = { v: 3, drop: 0, path: 0 };
    }
    }
    const caught = S.tree ? S.tree.up <= 4.5 && d < 2.6 : y.dist < 2.4;      // on a trunk it can pluck you from as high as it can reach
    if (S.mode === 'play' && y.state === 'chase' && caught && !S.fall && !S.deep) {
      die('The yeti caught you and ate you. Back to your last anchor or post.');
      y.state = 'wander'; y.cool = 30;
      if (Math.hypot(S.respawn.x - p.x, S.respawn.z - p.z) < 250) yetiPlace(S.respawn.x, S.respawn.z, 300, 600);
    }
  }
  y.atTrunk = atTrunk; y.amp += ((shaking ? 1 : 0) - y.amp) * Math.min(1, dt * 7);
  const us = U.uShake.value;
  if (atTrunk) us.set(S.tree.x, S.tree.z, Math.sin(y.heading) * y.amp, Math.cos(y.heading) * y.amp); else if (y.amp < 0.02) us.set(-1e6, -1e6, 0, 0); else { us.z = Math.sin(y.heading) * y.amp; us.w = Math.cos(y.heading) * y.amp; }
  // pose
  const gY = y.group, sw = Math.sin(y.phase), k = Math.min(1, dt * 8);
  gY.visible = true; gY.position.copy(p); gY.rotation.y = y.heading;
  const raging = y.state === 'chase' && y.dist < 35 && !y.stun;
  if (y.fall) gY.rotation.x += dt * 7;
  else if (y.stun > 0) { gY.rotation.x = lerp(gY.rotation.x, -1.5, k); gY.position.y += 0.65; }
  else gY.rotation.x = lerp(gY.rotation.x, 0.14, k);
  const grip = atTrunk ? 1 : 0, wv = shakeWave() * y.amp;
  y.armL.rotation.z = lerp(y.armL.rotation.z, grip * GRIP_Z, k); y.armR.rotation.z = lerp(y.armR.rotation.z, -grip * GRIP_Z, k);
  if (y.head) y.head.rotation.x = lerp(y.head.rotation.x, atTrunk ? -0.55 + 0.25 * y.amp : 0, k);
  if (atTrunk) {                     // arms out to the trunk, heaving it to and fro with the whole body
    gY.rotation.x = 0.2 + wv * 0.13;
    y.armL.rotation.x = lerp(y.armL.rotation.x, -1.3 + wv * 0.2, k * 2); y.armR.rotation.x = lerp(y.armR.rotation.x, -1.3 + wv * 0.2, k * 2);
    y.legL.rotation.x = lerp(y.legL.rotation.x, -0.25, k); y.legR.rotation.x = lerp(y.legR.rotation.x, 0.3, k);
    return;
  }
  const armBase = raging || y.fall ? -2.6 : -0.15, amp = y.stun > 0 ? 0 : speed > 0.1 ? 0.75 : 0.25;
  y.armL.rotation.x = lerp(y.armL.rotation.x, armBase + sw * amp, k); y.armR.rotation.x = lerp(y.armR.rotation.x, armBase - sw * amp, k);
  y.legL.rotation.x = -sw * amp * 0.9; y.legR.rotation.x = sw * amp * 0.9;
}

// ───────────────────────── track: where you have been ─────────────────────────
const TRACK_MAX = 16000;
const track = { pts: [], mesh: null, show: false, pos: null, idx: null, len: 0 };
let ROUTE = [], TRAILS = [];
const fmtDist = (d) => (d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`);
function makeTrack() {
  const geo = new THREE.BufferGeometry();
  track.pos = new Float32Array(TRACK_MAX * 6); track.idx = new Uint32Array(TRACK_MAX * 6);
  geo.setAttribute('position', new THREE.BufferAttribute(track.pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(new THREE.BufferAttribute(track.idx, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setDrawRange(0, 0);
  const mat = new THREE.MeshBasicMaterial({ color: 0x1f7bff, transparent: true, opacity: 0.88, side: THREE.DoubleSide, fog: false, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
  track.mesh = new THREE.Mesh(geo, mat); track.mesh.frustumCulled = false; track.mesh.visible = false; track.mesh.renderOrder = 2; scene.add(track.mesh);
}
function trackWrite(i) {            // the two ribbon vertices of point i, laid across the direction of travel on the ground
  const P = track.pts, a = P[i], prev = !a.brk && i > 0 ? P[i - 1] : null, next = i + 1 < P.length && !P[i + 1].brk ? P[i + 1] : null;
  const p0 = prev || a, p1 = next || a; let dx = p1.x - p0.x, dz = p1.z - p0.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  const w = 0.13, o = i * 6, pos = track.pos, ix = track.idx, v = i * 2;
  const lx = a.x - dz * w, lz = a.z + dx * w, rx = a.x + dz * w, rz = a.z - dx * w;
  pos[o] = lx; pos[o + 1] = Math.max(hAt(lx, lz), waterLevelAt(lx, lz)) + 0.16; pos[o + 2] = lz;
  pos[o + 3] = rx; pos[o + 4] = Math.max(hAt(rx, rz), waterLevelAt(rx, rz)) + 0.16; pos[o + 5] = rz;
  if (prev) { ix[o] = v - 2; ix[o + 1] = v - 1; ix[o + 2] = v; ix[o + 3] = v - 1; ix[o + 4] = v + 1; ix[o + 5] = v; }
  else ix.fill(0, o, o + 6);
}
function trackRecord() {
  if (S.mode !== 'play' || !track.mesh) return;
  const P = track.pts, p = S.pos, lp = P[P.length - 1];
  const d = lp ? Math.hypot(p.x - lp.x, p.y - lp.y, p.z - lp.z) : 1e9;
  if (d < 2) return;
  if (P.length >= TRACK_MAX) { P.splice(0, TRACK_MAX / 4); P[0].brk = true; for (let i = 0; i < P.length; i++) trackWrite(i); }
  const brk = d > 30;                 // a teleport or a respawn starts a new piece
  if (!brk) track.len += d;
  P.push({ x: p.x, y: p.y, z: p.z, brk });
  const i = P.length - 1; trackWrite(i); if (!brk && i > 0) trackWrite(i - 1);
  const g = track.mesh.geometry; g.attributes.position.needsUpdate = true; g.index.needsUpdate = true; g.setDrawRange(0, P.length * 6);
}
function toggleTrack() {
  if (S.mode === 'title' || !track.mesh) return;
  track.show = !track.show; track.mesh.visible = track.show; if (ghost.line) ghost.line.visible = track.show;
  $('bTrack').classList.toggle('active', track.show); $('gpsTrack').classList.toggle('active', track.show);
  toast(track.show ? `Your track: ${fmtDist(track.len)} so far` : 'Track hidden', 1800);
}

// ───────────────────────── GPS handheld ─────────────────────────
const gps = { on: false, zoom: 1, base: null, ctx: null };
const GPS_SPAN = [300, 800, 2400, 8000];            // metres across the screen
function gpsBase() {                                 // shaded relief with contours, drawn once from the height data
  const n = isTouch ? 1024 : 2048, st = NC / n, step = Math.max(1, Math.round(st)), cv = document.createElement('canvas'); cv.width = cv.height = n;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(n, n), d = img.data;
  const lx = -0.55, ly = 0.63, lz = -0.55;           // lit from the north-west, as printed maps are
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const gx = clamp(Math.round(i * st), 1, G - 1 - step), gz = clamp(Math.round(j * st), 1, G - 1 - step), k = gz * G + gx, h = H[k];
    const sx = (H[k + 1] - H[k - 1]) / (2 * cell), sz = (H[k + G] - H[k - G]) / (2 * cell), slope = Math.hypot(sx, sz);
    let r, g, b;
    if (lakeId[k]) { r = 122; g = 178; b = 224; }
    else {
      const snow = !OFF && h > 3050 && slope < 0.9;
      if (MOON) { if (slope > 0.6) { r = 150; g = 148; b = 144; } else { r = 205; g = 202; b = 196; } }
      else if (IO) { if (slope > 0.6) { r = 176; g = 150; b = 98; } else { r = 226; g = 208; b = 142; } }
      else if (OFF) { if (slope > 0.85) { r = 170; g = 120; b = 92; } else { r = 226; g = 182; b = 140; } } else if (snow) { r = 244; g = 248; b = 252; } else if (slope > 0.85 || h > 2750) { r = 214; g = 206; b = 194; } else if (maps[k * 3 + 2] > 100) { r = 176; g = 207; b = 148; } else { r = 227; g = 231; b = 190; }
      const f = 0.5 + 0.62 * clamp((-sx * lx + ly - sz * lz) / Math.sqrt(1 + slope * slope), 0, 1); r *= f; g *= f; b *= f;
      const ci = OFF ? 100 : 50, c = Math.floor(h / ci), cr = Math.floor(H[k + step] / ci), cd = Math.floor(H[k + G * step] / ci);
      if (c !== cr || c !== cd) {                    // contour every 50 m, heavier every 200 m; blue on snow, brown elsewhere (Mars: 100 m and 500 m)
        const a = (((Math.max(c, cr, cd) % (OFF ? 5 : 4)) + (OFF ? 5 : 4)) % (OFF ? 5 : 4)) === 0 ? 0.6 : 0.3, cr0 = snow ? 60 : 128, cg0 = snow ? 120 : 84, cb0 = snow ? 190 : 46;
        r += (cr0 - r) * a; g += (cg0 - g) * a; b += (cb0 - b) * a;
      }
    }
    const o = (j * n + i) * 4; d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0); return cv;
}
function toggleGPS() {
  if (S.mode === 'title') return;
  gps.on = !gps.on; document.body.classList.toggle('gps', gps.on);
  $('gps').setAttribute('aria-hidden', String(!gps.on)); $('bGps').classList.toggle('active', gps.on);
  if (gps.on) updateGPS();
}
function gpsZoom(d) { gps.zoom = clamp(gps.zoom + d, 0, GPS_SPAN.length - 1); if (gps.on) updateGPS(); }
function updateGPS() {
  if (!gps.on) return;
  if (!gps.base) gps.base = gpsBase();
  const cv = $('gpsMap'), ctx = gps.ctx || (gps.ctx = cv.getContext('2d')), W = cv.width, u = W / 320;      // u: one CSS pixel
  const p = S.mode === 'fly' ? S.flyPos : S.pos, yaw = S.mode === 'play' && !S.fp ? S.heading : S.yaw;
  const span = Math.min(GPS_SPAN[gps.zoom] * (gps.zoom === 3 ? SIZE / 8000 : 1), SIZE), x0 = clamp(p.x - span / 2, 0, SIZE - span), z0 = clamp(p.z - span / 2, 0, SIZE - span), k = W / span, bn = gps.base.width / SIZE;
  const X = (x) => (x - x0) * k, Z = (z) => (z - z0) * k;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(gps.base, x0 * bn, z0 * bn, span * bn, span * bn, 0, 0, W, W);
  ctx.lineJoin = ctx.lineCap = 'round';
  // footpaths: brown dashes for hiking paths, red for mountain paths, grey dots for alpine routes
  for (let kd = 0; kd < 3; kd++) {
    ctx.strokeStyle = ['#5a3d22', '#b3261e', '#33383d'][kd]; ctx.lineWidth = (kd === 2 ? 1.5 : 1.3) * u; ctx.setLineDash(kd === 2 ? [1.5 * u, 3 * u] : [5 * u, 2.5 * u]); ctx.beginPath();
    for (const w of TRAILS) {
      if (w.k !== kd || w.b[2] < x0 || w.b[0] > x0 + span || w.b[3] < z0 || w.b[1] > z0 + span) continue;
      for (let i = 0; i < w.p.length; i += 2) { if (i) ctx.lineTo(X(w.p[i]), Z(w.p[i + 1])); else ctx.moveTo(X(w.p[i]), Z(w.p[i + 1])); }
    }
    ctx.stroke();
  }
  // the marked route up the ridge
  ctx.setLineDash([5 * u, 4 * u]); ctx.strokeStyle = '#d2232a'; ctx.lineWidth = 1.7 * u; ctx.beginPath();
  ROUTE.forEach((q, i) => (i ? ctx.lineTo(X(q.x), Z(q.z)) : ctx.moveTo(X(q.x), Z(q.z)))); ctx.stroke(); ctx.setLineDash([]);
  // your own track
  const P = track.pts;
  if (P.length > 1) {
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 4.4 * u; ctx.beginPath();
    for (let i = 0; i < P.length; i++) { const q = P[i]; if (q.brk || !i) ctx.moveTo(X(q.x), Z(q.z)); else ctx.lineTo(X(q.x), Z(q.z)); }
    ctx.stroke(); ctx.strokeStyle = '#1463ff'; ctx.lineWidth = 2.6 * u; ctx.stroke();
  }
  // anchors
  for (const a of anchors) { ctx.beginPath(); ctx.arc(X(a.x), Z(a.z), 2.6 * u, 0, 6.283); ctx.fillStyle = '#ffd21f'; ctx.fill(); ctx.lineWidth = u; ctx.strokeStyle = '#1b1b1b'; ctx.stroke(); }
  if (rover) { const x = X(rover.x), z = Z(rover.z); ctx.fillStyle = '#ff7a1a'; ctx.strokeStyle = '#1b1b1b'; ctx.lineWidth = u; ctx.fillRect(x - 5 * u, z - 3 * u, 10 * u, 6 * u); ctx.strokeRect(x - 5 * u, z - 3 * u, 10 * u, 6 * u); }          // the rover
  for (const f of finds.list) if (finds.seen.has(f.id) || Math.hypot(f.x - p.x, f.z - p.z) < 700) { const x = X(f.x), z = Z(f.z); if (x < 0 || z < 0 || x > W || z > W) continue; ctx.beginPath(); ctx.arc(x, z, 3 * u, 0, 6.283); ctx.fillStyle = finds.seen.has(f.id) ? '#6f7d7b' : '#12c8a8'; ctx.fill(); ctx.lineWidth = u; ctx.strokeStyle = '#1b1b1b'; ctx.stroke(); }          // things to find, once you are near
  // named places
  ctx.font = `600 ${11.5 * u}px "Barlow Condensed", sans-serif`; ctx.textBaseline = 'middle';
  for (const q of POI) {
    if (!q.el && !q.hut) continue;
    const sx = X(q.x), sy = Z(q.z); if (sx < 4 || sy < 4 || sx > W - 4 || sy > W - 4) continue;
    ctx.fillStyle = '#16181a'; ctx.beginPath();
    if (q.hut) ctx.rect(sx - 3 * u, sy - 3 * u, 6 * u, 6 * u); else { ctx.moveTo(sx, sy - 4.5 * u); ctx.lineTo(sx + 4 * u, sy + 3 * u); ctx.lineTo(sx - 4 * u, sy + 3 * u); ctx.closePath(); }
    ctx.fill();
    const label = `${q.name} ${Math.round(q.y)}`, tw = ctx.measureText(label).width, tx = sx + 7 * u + tw > W - 4 ? sx - 7 * u - tw : sx + 7 * u;
    ctx.lineWidth = 3 * u; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.strokeText(label, tx, sy); ctx.fillText(label, tx, sy);
  }
  // you
  ctx.save(); ctx.translate(X(p.x), Z(p.z)); ctx.rotate(Math.PI - yaw);
  ctx.beginPath(); ctx.moveTo(0, -30 * u); ctx.arc(0, 0, 30 * u, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5); ctx.lineTo(0, 0); ctx.closePath(); ctx.fillStyle = 'rgba(255,122,0,.2)'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(0, -9 * u); ctx.lineTo(6.5 * u, 7 * u); ctx.lineTo(0, 3.5 * u); ctx.lineTo(-6.5 * u, 7 * u); ctx.closePath();
  ctx.fillStyle = '#ff7a00'; ctx.fill(); ctx.lineWidth = 1.6 * u; ctx.strokeStyle = '#111'; ctx.stroke(); ctx.restore();
  // scale bar and north
  const nice = [20, 50, 100, 200, 500, 1000, 2000].filter((m) => m <= span / 3).pop(), bw = nice * k, by = W - 12 * u;
  ctx.lineCap = 'butt'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 5 * u; ctx.beginPath(); ctx.moveTo(10 * u, by); ctx.lineTo(10 * u + bw, by); ctx.stroke();
  ctx.strokeStyle = '#111'; ctx.lineWidth = 2.4 * u; ctx.beginPath(); ctx.moveTo(10 * u, by); ctx.lineTo(10 * u + bw, by); ctx.stroke();
  const sl = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
  ctx.fillStyle = '#111'; ctx.lineWidth = 3 * u; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.strokeText(sl, 10 * u, by - 10 * u); ctx.fillText(sl, 10 * u, by - 10 * u);
  ctx.strokeText('N', W - 19 * u, 29 * u); ctx.fillText('N', W - 19 * u, 29 * u);
  ctx.beginPath(); ctx.moveTo(W - 15 * u, 6 * u); ctx.lineTo(W - 10.5 * u, 19 * u); ctx.lineTo(W - 19.5 * u, 19 * u); ctx.closePath(); ctx.fill();
  // readouts
  const fmt = (v) => v.toFixed(0).replace(/(\d{3})(\d{3})$/, ' $1 $2');
  const brg = ((Math.atan2(Math.sin(yaw), -Math.cos(yaw)) / DEG) + 360) % 360, sm = POI[3], ds = Math.hypot(sm.x - p.x, sm.z - p.z), dy = sm.y - p.y;
  $('gpsPlace').textContent = placeName();
  $('gpsCoord').textContent = coordText(p);
  $('gpsAlt').textContent = `${Math.round(p.y)} m`;
  $('gpsHead').textContent = `${['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(brg / 45) % 8]} ${String(Math.round(brg) % 360).padStart(3, '0')}°`;
  $('gpsNext').textContent = `${MARS ? 'Rim' : 'Summit'} ${fmtDist(ds)} · ${dy >= 0 ? '+' : '−'}${Math.abs(Math.round(dy))} m`;
  $('gpsLen').textContent = `Track ${fmtDist(track.len)}`;
}

// ───────────────────────── HUD ─────────────────────────
const SIGN = { drive: ['Rover', '', 'walk'], walk: ['Wanderweg', 'T1', 'walk'], scramble: ['Bergweg', 'T4 · hands on', 'scramble'], steep: ['Bergweg', 'T4 · on foot', 'scramble'], climb: ['Alpine Route', 'AD', 'climb'], fall: ['Falling', '!', 'climb'], swim: ['Swimming', '4 °C', 'climb'], sink: ['Sinking', '!', 'climb'], ice: ['Firn & ice', 'crampons', 'climb'], rappel: ['Abseil', '50 m rope', 'climb'], tree: ['Tree', '', 'scramble'] };
if (MARS) Object.assign(SIGN, { walk: ['Open ground', 'easy', 'walk'], scramble: ['Talus', 'hands on', 'scramble'], steep: ['Talus', 'steep', 'scramble'], climb: ['Lava cliff', 'climb', 'climb'] });
if (IO) Object.assign(SIGN, { walk: ['Sulfur crust', 'easy', 'walk'], scramble: ['Talus', 'hands on', 'scramble'], steep: ['Talus', 'steep', 'scramble'], climb: ['Rock face', 'climb', 'climb'] });
if (SEA) Object.assign(SIGN, { walk: ['Mud', 'easy', 'walk'], scramble: ['Rubble', 'hands on', 'scramble'], steep: ['Rubble', 'steep', 'scramble'], climb: ['Rock wall', 'climb', 'climb'] });
if (MOON) Object.assign(SIGN, { walk: ['Regolith', 'easy', 'walk'], scramble: ['Talus', 'hands on', 'scramble'], steep: ['Talus', 'steep', 'scramble'], climb: ['Rock face', 'climb', 'climb'] });
function flash(a) { const el = $('flash'); el.style.transition = 'none'; el.style.opacity = a; requestAnimationFrame(() => { el.style.transition = 'opacity 1.2s'; el.style.opacity = 0; }); }
// where you are: Swiss grid on Earth, latitude and longitude on Mars
function coordText(p) {
  if (OFF) {
    const g = meta.geo, lat = g.lat - ((p.z - SIZE / 2) / g.R) / DEG, lon = g.lon + ((p.x - SIZE / 2) / (g.R * Math.cos(lat * DEG))) / DEG;
    if (WLD.west) return `${Math.abs(lat).toFixed(3)}° ${lat >= 0 ? 'N' : 'S'}  ${((360 - lon) % 360).toFixed(3)}° W`;          // Io's maps count longitude westwards
    return `${Math.abs(lat).toFixed(3)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(3)}° ${lon >= 0 ? 'E' : 'W'}`;
  }
  const f = (v) => v.toFixed(0).replace(/(\d{3})(\d{3})$/, ' $1 $2');
  return `${f(meta.E0 + p.x)} / ${f(meta.Ntop - p.z)}`;
}
function placeName() {
  const p = S.mode === 'fly' ? S.flyPos : S.pos;
  let best = null, bd = 1e9;
  for (const q of POI) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < q.r && d < bd) { bd = d; best = q.name; } }
  if (best) return best;
  if (S.mode === 'fly') return 'Drone view';
  if (SEA) { const sl = S.slopeDeg; return p.y < -10850 ? 'Challenger Deep' : p.y < -10500 ? 'Trench floor' : p.y > -7200 ? 'Inner-wall crest' : sl > 40 ? 'Fault scarp' : 'Inner wall'; }
  if (IO) { const sl = S.slopeDeg; return p.y > 16500 ? 'Boösaule summit' : sl > 32 ? 'South-east scarp' : p.y < 7000 ? 'Lower Boösaule' : 'Boösaule Montes'; }
  if (MOON) { const sl = S.slopeDeg; return p.y < -2010 ? 'Hadley Rille' : p.y < -1820 && sl < 10 ? 'Palus Putredinis' : p.y > 1300 ? 'Hadley Delta summit' : sl > 18 ? 'Hadley Delta' : 'Apennine bench'; }
  if (OFF) { const sl = S.slopeDeg; return sl > 48 ? 'Lava cliff' : p.y < -800 ? 'Amazonis plains' : p.y > 6250 ? 'Escarpment rim' : sl > 25 ? 'Escarpment face' : 'Lava bench'; }
  const sn = p.y > 3150, sl = S.slopeDeg;
  if (S.deep) return 'Open water';
  if (mapAt(p.x, p.z, 1) > 0.3) return 'Lake shore';
  if (mapAt(p.x, p.z, 2) > 0.4) return 'Larch forest';
  return sl > 48 ? (sn ? 'Mixed face' : 'Rock face') : p.y < 2600 ? 'Alpine meadow' : sn ? 'Snowfield' : 'Moraine';
}
function updateHUD() {
  document.body.classList.toggle('fp', S.fp && S.mode === 'play');
  const p = S.mode === 'fly' ? S.flyPos : S.pos;
  $('alt').textContent = Math.round(SEA ? -p.y : p.y).toLocaleString('en').replace(',', ' ');
  $('place').textContent = placeName();
  $('coords').textContent = coordText(p);
  if (ROUTE.length) { const n = nextStop(p), dy = Math.round(n.q.y - p.y); $('next').textContent = `${n.q.name} ${fmtDist(n.d)} · ${dy >= 0 ? '+' : '−'}${Math.abs(dy).toLocaleString('en').replace(',', ' ')} m`; $('found').textContent = finds.list.length ? `Found ${finds.seen.size}/${finds.list.length}${SEA && sea ? ` · animals ${sea.species.filter((q) => seen.has(q.name)).length}/${sea.species.length}` : ''}` : ''; }
  const hh = Math.floor(S.hour), mm = Math.floor((S.hour - hh) * 60);
  if (AIRLESS) {          // the Moon's day is a month long: give the sun's height, and which part of the lunar day it is
    const el = Math.asin(clamp(U.uSun.value.y, -1, 1)) / DEG, w = Math.atan2(Math.sin(lunarW()), Math.cos(lunarW()));
    $('clock').textContent = `Sun ${el < 0 ? '−' : ''}${Math.abs(Math.round(el))}°`;
    const pre = IO ? 'Io' : 'Lunar';
    $('wx').textContent = IO && el > -1 && jupiterCover() > 0.5 ? 'Eclipse · the sun is behind Jupiter' : el < -1 ? (IO ? 'Io night · Jupiter-light' : 'Lunar night · earthlight') : w < -0.9 ? `${pre} morning` : w > 0.9 ? `${pre} afternoon` : `${pre} noon`;
    $('fc').textContent = S.atHut && S.mode === 'play' && S.started ? lunarTime().replace(/^no weather, ever\. /, '') : '';
  } else {
  $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  $('wx').textContent = SEA ? `${Math.round(1.013 - p.y * 0.0993).toLocaleString('en').replace(',', ' ')} bar · 1.5 °C` : WX[S.wx].name + (U.uSun.value.y < -0.05 ? ' · night' : '');          // sea water: about a bar more every 10 m
  $('fc').textContent = S.atHut && S.mode === 'play' && S.started && true ? `Forecast: ${forecast()}` : '';
  }
  const [nm, grade, cls] = SIGN[S.mode === 'fly' ? 'walk' : S.moveKind === 'steep' && S.surf === 'ice' ? 'ice' : S.moveKind];
  $('sign').className = `sign ${cls}`; $('signName').textContent = S.mode === 'fly' ? 'Drone' : nm; $('signGrade').textContent = S.mode === 'fly' ? '' : S.moveKind === 'tree' && S.tree ? `${S.tree.up.toFixed(0)} m up` : S.moveKind === 'drive' ? `${Math.round(Math.abs(rover.v) * 3.6)} km/h` : S.moveKind === 'climb' ? `UIAA ${S.grade}` : S.moveKind === 'ice' ? (S.tools ? 'crampons on' : 'no crampons!') : S.surf === 'ice' ? 'on foot' : S.surf === 'snow' ? 'snow' : S.moveKind === 'walk' && S.slopeDeg >= 14 ? (OFF ? (SEA ? 'steep' : S.slopeDeg >= 25 ? 'steep, loose' : 'steep') : S.slopeDeg >= 25 ? 'T3' : 'T2') : grade;
  $('stance').classList.toggle('bad', !!S.cold); $('stance').textContent = S.mode !== 'play' ? '' : S.cold ? 'cold: losing health' : S.verg && !S.tools ? 'verglas' : S.stance ? 'good stance' : S.risk > 0.07 ? 'slip risk!' : S.risk > 0.022 ? 'slip risk' : S.surf === 'loose' ? 'loose rock' : S.surf === 'slab' ? 'smooth slab' : S.surf === 'crack' ? 'crack line' : S.grip > 0.45 && S.moveKind === 'climb' ? 'good holds' : ''; $('toolsTag').textContent = S.tools ? 'axe out' : '';
  $('slope').textContent = `${Math.round(S.slopeDeg)}°`;
  $('stam').style.transform = `scaleX(${S.stamina / CFG.staminaMax})`; $('stamBox').classList.toggle('low', S.stamina < 25);
  $('stamCap').style.width = `${Math.min(80, S.real ? S.fatigue + S.hurt : 0)}%`;
  $('hp').style.transform = `scaleX(${S.health / CFG.healthMax})`;
  $('anch').textContent = S.anchorsLeft; { const a = roped(), d = a ? a.distanceTo(S.pos) : 0; $('roped').textContent = S.fixed ? 'fixed rope' : a ? (d > 3 ? `roped · ${Math.round(d)} m out` : 'roped') : 'unroped'; $('roped').classList.toggle('yes', !!a || !!S.fixed); $('roped').classList.toggle('far', !S.fixed && d > 15); }
  {
    const y = yeti, show = y.placed && y.state === 'chase' && y.dist < 500 && S.mode === 'play';
    if (show) {
      _v2.set(y.pos.x, y.pos.y + 3.8, y.pos.z).project(camera);
      let sx = (_v2.x * 0.5 + 0.5) * innerWidth, sy = (-_v2.y * 0.5 + 0.5) * innerHeight;
      if (_v2.z > 1) { sx = innerWidth - sx; sy = innerHeight - 230; }
      y.el.style.transform = `translate(${clamp(sx, 70, innerWidth - 70).toFixed(0)}px, ${clamp(sy, 64, innerHeight - 215).toFixed(0)}px)`;
      y.el.lastElementChild.textContent = `${Math.round(y.dist)} m`;
    }
    y.el.style.opacity = show ? 1 : 0;
  }
  if (MODE.kind !== 'climb') MODE.hud();
  if (OFF) updateVisor(p);
  $('bTree').textContent = rover ? 'Drive' : 'Tree'; $('bTree').style.display = S.mode === 'play' && (S.nearTree || S.tree || S.drive || roverNear()) ? '' : 'none';
  // waypoint tags
  const w = innerWidth, h = innerHeight;
  let prevY = -1e9, prevX = -1e9;
  for (const q of POI) {
    if (!q.el) continue;
    _v2.set(q.x, q.y + 6, q.z); const dist = _v2.distanceTo(camera.position);
    _v2.project(camera);
    const behind = _v2.z > 1; let sx = (_v2.x * 0.5 + 0.5) * w, sy = (-_v2.y * 0.5 + 0.5) * h;
    if (behind) { sx = w - sx; sy = h - 40; }
    sx = clamp(sx, 70, w - 70); sy = clamp(sy, 64, h - 215);
    const topClear = w < 600 ? 250 : sx > w - 240 ? 205 : 150;
    if (sy < topClear && (w < 600 || sx < 300 || sx > w - 240)) sy = topClear;                  // clear of the corner readouts
    if (Math.abs(sx - prevX) < 130 && Math.abs(sy - prevY) < 46) sy = prevY + 46;   // keep stacked tags apart
    prevX = sx; prevY = sy;
    q.el.style.transform = `translate(${sx.toFixed(0)}px, ${sy.toFixed(0)}px)`;
    q.el.style.opacity = dist < 60 ? 0 : 1;
    const dy = q.y - p.y;
    q.el.lastElementChild.textContent = `${dist >= 1000 ? (dist / 1000).toFixed(1) + ' km' : Math.round(dist / 10) * 10 + ' m'} · ${dy >= 0 ? '+' : '−'}${Math.abs(Math.round(dy))} m`;
  }
}

// ───────────────────────── helmet visor (Mars) ─────────────────────────
// On Mars the GPS is projected on the inside of the helmet: a compass tape across the top, a marker over the next
// stop on the route (or an arrow at the edge when it is out of view), the next pole ahead, and the map as a disc in the corner.
const visor = { ctx: null, tgt: null };
const _vd = new THREE.Vector3();
let alongR = null;
function nextStop(p) {          // the next stop, and how far it is by the trail: every readout uses this
  if (!alongR) { alongR = [0]; for (let i = 1; i < ROUTE.length; i++) alongR.push(alongR[i - 1] + Math.hypot(ROUTE[i].x - ROUTE[i - 1].x, ROUTE[i].z - ROUTE[i - 1].z)); alongR.stop = POI.slice(0, 4).map((q) => { let b = 1e18, k = 0; ROUTE.forEach((o, i) => { const d = (o.x - q.x) ** 2 + (o.z - q.z) ** 2; if (d < b) { b = d; k = i; } }); return alongR[k] + (q === POI[3] ? Math.sqrt(b) : q === POI[0] ? -Math.sqrt(b) : 0); }); }
  let b = 1e18, k = 0; for (let i = 0; i < ROUTE.length; i++) { const d = (ROUTE[i].x - p.x) ** 2 + (ROUTE[i].z - p.z) ** 2; if (d < b) { b = d; k = i; } }
  const at = alongR[k], down = S.summited && !S.done, stops = alongR.stop; let j = down ? 0 : 3;
  if (down) { for (let i = 3; i >= 0; i--) if (stops[i] < at - 25) { j = i; break; } } else for (let i = 0; i < 4; i++) if (stops[i] > at + 25) { j = i; break; }
  return { q: POI[j], d: Math.max(Math.abs(stops[j] - at), Math.hypot(POI[j].x - p.x, POI[j].z - p.z)), k, down };
}
function visorTarget(p) {          // the next stop, and the post two ahead
  const n = nextStop(p); return { tgt: n.q, d: n.d, pole: ROUTE[clamp(n.k + (n.down ? -2 : 2), 0, ROUTE.length - 1)] };
}
function visorPlace(el, x, y, z, w, h, edge) {          // screen position of a point in the world; null when behind or off screen
  _v2.set(x, y, z).project(camera);
  const behind = _v2.z > 1, sx = (_v2.x * 0.5 + 0.5) * w, sy = (-_v2.y * 0.5 + 0.5) * h;
  const on = !behind && sx > 40 && sx < w - 40 && sy > 70 && sy < h - 60;
  if (on) { el.style.transform = `translate(${sx.toFixed(0)}px, ${sy.toFixed(0)}px)`; el.style.opacity = 1; }
  else el.style.opacity = 0;
  if (edge) {
    if (on) edge.style.opacity = 0;
    else {          // an arrow on an ellipse round the middle of the view, pointing the way to turn
      let ax = _v2.x, ay = _v2.y; if (behind) { ax = -ax; ay = -ay; }
      if (Math.abs(ax) < 1e-3 && Math.abs(ay) < 1e-3) ax = 1;
      const a = Math.atan2(-ay * h, ax * w), rx = w * 0.40, ry = h * 0.36;
      edge.style.transform = `translate(${(w / 2 + Math.cos(a) * rx).toFixed(0)}px, ${(h / 2 + Math.sin(a) * ry).toFixed(0)}px) rotate(${(a * 180 / Math.PI).toFixed(1)}deg)`;
      edge.style.opacity = 1;
    }
  }
  return on;
}
function updateVisor(p) {
  if (!gps.on || !ROUTE.length || S.mode === 'title') return;
  const w = innerWidth, h = innerHeight, { tgt, pole, d: dist } = visorTarget(p);
  const dy = tgt.y - p.y;
  const sign = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v)).toLocaleString('en').replace(',', ' ')} m`;
  visorPlace($('vMark'), tgt.x, tgt.y + 8, tgt.z, w, h, $('vEdge'));
  $('vMark').children[1].textContent = tgt.name; $('vMark').children[2].textContent = `${fmtDist(dist)} · ${sign(dy)}`;
  $('vEdge').firstElementChild.textContent = tgt.name;
  const py = hAt(pole.x, pole.z), pd = Math.hypot(pole.x - p.x, pole.z - p.z);
  if (pd > 12) { visorPlace($('vRoute'), pole.x, py + 2.6, pole.z, w, h); $('vRoute').lastElementChild.textContent = `${Math.round(pd)} m`; } else $('vRoute').style.opacity = 0;
  // compass tape
  const cv = $('vTape'), ctx = visor.ctx || (visor.ctx = cv.getContext('2d')), W = cv.width, H = cv.height, u = W / 520;
  camera.getWorldDirection(_vd);
  const brg = ((Math.atan2(_vd.x, -_vd.z) / DEG) + 360) % 360, tb = ((Math.atan2(tgt.x - p.x, -(tgt.z - p.z)) / DEG) + 360) % 360;
  const span = 120, px = W / span, X = (b) => W / 2 + (((b - brg + 540) % 360) - 180) * px;
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = ctx.fillStyle = 'rgba(140,255,230,.92)'; ctx.shadowColor = 'rgba(80,255,220,.7)'; ctx.shadowBlur = 6 * u;
  ctx.lineWidth = 1.4 * u; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.beginPath(); ctx.moveTo(0, 30 * u); ctx.lineTo(W, 30 * u); ctx.globalAlpha = 0.35; ctx.stroke(); ctx.globalAlpha = 1;
  for (let b = Math.ceil((brg - span / 2) / 5) * 5; b <= brg + span / 2; b += 5) {
    const x = X(b), bb = ((b % 360) + 360) % 360, big = bb % 45 === 0, mid = bb % 15 === 0;
    ctx.globalAlpha = Math.max(0, 1 - Math.abs(x - W / 2) / (W / 2)) ** 0.6;
    ctx.beginPath(); ctx.moveTo(x, 30 * u); ctx.lineTo(x, 30 * u - (big ? 12 : mid ? 8 : 4) * u); ctx.stroke();
    if (big) { ctx.font = `700 ${15 * u}px "Barlow Condensed", sans-serif`; ctx.fillText(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][bb / 45], x, 13 * u); }
    else if (mid) { ctx.font = `600 ${11 * u}px "Barlow Condensed", sans-serif`; ctx.fillText(String(bb).padStart(3, '0'), x, 14 * u); }
  }
  ctx.globalAlpha = 1;
  // the bearing to the next stop: a diamond on the tape, or a caret at its end
  const off = ((tb - brg + 540) % 360) - 180;
  ctx.fillStyle = '#ffb347'; ctx.shadowColor = 'rgba(255,150,40,.8)';
  if (Math.abs(off) <= span / 2 - 4) { const x = X(tb); ctx.beginPath(); ctx.moveTo(x, 33 * u); ctx.lineTo(x + 6 * u, 40 * u); ctx.lineTo(x, 47 * u); ctx.lineTo(x - 6 * u, 40 * u); ctx.closePath(); ctx.fill(); }
  else { const s = Math.sign(off), x = s > 0 ? W - 8 * u : 8 * u; ctx.beginPath(); ctx.moveTo(x + s * 6 * u, 40 * u); ctx.lineTo(x - s * 4 * u, 33 * u); ctx.lineTo(x - s * 4 * u, 47 * u); ctx.closePath(); ctx.fill(); }
  ctx.fillStyle = 'rgba(140,255,230,.95)'; ctx.shadowColor = 'rgba(80,255,220,.7)';
  ctx.beginPath(); ctx.moveTo(W / 2, 31 * u); ctx.lineTo(W / 2 + 5 * u, 38 * u); ctx.lineTo(W / 2 - 5 * u, 38 * u); ctx.closePath(); ctx.fill();
  ctx.font = `700 ${14 * u}px "Barlow Condensed", sans-serif`; ctx.fillText(String(Math.round(brg) % 360).padStart(3, '0') + '°', W / 2, 54 * u);
  $('vRead').children[0].textContent = `Next · ${tgt.name}`;
  $('vRead').children[1].textContent = `Alt ${sign(p.y).replace('+', '')} · ${coordText(p)}`;
}

// ───────────────────────── settings, pause, saved climb ─────────────────────────
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* nothing to remove */ } },
};
const PREF = { sens: 1, invert: false, fov: 58, quality: 'auto', volume: 0.8, time: 30, nightFast: true, third: false };          // third: start in third person (first person is the default)
const TIME_SPEEDS = [1, 10, 30, 60, 120, 300];             // times real time; 30 is a day in 48 minutes
// The weather keeps game time, so a storm lasts as many game hours whatever the clock does; capped so it cannot flicker at the top speeds.
const wxSpeed = () => Math.min(PREF.time / 30, 4);
const QUALITY_PR = { low: 0.7, medium: 1, high: 2 };
// [lowest, highest] pixels per screen point for the current setting
const prRange = () => {
  const top = PREF.quality === 'auto' ? Math.min(devicePixelRatio, 2) : Math.min(QUALITY_PR[PREF.quality], Math.max(1, devicePixelRatio));
  return [Math.min(top, { auto: 0.6, low: 0.5, medium: 0.7, high: 0.9 }[PREF.quality]), top];
};
function loadPrefs() {
  try { Object.assign(PREF, JSON.parse(store.get('mh-prefs') || '{}')); } catch (e) { /* keep the defaults */ }
  PREF.sens = clamp(+PREF.sens || 1, 0.3, 2.5); PREF.fov = clamp(Math.round(+PREF.fov || 58), 45, 90);
  PREF.volume = clamp(PREF.volume == null || isNaN(+PREF.volume) ? 0.8 : +PREF.volume, 0, 1);
  if (!['auto', 'low', 'medium', 'high'].includes(PREF.quality)) PREF.quality = 'auto';
  PREF.invert = !!PREF.invert; PREF.third = !!PREF.third;
  PREF.time = TIME_SPEEDS.includes(+PREF.time) ? +PREF.time : 30; PREF.nightFast = PREF.nightFast !== false;
}
function applyPrefs(save = true) {
  $('pSens').value = PREF.sens; $('oSens').textContent = `${PREF.sens.toFixed(2)}×`;
  $('pFov').value = PREF.fov; $('oFov').textContent = `${PREF.fov}°`;
  $('pVol').value = PREF.volume; $('oVol').textContent = `${Math.round(PREF.volume * 100)}%`;
  $('pQual').value = PREF.quality; $('pInv').checked = PREF.invert; $('pThird').checked = PREF.third; $('pTime').value = PREF.time; $('pNight').checked = PREF.nightFast;
  if (renderer) { const [lo, hi] = prRange(); pr = Math.min(hi, Math.max(lo, pr)); }          // applied at the start of the next frame
  wind.volume();
  if (renderer) applyGfx();
  if (save) store.set('mh-prefs', JSON.stringify(PREF));
}
let pauseAt = -1e9;
function setPause(on) {
  on = !!on; if (on === S.paused) return;
  S.paused = on; pauseAt = performance.now();
  const el = $('pause'); el.classList.toggle('on', on); el.setAttribute('aria-hidden', String(!on));
  const inTitle = S.mode === 'title';
  if (on) {
    keys.clear(); touch.mx = touch.mz = 0;
    padStatus();
    $('pauseH').textContent = inTitle ? 'Settings' : 'Paused'; $('resume').textContent = inTitle ? 'Done' : 'Resume (Esc)';
    $('pSave').hidden = $('pQuit').hidden = inTitle;
    if (!inTitle) saveGame();
    $('saveNote').textContent = inTitle ? 'These settings are kept for next time.' : S.saveOk ? 'Your climb saves by itself: every 20 seconds, at anchors and at huts. Continue from the title screen.' : 'This browser is not letting the page keep data, so the climb cannot be saved.';
    if (document.exitPointerLock) document.exitPointerLock();
    if (!inTitle && wind.ctx && wind.ctx.suspend) wind.ctx.suspend();
    $('resume').focus();
  } else {
    if (wind.ctx && wind.ctx.resume) wind.ctx.resume();
    if (!inTitle && !isTouch) { try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* drag-look still works */ } }
  }
}

const SAVE_KEY = WID === 'matterhorn' ? 'mh-climb-v1' : `mh-climb-${WID}-v1`;          // each world keeps its own climb
const newDay = (n) => ({ n, up: 0, down: 0, dist: 0, hi: 0, falls0: S.falls, placed: 0, back: 0, ms: 0 });
function saveGame() {
  if (S.mode === 'title' || !S.started || MODE.kind !== 'climb') return false;          // the other games leave the saved climb alone
  if (S.fall || S.air || S.rap || S.tree || S.deep) return false;            // only ever save a spot you can stand on
  const r1 = (v) => Math.round(v * 10) / 10, v3 = (v) => [r1(v.x), r1(v.y), r1(v.z)], P = track.pts, pts = [];
  let carry = false;
  for (let i = 0; i < P.length; i++) { carry = carry || !!P[i].brk; if (i % 3 === 0 || i === P.length - 1) { pts.push(Math.round(P[i].x * 10), Math.round(P[i].y * 10), Math.round(P[i].z * 10), carry ? 1 : 0); carry = false; } }
  const d = {
    v: 1, at: Date.now(), pos: [r1(S.pos.x), r1(S.pos.z)], alt: Math.round(S.pos.y), yaw: r1(S.yaw), pitch: r1(S.pitch), hour: S.hour,
    wx: S.wx, wxTimer: Math.round(S.wxTimer), wxQ: S.wxQ, snowAdd: S.snowAdd, verglas: S.verglas,
    stamina: r1(S.stamina), health: r1(S.health), fatigue: r1(S.fatigue), hurt: S.hurt, rescues: S.rescues, jumped: S.jumped, real: S.real, anchorsLeft: S.anchorsLeft, anchors: anchors.map(v3), respawn: v3(S.respawn), safe: v3(S.safe),
    summited: S.summited, done: S.done, falls: S.falls, anchorsUsed: S.anchorsUsed, anchorsBack: S.anchorsBack, nights: S.nights, nightSeen: S.nightSeen, summitMs: S.summitMs, playMs: Math.round(S.playMs),
    tools: S.tools, upright: S.upright, lamp: S.lamp, moon: Math.round(S.moonT * 1000) / 1000, fp: S.fp, day: S.day, yeti: yeti.placed ? [r1(yeti.pos.x), r1(yeti.pos.z), Math.round(yeti.cool)] : null,
    rover: rover ? [r1(rover.x), r1(rover.z), Math.round(rover.yaw * 100) / 100] : null,
    finds: [...finds.seen],
    track: { show: track.show, len: Math.round(track.len), pts },
  };
  S.saveOk = store.set(SAVE_KEY, JSON.stringify(d)); S.saveT = 0;
  return S.saveOk;
}
function readSave() {
  try { const d = JSON.parse(store.get(SAVE_KEY) || 'null'); return d && d.v === 1 && Array.isArray(d.pos) && isFinite(d.pos[0]) && isFinite(d.pos[1]) ? d : null; } catch (e) { return null; }
}
function restoreGame(d) {
  setStaminaMode(!!d.real, false);
  S.pos.set(d.pos[0], hAt(d.pos[0], d.pos[1]), d.pos[1]); S.yaw = +d.yaw || 0; S.heading = S.yaw; S.pitch = d.pitch == null ? -0.18 : +d.pitch; S.camPos.set(0, 0, 0);
  S.hour = isFinite(d.hour) ? d.hour : 7.1; S.wx = WX[d.wx] ? d.wx : 'clear'; for (const k in S.w) S.w[k] = WX[S.wx][k];
  S.wxTimer = +d.wxTimer || 120; S.wxQ = Array.isArray(d.wxQ) ? d.wxQ.filter((q) => q && WX[q.k] && q.d > 0) : []; wxFill();
  S.snowAdd = clamp(+d.snowAdd || 0, 0, 1); S.verglas = clamp(+d.verglas || 0, 0, 1);
  S.fatigue = clamp(+d.fatigue || 0, 0, 65); S.hurt = clamp(+d.hurt || 0, 0, CFG.hurtMax); S.rescues = d.rescues | 0; S.jumped = !!d.jumped; S.health = clamp(+d.health || CFG.healthMax, 1, CFG.healthMax); S.stamina = clamp(+d.stamina || 0, 0, stMax());
  S.anchorsLeft = clamp(d.anchorsLeft | 0, 0, CFG.anchors);
  anchors.length = 0; for (const a of d.anchors || []) { const v = new THREE.Vector3(a[0], a[1], a[2]); v.t = -99; v.post = !!ROUTE && ROUTE.some((q) => Math.hypot(q.x - v.x, q.z - v.z) < 0.3); anchors.push(v); } syncAnchors();
  S.respawn.fromArray(d.respawn || [S.pos.x, S.pos.y, S.pos.z]); S.safe.fromArray(d.safe || d.respawn || [S.pos.x, S.pos.y, S.pos.z]);
  S.summited = !!d.summited; S.done = !!d.done; S.falls = d.falls | 0; S.anchorsUsed = d.anchorsUsed | 0; S.anchorsBack = d.anchorsBack | 0; S.nights = d.nights | 0; S.nightSeen = !!d.nightSeen; S.summitMs = +d.summitMs || 0; S.playMs = +d.playMs || 0;
  S.tools = !!d.tools; $('bAxe').classList.toggle('active', S.tools); S.upright = !!d.upright; $('bGait').classList.toggle('active', S.upright); S.lamp = !!d.lamp; $('bLamp').classList.toggle('active', S.lamp); S.moonT = +d.moon || 0; S.tumble = null; S.fp = !!d.fp;
  finds.seen.clear(); for (const i of Array.isArray(d.finds) ? d.finds : []) finds.seen.add(i); for (const f of finds.list) markFind(f, finds.seen.has(f.id));
  if (rover) { if (Array.isArray(d.rover) && d.rover.every(isFinite)) setRover(...d.rover); else resetRover(); }
  S.day = d.day && d.day.n ? d.day : newDay(1);
  if (d.yeti && !OFF) { yeti.pos.set(d.yeti[0], hAt(d.yeti[0], d.yeti[1]), d.yeti[1]); yeti.placed = true; yeti.state = 'wander'; yeti.fall = null; yeti.stun = 0; yeti.cool = clamp(d.yeti[2] || 0, 25, 120); yeti.tx = yeti.pos.x; yeti.tz = yeti.pos.z; }
  else if (!OFF) yetiPlace(POI[1].x, POI[1].z, 200, 650);
  if (d.track && Array.isArray(d.track.pts) && track.mesh) {
    const q = d.track.pts, P = track.pts; P.length = 0;
    for (let i = 0; i + 3 < q.length && P.length < TRACK_MAX - 8; i += 4) P.push({ x: q[i] / 10, y: q[i + 1] / 10, z: q[i + 2] / 10, brk: !!q[i + 3] });
    for (let i = 0; i < P.length; i++) trackWrite(i);
    const g = track.mesh.geometry; g.attributes.position.needsUpdate = true; g.index.needsUpdate = true; g.setDrawRange(0, P.length * 6);
    track.len = +d.track.len || 0; track.show = !!d.track.show; track.mesh.visible = track.show; if (ghost.line) ghost.line.visible = track.show; $('bTrack').classList.toggle('active', track.show); $('gpsTrack').classList.toggle('active', track.show);
  }
  S.dayPrev.copy(S.pos); S.fatY = S.pos.y; S.stPrev = S.stamina; S.warnPick = S.t; S.atHut = POI.some((q) => q.hut && Math.hypot(q.x - S.pos.x, q.z - S.pos.z) < 30);
  updateSky(0); updateShadow(true);
}
function refreshTitleSave() {
  const d = readSave(), hh = d ? Math.floor(d.hour) : 0, mm = d ? Math.floor((d.hour - hh) * 60) : 0;
  const ll = logLine(); $('logInfo').hidden = !ll; $('logInfo').textContent = ll;
  $('continue').hidden = !d; $('saveInfo').hidden = !d; $('start').classList.toggle('second', !!d); $('start').textContent = d ? 'New climb' : 'Start climbing';
  if (d) $('saveInfo').textContent = `Saved climb: day ${(d.day && d.day.n) || 1}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}, at ${(d.alt || 0).toLocaleString('en').replace(',', ' ')} m${d.summited ? ', summit done' : ''} · ${d.real ? 'real fatigue' : 'forgiving stamina'}`;
  MODE.title();
}
function newClimb() {
  if (MODE.kind !== 'climb') return startGame();          // the saved climb stays as it is
  if (readSave() && !newClimb.armed) {            // two presses to throw a saved climb away
    newClimb.armed = true; $('start').textContent = 'Erase saved climb?';
    setTimeout(() => { newClimb.armed = false; if (S.mode === 'title') refreshTitleSave(); }, 4000);
    return;
  }
  newClimb.armed = false; store.del(SAVE_KEY); startGame();
}

// ───────────────────────── forecast, gusts, verglas, lightning, the day's tally ─────────────────────────
function wxFill() {
  let k = S.wxQ.length ? S.wxQ[S.wxQ.length - 1].k : S.wx;
  while (S.wxQ.length < 3) { const o = WX_NEXT[k]; k = o[(Math.random() * o.length) | 0]; S.wxQ.push({ k, d: Math.round(100 + Math.random() * 160) }); }
}
const fmtHM = (h) => { h = ((h % 24) + 24) % 24; let hh = Math.floor(h), m = Math.round((h - hh) * 6) * 10; if (m === 60) { m = 0; hh = (hh + 1) % 24; } return `${String(hh).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };
const lunarTime = () => { const w = Math.atan2(Math.sin(lunarW()), Math.cos(lunarW())), d = (Math.PI / 2 - w) / (2 * Math.PI) * SYNODIC;
  const f = (days) => (IO ? `${Math.max(1, Math.round(days * 24))} hours` : `${Math.max(1, Math.round(days))} Earth days`);
  return d > 0 ? `no weather, ever. Sunset in ${f(d)}` : `no weather, ever. Sunrise in ${f(d + SYNODIC * 0.5)}`; };
// The hour it will be once the weather timer has run t further. The clock is walked there in small steps, because it speeds up at night.
function hourAfter(h, t) {
  const la = (OFF ? WLD.lat : 45.98) * DEG, dec = 15 * DEG, dt = 0.5;          // the sun of updateSky
  for (; t > 0; t -= dt) h += clockRate(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos((h - 12) * 15 * DEG)) * Math.min(t, dt) / wxSpeed();
  return h;
}
function forecast() {
  if (AIRLESS) return lunarTime();
  wxFill();
  const a = S.wxQ[0], b = S.wxQ[1], h1 = hourAfter(S.hour, S.wxTimer), h2 = hourAfter(h1, a.d);
  const at = (h, was) => fmtHM(h) + (h >= 24 && was < 24 ? ' tomorrow' : '');
  let s = `${WX[S.wx].name} until about ${at(h1, S.hour)}, then ${WX[a.k].name.toLowerCase()} until about ${at(h2, h1)}, then ${WX[b.k].name.toLowerCase()}.`;
  if (!SEA && (S.wx === 'storm' || a.k === 'storm' || b.k === 'storm')) s += ' Storm on the way: stay low or stay in.';
  return s;
}
function daySummary(hut, cap) {
  const d = S.day, n = (v) => Math.round(v).toLocaleString('en').replace(',', ' ');
  const lines = [
    `Climbed ${n(d.up)} m, descended ${n(d.down)} m, ${fmtDist(d.dist)} on foot.`,
    `High point ${n(d.hi)} m. On the move for ${fmtTime(d.ms)}.`,
    `Falls: ${S.falls - d.falls0}. Anchors placed: ${d.placed}, recovered: ${d.back}.`,
  ];
  if (S.real) lines.push(`Stamina ceiling at bedtime: ${cap}%.`);
  if (!AIRLESS) lines.push(`Today: ${forecast()}`);
  if (!OFF) lines.push(`Tonight's moon: ${moonName()}.`);
  if (S.finds !== undefined || finds.seen.size) lines.push(`Found along the trail: ${finds.seen.size} of ${finds.list.length}.`);
  const pl = OFF ? '' : planetLine(); if (pl) lines.push(pl);
  return lines.join('\n');
}
function updateHazards(dt) {
  const p = S.pos, W = S.w, kind = S.moveKind;
  const hut = POI.find((q) => q.hut && Math.hypot(q.x - p.x, q.z - p.z) < 30), inHut = !!hut;
  if (inHut !== S.atHut) {
    S.atHut = inHut;
    if (inHut && !S.fall) { S.safe.copy(p); if (AIRLESS) toast(hut.name, 2200); else toast(`${hut.name} forecast: ${forecast()}`, 6000); saveGame(); }
  }
  // the day's tally
  if (S.day) {
    const d = S.day, dx = p.x - S.dayPrev.x, dz = p.z - S.dayPrev.z, dy = p.y - S.dayPrev.y, hd = Math.hypot(dx, dz);
    if (hd < 6 && Math.abs(dy) < 6 && !S.fall && !S.drive) { d.dist += hd; if (dy > 0) d.up += dy; else d.down -= dy; if (S.moving) d.ms += dt * 1000; }
    d.hi = Math.max(d.hi, p.y); S.dayPrev.copy(p);
  }
  const open = !inHut && !S.drive && !S.fall && !S.rap && !S.tree && !S.deep;
  // gusts: they shove you about on easy ground and tear at your grip on a wall
  const blow = clamp((W.wind - 0.4) / 0.6, 0, 1) * (SEA ? 0.9 : OFF ? 0.55 : 0.3 + 0.7 * sstep(2700, 3900, p.y));          // thin air: Martian wind pushes less
  S.gustT -= dt;
  if (S.gustT <= 0) {
    if (blow > 0.1) { S.gustDur = S.gustLeft = 1.6 + Math.random() * 1.8; S.gustAmp = blow * (0.6 + 0.4 * Math.random()); S.gustDir = Math.atan2(U.uWind.value.x, U.uWind.value.y) + (Math.random() - 0.5) * 0.9; S.gustT = S.gustDur + 5 + Math.random() * 9; }
    else S.gustT = 3;
  }
  S.gustLeft = Math.max(0, S.gustLeft - dt);
  S.gust = S.gustLeft > 0 ? Math.sin(Math.PI * (1 - S.gustLeft / S.gustDur)) * S.gustAmp : 0;
  if (S.gust > 0.05 && open) {
    if (kind === 'climb' || kind === 'ice') S.stamina = Math.max(0, S.stamina - S.gust * (roped() ? 3 : 7) * dt);
    else if (kind === 'walk' || kind === 'scramble') {
      const v = S.gust * (S.air ? 3.2 : S.moving ? 2.2 : 1), nx = clamp(p.x + Math.sin(S.gustDir) * v * dt, 30, SIZE - 30), nz = clamp(p.z + Math.cos(S.gustDir) * v * dt, 30, SIZE - 30);
      if (waterLevelAt(nx, nz) < hAt(nx, nz)) { p.x = nx; p.z = nz; if (!S.air) p.y = hAt(nx, nz); }
    }
    if (S.gust > 0.3 && S.t - S.warnGust > 60) { S.warnGust = S.t; toast(SEA ? 'The current has you. Stand still to brace.' : 'A gust! Stand still to brace on easy ground, and stay roped on the ridge.', 4200); }
  }
  // verglas: a storm glazes the high rock with ice, and the sun takes its time melting it
  const sunUp = U.uSun.value.y > 0.05;
  S.verglas = OFF ? 0 : clamp(S.verglas + dt * (W.snow > 0.6 ? 1 / 90 : -(sunUp ? 1 : 0.15) / (150 + 300 * W.dim)), 0, 1);
  S.verg = S.verglas > 0.3 && p.y > 3000 && open && !S.air && (kind === 'climb' || ((kind === 'scramble' || kind === 'steep') && S.slopeDeg >= 38)) && S.surf !== 'snow' && S.surf !== 'ice';
  if (S.verg && !S.tools) {
    if (S.t - S.warnVerg > 25) { S.warnVerg = S.t; toast(isTouch ? 'Verglas: the storm has glazed the rock with ice. Tap Axe for crampons, or wait for the sun.' : 'Verglas: the storm has glazed the rock with ice. Crampons on (X), or wait for the sun.', 4600); }
    S.iceT += dt * (S.moving ? S.verglas : 0);
    if (S.iceT > 2.2) { S.iceT = 0; startFall(roped() ? 'Your boot skated off the verglas!' : 'Your boot skated off the verglas, and there is no rope!'); }
  } else S.iceT = Math.max(0, S.iceT - dt * 0.5);
  // lightning: in a storm the high ridge is the wrong place to be, and a drawn ice axe is a lightning rod
  if (!OFF && W.snow > 0.6) {
    const high = p.y > 3700 && !inHut;
    const b0 = S.buzz; S.buzz = clamp(S.buzz + (high ? dt : -2 * dt), 0, 60);
    if (high && b0 < 10 && S.buzz >= 10) toast('Thunder close by. Up here you are the highest thing around: get down, or into a hut.', 5200);
    if (high && b0 < 32 && S.buzz >= 32) toast(S.tools ? (isTouch ? 'Your ice axe is humming. Put it away (Axe)!' : 'Your ice axe is humming. Put it away (X)!') : 'Your hair is standing on end. Lightning is about to strike here!', 5200);
    S.boltT -= dt;
    if (S.boltT <= 0) {
      S.boltT = 7 + Math.random() * 14;
      const hit = high && S.buzz >= 45 && !S.fall && Math.random() < (S.tools ? 0.4 : 0.15);
      if (!reduceMotion || hit) flash(hit ? 1 : 0.45);
      sfx.thunder(hit ? 0 : 0.3 + Math.random() * 2.2);
      if (hit) {
        S.buzz = 15; S.health -= 45;
        if (S.health <= 0) die('Struck by lightning. Back to your last anchor or post.');
        else { toast('Lightning hit the ridge right beside you!', 4200); if (kind === 'climb' || kind === 'ice') startFall(roped() ? 'The strike threw you off the wall!' : 'The strike threw you off the wall, and there is no rope!'); }
      }
    }
  } else { S.buzz = Math.max(0, S.buzz - 2 * dt); S.boltT = Math.max(S.boltT, 4); }
  if (!S.fall && !S.air && !S.deep && S.t - (S.postT || -9) > 0.5) {          // every trail post you pass becomes the place a rescue brings you back to
    S.postT = S.t; for (const q of ROUTE) if (Math.hypot(q.x - p.x, q.z - p.z) < (S.drive ? 8 : 4)) { S.safe.set(q.x, hAt(q.x, q.z), q.z); if (!lastAnchor() || lastAnchor().distanceTo(p) > 25) S.respawn.copy(S.safe); break; }
  }
  if (!S.toldPost && S.t - (toast.at ?? -99) > 6 && !S.drive && postNear()) { S.toldPost = true; toast(isTouch ? 'A trail post. Tap Anchor to tie your rope to it: it costs no anchor.' : 'A trail post. E ties your rope to it: it costs no anchor.', 4600); }
  // standing at one of your own anchors
  if (S.t - S.warnPick > 40 && !S.rap && anchors.some((a) => S.t - (a.t || 0) > 8 && a.distanceTo(p) < 2.5)) { S.warnPick = S.t; toast(isTouch ? 'Anchor in reach: tap Anchor to take it with you' : 'Anchor in reach: E takes it with you', 2600); }
}

// ───────────────────────── sound: steps, breath, thunder ─────────────────────────
const sfx = {
  burst(type, freq, q, dur, vol, delay = 0, attack = 0.005, pan = 0) {
    const ctx = wind.ctx; if (!ctx || wind.muted || !wind.noise || ctx.state !== 'running') return;
    try {
      const t = ctx.currentTime + delay, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      src.buffer = wind.noise; src.loop = true; src.playbackRate.value = 0.8 + Math.random() * 0.4;
      f.type = type; f.frequency.value = freq * (0.9 + Math.random() * 0.2); f.Q.value = q;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g);
      if (pan && ctx.createStereoPanner) { const pn = ctx.createStereoPanner(); pn.pan.value = clamp(pan, -1, 1); g.connect(pn); pn.connect(wind.master); } else g.connect(wind.master);
      src.start(t, Math.random() * 0.8); src.stop(t + dur + 0.05);
    } catch (e) { /* audio is optional */ }
  },
  ping(freq, dur, vol, delay = 0) {
    const ctx = wind.ctx; if (!ctx || wind.muted || ctx.state !== 'running') return;
    try {
      const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(wind.master); o.start(t); o.stop(t + dur + 0.05);
    } catch (e) { /* audio is optional */ }
  },
  step(surface, loud = 1) {
    if (surface === 'grass') { this.burst('lowpass', 240, 0.7, 0.09, 0.16 * loud); this.burst('bandpass', 3000, 0.5, 0.05, 0.012 * loud); }
    else if (surface === 'rock') { this.burst('bandpass', 2100, 0.9, 0.06, 0.07 * loud); this.burst('lowpass', 180, 0.7, 0.07, 0.1 * loud); }
    else if (surface === 'snow') this.burst('bandpass', 950, 0.8, 0.14, 0.09 * loud, 0, 0.02);
    else if (surface === 'crampon') { this.burst('bandpass', 950, 0.8, 0.13, 0.08 * loud, 0, 0.02); this.burst('highpass', 4200, 0.7, 0.035, 0.04 * loud); }
    else if (surface === 'scratch') { this.burst('highpass', 3600, 1, 0.05, 0.07 * loud); this.ping(2900, 0.05, 0.02 * loud); }
    else if (surface === 'water') this.burst('lowpass', 650, 0.7, 0.25, 0.1 * loud, 0, 0.03);
    else if (surface === 'bark') this.burst('bandpass', 1300, 1.2, 0.07, 0.05 * loud);
    else if (surface === 'rope') this.burst('bandpass', 600, 2, 0.1, 0.03 * loud);
    else if (surface === 'land') this.burst('lowpass', 150, 0.7, 0.16, 0.28 * loud);
  },
  clink() { this.ping(2600, 0.18, 0.05); this.ping(3450, 0.14, 0.035, 0.05); },
  thunder(delay) {
    if (delay < 0.6) this.burst('bandpass', 1800, 0.6, 0.18, 0.5, delay);
    this.burst('lowpass', 130, 0.7, 2.8, 0.6 / (1 + delay), delay, 0.05); this.burst('lowpass', 70, 0.7, 4, 0.35, delay + 0.3, 0.4);
  },
};
function updateSound(dt) {
  if (!wind.ctx || !wind.bg) return;
  const t = wind.ctx.currentTime;
  if (S.mode !== 'play') { wind.bg.gain.setTargetAtTime(0, t, 0.1); return; }
  const k = S.moveKind === 'steep' ? 'walk' : S.moveKind, stride = Math.floor(climber.phase / Math.PI);
  if (stride !== S.stride) {
    S.stride = stride;
    if (S.moving && !S.air && !S.fall) {
      const snowy = S.surf === 'snow' || S.surf === 'ice';
      const surface = k === 'swim' || k === 'sink' ? 'water' : k === 'tree' ? 'bark' : k === 'rappel' ? 'rope' : snowy ? (S.tools ? 'crampon' : 'snow') : S.tools ? 'scratch' : k === 'walk' && !OFF && S.pos.y < 2750 && S.slopeDeg < 28 ? 'grass' : 'rock';
      sfx.step(surface, S.sprinting ? 1.5 : k === 'climb' || k === 'tree' ? 0.6 : 1);
    }
  }
  if (S.wasAir && !S.air && !S.deep) sfx.step('land', 1.6);
  S.wasAir = S.air;
  // breath: quiet when fresh, heavy when the bar is low, and it never quite settles once you are tired
  S.breath += (clamp(1 - S.stamina / CFG.staminaMax, 0, 1) - S.breath) * Math.min(1, dt * 0.9);
  S.breathPh += dt * (0.28 + 0.85 * S.breath) * 6.283;
  const s = Math.sin(S.breathPh), inh = s > 0, lvl = sstep(0.2, 0.9, S.breath) * 0.2 * (S.under ? 0 : 1);
  wind.bg.gain.setTargetAtTime(lvl * Math.pow(Math.abs(s), 1.4) * (inh ? 0.55 : 1), t, 0.03);
  wind.bf.frequency.setTargetAtTime(inh ? 1500 : 780, t, 0.05);
}

// ───────────────────────── input ─────────────────────────
const cardOn = () => $('summit').classList.contains('on');
const held = () => S.paused || cardOn() || $('help').classList.contains('on');          // a menu, the controls or a card is up: the mountain waits
function toggleHelp(on) {
  const el = $('help'), show = on === undefined ? !el.classList.contains('on') : on;
  el.classList.toggle('on', show); el.setAttribute('aria-hidden', String(!show));
  if (show) { keys.clear(); if (document.exitPointerLock) document.exitPointerLock(); $('helpClose').focus(); }
}
// The other games on this ground (modes.js): Rescue and Hunted. They never touch the saved climb or the logbook.
const MODE = makeModes({ THREE, S, CFG, U, $, toast, clamp, lerp, store, WID, OFF, SEA, AIRLESS, MARS, MOON, IO, GRAV, isTouch, hAt, hDraw, gradAt, isWater, blocked: yetiBlocked, hutPush, boulderPush,
  showCard, flash, sfx, roar, setWeather, teleport, wxSpeed, roped, onFixed, cardOn, yeti, buildYeti, buildClimber, buildCrawler, refreshTitle: () => refreshTitleSave(),
  reset: () => { finds.seen.clear(); for (const f of finds.list) markFind(f, false); anchors.length = 0; syncAnchors(); S.anchorsLeft = CFG.anchors; S.day = newDay(1); S.falls = 0; S.slips = 0; S.rescues = 0; S.fatigue = 0; S.hurt = 0; S.tools = false; $('bAxe').classList.remove('active'); if (rover) { if (S.drive) leaveRover(); resetRover(); } },          // a fresh round: nothing carried over from the last
  lampOn: () => { S.lamp = true; $('bLamp').classList.add('active'); },
  get scene() { return scene; }, get camera() { return camera; }, get rover() { return rover; }, get POI() { return POI; }, get ROUTE() { return ROUTE; }, get SIZE() { return SIZE; } });
function bindInput() {
  addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;          // browser shortcuts are not game keys
    pad.last = false;
    const helpOn = $('help').classList.contains('on');
    if (helpOn && e.code === 'Escape') { toggleHelp(false); return; }
    if (S.paused) { if (!helpOn && (e.code === 'Escape' || e.code === 'KeyP')) { setPause(false); e.preventDefault(); } return; }
    if (S.mode !== 'title' && helpOn) { if (e.code === 'KeyK' || e.code === 'Slash' || e.code === 'F1') { toggleHelp(false); e.preventDefault(); } return; }
    if (cardOn()) { if (e.code === 'Escape' || (e.code === 'Enter' && document.activeElement !== $('eclipse'))) { $('summit').classList.remove('on'); pauseAt = performance.now(); e.preventDefault(); } return; }
    keys.add(e.code);
    if (S.mode === 'title') { if (e.code === 'KeyK' || e.code === 'Slash' || e.code === 'F1') { toggleHelp(); e.preventDefault(); } return; }
    if (MODE.kind !== 'climb' && MODE.key(e.code)) { e.preventDefault(); return; }
    if (e.code === 'KeyE') placeAnchor();
    else if (e.code === 'Space') jump();
    else if (e.code === 'KeyV') toggleView();
    else if (e.code === 'KeyF') toggleFly();
    else if (e.code === 'KeyM' || (SEA && e.code === 'KeyO')) cycleWeather();
    else if (e.code === 'KeyQ') toggleGPS();
    else if (e.code === 'KeyR') toggleRappel();
    else if (e.code === 'KeyX') toggleTools();
    else if (e.code === 'KeyZ') toggleGait();
    else if (e.code === 'KeyJ') toggleLamp();
    else if (e.code === 'KeyC') toggleTree();
    else if (e.code === 'KeyB') bivouac();
    else if (e.code === 'KeyL') toggleTrack();
    else if (e.code === 'BracketRight' || e.code === 'Equal') gpsZoom(-1);
    else if (e.code === 'BracketLeft' || e.code === 'Minus') gpsZoom(1);
    else if (e.code === 'KeyH') { S.hud = !S.hud; document.body.classList.toggle('nohud', !S.hud); }
    else if (e.code === 'KeyN') { wind.muted = !wind.muted; wind.volume(); toast(wind.muted ? 'Sound off' : 'Sound on'); }
    else if (e.code === 'KeyK' || e.code === 'Slash' || e.code === 'F1') { toggleHelp(); e.preventDefault(); }
    else if (e.code === 'Escape') { if (performance.now() - pauseAt > 400) setPause(true); }
    else if (e.code === 'KeyP') setPause(true);
    else if (/^Digit[1-5]$/.test(e.code)) { const q = TP[+e.code.slice(5) - 1]; if (q) { S.mode = 'play'; teleport([q.x + 8, q.z + 8], q.face || (q.hut ? (() => { const h = huts.find((b) => b.name === q.name); return h ? [h.x, h.z] : [POI[3].x, POI[3].z]; })() : [POI[0].x, POI[0].z])); S.pitch = q.hut ? 0.05 : -0.12; toast(S.jumped ? q.name : `${q.name}. You jumped here, so this climb will not count in the logbook`, S.jumped ? 2600 : 4200); S.jumped = true; } }
    if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  let drag = false;
  canvas.addEventListener('mousedown', () => {
    if (S.mode === 'title' || isTouch) return; drag = true;
    if (MODE.kind === 'hunted' && document.pointerLockElement === canvas) MODE.action();          // a click fires, once the mouse is the view
    try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* drag-look still works */ }
  });
  addEventListener('mouseup', () => (drag = false));
  addEventListener('mousemove', (e) => {
    if (S.mode === 'title' || S.paused || !(document.pointerLockElement === canvas || drag)) return;
    const k = 0.0024 * PREF.sens; S.lookT = S.t; S.yaw -= e.movementX * k; S.pitch = clamp(S.pitch - e.movementY * k * (PREF.invert ? -1 : 1), -1.45, 1.3);
  });
  canvas.addEventListener('wheel', (e) => { S.dist = clamp(S.dist * Math.exp(e.deltaY * 0.0012), 2.5, 60); e.preventDefault(); }, { passive: false });
  // touch: left half moves, right half looks
  const stick = $('stick'), nub = $('nub');
  canvas.addEventListener('touchstart', (e) => { for (const t of e.changedTouches) {
    if (t.clientX < innerWidth / 2 && touch.moveId === null) { touch.moveId = t.identifier; touch.ox = t.clientX; touch.oy = t.clientY; stick.style.left = `${t.clientX}px`; stick.style.top = `${t.clientY}px`; stick.classList.add('on'); }
    else if (touch.lookId === null) { touch.lookId = t.identifier; touch.lx = t.clientX; touch.ly = t.clientY; }
  } e.preventDefault(); }, { passive: false });
  canvas.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) {
    if (t.identifier === touch.moveId) { const dx = clamp((t.clientX - touch.ox) / 50, -1, 1), dy = clamp((t.clientY - touch.oy) / 50, -1, 1); touch.mx = dx; touch.mz = -dy; nub.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`; }
    else if (t.identifier === touch.lookId) { const k = 0.005 * PREF.sens; S.lookT = S.t; S.yaw -= (t.clientX - touch.lx) * k; S.pitch = clamp(S.pitch - (t.clientY - touch.ly) * k * (PREF.invert ? -1 : 1), -1.45, 1.3); touch.lx = t.clientX; touch.ly = t.clientY; }
  } e.preventDefault(); }, { passive: false });
  const end = (e) => { for (const t of e.changedTouches) { if (t.identifier === touch.moveId) { touch.moveId = null; touch.mx = touch.mz = 0; stick.classList.remove('on'); nub.style.transform = ''; } if (t.identifier === touch.lookId) touch.lookId = null; } };
  canvas.addEventListener('touchend', end); canvas.addEventListener('touchcancel', end);
  $('bAnchor').addEventListener('click', () => placeAnchor());
  $('bFly').addEventListener('click', toggleFly); $('bFire').addEventListener('click', () => MODE.action());
  $('bJump').addEventListener('click', jump);
  $('bView').addEventListener('click', toggleView);
  $('bRun').addEventListener('click', () => { touch.run = !touch.run; $('bRun').classList.toggle('active', touch.run); });
  $('bWx').addEventListener('click', cycleWeather);
  $('bRope').addEventListener('click', toggleRappel); $('bAxe').addEventListener('click', toggleTools); $('bGait').addEventListener('click', toggleGait); $('bLamp').addEventListener('click', toggleLamp); $('bTree').addEventListener('click', toggleTree); $('bSleep').addEventListener('click', bivouac);
  for (const id of ['helpBtn', 'helpBtn2', 'helpClose', 'bHelp']) $(id).addEventListener('click', () => toggleHelp());
  $('bGps').addEventListener('click', toggleGPS); $('bTrack').addEventListener('click', toggleTrack);
  $('gpsIn').addEventListener('click', () => gpsZoom(-1)); $('gpsOut').addEventListener('click', () => gpsZoom(1)); $('gpsTrack').addEventListener('click', toggleTrack);
  $('start').addEventListener('click', () => newClimb());
  $('continue').addEventListener('click', () => { const d = readSave(); if (d) startGame(d); else refreshTitleSave(); });
  // pause and settings
  for (const id of ['menuBtn', 'bMenu', 'setBtn']) $(id).addEventListener('click', () => setPause(true));
  $('resume').addEventListener('click', () => setPause(false));
  $('pHelp').addEventListener('click', () => toggleHelp(true));
  $('pSave').addEventListener('click', () => { $('saveNote').textContent = saveGame() ? 'Saved.' : S.saveOk ? 'Not a spot to save from: get your feet on the ground first.' : 'This browser is not letting the page keep data, so the climb cannot be saved.'; });
  $('pQuit').addEventListener('click', () => { saveGame(); location.reload(); });
  $('pSens').addEventListener('input', (e) => { PREF.sens = +e.target.value; applyPrefs(); });
  $('pFov').addEventListener('input', (e) => { PREF.fov = +e.target.value; applyPrefs(); });
  $('pVol').addEventListener('input', (e) => { PREF.volume = +e.target.value; applyPrefs(); });
  $('pQual').addEventListener('change', (e) => { PREF.quality = e.target.value; applyPrefs(); });
  $('pInv').addEventListener('change', (e) => { PREF.invert = e.target.checked; applyPrefs(); });
  $('pThird').addEventListener('change', (e) => { PREF.third = e.target.checked; if (S.started) { S.fp = !PREF.third; S.camPos.set(0, 0, 0); } applyPrefs(); });
  $('pPad').addEventListener('click', padConnect);
  pad.onChange = (m, quiet) => { padStatus(quiet ? m : undefined); if (!quiet) toast(m, 2600); };      // quiet: a step on the way, for the note under the button only
  addEventListener('gamepadconnected', (e) => { padStatus(); toast(`Controller connected: ${e.gamepad.id.replace(/\s*\(.*\)\s*$/, '')}`, 3000); });
  addEventListener('gamepaddisconnected', () => padStatus());
  padStatus();
  $('pTime').addEventListener('change', (e) => { PREF.time = +e.target.value; applyPrefs(); });
  $('pNight').addEventListener('change', (e) => { PREF.nightFast = e.target.checked; applyPrefs(); });
  document.addEventListener('pointerlockchange', () => {      // Esc lets the mouse go: that is the pause key
    if (!document.pointerLockElement && S.mode !== 'title' && !S.paused && !$('help').classList.contains('on') && !$('summit').classList.contains('on')) setPause(true);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveGame(); });
  addEventListener('pagehide', () => saveGame());
  $('modeEasy').addEventListener('click', () => setStaminaMode(false)); $('modeReal').addEventListener('click', () => setStaminaMode(true));
  let savedReal = false; try { savedReal = localStorage.getItem('mh-real-fatigue') === '1'; } catch (e) { /* storage may be unavailable */ }
  setStaminaMode(savedReal, false);
  $('again').addEventListener('click', () => $('summit').classList.remove('on'));
  MODE.init();
  $('eclipse').addEventListener('click', () => { $('summit').classList.remove('on'); waitForEclipse(); });
}

function startGame(saved) {
  wind.start();
  document.body.classList.add('playing');
  if (!ghost.line) setGhost(readLog().ghost);
  S.mode = 'play'; S.started = true; S.paused = false; S.playMs = 0; S.summited = false; S.done = false; S.falls = 0; S.slips = 0; S.rescues = 0; S.jumped = false; S.toldPost = false; S.drive = false; S.hurt = 0; S.toldAnchor = false; S.upright = false; $('bGait').classList.remove('active'); S.lamp = SEA; S.warnLamp = false; $('bLamp').classList.toggle('active', SEA); S.moonT = 0; S.anchorsUsed = 0; S.anchorsBack = 0; S.nights = 0; S.nightSeen = false; S.fatigue = 0; S.fatWarn = 100; S.spentOut = false;
  S.wxQ.length = 0; wxFill(); S.verglas = 0; S.buzz = 0; S.atHut = true; S.saveT = 0;
  S.fp = !PREF.third;
  if (MODE.kind !== 'climb') { MODE.begin(); return; }          // Rescue or Hunted: its own start, and nothing is saved
  if (saved) { restoreGame(saved); toast(AIRLESS ? `Climb resumed: day ${S.day.n}` : `Climb resumed: day ${S.day.n}, ${fmtHM(S.hour)}`, 4200); return; }
  const s = POI[0], q0 = ROUTE[1] || POI[3]; teleport([s.x + 8, s.z + 8], [q0.x, q0.z]); S.pitch = 0.02;
  finds.seen.clear(); for (const f of finds.list) markFind(f, false);
  S.day = newDay(1); S.dayPrev.copy(S.pos); if (rover) resetRover();
  if (!OFF) yetiPlace(POI[1].x, POI[1].z, 200, 650);
  toast(SEA ? (isTouch ? 'Follow the orange and white marker poles up the inner wall of the trench. Sonar shows the ground beyond your lamp; Jump fires the thrusters' : 'Follow the orange and white marker poles up the inner wall of the trench. M sends a sonar ping; hold Space for the thrusters') : IO ? 'Follow the orange and white marker poles up the south-east face of Boösaule. Jupiter is hidden behind the mountain until you reach the top' : MOON ? 'Follow the orange and white marker poles from Hadley Base, past Falcon, up Hadley Delta to the summit' : OFF ? 'Follow the orange and white marker poles from base camp up the escarpment to the rim' : 'Follow the blue and white posts: along the path to the Hörnli hut, then up the ridge to the summit', 5200);
  saveGame();
}

// ───────────────────────── boot & loop ─────────────────────────
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let last = 0, hudT = 0, fpsAcc = 0, fpsN = 0, pr = 1, prSet = 1, fpsGap = false, slowRuns = 0, upRuns = 0;
const _dbs = new THREE.Vector2();
function frame(now) {
  requestAnimationFrame(frame);
  if (now - last > 250) fpsGap = true;          // tab was hidden or stalled: says nothing about speed
  const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
  padStep(dt);                           // also while paused: the pad drives the menus
  if (window.__capture) return;          // frames are being stepped by hand
  if (S.mode !== 'title' && held()) return;
  // Resizing the canvas clears it, so a new resolution is applied only here, just before this frame draws into it;
  // resizing after drawing showed a blank (black) frame.
  if (pr !== prSet) { prSet = pr; renderer.setPixelRatio(pr); }
  tick(dt);
  // adaptive resolution
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 2) {
    const fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; $('fps').textContent = `${fps.toFixed(0)} fps · ${Math.round(pr * 100)}% res · ${(triCount / 1e6).toFixed(2)} M tris`;
    // Resolution follows the frame rate at every setting: the setting caps how sharp it gets and how far it may fall. A big Retina
    // screen at full sharpness is seven million pixels a frame, more than any setting's effects. Smooth first, sharp second.
    const [lo, hi] = prRange();
    if (!fpsGap && fps < 50 && pr > lo) { pr = Math.max(lo, Math.floor(pr * Math.sqrt(fps / 58) * 20) / 20); upRuns = 0; }
    else if (!fpsGap && fps > 58.5 && pr < hi) { if (++upRuns >= 2) { upRuns = 0; pr = Math.min(hi, pr + 0.05); } }          // creep back up while it holds 60 (4 s at a time)
    else upRuns = 0;
    // still slow at the lowest resolution: shed effects (shafts and volumetric clouds first, then all post-processing)
    if (PREF.quality === 'auto' && !fpsGap && fps < 27 && pr <= 0.8 && gfxTier() !== 'low') { if (++slowRuns >= 2) { slowRuns = 0; autoTier = gfxTier() === 'high' ? 'medium' : 'low'; applyGfx(); } } else slowRuns = 0;
    fpsGap = false;
  }
}
// The eye adapts: exposure follows what the light meter in post.js reads, a third of the way and within a fifth either side (a snowfield still dazzles, a gully is still dim),
// closing down quicker than it opens up. It does not open up at night: the dark is part of the climb. Nor where there is no air: a black sky fills
// half the view by day and would be taken for darkness. Nor at all in the deep sea, which is lit by your lamp alone and tuned for it.
// Without the meter (Low graphics) it stays put.
const EXP_BASE = 0.85, EXP_REF = -1.6;          // the exposure as tuned by hand, and the brightness (log2) of an ordinary sunlit view, where the two agree
function adaptEye(dt, lum) {
  const want = lum == null || SEA ? 1 : clamp(Math.pow(2, (EXP_REF - lum) * 0.35), 0.85, AIRLESS ? 1 : lerp(1, 1.2, sstep(-0.05, 0.2, U.uSun.value.y))) * (AIRLESS && U.uSun.value.y > 0 ? lerp(1.35, 1, sstep(0.15, 0.45, U.uSun.value.y)) : 1);          // under a low sun with no air, the eye opens a little
  S.expo += (want - S.expo) * Math.min(1, dt * (want < S.expo ? 1.8 : 0.7));
  renderer.toneMappingExposure = EXP_BASE * S.expo;
}
function tick(dt) {
  S.t += dt; U.uTime.value = S.t;
  if (S.mode === 'title' && !reduceMotion) S.orbit += dt * 0.035;
  if (S.mode === 'play') {
    S.playMs += dt * 1000; updatePlayer(dt);
    if (!S.fall && !S.rap && !S.tree && !S.deep && !S.drive) {
      if (!S.air && roverPush(S.pos)) S.pos.y = hAt(S.pos.x, S.pos.z);
      const hitH = !S.air && hutPush(S.pos, 0.45), hitB = boulderPush(S.pos, 0.34) || (!!wrecks && wrecks.push(S.pos, 0.45));
      if ((hitH || hitB) && !S.air) S.pos.y = hAt(S.pos.x, S.pos.z);
    }
    updateHazards(dt); S.saveT += dt; if (S.saveT > 20) saveGame();
  }
  updateFatigue(dt);
  trackRecord();
  updateYeti(dt); MODE.update(dt); updateFinds(); if (SEA) updateBlip();
  if (rover) { updateDust(dt); rover.group.visible = S.mode !== 'title'; if (S.drive && S.mode !== 'play') motor(0); }
  if (!OFF) updateFauna(dt);
  if (sea) updateSea(dt);
  if (yeti.placed && !yeti.fall) { const hitH = hutPush(yeti.pos, 1.3), hitB = boulderPush(yeti.pos, 0.8); if (hitH || hitB) yeti.pos.y = hAt(yeti.pos.x, yeti.pos.z); }
  updateCamera(dt);
  camera.updateMatrixWorld();
  updateLamp();
  if (S.mode === 'play') grassCenter.value.copy(S.pos); else grassCenter.value.copy(camera.position);
  updateMeadow();
  updateBoulders();
  animateClimber(dt);
  updateSky(dt);
  updateSound(dt); updatePrints(dt); updateYetiPrints(dt);
  updateShadow(false);
  updateTerrainLOD(); updateTreeLOD();
  const uw = camera.position.y < waterLevelAt(camera.position.x, camera.position.z);
  if (uw !== S.under) { S.under = uw; $('under').classList.toggle('on', uw); }
  if (U.uOrtho.value && U.uOrthoOn.value < 1) U.uOrthoOn.value = Math.min(1, U.uOrthoOn.value + dt * 0.7);
  adaptEye(dt, post && gfxTier() !== 'low' ? post.lum : null);
  if (post && gfxTier() !== 'low') { renderer.getDrawingBufferSize(_dbs); post.setSize(_dbs.x, _dbs.y); post.render(scene, camera, U.uSun.value, U.uSunCol.value, S.shaft || 0); }
  else { renderer.setRenderTarget(null); renderer.render(scene, camera); }
  const holdsNow = updateHolds(dt);
  if (fpRig && S.fp && S.mode === 'play' && !S.drive && fpRig.update({ holds: holdsNow, kind: S.moveKind === 'steep' ? 'walk' : S.moveKind, moving: S.moving, phase: climber.phase, tools: S.tools, t: S.t, dt, sprint: S.sprinting, air: S.air, slope: S.slopeDeg, faceIn: S.faceIn, reach: handReach })) {
    _q1.copy(camera.quaternion).invert();
    fpRig.sun.position.copy(_v3.copy(U.uLight.value).applyQuaternion(_q1)).multiplyScalar(5); fpRig.hemi.position.copy(_v3.set(0, 1, 0).applyQuaternion(_q1));
    fpRig.sun.color.copy(sunLight.color); fpRig.sun.intensity = sunLight.intensity; fpRig.hemi.intensity = hemi.intensity + (S.lamp ? 0.55 : 0); fpRig.fill.intensity = hemi.intensity * 0.9;
    if (fpRig.cam.aspect !== camera.aspect) { fpRig.cam.aspect = camera.aspect; fpRig.cam.updateProjectionMatrix(); }
    const ac = renderer.autoClear; renderer.autoClear = false; renderer.clearDepth(); renderer.render(fpRig.scene, fpRig.cam); renderer.autoClear = ac;
  }
  hudT += dt; if (hudT > 0.1) { hudT = 0; if (S.mode !== 'title') { updateHUD(); updateGPS(); } }
}
// Still frame from anywhere (photo mode for testing): camera at a, looking at b.
function drone(a, b) {
  camera.position.set(a[0], a[1], a[2]); camera.lookAt(b[0], b[1], b[2]); camera.updateMatrixWorld();
  grassCenter.value.copy(camera.position); updateBoulders(); updateTerrainLOD(); updateTreeLOD();
  if (post && gfxTier() !== 'low') { renderer.getDrawingBufferSize(_dbs); post.setSize(_dbs.x, _dbs.y); post.render(scene, camera, U.uSun.value, U.uSunCol.value, S.shaft || 0); }
  else { renderer.setRenderTarget(null); renderer.render(scene, camera); }
}
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }

// the title screen names the world, and its buttons switch to the other (a fresh page load: every shader is built for one world)
function initWorldUI() {
  document.title = WLD.title;
  for (const b of document.querySelectorAll('[data-world]')) {
    const on = b.dataset.world === WID; b.classList.toggle('on', on); b.setAttribute('aria-checked', on);
    b.addEventListener('click', () => goWorld(b.dataset.world));
  }
  for (const e of document.querySelectorAll('[data-on]')) { const w = e.dataset.on.split(' '); if (!w.some((k) => k === WID || (k === 'space' && OFF && !SEA) || (k === 'suit' && OFF) || (k === 'air' && !SEA))) e.remove(); }
  if (!OFF) return;
  if (SEA) for (const dt of document.querySelectorAll('#help dt, .help dt, dt')) {          // in the sea, M is the sonar and Space the thrusters
    if (/^M\b/.test(dt.textContent)) { dt.innerHTML = 'M or O <i>· Sonar</i>'; if (dt.nextElementSibling) dt.nextElementSibling.textContent = 'Send a sonar ping: depth contours light up the ground (and anything lying on it) out to about 3 km.'; }
    else if (/^Space\b/.test(dt.textContent) && dt.nextElementSibling) dt.nextElementSibling.textContent = 'Thrusters: a kick up off the bottom, and they keep firing while you hold it. They run on your suit power (the stamina bar).';
  }
  document.body.classList.add('suit');
  $('bGps').textContent = 'Visor'; if (SEA) $('bWx').textContent = 'Sonar'; document.querySelector('#gps .gTop span').textContent = SEA ? 'Visor · Sonar' : IO ? 'Visor · Galileo' : MOON ? 'Visor · LOLA' : 'Visor · MOLA';
  $('tEyebrow').textContent = WLD.eyebrow; $('tH1').textContent = WLD.h1; $('tLede').textContent = WLD.lede;
  $('tFacts').replaceChildren(...WLD.facts.map(([k, v]) => { const e = document.createElement('span'); e.append(`${k} `); const b = document.createElement('b'); b.textContent = v; e.append(b); return e; }));
  $('altUnit').textContent = WLD.unit; $('place').textContent = MOON ? 'Hadley Base' : SEA ? 'Lander base' : 'Base camp'; $('coords').textContent = '';
  $('canvasAria')?.setAttribute('aria-label', WLD.title);
}
async function boot() {
  const status = (t) => ($('status').textContent = t);
  initWorldUI();
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    if (!renderer.capabilities.isWebGL2) throw new Error('This needs WebGL 2. Try a current Chrome, Safari or Firefox.');
    loadPrefs();
    pr = prSet = Math.min(prRange()[1], isTouch ? 1.25 : 1.5); renderer.setPixelRatio(pr);          // a middling start; the frame rate moves it from there
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.85;
    scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(58, 1, 0.5, 40000);
    await loadData(status);
    await new Promise((r) => setTimeout(r, 0));
    U.uNoise.value = makeNoiseTexture();
    makeTerrainTextures(); makeTerrain(); makeShadow(); makeSky();
    status('Planting larches');
    await new Promise((r) => setTimeout(r, 0));
    const nTrees = makeTrees(); makeFar(); makeWater(); makeGrass(); makeFlowers(); makeBoulders(); makeSnow(); makeBanner(); makeClimber(); makeYeti(); makeFauna(); makeStars(); if (!OFF) makeWanderers(); makeLamp(); if (SEA) sea = makeSea(THREE, scene, hAt);
    try { post = makePost(renderer); } catch (e) { post = null; }
    loadOrtho();
    if (!OFF) await fetch('./trails.json').then((r) => (r.ok ? r.json() : [])).then((t) => {       // real footpaths, for the GPS map and the trail
      for (const w of t) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < w.p.length; i += 2) { x0 = Math.min(x0, w.p[i]); x1 = Math.max(x1, w.p[i]); z0 = Math.min(z0, w.p[i + 1]); z1 = Math.max(z1, w.p[i + 1]); } w.b = [x0, z0, x1, z1]; }
      TRAILS = t;
    }).catch(() => {});
    const route = buildRoute(); makeProps(route); ROUTE = route;
    if (SEA) { wrecks = makeWrecks(THREE, scene, hAt, route, U); sea.setBait(wrecks.sites.filter((q) => q.bait)); } makeTrack();
    const P = meta.pois, solv = route.reduce((b, q) => (Math.abs(q.y - 4003) < Math.abs(b.y - 4003) ? q : b), route[0]);
    if (IO) {          // a base camp on the lower south-east face, a depot and a cache on the way up, and the summit
      const near = (h) => route.reduce((b, q) => (Math.abs(q.y - h) < Math.abs(b.y - h) ? q : b), route[0]);
      const mid = near(9800), high = near(14300);
      POI = [
        { name: 'Base camp', x: P.base[0], z: P.base[1], r: 200, hut: true },
        { name: 'Supply depot', x: mid.x, z: mid.z, r: 110, hut: true, tag: true },
        { name: 'High cache', x: high.x, z: high.z, r: 60, hut: true },
        { name: 'Boösaule', x: P.rim[0], z: P.rim[1], r: 60, summit: true, tag: true },
      ];
    } else if (MOON) {          // a base by Falcon on the plain, a depot on the lower slopes, a cache high up, and the top of Hadley Delta
      const near = (h) => route.reduce((b, q) => (Math.abs(q.y - h) < Math.abs(b.y - h) ? q : b), route[0]);
      const mid = near(-600), high = near(800);
      POI = [
        { name: 'Hadley Base', x: P.base[0], z: P.base[1], r: 160, hut: true },
        { name: 'Supply depot', x: mid.x, z: mid.z, r: 110, hut: true, tag: true },
        { name: 'High cache', x: high.x, z: high.z, r: 60, hut: true },
        { name: 'Hadley Delta', x: P.rim[0], z: P.rim[1], r: 60, summit: true, tag: true },
      ];
    } else if (SEA) {          // landers: a base on the floor of the Deep, two more up the wall; and the crest of the inner wall
      const near = (h) => route.reduce((b, q) => (Math.abs(q.y - h) < Math.abs(b.y - h) ? q : b), route[0]);
      const mid = near(-9300), high = near(-7700);
      POI = [
        { name: 'Lander base', x: P.base[0], z: P.base[1], r: 160, hut: true },
        { name: 'Depot lander', x: mid.x, z: mid.z, r: 110, hut: true, tag: true },
        { name: 'High lander', x: high.x, z: high.z, r: 60, hut: true },
        { name: 'Inner-wall crest', x: P.rim[0], z: P.rim[1], r: 60, summit: true, tag: true },
      ];
    } else if (OFF) {          // base camp on the plain, a depot half way up the face, a cache high on it, and the rim
      const near = (h) => route.reduce((b, q) => (Math.abs(q.y - h) < Math.abs(b.y - h) ? q : b), route[0]);
      const mid = near(2600), high = near(5300);
      POI = [
        { name: 'Base camp', x: P.base[0], z: P.base[1], r: 220, hut: true },
        { name: 'Supply depot', x: mid.x, z: mid.z, r: 110, hut: true, tag: true },
        { name: 'High cache', x: high.x, z: high.z, r: 60, hut: true },
        { name: 'Escarpment rim', x: P.rim[0], z: P.rim[1], r: 60, summit: true, tag: true },
      ];
    } else POI = [
      { name: 'Schwarzsee', x: P.schwarzsee[0], z: P.schwarzsee[1], r: 260, hut: true },
      { name: 'Hörnlihütte', x: P.hornli[0], z: P.hornli[1], r: 110, hut: true, tag: true },
      { name: 'Solvayhütte', x: solv.x, z: solv.z, r: 60, hut: true },
      { name: 'Matterhorn', x: P.summit[0], z: P.summit[1], r: 45, summit: true, tag: true },
    ];
    for (const q of POI) {
      q.y = hAt(q.x, q.z);
      if (q.tag) { const el = document.createElement('div'); el.className = 'tag'; el.innerHTML = `<b></b><span></span>`; el.firstChild.textContent = SEA ? `${q.name} · ${Math.round(-q.y)} m deep` : `${q.name} ${Math.round(q.y)} m`; $('tags').appendChild(el); q.el = el; }
    }
    // densest patch of forest, as a teleport target below the treeline
    let fb = { s: -1, x: 0, z: 0 };
    for (let j = 40; j < NC - 40; j += 20) for (let i = 40; i < NC - 40; i += 20) {
      let s = 0; for (let b = -30; b <= 30; b += 10) for (let a = -30; a <= 30; a += 10) s += maps[((j + b) * G + i + a) * 3 + 2];
      if (s > fb.s) fb = { s, x: i * cell, z: j * cell };
    }
    if (!OFF) POI.push({ name: 'Zmutt larch forest', x: fb.x, z: fb.z, y: hAt(fb.x, fb.z), r: 150 });
    TP = OFF ? [POI[0], POI[1], POI[2], POI[3]] : [POI[0], POI[1], POI[2], POI[4]];
    if (lakes.length && !OFF) {      // shore of the lake nearest the start, facing the water
      const s0 = POI[0], lk = lakes.reduce((b, l) => (Math.hypot(l.cx - s0.x, l.cz - s0.z) < Math.hypot(b.cx - s0.x, b.cz - s0.z) ? l : b));
      let bd = 1e9, bx = lk.cx, bz = lk.cz;
      for (let z = lk.z0; z <= lk.z1; z += cell) for (let x = lk.x0; x <= lk.x1; x += cell) { const dd = Math.hypot(x - s0.x, z - s0.z); if (dd < bd && lakeId[clamp(Math.round(z / cell), 0, NC) * G + clamp(Math.round(x / cell), 0, NC)] === lk.id) { bd = dd; bx = x; bz = z; } }
      const ux = (s0.x - bx) / (bd || 1), uz = (s0.z - bz) / (bd || 1);
      const shore = { name: Math.hypot(lk.cx - s0.x, lk.cz - s0.z) < 500 ? 'Schwarzsee shore' : 'Lake shore', x: bx + ux * 10 - 8, z: bz + uz * 10 - 8, r: 0, face: [lk.cx, lk.cz] };
      shore.y = hAt(shore.x, shore.z); POI.push(shore); TP.push(shore);
    }
    if (MOON) POI.push({ name: 'Falcon · Apollo 15', x: P.lm[0], z: P.lm[1], y: hAt(P.lm[0], P.lm[1]), r: 45, tag: true });
    if (wrecks) for (const q of wrecks.sites) POI.push({ name: q.name, x: q.x, z: q.z, y: q.y, r: q.r });
    route.forEach((q, i) => POI.push({ name: !OFF && i < route.ridgeAt ? 'Hörnliweg' : SEA ? 'Inner-wall route' : IO ? 'Boösaule route' : MOON ? 'Hadley Delta route' : OFF ? 'Escarpment route' : 'Hörnligrat', x: q.x, z: q.z, y: q.y, r: OFF ? 120 : 90 }));
    makeHuts(); makeSigns(route); makeTrail(route); if (MOON) makeRoverTracks(); if (OFF && !SEA) makeRoverCar();
    for (const q of huts) clearRelief(q.x, q.z, Math.max(q.hw, q.hd) + 5, Math.max(q.hw, q.hd) + 13);
    U.uRelief.value.needsUpdate = true;
    bindInput(); applyPrefs(false); refreshTitleSave(); addEventListener('resize', resize); resize();
    updateSky(0); updateShadow(true);
    $('status').textContent = OFF ? `${Math.round(SIZE * SIZE / 1e6)} km² of ${WLD.body} · ${WLD.credits} · stars: Yale Bright Star Catalogue${SEA ? '' : ' · Milky Way: NASA/GSFC SVS from ESA/Gaia/DPAC'}` : `${nTrees.toLocaleString('en')} trees · 64 km² of swissALTI3D terrain · aerial photo SWISSIMAGE © swisstopo · stars: Yale Bright Star Catalogue · Milky Way: NASA/GSFC SVS from ESA/Gaia/DPAC · paths © OpenStreetMap contributors · far relief: Mapzen/AWS terrain tiles`;
    $('start').disabled = false; $('continue').disabled = false; document.body.classList.add('ready');
    if (innerWidth < 900) $('keys').classList.remove('on');
    window.__game = { MODE, worstDrop, finds, fixed, onFixed, signs: () => signs, rover: () => rover, toggleRover, roverNear, parkRover, postNear, looseAt, riserAt, die, bivouac, readLog, ghost, sea: () => sea, wrecks: () => wrecks, seen, sonarPing, terrDebug: () => ({ terrWarm, terrState }), HOLD, updateHolds, PLANETS, planetsAt, planetLine, sats, meteors, spawnSat, spawnMeteor, slabAt, _rel, noiseA, hAt, hBase, hDraw, relAmt, relief, rock, localSlope, fauna, faunaManage, faunaSpot, pad, padStep, parseReport, padStatus, moon, moonName, updateMoon, U, toggleLamp, updateStars, starPts: () => starPts, boulderCell, boulderPush, toggleGait, post: () => post, scene, drone, gfxTier, applyGfx, huts, hutPush, S, U, POI, CFG, hAt, teleport, renderer, camera, startGame, route, keys, anchors, placeAnchor, step: updatePlayer, yeti, stepYeti: updateYeti, yetiPlace, lakes, waterLevelAt, setWeather, TP, tick, toggleTree, nearestTree, setStaminaMode, stMax, saveGame, readSave, restoreGame, setPause, PREF, applyPrefs, forecast, updateHazards, sfx, wind, track, SAVE_KEY, store, refreshTitleSave, newClimb, bivouac2: bivouac, treeGrid, jump, toggleTools, bivouac, toggleHelp, surfaceAt, localSlope, climber, fpRig, snowMat, toggleRappel, gps, track, toggleGPS, toggleTrack, gpsZoom, toggleView, trackRecord, printAt };
    requestAnimationFrame(frame);
  } catch (err) {
    console.error(err);
    status(`Could not start: ${err.message}`);
  }
}
boot();
