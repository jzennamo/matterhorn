// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// Surface shaders: terrain, trees and lake water. Shared sky/fog code comes from shaders.js.
import { COMMON, PATCH, GROUND, RELIEF } from './shaders.js';

export const TERRAIN_FS = COMMON + PATCH + RELIEF + /* glsl */ `
uniform sampler2D uNorm, uMask, uShadow, uRock, uRelief;
uniform vec3 uHole;             // the square the fine rock mesh covers (centre x, z, half size): this mesh leaves it open
varying float vH;               // the survey height here, without the relief
uniform float uCell, uSnowAdd, uBlow;
uniform vec4 uPrint[64];        // the last footsteps: x, z, and the way the foot pointed
uniform float uPrintW[64];      // how deep each still is
uniform vec4 uYPrint[24];          // the yeti's last steps, the same way
uniform float uYPrintW[24];
uniform vec3 uYPrintC;
uniform vec3 uPrintC;           // they all lie inside this circle (x, z, radius)
uniform vec3 uPrintB[8], uYPrintB[3];          // and each eight of them inside its own, so a spot of snow far from any print asks only these
uniform vec2 uNormMap;          // world xz -> normal-map uv (scale, offset)
uniform vec3 uPlayer;
uniform vec4 uCast[2];          // climber and yeti: xyz feet, w height
varying vec3 vW;

// Ray from the surface to the light against each character's capsule: a real, sun-angled (or moon-angled) shadow.
float castShadow(vec3 ro) {
  float s = 1.0;
  for (int i = 0; i < 2; i++) {
    float hh = uCast[i].w;
    if (hh <= 0.0) continue;
    vec3 a = uCast[i].xyz + vec3(0.0, 0.25, 0.0), ba = vec3(0.0, hh - 0.25, 0.0), oa = ro - a;
    float baba = dot(ba, ba), bard = dot(ba, uLight), baoa = dot(ba, oa), rdoa = dot(uLight, oa);
    float t = max((bard * baoa - baba * rdoa) / max(baba - bard * bard, 1e-4), 0.0);
    float sg = clamp((baoa + t * bard) / baba, 0.0, 1.0);
    t = max(dot(a + ba * sg - ro, uLight), 0.0);
    float d = length(ro + uLight * t - (a + ba * sg)), r = hh * 0.15;
    s = min(s, mix(smoothstep(r * 0.7, r * 1.3 + t * 0.05, d), 1.0, smoothstep(40.0, 90.0, t)));
  }
  return s;
}

// Triplanar sample of the rock tile so steep faces are not smeared.
// r: ridged height, gb: its gradient, a: crack lines. g returns a world-space bump vector.
vec4 tri(vec3 p, float s, vec3 w, out vec3 g) {
  vec4 a = texture2D(uRock, p.xz / s);
  vec4 b = texture2D(uRock, p.xy / s + 0.31);
  vec4 c = texture2D(uRock, p.zy / s + 0.67);
  g = w.y * vec3(a.g - 0.5, 0.0, a.b - 0.5) + w.z * vec3(b.g - 0.5, b.b - 0.5, 0.0) + w.x * vec3(0.0, c.b - 0.5, c.g - 0.5);
  return a * w.y + b * w.z + c * w.x;
}

// Loose stones, in world metres so they never repeat: one oval stone, of its own size and turn, in some of the cells of a grid.
// fill: the share of cells that hold one. x: distance from the stone's middle, 1 at its edge; y: a random number per stone;
// zw: the way out from its middle.
vec4 stones(vec2 q, float fill) {
  vec2 i = floor(q), f = fract(q), cb = vec2(0.0, 1.0), o0 = step(0.5, f) - 1.0;          // only the four cells round this spot: no stone reaches further
  float dn = 3.0, id = 0.0;
  for (int y = 0; y <= 1; y++) for (int x = 0; x <= 1; x++) {
    vec2 o = o0 + vec2(float(x), float(y));
    float hs = h21(i + o);
    if (fract(hs * 91.7) > fill) continue;
    vec2 c = o + 0.06 + 0.88 * vec2(fract(hs * 57.31), fract(hs * 131.9)) - f;          // anywhere in its cell, or the grid shows
    float an = hs * 6.283, r = 0.20 + 0.24 * fract(hs * 17.3);
    vec2 ax = vec2(cos(an), sin(an));
    vec2 v = vec2(dot(c, ax), dot(c, vec2(-ax.y, ax.x)) * (1.25 + 0.6 * fract(hs * 7.1)));
    float d = mix(length(v), (max(abs(v.x), abs(v.y)) + 0.35 * (abs(v.x) + abs(v.y))) * 0.92, 0.75) / r;          // blocky more than round
    if (d < dn) { dn = d; id = hs; cb = c; }
  }
  dn += (vn(q * 4.3 + 13.0) - 0.5) * 0.40;          // broken, not turned on a lathe
  return vec4(dn, fract(id * 113.7), -cb / max(length(cb), 1e-3));
}
// A boot sole, in metres. q.x runs along the foot (toe forward), q.y across it, positive towards the little toe.
// Returns the distance to its outline: negative inside. A broad forefoot and a narrower heel joined by a waist, curved like a foot.
float soleD(vec2 q) {
  q.y += 1.1 * q.x * q.x - 0.008;
  float fore = (length((q - vec2(0.060, 0.0)) / vec2(0.098, 0.052)) - 1.0) * 0.052;
  float heel = (length((q - vec2(-0.098, -0.003)) / vec2(0.050, 0.042)) - 1.0) * 0.042;
  float hh = clamp(0.5 + 0.5 * (heel - fore) / 0.050, 0.0, 1.0);
  return mix(heel, fore, hh) - 0.050 * hh * (1.0 - hh);
}
// A yeti's bare foot, more than twice the length of a boot: a broad ball and heel, five toes with the big one inside, a claw ahead of each.
float yetiD(vec2 q) {
  q /= 1.38;
  q.y += 0.30 * q.x * q.x - 0.012;
  float ball = (length((q - vec2(0.05, 0.0)) / vec2(0.175, 0.140)) - 1.0) * 0.140;
  float heel = (length((q - vec2(-0.19, 0.005)) / vec2(0.105, 0.090)) - 1.0) * 0.090;
  float hh = clamp(0.5 + 0.5 * (heel - ball) / 0.09, 0.0, 1.0);
  float d = mix(heel, ball, hh) - 0.09 * hh * (1.0 - hh);
  for (int i = 0; i < 5; i++) {
    float t = float(i);
    vec2 c = vec2(0.287 - 0.007 * t * t, -0.118 + 0.058 * t);
    d = min(d, length((q - c) / vec2(1.35, 1.0)) - (0.040 - 0.0035 * t));
    d = min(d, length((q - c - vec2(0.098 - 0.006 * t, 0.0)) / vec2(3.0, 1.0)) - 0.011);
  }
  return d * 1.38;
}
float printD(vec2 q, float kind) { return kind < 0.5 ? soleD(q) : yetiD(q); }
// One print pressed into the snow. d: this spot from the middle of the print; fw: the way the foot points; w: how deep, signed left or right;
// kind: 0 a boot, 1 the yeti. The floor is pressed and greyer, the walls slope in, the snow pushed out stands as a rim, and the wall
// towards the light throws its shadow across the floor.
void stamp(vec2 d, vec2 fw, float w, float kind, float snow, vec2 ts, float cotE, float treadF, inout vec3 alb, inout vec3 dgFp, inout float fpShade, inout float fpOcc) {
  vec2 sw = vec2(fw.y, -fw.x) * sign(w);
  float k = abs(w) * snow, sc = 1.0 + kind;          // snow: how much the ground takes a print (snow, or on Mars loose dust)
  vec2 q = vec2(dot(d, fw), dot(d, sw));
  float s0 = printD(q, kind);
  if (s0 > 0.05 * sc || k < 0.01) return;
  float e = 0.006 * sc;
  vec2 gq = vec2(printD(q + vec2(e, 0.0), kind) - s0, printD(q + vec2(0.0, e), kind) - s0) / e;
  vec2 gw = fw * gq.x + sw * gq.y;                                            // the way out of the print, on the map
  float pit = (1.0 - smoothstep(-0.012 * sc, 0.003, s0)) * k;
  float wall = smoothstep(-0.032 * sc, -0.008, s0) * (1.0 - smoothstep(-0.003, 0.010, s0)) * k;
  float lip = smoothstep(0.000, 0.012 * sc, s0) * (1.0 - smoothstep(0.012 * sc, 0.045 * sc, s0)) * k;
  float lit = 1.0 - smoothstep(-0.012, 0.004, printD(q + vec2(dot(ts, fw), dot(ts, sw)) * mix(0.055, 0.30, kind) * k * cotE, kind));          // can this spot on the floor see the light over the wall?
  fpShade = max(fpShade, pit * max(1.0 - lit, 0.34 * kind));          // a pit as deep as the yeti's is dim even with the sun overhead
  fpOcc = max(fpOcc, pit * (1.0 + 1.3 * kind));
  float tread = (1.0 - kind) * smoothstep(0.30, 0.70, abs(fract(q.x / 0.026 + abs(q.y) * 9.0) - 0.5) * 2.0);          // the lugs of a boot sole
  alb *= 1.0 - pit * (0.07 + 0.10 * kind + 0.10 * tread * treadF);                                                                   // pressed snow is greyer
#ifdef AIRLESS
  alb *= 1.0 - pit * 0.22;                                                                  // packed regolith: darker, and smooth where the sole pressed it
#elif defined(OFFW)
  alb *= 1.0 - pit * 0.16;                                                                  // dust pressed down is darker: the bright film on top breaks
  alb = mix(alb, alb * vec3(1.06, 0.90, 0.80), pit * 0.5);
#else
  alb = mix(alb, alb * vec3(0.80, 0.87, 1.0), pit * 0.5);
#endif
  dgFp += vec3(gw.x, 0.0, gw.y) * (lip * 0.55 - wall * 1.7);                                                           // walls slope in, the pushed-up rim slopes away
}
// One size of stone laid on the ground colour g: each its own grey, lit on the side to the light, dark where it meets the ground, and throwing a shadow.
vec3 layStones(vec3 g, vec3 rockC, vec2 q, float fill, vec2 toSun, float sunK, float amt, float grain) {
  vec4 s = stones(q, fill);
  float m = 1.0 - smoothstep(0.86, 1.0, s.x);
  float shade = (1.0 - smoothstep(1.0, 1.55, s.x)) * smoothstep(0.10, 0.75, -dot(s.zw, toSun)) * sunK;          // its shadow lies on the side away from the sun
  vec3 c = rockC * (0.50 + 0.62 * s.y) * mix(vec3(1.0), vec3(1.16, 0.98, 0.80), step(0.72, fract(s.y * 7.7)));
  c *= 0.72 + 0.56 * grain;                                                                     // a face is never one flat tone
  c *= 1.0 + 0.50 * dot(s.zw, toSun) * smoothstep(0.2, 0.95, s.x) * sunK;                        // rounded: bright towards the sun, dull away from it
  c *= 1.0 - 0.35 * smoothstep(0.55, 1.0, s.x);                                                  // its foot is in the dirt
  g *= 1.0 - (0.60 * shade + 0.34 * (1.0 - smoothstep(1.0, 1.3, s.x)) * clamp(0.55 - 0.75 * dot(s.zw, toSun) * sunK, 0.12, 1.0)) * (1.0 - m);
  return mix(g, mix(g, c, m), amt);
}

void main() {
  vec3 p = vW;
  vec2 hd = abs(p.xz - uHole.xy);
  if (max(hd.x, hd.y) < uHole.z) discard;
  vec2 uv = (p.xz / uCell + 0.5) / 2049.0;
  vec4 nt = texture2D(uNorm, p.xz * uNormMap.x + uNormMap.y);
  vec3 N;
  N.xz = nt.xy * 2.0 - 1.0;
  N.y = sqrt(max(1.0 - dot(N.xz, N.xz), 1e-3));
  float ao = nt.z;
  vec4 mk = texture2D(uMask, uv);
  float shd = texture2D(uShadow, uv).r * castShadow(p + vec3(0.0, 0.08, 0.0)) * cloudShadow(p) * hutShadow(p + vec3(0.0, 0.08, 0.0));
  vec3 V = p - cameraPosition;
  float dist = length(V);
  V /= dist;

  // ---- real relief: bedding ledges and jointed blocks. Near the climber the fine mesh carries them as geometry;
  // the same function gives the normal here, so they are lit as steps from much further away.
  vec3 N0 = N;
  float relA = texture2D(uRelief, uv).r, 
#ifdef AIRLESS
    relF = relA * (1.0 - smoothstep(45.0, 170.0, dist)),
#else
    relF = relA * (1.0 - smoothstep(140.0, 420.0, dist)),
#endif
    relOcc = 0.0, relLip = 0.0, relTall = 0.0;
  // reading the rock: rusty, shattered rock is loose; pale, clean slab has few holds; the dark lines between blocks are cracks to follow
  // Loose rock lies in beds: bands of rotten strata dipping with the rest, a few metres thick and some tens long, more of them in some
  // parts of a face than others. (Looked up by map position alone, each patch smeared into a tall curtain on a wall and the 41 m tile showed.)
  // looseAt() in main.js reads the same two values: holds break where the rock looks rotten.
  vec2 lq = vec2(p.x * 0.535 + p.z * 0.845, vH + p.x * 0.30 - p.z * 0.19);          // along the strike of the beds; across them
  float looseQ = smoothstep(0.575, 0.655, texture2D(uNoise, lq / vec2(110.0, 64.0)).a + (texture2D(uNoise, lq / vec2(900.0, 380.0) + 0.23).r - 0.5) * 0.12), slabV = 0.0, jointV = 0.0;
#if !defined(T_FAR) && !defined(T_NOREL)
  if (relF > 0.004) {
    vec2 gb = -N.xz / max(N.y, 0.12);
    float sb = slabAt(p.xz);
    float re = max(0.03, dist * 0.0016), fine = (1.0 - smoothstep(40.0, 130.0, dist)) * (1.0 + 1.2 * looseQ) * (1.0 - 0.7 * sb), ts = length(gb);
    vec3 rf, r3 = relief3(p.xz, vH, gb, re, ts, sb, fine, rf);
    float relD = relF * (1.0 - smoothstep(45.0, 200.0, dist));          // the step shading carries to a far face; its hairlines, a pixel wide out there, only scribble on it
    // a step you must heave or jump for says so before you reach it: a deeper shade at its foot, a brighter lip, a darker face
    relTall = smoothstep(1.15, 1.65, gRelH * relA) * relF * (1.0 - smoothstep(22.0, 90.0, dist));
    relOcc = min(gRelOcc * relD * (1.0 + 1.2 * relTall), 1.7); relLip = gRelLip * relD * (1.0 + 1.5 * relTall);
    jointV = smoothstep(0.30, 0.85, gRelGroove) * relF * (1.0 - smoothstep(45.0, 170.0, dist)); slabV = sb * relF * (1.0 - looseQ) * (1.0 - gRelJoint);
    vec2 gr = gb + (r3.xy + rf.xy - r3.z - rf.z) / re * relF;
    N = normalize(vec3(-gr.x, 1.0, -gr.y));
  }
#endif

  // smooth noise (r, a: two fbm fields) for large-scale variation and soft ground
  vec4 n0 = texture2D(uNoise, p.xz / 4200.0);
  vec4 n1 = texture2D(uNoise, p.xz / 620.0 + 0.37);
  // sharp rock detail at three scales
  vec3 tw = pow(abs(N), vec3(3.0)) * vec3(1.0, 0.45, 1.0);
  tw /= tw.x + tw.y + tw.z;
  // these two were read by map position alone, and on a wall ran down it in streaks: there they are read across the face instead
  vec4 s3 = texture2D(uNoise, p.xz / 15.0 + 0.53), s4 = texture2D(uNoise, p.xz / 2.3);
#if !defined(T_FAR)
  { float wl = smoothstep(0.24, 0.42, 1.0 - N0.y);
    if (wl > 0.0) { float kx = tw.x / (tw.x + tw.z); s3 = mix(s3, mix(texture2D(uNoise, p.xy / 15.0 + 0.31), texture2D(uNoise, p.zy / 15.0 + 0.67), kx), wl); s4 = mix(s4, mix(texture2D(uNoise, p.xy / 2.3 + 0.11), texture2D(uNoise, p.zy / 2.3 + 0.43), kx), wl); } }
#endif
  vec3 g2, g3, g4;
  vec3 pr = vec3(p.x * 0.8 - p.z * 0.6, p.y, p.x * 0.6 + p.z * 0.8);     // turned, so the scales do not line up
  vec4 n2 = tri(pr + 11.0, 190.0, tw, g2);
  vec4 n3 = tri(p + 5.0, 17.0, tw, g3);
  vec4 n4 = tri(pr, 2.1, tw, g4);
  // close-up rock: two more octaves that only exist within a few metres, so the face in front of your hands stays sharp
  // (further off both are finer than a pixel: there their average does, and it is not looked up at all in the far rings)
  vec3 g5 = vec3(0.0), g6 = vec3(0.0);
  vec4 nAv = textureLod(uRock, vec2(0.5), 12.0), n5 = nAv, n6 = nAv;
#if !defined(T_MID) && !defined(T_FAR)
  if (dist < 100.0) n5 = mix(tri(p + 3.7, 0.46, tw, g5), nAv, smoothstep(70.0, 100.0, dist));
  if (dist < 30.0) n6 = mix(tri(pr + 1.3, 0.12, tw, g6), nAv, smoothstep(20.0, 30.0, dist));
#endif
  float microF = 1.0 - smoothstep(5.0, 30.0, dist), microG = 1.0 - smoothstep(1.6, 9.0, dist);
  vec3 dgM = g5 * 1.15 * microF + g6 * 0.85 * microG;
  float farF = 1.0 - smoothstep(900.0, 3200.0, dist);
  float nearF = 1.0 - smoothstep(30.0, 160.0, dist);
  float midF = 1.0 - smoothstep(300.0, 1800.0, dist);

  float slope = 1.0 - N0.y, slopeR = 1.0 - N.y;          // the face as surveyed, and the step you are actually looking at
  float h = p.y;
  float water = smoothstep(0.35, 0.55, mk.r);

  // ---- rock relief: fractures plus bedding ledges that step up the faces
  vec3 dgR = g2 * (0.55 + 0.3 * midF) + g3 * 1.2 * midF + g4 * 1.0 * nearF;
  float lf = (1.0 - smoothstep(200.0, 1100.0, dist)) * (1.0 - relF);          // painted ledges only where there are no real ones
  // (dipping with the built beds, not level: bands of pure height trace the contour lines and a face reads as a map. And a ledge runs
  // some tens of metres, then pinches out)
  float st = fract((h + p.x * 0.30 - p.z * 0.19) / 12.0 + n1.r * 2.0 + n2.r * 0.5);
  float lrun = lf * smoothstep(0.36, 0.60, texture2D(uNoise, pr.xz / 140.0 + 0.19).a);
  float ledge = (smoothstep(0.0, 0.10, st) - smoothstep(0.10, 0.24, st)) * lrun;
  float under = (smoothstep(0.22, 0.28, st) - smoothstep(0.28, 0.44, st)) * lrun;
  float steep = smoothstep(0.15, 0.32, slope);
  vec3 Nr = normalize(N0 + dgR * 2.4 + vec3(0.0, (ledge * 0.9 - under * 0.6) * steep, 0.0));

  // ---- cover classification
  float snowLine = 3080.0 - 950.0 * uSnowAdd + (n0.r - 0.5) * 520.0 + N0.z * 380.0 - (1.0 - ao) * 520.0;
  float sAlt = smoothstep(-130.0, 130.0, h + (n1.r - 0.5) * 240.0 - snowLine);
  float aspect = N0.z / max(length(N0.xz), 0.05);           // +1 faces south
  float sMax = mix(0.25, 0.37, smoothstep(2900.0, 4300.0, h)) - 0.07 * aspect + 0.10 * uSnowAdd;
  float relN = relF * (1.0 - smoothstep(22.0, 130.0, dist));          // step by step cover only close by: from across the valley a face is one colour, not a barcode
  float ledgeS = relN * 0.34 * smoothstep(60.0, 420.0, h + (n1.r - 0.5) * 240.0 - snowLine);          // well above the snow line the ledges hold snow too
  float slopeS = mix(mix(slope, 1.0 - Nr.y, 0.6 * steep), slopeR, ledgeS) + (n3.r - 0.5) * 0.14 * relN;     // snow settles on ledges, slides off steps
  float sSl = 1.0 - smoothstep(sMax - 0.02, sMax + 0.10, slopeS + (n2.r - 0.5) * 0.20 + (s3.a - 0.5) * 0.07);      // (the last term frays the line where a slope gets too steep to hold snow)
  // snow lies in patches with a clean edge, in the same places the grass shader buries its blades; from far off the edge softens to a haze of patches
  // a patch's edge is frayed, not drawn with a compass: tongues and outliers a pace or two across, and smaller
  float snowM = snowField(sAlt, p.xz) + ((s3.r - 0.5) * 0.07 + (s4.a - 0.5) * 0.05) * (1.0 - smoothstep(60.0, 260.0, dist)), snowE = clamp(0.045 + dist * 0.0011, 0.045, 0.5);
  float snowP = smoothstep(0.5 - snowE, 0.5 + snowE, snowM);
  float snow = snowP * sSl * (1.0 - water);
  float dustG = smoothstep(-600.0, -100.0, h + (n1.r - 0.5) * 240.0 - snowLine) * smoothstep(0.02, 0.25, uSnowAdd) * (1.0 - snowP) * sSl * (1.0 - water);      // new snow dusts the ground before it lies
  float rim = (1.0 - snowP) * smoothstep(0.30, 0.49, snowM) * sSl * (1.0 - water) * (1.0 - smoothstep(60.0, 220.0, dist));      // ground a patch has just melted off
  float rock = smoothstep(0.20, 0.34, mix(slope, slopeR, relN * 0.55) + (n2.r - 0.5) * 0.14 + (n3.r - 0.5) * 0.06);      // treads gather rubble and turf, risers stay bare
  float gAlt = 1.0 - smoothstep(2450.0, 2950.0, h + (n1.r - 0.5) * 320.0 + (n0.a - 0.5) * 260.0);
  float grass = gAlt * (1.0 - max(rock, smoothstep(0.20, 0.34, slope + (n2.r - 0.5) * 0.14 + (n3.r - 0.5) * 0.06)));      // turf by the lie of the whole face: ledges on a wall carry rubble, not lawn
#ifdef OFFW
  snowP = 0.0; snow = 0.0; dustG = 0.0; rim = 0.0; grass = 0.0; gAlt = 0.0;          // no snow, no turf
#endif

  // ---- albedo
  float strata = texture2D(uNoise, vec2(h / 520.0 + n0.r * 0.5, dot(p.xz, vec2(0.7, 0.7)) / 9000.0)).r;
  vec3 rockC = mix(vec3(0.135, 0.127, 0.122), vec3(0.39, 0.34, 0.285), smoothstep(0.30, 0.70, strata * 0.6 + n2.r * 0.4));
  rockC = mix(rockC, vec3(0.40, 0.25, 0.15), smoothstep(0.56, 0.78, n1.a) * 0.45);
#ifdef OFFW
#ifdef IO
  rockC = mix(vec3(0.15, 0.12, 0.075), vec3(0.40, 0.33, 0.19), smoothstep(0.30, 0.70, strata * 0.6 + n2.r * 0.4));      // silicate crust under a sulfur stain
  rockC = mix(rockC, vec3(0.46, 0.42, 0.30), smoothstep(0.60, 0.80, n1.a) * 0.35);
#elif defined(MOON)
  rockC = mix(vec3(0.070, 0.068, 0.064), vec3(0.20, 0.192, 0.178), smoothstep(0.30, 0.70, strata * 0.6 + n2.r * 0.4));      // breccia and basalt, grey under grey dust
  rockC = mix(rockC, vec3(0.26, 0.25, 0.235), smoothstep(0.60, 0.80, n1.a) * 0.35);
#else
  rockC = mix(vec3(0.105, 0.080, 0.064), vec3(0.25, 0.150, 0.092), smoothstep(0.30, 0.70, strata * 0.6 + n2.r * 0.4));      // basalt under a film of red dust
  rockC = mix(rockC, vec3(0.34, 0.18, 0.095), smoothstep(0.56, 0.78, n1.a) * 0.45);
#endif
#endif
  rockC *= 0.72 + 0.56 * n3.r;                             // facets
  float crack = clamp(n2.a * 0.30 * farF + n3.a * 0.42 * midF + n4.a * 0.55 * nearF, 0.0, 1.0);
  rockC *= 1.0 - 0.30 * crack;
  rockC *= mix(1.0, 0.74 + 0.52 * n5.r, microF) * mix(1.0, 0.84 + 0.32 * n6.r, microG);            // facets and grain at arm's length
  rockC *= 1.0 - 0.38 * n5.a * microF - 0.25 * n6.a * microG;                                         // hairline cracks
  rockC *= 1.0 + (vn(p.xz * 140.0 + p.y * 61.0) - 0.5) * 0.30 * microG;                               // mineral speckle
  float lich = smoothstep(0.80, 0.88, vn(pr.xz * 4.3 + pr.y * 2.9)) * microF * (1.0 - smoothstep(2700.0, 3500.0, h));
#ifdef OFFW
  lich = 0.0;
#endif
  rockC = mix(rockC, mix(vec3(0.42, 0.40, 0.07), vec3(0.50, 0.24, 0.05), step(0.5, vn(pr.xz * 0.9))) * (0.7 + 0.6 * n6.r), lich * 0.55);      // map lichen and orange crust
  rockC *= 1.0 - 0.40 * under * steep;
  rockC = mix(rockC, rockC * vec3(1.16, 1.08, 0.94), ledge * steep);
  { float hi = n4.r * 0.5 + n5.r * 0.32 + n6.r * 0.18, k = (1.0 - smoothstep(18.0, 90.0, dist));          // the stone's own light and dark: quartz veins, iron stains, and dirt in the hollows
    rockC *= mix(1.0, 0.58 + 0.86 * smoothstep(0.22, 0.78, hi), 0.75 * k);
    rockC = mix(rockC, rockC * vec3(1.28, 0.98, 0.74), smoothstep(0.56, 0.74, s4.r) * 0.40 * k);
#ifndef OFFW
    float vein = 1.0 - smoothstep(0.0, 0.020, abs(s3.a - 0.5 + (n4.r - 0.5) * 0.05)); rockC = mix(rockC, vec3(0.56, 0.54, 0.50), vein * 0.50 * k * smoothstep(0.45, 0.62, n1.b));
#endif
  }
  rockC *= 1.0 + 0.22 * relLip;                           // worn, paler edges
  float loose = looseQ * smoothstep(0.17, 0.22, slope);          // rubble bands: holds break here
  rockC = mix(rockC, vec3(0.46, 0.34, 0.19) * (0.65 + 0.6 * n4.r), loose * 0.6);
#ifndef OFFW
  rockC = mix(rockC, vec3(0.20, 0.23, 0.10), smoothstep(0.62, 0.80, s3.a) * (1.0 - smoothstep(2500.0, 3300.0, h)) * 0.35);   // lichen
#endif

  vec3 screeC = mix(vec3(0.22, 0.205, 0.19), vec3(0.42, 0.39, 0.355), n3.r) * (0.80 + 0.4 * n4.r);
#ifdef OFFW
#ifdef IO
  screeC = mix(vec3(0.30, 0.25, 0.13), vec3(0.48, 0.42, 0.22), n3.r) * (0.80 + 0.4 * n4.r);      // sulfur-dusted grit
#elif defined(MOON)
  screeC = mix(vec3(0.090, 0.087, 0.082), vec3(0.165, 0.158, 0.146), n3.r) * (0.80 + 0.4 * n4.r);      // regolith: grey powder and glassy grit
#else
  screeC = mix(vec3(0.20, 0.115, 0.070), vec3(0.36, 0.20, 0.108), n3.r) * (0.80 + 0.4 * n4.r);      // regolith: red dust and dark grit
#endif
#endif
  screeC *= 1.0 - 0.12 * clamp(n4.a * nearF, 0.0, 1.0);
  // scree is stones: gravel at your feet, cobbles, blocks, and big blocks that still read from across the slope. Each size is dropped
  // only when a stone of it is too small to see, so the ground does not turn to smooth paint a few steps away.
  float stony = stonyAt(p.xz);
  float stF = (1.0 - smoothstep(110.0, 240.0, dist)) * smoothstep(0.06, 0.15, ((1.0 - grass) + grass * stony * 0.5) * (1.0 - 0.75 * grass) * (1.0 - rock) * (1.0 - snow));          // not worked out under turf, snow or on bare rock, where none would show
#if !defined(T_MID) && !defined(T_FAR)
  if (stF > 0.004) {
    vec2 toSun = uLight.xz / max(length(uLight.xz), 0.05);
    float sunK = shd * smoothstep(0.02, 0.2, uLight.y) * smoothstep(0.0, 0.5, dot(uSunCol, vec3(0.33)));
#ifdef AIRLESS
    sunK *= 1.0 - 0.8 * smoothstep(14.0, 60.0, dist);          // far stones keep their tone and lose their pinprick shadows
#endif
    vec3 grit = screeC * vec3(0.70, 0.66, 0.60) * (0.60 + 0.80 * n5.r) * (0.85 + 0.30 * n6.r);         // grit and earth between the stones
    vec3 st = mix(screeC * (0.86 + 0.28 * n5.r), grit, 1.0 - smoothstep(8.0, 40.0, dist));
    // each size on its own turned and gently bent grid, so no rows show and the sizes do not line up with each other
    vec2 bend = (s3.gb - 0.5) * 3.0;
    float grain = n4.g * 0.40 + n5.g * 0.35 + n6.g * 0.25;
    vec2 sp = p.xz + bend * 0.13;
    const mat2 R1 = mat2(0.819, 0.574, -0.574, 0.819), R2 = mat2(0.423, -0.906, 0.906, 0.423), R3 = mat2(-0.342, 0.940, -0.940, -0.342), R4 = mat2(0.966, -0.259, 0.259, 0.966);
    // Two sizes at a time, the smaller laid first: gravel and cobbles at your feet, then cobbles and head-sized blocks, then blocks and the big
    // ones that still read from across the slope. A size comes in only where the one it replaces has faded out, so nothing pops. (Four sizes
    // worked out for every spot cost a third of the frame: the graphics card does the work even where a size does not show.)
    float a1 = microG, a2 = 1.0 - smoothstep(9.0, 26.0, dist), a3 = smoothstep(6.0, 10.0, dist) * (1.0 - smoothstep(30.0, 75.0, dist)), a4 = smoothstep(26.0, 36.0, dist) * (1.0 - smoothstep(110.0, 240.0, dist)) * 0.85;
    bool b0 = dist < 6.0, b1 = dist < 26.0;
    mat2 Ra = b0 ? R1 : b1 ? R2 : R3, Rb = b0 ? R2 : b1 ? R3 : R4;
    vec4 pa = b0 ? vec4(26.0, 9.0, 0.72, a1) : b1 ? vec4(7.0, 5.0, 0.70, a2) : vec4(2.3, 0.0, 0.34, a3);          // stones per metre, offset, fill, how much
    vec4 pb = b0 ? vec4(7.0, 5.0, 0.70, a2) : b1 ? vec4(2.3, 0.0, 0.34, a3) : vec4(0.72, 3.0, 0.26, a4);
    st = layStones(st, screeC, Ra * sp * pa.x + pa.y, pa.z, Ra * toSun, sunK, pa.w, grain);
    st = layStones(st, screeC, Rb * sp * pb.x + pb.y, pb.z, Rb * toSun, sunK, pb.w, grain);
    screeC = mix(screeC, st, stF);
  }
#endif
  screeC *= 1.0 + (vn(p.xz * 140.0 + p.y * 61.0) - 0.5) * 0.30 * microG;
  vec3 grassC = mix(vec3(0.050, 0.17, 0.020), vec3(0.17, 0.30, 0.045), n1.r * 0.6 + s3.r * 0.4);
  grassC = mix(grassC, vec3(0.30, 0.27, 0.09), smoothstep(2500.0, 2950.0, h) * 0.6);
  grassC *= 0.78 + 0.44 * s3.a;
  // flower drifts: up close they are real plants, so the ground only carries their colour from a little way off
  float bloom = bloomAt(p.xz);
  float speck = mix(smoothstep(0.60, 0.74, vn(p.xz * 2.6 + 5.0)), 0.22, smoothstep(40.0, 160.0, dist));
  float fl = bloom * speck * smoothstep(9.0, 20.0, dist) * (1.0 - smoothstep(250.0, 700.0, dist));
  grassC = mix(grassC, PETAL[speciesAt(p.xz)] * 0.7, fl * 0.34);
  float stones = stony;
  grassC = mix(grassC, screeC * vec3(0.9, 1.0, 0.8), stones * 0.5);

  vec3 alb = mix(screeC, grassC, grass);
  alb = mix(alb, vec3(0.045, 0.085, 0.032), mk.b * 0.85 * (1.0 - rock));
  alb = mix(alb, rockC, rock);
  alb = mix(alb, vec3(0.115, 0.105, 0.085) * (0.6 + 0.8 * n3.r), water);       // lake bed
  // ---- the real ground: swisstopo's aerial photo gives the colour, the procedural layers above give it grain up close
  if (uOrthoOn > 0.0) {
    vec2 ouv = p.xz / MAPSZ;
    vec3 ph = texture2D(uOrtho, ouv).rgb;
    float stretch = smoothstep(0.36, 0.66, slope);         // the photo looks straight down: on walls it smears, so only its tone is used there
    ph = mix(ph, texture2D(uOrtho, ouv, 3.5).rgb, stretch);
    float pl = dot(ph, vec3(0.30, 0.59, 0.11));
    float psat = (max(ph.r, max(ph.g, ph.b)) - min(ph.r, min(ph.g, ph.b))) / max(pl, 0.02);
#ifdef OFFW
    float psnow = 0.0;
#else
    float psnow = smoothstep(0.40, 0.58, pl) * (1.0 - smoothstep(0.12, 0.30, psat));       // summer snow in the photo: the game decides where snow lies
#endif
    float al = max(dot(alb, vec3(0.30, 0.59, 0.11)), 0.004);
#ifdef OFFW
#ifdef IO
    float meanL = mix(0.34, 0.28, rock);
#elif defined(AIRLESS)
    float meanL = mix(0.22, 0.26, rock);
#else
    float meanL = mix(0.19, 0.13, rock);
#endif
#else
    float meanL = mix(mix(mix(0.27, 0.13, grass), 0.05, mk.b * 0.85 * (1.0 - rock)), 0.20, rock);
#endif
    float rel = clamp(al / meanL, 0.40, 1.9);
    float detF = max(1.0 - smoothstep(40.0, 420.0, dist), stretch);
#ifdef OFFW
    ph *= 0.50;                     // made for the game: its colours need no boost
#else
    ph = max(mix(vec3(pl), ph, 1.55), 0.0) * 0.50;
#endif
    vec3 pa = ph * mix(1.0, rel, detF * 0.9);
    pa = mix(pa, alb * (0.6 + 0.4 * clamp(pl * 0.50 / max(meanL, 0.03), 0.5, 2.0)), 0.40 * microF + 0.45 * stretch);      // within arm's reach the stone itself shows
    float edge = min(min(ouv.x, ouv.y), min(1.0 - ouv.x, 1.0 - ouv.y));
    alb = mix(alb, pa, uOrthoOn * (1.0 - psnow) * (1.0 - water) * smoothstep(0.0, 0.035, edge));
  }
  alb *= 1.0 - (0.10 * relF + 0.16 * relN + 0.22 * relTall) * smoothstep(0.06, 0.34, slopeR - slope) + 0.10 * relN * smoothstep(0.06, 0.30, slope - slopeR);      // riser faces are darker, broken rock; ledges carry pale dust
  slabV *= (1.0 - snow) * (1.0 - grass); jointV *= (1.0 - snow) * (1.0 - grass);
#ifdef OFFW
#ifdef AIRLESS
  alb = mix(alb, alb * 0.9, slabV * 0.5);
#else
  alb = mix(alb, alb * vec3(0.86, 0.80, 0.78), slabV * 0.6);                             // slab: swept clean of dust, darker
#endif
#else
  alb = mix(alb, vec3(dot(alb, vec3(0.40))) * vec3(0.97, 1.0, 1.05), slabV * 0.85);     // slab: clean, cool grey, nothing on it
#endif
  alb = mix(alb, alb * vec3(1.16, 0.86, 0.54), loose * relA * (1.0 - snow) * 0.72);     // loose: rust and rubble
  alb *= 1.0 - 0.42 * jointV;                                                           // crack lines
  float crev = smoothstep(0.60, 0.74, texture2D(uNoise, vec2(p.x / 30.0, p.z / 260.0) + n1.rg * 0.2).r);
  float ice = crev * smoothstep(0.05, 0.16, slope) * (1.0 - smoothstep(3350.0, 3700.0, h));
#ifdef OFFW
  ice = 0.0;
#endif
  // ---- the sward. The photo gives a meadow its colour from across the valley. At your feet it is roots, straw and bare soil between the
  // blades; a little further off you look across the blade tips: tussocks and hollows, straw patches, each tussock shading its neighbour.
  // That is painted here out to a few hundred metres, so the meadow does not turn to a smooth photo where the real blades stop.
  float turfN = grass * (1.0 - rock) * (1.0 - water) * (1.0 - smoothstep(160.0, 560.0, dist));
#if !defined(T_FAR)
  if (turfN > 0.003) {
    float tv = n5.r * 0.6 + n6.r * 0.4, pl2 = dot(alb, vec3(0.30, 0.59, 0.11));
    vec3 turf = mix(vec3(0.013, 0.042, 0.006), vec3(0.040, 0.105, 0.016), smoothstep(0.25, 0.75, tv));          // dark: what you see between blades is their shaded roots
    if (dist < 22.0) {          // past here you see only the tips
      turf = mix(turf, vec3(0.115, 0.095, 0.042), smoothstep(0.62, 0.80, vn(p.xz * 5.3 + 3.0)) * 0.5);            // dead straw lying in it
      turf = mix(turf, vec3(0.055, 0.041, 0.028), smoothstep(0.70, 0.86, vn(p.xz * 1.9 + 21.0)) * 0.6);          // bare earth
    }
    turf = mix(turf, vec3(0.12, 0.10, 0.045), smoothstep(2450.0, 2900.0, h) * 0.45);
    // across the tips: the same tussocks the blades stand in (see GRASS_VS)
    vec2 tq = mat2(0.80, 0.60, -0.60, 0.80) * p.xz, tsn = mat2(0.80, 0.60, -0.60, 0.80) * (uLight.xz / max(length(uLight.xz), 0.05));
    float fineK = 1.0 - smoothstep(30.0, 150.0, dist);                                   // single tussocks merge into one tone
    float tuft = 0.5, tuftS = 0.5, bareT = 0.0, sward = vn(tq / 7.0 + 19.0);
    if (fineK > 0.004) {          // single tussocks: only as far as one can be told from the next
      tuft = mix(vn(tq * 1.45 + 3.7), vn(tq.yx * 2.9 + 41.0), 0.35);
      tuftS = mix(vn((tq + tsn * 0.30) * 1.45 + 3.7), vn((tq + tsn * 0.30).yx * 2.9 + 41.0), 0.35);
      bareT = smoothstep(0.74, 0.88, vn(tq * 0.9 + 21.0));
    }
    float patchM = vn(tq / 2.6 + 7.0);
    float tall = mix(patchM, mix(patchM, smoothstep(0.22, 0.72, tuft), 0.75), fineK) * 0.7 + sward * 0.3;
    vec3 tips = mix(vec3(0.022, 0.070, 0.010), vec3(0.120, 0.215, 0.038), tall);
    tips *= 1.0 - 0.60 * clamp((tuftS - tuft) * 4.0, 0.0, 1.0) * fineK * shd * smoothstep(0.02, 0.2, uLight.y);          // in the shade of the taller tussock sunward
    tips *= 0.70 + 0.60 * mix(0.5, n5.r * 0.55 + n6.r * 0.45, 1.0 - smoothstep(14.0, 90.0, dist));                       // blade grain
    float strawP = smoothstep(0.50, 0.68, vn(tq * 0.23 + 61.0) * 0.7 + mix(0.5, tuft, fineK) * 0.3);                                       // patches gone to straw
    tips = mix(tips, vec3(0.170, 0.150, 0.060) * (0.7 + 0.6 * tall), strawP * 0.55);
    tips = mix(tips, vec3(0.055, 0.045, 0.030), bareT * 0.45 * fineK);            // worn, bare spots
    tips = mix(tips, vec3(0.150, 0.130, 0.055), smoothstep(2450.0, 2900.0, h) * 0.45);
    tips = mix(tips, PETAL[speciesAt(p.xz)] * 0.6, fl * 0.30);
    turf = mix(turf, tips, smoothstep(2.5, 22.0, dist));
    turf *= clamp(pl2 / 0.20, 0.7, 1.3);          // keep the photo's light and dark
    alb = mix(alb, turf, turfN * mix(0.82, 0.66, smoothstep(6.0, 60.0, dist)));
  }
#endif
  alb = mix(alb, alb * vec3(0.60, 0.56, 0.48) + vec3(0.035, 0.026, 0.004) * grass, rim * 0.85);          // wet earth and flattened yellow grass round a melting patch
  // wind-packed snow: ridges and troughs that run with the wind
  vec2 wq = vec2(dot(p.xz, vec2(0.95, 0.31)), dot(p.xz, vec2(-0.31, 0.95)));
  wq += (vec2(vn(p.xz / 7.0 + 13.0), vn(p.xz / 5.0 + 71.0)) - 0.5) * vec2(5.0, 1.6);          // the ridges wander: no two alike, no ruled lines
  vec4 sg = texture2D(uNoise, wq / vec2(9.0, 1.9));
  float sastF = (1.0 - smoothstep(25.0, 140.0, dist)) * smoothstep(0.18, 0.52, vn(p.xz / 13.0 + 5.0)) * (1.0 - smoothstep(0.10, 0.24, slope));          // in patches where the wind scours, and not on steep ground
  vec3 dgSn = (vec3(0.95, 0.0, 0.31) * (sg.g - 0.5) * 0.2 + vec3(-0.31, 0.0, 0.95) * (sg.b - 0.5)) * sastF * 1.25;
  vec3 snowC = mix(vec3(0.82, 0.85, 0.91), vec3(0.46, 0.68, 0.82), ice * 0.8);
  snowC *= mix(vec3(1.0), vec3(0.74, 0.80, 0.90), sastF * (1.0 - smoothstep(0.28, 0.60, sg.r)));          // the troughs lie in blue shade
  snowC = mix(snowC, vec3(0.66, 0.76, 0.88), (1.0 - smoothstep(0.50, 0.64, snowM)) * 0.5 * (1.0 - smoothstep(80.0, 300.0, dist)));      // thin and wet at the edge of a patch
  snowC = mix(snowC, vec3(0.66, 0.80, 0.92), smoothstep(0.125, 0.16, slope) * 0.42);       // steep snow is hard and blue: crampon ground
  snowC *= 1.0 - 0.07 * smoothstep(0.35, 0.75, n1.r) - 0.05 * (s3.r - 0.5);                // old, wind-packed snow is a shade greyer than fresh drift: in fields some hundreds of metres across, and from drift to drift
  snowC *= mix(vec3(0.84, 0.91, 1.0), vec3(1.0), smoothstep(0.25, 0.85, ao));              // a hollow sees more sky than sun: bluer
  float snowA = snow * mix(1.0, 0.66 + 0.34 * smoothstep(0.50, 0.68, snowM), 1.0 - smoothstep(60.0, 260.0, dist));          // thin at its edge: the ground shows through
  alb = mix(alb, snowC, max(snowA, dustG * (0.22 + 0.5 * smoothstep(0.3, 0.7, vn(p.xz * 2.7 + 51.0)) * (1.0 - 0.6 * grass))));
  // ---- footprints: the climber's last steps pressed into the snow (boot soles, left and right), and the yeti's
  vec3 dgFp = vec3(0.0);
  float fpOcc = 0.0, fpShade = 0.0;
#ifdef OFFW
  float fpM = (1.0 - rock) * (1.0 - smoothstep(0.24, 0.40, slope)) * (1.0 - 0.8 * slabV);          // loose dust and grit takes a boot print; bare rock does not
#else
  float fpM = snow;
#endif
#if !defined(T_MID) && !defined(T_FAR) && !defined(T_NOPRINT)
  if (fpM > 0.05) {
    vec2 ts = uLight.xz / max(length(uLight.xz), 0.05), fc = p.xz - uPrintC.xy, yc = p.xz - uYPrintC.xy;
    float cotE = clamp(length(uLight.xz) / max(uLight.y, 0.05), 0.0, 3.5), treadF = 1.0 - smoothstep(2.5, 7.0, dist);
    if (dot(fc, fc) < uPrintC.z * uPrintC.z) for (int c = 0; c < 8; c++) {
      vec2 e = p.xz - uPrintB[c].xy;
      if (dot(e, e) > uPrintB[c].z * uPrintB[c].z) continue;
      for (int k = 0; k < 8; k++) {
        int i = c * 8 + k;
        vec2 d = p.xz - uPrint[i].xy;
        if (abs(d.x) + abs(d.y) > 0.42) continue;
        stamp(d, uPrint[i].zw, uPrintW[i], 0.0, fpM, ts, cotE, treadF, alb, dgFp, fpShade, fpOcc);
      }
    }
    if (dot(yc, yc) < uYPrintC.z * uYPrintC.z) for (int c = 0; c < 3; c++) {
      vec2 e = p.xz - uYPrintB[c].xy;
      if (dot(e, e) > uYPrintB[c].z * uYPrintB[c].z) continue;
      for (int k = 0; k < 8; k++) {
        int i = c * 8 + k;
        vec2 d = p.xz - uYPrint[i].xy;
        if (abs(d.x) + abs(d.y) > 1.30) continue;
        stamp(d, uYPrint[i].zw, uYPrintW[i], 1.0, fpM, ts, cotE, treadF, alb, dgFp, fpShade, fpOcc);
      }
    }
    shd *= 1.0 - 0.80 * fpShade;
  }
#endif

  // ---- detail normal
  // fracture relief belongs to bare rock only; turf, scree and snow get rounded bumps from the smooth noise
  vec3 dgS = vec3(s3.g - 0.5, 0.0, s3.b - 0.5) * 0.9 + vec3(s4.g - 0.5, 0.0, s4.b - 0.5) * 0.7 * nearF;
  float rb = rock * (1.0 - snow);
  vec3 Ns = normalize(mix(N, N0, snow * 0.85));
  vec4 sd = texture2D(uNoise, p.xz / 73.0 + 0.19);
  vec3 dgDr = (vec3(s3.g - 0.5, 0.0, s3.b - 0.5) * 0.85 * (1.0 - smoothstep(120.0, 500.0, dist)) + vec3(sd.g - 0.5, 0.0, sd.b - 0.5) * 1.1 * (1.0 - smoothstep(600.0, 1800.0, dist))) * snow;          // drifts and hollows a few metres across, and wind-laid waves some tens of metres long: what gives a snowfield its shape          // snow drapes the steps it covers
  vec3 Nd = normalize(Ns + mix(dgS * mix(0.9, 0.55, grass) * (1.0 - 0.75 * snow), (dgR + dgM) * 1.7 * (1.0 - 0.62 * slabV), rb) + dgM * 0.6 * (1.0 - rb) * (1.0 - grass) * (1.0 - snow) + vec3(0.0, (ledge * 0.9 - under * 0.6) * steep * rock * (1.0 - snow), 0.0) + dgSn * snow * 1.5 + dgDr + dgFp);
  float cav = mix(1.0, 0.56 + 0.44 * (1.0 - crack), rock * (1.0 - snow)) * (1.0 - 0.5 * relOcc * (1.0 - 0.8 * snow)) * (1.0 - 0.45 * jointV) * (1.0 - 0.30 * fpOcc);       // crevices and the corners under steps hold less light

  // ---- lighting
  float wrap = 0.12 * snow;
  float dif = clamp((dot(Nd, uSun) + wrap) / (1.0 + wrap), 0.0, 1.0);
  dif = mix(dif, pow(dif, 1.6), snow);          // snow sits high on the tone curve, where half the light is barely a shade darker: its shading is pressed harder, as a relief map's is, or every snowfield is one flat sheet
  vec3 zen = skyBase(vec3(0.0, 1.0, 0.0));
  vec3 side = skyBase(normalize(vec3(Nd.x, 0.12, Nd.z)));
  float aoc = mix(0.30, 1.0, ao * ao) * cav;
  vec3 amb = skyFill((zen * (0.55 + 0.45 * Nd.y) + side * 0.38) * aoc);
  vec3 bounce = uSunCol * 0.045 * ao * smoothstep(-0.02, 0.2, uSun.y) * (1.0 - 0.5 * Nd.y);
  // The eye stops down on snow in daylight: without that it is one white sheet. All of the daylight on it is stopped down, the sky's as well
  // as the sun's: taken off the sun alone, a slope facing the sun and one turned from it came out nearly the same white, and shade on snow
  // stayed pale. At night the eye opens again, so the moon and the lamp are left as they are.
  float stop = mix(1.0, SNOW_STOP, snow * smoothstep(-0.05, 0.22, uSun.y));
  vec3 col = alb * ((uSunCol * dif * shd + amb + bounce) * stop + nightLight(p, Nd, shd) + alpenglow(p, Nd) * mix(1.0, 0.8, snow));
  vec3 Hh = normalize(uSun - V);
  float sp = pow(max(dot(Nd, Hh), 0.0), mix(22.0, 70.0, ice));
  col += uSunCol * sp * shd * snow * (0.10 + 0.25 * ice);
  // glitter: single crystals that happen to face you flash, and others take over as you move
#if !defined(T_MID) && !defined(T_FAR)
  if (snow > 0.2 && dist < 80.0) {
    float gl = 0.0, ph = dot(V, vec3(31.0, 23.0, 17.0));
    for (int i = 0; i < 3; i++) {
      float cs = i == 0 ? 300.0 : i == 1 ? 90.0 : 26.0;
      float fd = i == 0 ? 1.0 - smoothstep(1.2, 3.0, dist) : i == 1 ? smoothstep(1.2, 3.0, dist) * (1.0 - smoothstep(6.0, 11.0, dist)) : smoothstep(6.0, 11.0, dist) * (1.0 - smoothstep(36.0, 80.0, dist));
      vec2 gp = p.xz * cs;
      float hh = h21(floor(gp) + float(i) * 37.0);
      float spot = 1.0 - smoothstep(0.08, 0.26, length(fract(gp) - 0.5 - (vec2(fract(hh * 91.0), fract(hh * 47.0)) - 0.5) * 0.4));
      gl += step(0.972, hh) * spot * pow(max(sin(hh * 4000.0 + ph * (1.0 + float(i))), 0.0), 5.0) * fd;
    }
    col += uSunCol * gl * shd * snow * (1.0 - ice) * mix(3.2, 1.5, smoothstep(0.12, 0.6, uSun.y)) * smoothstep(0.02, 0.25, dot(Nd, uSun));
  }
#endif

  // soft contact darkening under the climber's feet
  vec3 pd = p - uPlayer;
  col *= 1.0 - 0.3 * smoothstep(0.9, 0.15, length(pd.xz)) * step(abs(pd.y), 2.5);

  // spindrift: in a gale loose snow runs over the surface in streamers
  if (uBlow > 0.01) {
    float bl = texture2D(uNoise, vec2(wq.x / 31.0 - uTime * 0.42, wq.y / 3.3 + uTime * 0.03)).r * 0.6 + texture2D(uNoise, vec2(wq.x / 11.0 - uTime * 0.9, wq.y / 1.3)).a * 0.4;
    float band = smoothstep(0.50, 0.72, bl) * uBlow * snow * (1.0 - smoothstep(30.0, 110.0, dist)) * (1.0 - smoothstep(0.25, 0.5, slope));
    col = mix(col, skyBase(vec3(0.0, 1.0, 0.0)) * 1.15 + uSunCol * 0.12, band * 0.55);
  }
  col = applyFog(col, cameraPosition, V, dist);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const TREE_VS = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aPar;   // x: height (m), y: hue 0..1, z: yaw
attribute float aKind; // 0 trunk, 1 foliage
attribute vec2 aTuv;   // x: around the tree, y: 0 at the stem .. 1 at the branch tips
uniform float uTime, uCell;
uniform vec3 uSun;
uniform vec4 uShake;   // xy: the tree the yeti has hold of, zw: push direction × strength
varying vec3 vW, vN;
varying vec2 vUv, vT;
varying vec3 vInfo;
void main() {
  float c = cos(aPar.z), s = sin(aPar.z);
  mat2 R = mat2(c, -s, s, c);
  vec3 lp = position * aPar.x;
  lp.xz *= mix(1.0, 0.78, step(0.66, aPar.y));       // larches are slimmer
  lp.xz = R * lp.xz;
  float sway = sin(uTime * 1.4 + aPos.x * 0.21 + aPos.z * 0.17) * 0.012 * position.y * position.y * aPar.x;
  lp.x += sway * (1.0 + aTuv.y * aKind);
  float held = step(distance(aPos.xz, uShake.xy), 0.6);
  float whip = (sin(uTime * 13.0) * 0.6 + sin(uTime * 8.3 + 1.3) * 0.4) * 0.022 * aPar.x * pow(max(position.y, 0.0), 1.5);
  float lag = sin(uTime * 13.0 - 1.1 - position.y * 2.0) * 0.012 * aPar.x * aTuv.y * aKind;      // branch tips trail behind the stem
  lp.xz += uShake.zw * held * (whip + lag);
  lp.y -= length(uShake.zw) * held * abs(lag) * 0.6;
  vec3 n = normal;
  n.xz = R * n.xz;
  vW = aPos + lp;
  vN = n;
  vUv = ((aPos.xz + uSun.xz / max(length(uSun.xz), 0.05) * 7.0) / uCell + 0.5) / 2049.0;
  vT = aTuv;
  vInfo = vec3(aKind, aPar.y, position.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}
`;

export const TREE_FS = COMMON + /* glsl */ `
uniform sampler2D uShadow;
uniform float uSnowAdd;
varying vec3 vW, vN;
varying vec2 vUv, vT;
varying vec3 vInfo;
void main() {
  vec3 V = vW - cameraPosition;
  float dist = length(V);
  V /= dist;
  bool fol = vInfo.x > 0.5;
  // foliage right in front of the lens dissolves so the view is never buried in a tree
  float dth = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  if (fol && dist < 4.0 + 3.0 * dth) discard;
  float na = texture2D(uNoise, vec2(vT.x * 3.0 + vInfo.y * 9.0, vT.y * 0.8 + vInfo.y * 3.0)).r;
  float nb = texture2D(uNoise, vec2(vT.x * 13.0 + vInfo.y * 5.0, vT.y * 3.0 + vInfo.z * 2.0)).a;
  // ragged branch tips: cut the rim of every tier into needles
  if (fol && na * 0.5 + nb * 0.5 < smoothstep(0.42, 1.0, vT.y) * 0.80 + 0.03) discard;

  vec3 N = normalize(vN + vec3(nb - 0.5, 0.0, na - 0.5) * 0.9);
  vec3 pine = mix(vec3(0.016, 0.062, 0.026), vec3(0.050, 0.125, 0.040), fract(vInfo.y * 7.0));
  vec3 larch = mix(vec3(0.46, 0.30, 0.040), vec3(0.62, 0.45, 0.07), fract(vInfo.y * 13.0));
  vec3 fc = vInfo.y > 0.66 ? larch : pine;
  fc *= mix(0.34, 1.30, vT.y) * (0.62 + 0.76 * nb);     // dark under the tier above, bright tips
  fc *= 0.60 + 0.55 * vInfo.z;                          // darker towards the ground
  vec3 bark = vec3(0.115, 0.078, 0.052) * (0.55 + 0.9 * texture2D(uNoise, vec2(vT.x * 5.0, vInfo.z * 14.0)).r);
  fc *= 0.82 + 0.36 * fract(vInfo.y * 23.0);            // no two trees quite the same green
  vec3 alb = fol ? fc : bark;
  float fresh = smoothstep(0.12, 0.55, uSnowAdd) * smoothstep(0.42, 0.78, N.y * 0.5 + 0.5 + (na - 0.5) * 0.5) * (fol ? 1.0 : 0.35);
  alb = mix(alb, vec3(0.86, 0.90, 0.96), fresh * 0.85);   // new snow sits on the branches after a storm

  float shd = texture2D(uShadow, vUv).r * cloudShadow(vW);
  float dif = clamp(dot(N, uSun) * 0.65 + 0.35, 0.0, 1.0);
  float back = fol ? pow(max(dot(V, uSun), 0.0), 4.0) * vT.y * 0.6 : 0.0;   // light through the needles
  vec3 amb = skyFill(skyBase(vec3(0.0, 1.0, 0.0)) * (0.45 + 0.4 * N.y) * mix(0.55, 1.0, vT.y));
  vec3 col = alb * (uSunCol * (dif + back) * shd + amb + nightLight(vW, N, shd));
  col = applyFog(col, cameraPosition, V, dist);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const WATER_VS = /* glsl */ `
varying vec3 vW;
void main() {
  vW = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;

// Lake surface: depth-tinted body colour, a mirror of the sky and the mountains by Fresnel, ripples, sun glitter, shore foam.
export const WATER_FS = COMMON + /* glsl */ `
uniform sampler2D uHeight, uMask, uShadow, uNorm;
uniform vec2 uNormMap;
uniform float uCell, uSnowAdd;
varying vec3 vW;
float Hb(vec2 g) {
  g = clamp(g, 0.0, 2047.999);
  ivec2 i = ivec2(g);
  vec2 f = fract(g);
  float a = texelFetch(uHeight, i, 0).r, b = texelFetch(uHeight, i + ivec2(1, 0), 0).r;
  float c = texelFetch(uHeight, i + ivec2(0, 1), 0).r, d = texelFetch(uHeight, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float H1(vec2 xz) { return texelFetch(uHeight, ivec2(clamp(xz / uCell + 0.5, 0.0, 2048.0)), 0).r; }
// What the lake mirrors: the sky, or the mountainside the reflected ray runs into (a march over the height map).
vec3 mirror(vec3 ro, vec3 rd) {
  float t = 4.0, pt = 0.0, st = 4.0;
  bool hit = false;
  for (int i = 0; i < 36; i++) {
    vec3 q = ro + rd * t;
    if (q.x < 0.0 || q.z < 0.0 || q.x > MAPSZ || q.z > MAPSZ || q.y > 4600.0) break;
    if (q.y < H1(q.xz)) { hit = true; break; }
    pt = t; st *= 1.19; t += st;
  }
  if (!hit) return skyBase(rd);
  for (int i = 0; i < 5; i++) { float mid = 0.5 * (pt + t); vec3 q = ro + rd * mid; if (q.y < H1(q.xz)) t = mid; else pt = mid; }
  vec3 q = ro + rd * t;
  vec4 nt = texture2D(uNorm, q.xz * uNormMap.x + uNormMap.y);
  vec3 N;
  N.xz = nt.xy * 2.0 - 1.0;
  N.y = sqrt(max(1.0 - dot(N.xz, N.xz), 1e-3));
  float slope = 1.0 - N.y;
  vec4 n0 = texture2D(uNoise, q.xz / 4200.0);
  float snow = smoothstep(-130.0, 130.0, q.y - (3080.0 - 950.0 * uSnowAdd + (n0.r - 0.5) * 520.0 + N.z * 380.0)) * (1.0 - smoothstep(0.20, 0.36, slope));
  float rock = max(smoothstep(0.10, 0.22, slope), smoothstep(2450.0, 2900.0, q.y));
  vec3 alb = mix(vec3(0.10, 0.20, 0.04), vec3(0.26, 0.235, 0.205), rock);
  vec3 ph = texture2D(uOrtho, q.xz / MAPSZ, 2.0).rgb;
  float pl = dot(ph, vec3(0.30, 0.59, 0.11));
  alb = mix(alb, max(mix(vec3(pl), ph, 1.55), 0.0) * 0.50, uOrthoOn * (1.0 - smoothstep(0.40, 0.58, pl)));
  alb = mix(alb, vec3(0.82, 0.85, 0.91), snow);
  float shd = texture2D(uShadow, (q.xz / uCell + 0.5) / 2049.0).r;
  vec3 col = alb * (uSunCol * max(dot(N, uSun), 0.0) * shd + skyFill(skyBase(vec3(0.0, 1.0, 0.0)) * (0.35 + 0.65 * nt.z)) + uMoonCol * max(dot(N, uMoon.xyz), 0.0) * shd);
  return applyFog(col, ro, rd, t);
}
void main() {
  vec3 p = vW;
  vec2 g = p.xz / uCell;
  vec2 uv = (g + 0.5) / 2049.0;
  float m = texture2D(uMask, uv).r;
  float depth = p.y - Hb(g);
  if (m < 0.22 || depth <= 0.0) discard;          // the water ends where the bed comes up through it
  vec3 V = p - cameraPosition;
  float dist = length(V);
  V /= dist;
  float calm = 1.0 / (1.0 + dist * 0.004);
  vec2 r1 = texture2D(uNoise, p.xz / 13.0 + vec2(uTime * 0.013, uTime * 0.008)).gb - 0.5;
  vec2 r2 = texture2D(uNoise, p.xz / 3.1 - vec2(uTime * 0.024, -uTime * 0.019)).gb - 0.5;
  vec2 r3 = texture2D(uNoise, p.xz / 0.9 + vec2(-uTime * 0.05, uTime * 0.04)).gb - 0.5;
  float still = smoothstep(0.0, 0.9, depth);                                           // the shallows lie quiet
  vec2 rp = (r1 + r2 * 0.7 + r3 * 0.4 * calm) * 0.20 * (0.4 + 0.6 * calm) * (1.0 + 2.0 * uStorm) * (0.35 + 0.65 * still);
  vec3 wn = normalize(vec3(rp.x, 1.0, rp.y));
  float up = cameraPosition.y > p.y ? 1.0 : -1.0;          // seen from below, flip
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-V, wn) * up, 0.0), 5.0);
  vec3 refl;
  if (up > 0.0) {
    vec3 R = reflect(V, normalize(vec3(rp.x * 0.45, 1.0, rp.y * 0.45)));               // the mirror image is smeared less than the glitter
    R.y = abs(R.y) + 0.004;
    refl = mirror(p + vec3(0.0, 0.05, 0.0), normalize(R));
  } else refl = skyBase(reflect(V, -wn));
  float shd = texture2D(uShadow, uv).r;
  vec2 so = vec2(1.6, 0.7) / 2049.0;              // shade in the water is soft: a pole's shadow does not draw a line across the lake
  float shdB = 0.2 * (shd + texture2D(uShadow, uv + so).r + texture2D(uShadow, uv - so).r + texture2D(uShadow, uv + so.yx * vec2(-1.0, 1.0)).r + texture2D(uShadow, uv - so.yx * vec2(-1.0, 1.0)).r);
  float day = 0.2 + 0.8 * smoothstep(-0.05, 0.3, uSun.y);
  float k = 1.0 - exp(-depth * 0.42);
  // glacial flour in the water: milky turquoise over the shallows, deep blue-green further out
  vec3 body = mix(vec3(0.10, 0.44, 0.40), vec3(0.012, 0.105, 0.135), k) * day * (0.62 + 0.38 * shdB);
  body += vec3(0.02, 0.10, 0.09) * uSunCol * max(uSun.y, 0.0) * shdB * 0.10 * (1.0 - k);
  vec3 col = mix(body, refl, fres);
  vec3 Hh = normalize(uSun - V);
  col += uSunCol * pow(max(dot(wn, Hh), 0.0), 240.0) * shd * 2.2;
  col += uMoonCol * pow(max(dot(wn, normalize(uMoon.xyz - V)), 0.0), 160.0) * shd * 14.0;      // the moon's road on the water
  float lap = 0.5 + 0.5 * sin(uTime * 1.3 + (r1.x + r1.y) * 9.0);                                // a thin line of foam that comes and goes at the bank
  float foam = smoothstep(0.10 + 0.08 * lap, 0.0, depth) * smoothstep(0.30, 0.62, texture2D(uNoise, p.xz / 1.7 + r1 * 0.3).r);
  col = mix(col, vec3(0.75, 0.80, 0.82) * day, foam * 0.5);
  float alpha = clamp(0.12 + 0.88 * k + fres, 0.0, 1.0) * smoothstep(0.0, 0.07, depth) * smoothstep(0.22, 0.40, m);
  col = applyFog(col, cameraPosition, V, dist);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Tree shadows, drawn into the terrain shadow texture: a tapered strip from each trunk, away from the sun.
export const TREESHADOW_VS = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aPar;
uniform vec3 uSun;
uniform float uCell;
varying vec2 vQ;
void main() {
  float hl = max(length(uSun.xz), 1e-3);
  vec2 dir = -uSun.xz / hl;
  float len = min(aPar.x * hl / max(uSun.y, 0.05), 110.0);
  float wid = aPar.x * 0.24 * (1.0 - 0.8 * position.y) + 1.5;
  vec2 w = aPos.xz + dir * (2.0 + position.y * len) + vec2(-dir.y, dir.x) * position.x * wid;
  vQ = position.xy;
  gl_Position = vec4(((w / uCell + 0.5) / 2049.0) * 2.0 - 1.0, 0.0, 1.0);
}
`;
export const TREESHADOW_FS = /* glsl */ `
varying vec2 vQ;
void main() {
  float a = smoothstep(1.0, 0.35, abs(vQ.x)) * (1.0 - 0.45 * vQ.y);
  gl_FragColor = vec4(vec3(1.0 - 0.7 * a), 1.0);
}
`;

// ── the wider Alps around the detailed square: one coarse mesh, shaded by height and slope
export const FAR_VS = /* glsl */ `
uniform sampler2D uFarH;
uniform vec4 uFarP;      // x0, cell, grid size, detailed square size
varying vec3 vW;
void main() {
  float h = texelFetch(uFarH, ivec2(position.xz), 0).r;
  vec2 w = uFarP.x + position.xz * uFarP.y;
  vec2 q = min(w, uFarP.w - w);
  float inside = step(1.0, min(q.x, q.y));           // under the detailed terrain: drop out of sight
  vW = vec3(w.x, h - inside * 600.0, w.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}
`;
export const FAR_FS = COMMON + /* glsl */ `
uniform sampler2D uFarN;
uniform vec4 uFarP;
uniform float uSnowAdd;
#ifdef OFFW
uniform sampler2D uFarC;        // Viking colour mosaic
#endif
#ifdef IO
uniform sampler2D uLavaM;       // the darkest patera floors and lava fields in the Galileo mosaic, west and south-west of Boösaule
uniform float uNightGlow;       // how dark it is here: lava that is a dull red in daylight blazes at night
#endif
varying vec3 vW;
void main() {
  vec3 p = vW;
  vec2 q = min(p.xz, uFarP.w - p.xz);
  if (min(q.x, q.y) > 170.0) discard;
  float h = p.y;
  vec4 nt = texture2D(uFarN, ((p.xz - uFarP.x) / uFarP.y + 0.5) / uFarP.z);
  vec2 nxz = nt.rg * 2.0 - 1.0;
  vec3 N = vec3(nxz.x, sqrt(max(1.0 - dot(nxz, nxz), 0.0)), nxz.y);
  float ao = nt.b;
  vec4 n0 = texture2D(uNoise, p.xz / 5200.0), n1 = texture2D(uNoise, p.xz / 900.0 + 0.37), n2 = texture2D(uNoise, p.xz / 210.0 + 0.11);
  float slope = 1.0 - N.y + (n2.r - 0.5) * 0.10 + (n1.a - 0.5) * 0.08;      // the coarse grid smooths the faces: put some crag back
  vec2 dg = (n1.gb - 0.5) * 0.9 + (n2.gb - 0.5) * 0.7;
#ifdef OFFW
  N = normalize(N + vec3(dg.x, 0.0, dg.y) * 1.2 * clamp(slope - 0.04, 0.0, 0.4));          // the plains are smooth: a texture's repeat would show as a grid on them
#else
  N = normalize(N + vec3(dg.x, 0.0, dg.y) * (0.18 + 1.6 * clamp(slope, 0.0, 0.4)));
#endif
  vec3 V = p - cameraPosition; float dist = length(V); V /= dist;

#ifdef OFFW
  vec3 vk = texture2D(uFarC, ((p.xz - uFarP.x) / uFarP.y + 0.5) / uFarP.z).rgb;
#ifdef AIRLESS
  vec3 alb = pow(vk, vec3(2.2)) * 0.5 * (0.92 + 0.16 * n0.a);
  float snow = 0.0;
#else
  float vl = dot(vk, vec3(0.30, 0.59, 0.11)) / 0.38;
  float dustF = clamp(0.62 + 1.1 * (vl - 1.0) - 0.75 * smoothstep(0.06, 0.30, slope) + (n0.r - 0.5) * 0.35 + (ao - 0.85) * 0.8, 0.0, 1.0);
  vec3 alb = mix(vec3(0.115, 0.082, 0.062), vec3(0.32, 0.175, 0.092), dustF) * (0.90 + 0.20 * n0.a);
  float snow = 0.0;
#endif
#else
  float snowLine = 3080.0 - 950.0 * uSnowAdd + (n0.r - 0.5) * 520.0 + N.z * 380.0 - (1.0 - ao) * 320.0;
  float snow = smoothstep(-130.0, 130.0, h + (n1.r - 0.5) * 240.0 - snowLine) * (1.0 - smoothstep(0.17, 0.33, slope));
  snow *= 1.0 - 0.7 * smoothstep(0.90, 0.99, ao + (n2.a - 0.5) * 0.08) * (1.0 - smoothstep(3500.0, 4100.0, h));   // wind-blown ridges show rock
  float rock = max(smoothstep(0.10, 0.22, slope), smoothstep(2450.0, 2900.0, h + (n0.g - 0.5) * 300.0));
  vec3 rockC = mix(vec3(0.15, 0.14, 0.135), vec3(0.37, 0.325, 0.275), n2.a * 0.6 + n0.g * 0.4);
  vec3 grassC = mix(vec3(0.055, 0.17, 0.025), vec3(0.16, 0.28, 0.05), n1.r);
  grassC = mix(grassC, vec3(0.30, 0.27, 0.09), smoothstep(2400.0, 2900.0, h) * 0.6);
  grassC = mix(grassC, vec3(0.19, 0.27, 0.07), (1.0 - smoothstep(900.0, 1500.0, h)) * (1.0 - smoothstep(0.02, 0.08, slope)));   // valley fields
  float forest = (1.0 - smoothstep(1950.0, 2250.0, h + (n1.g - 0.5) * 260.0)) * smoothstep(0.015, 0.07, slope + (n1.a - 0.5) * 0.03);
  vec3 alb = mix(grassC, vec3(0.035, 0.075, 0.03), forest * 0.9);
  alb = mix(alb, rockC, rock);
  alb = mix(alb, vec3(0.82, 0.85, 0.91), snow);
#endif

  float wrap = 0.22 * snow;
  float dif = clamp((dot(N, uSun) + wrap) / (1.0 + wrap), 0.0, 1.0);
  vec3 zen = skyBase(vec3(0.0, 1.0, 0.0));
  vec3 side = skyBase(normalize(vec3(N.x, 0.12, N.z)));
  vec3 amb = skyFill((zen * (0.55 + 0.45 * N.y) + side * 0.38) * mix(0.40, 1.0, ao * ao));
  vec3 bounce = uSunCol * 0.045 * ao * smoothstep(-0.02, 0.2, uSun.y) * (1.0 - 0.5 * N.y);
  float shd = mix(1.0, smoothstep(0.25, 0.85, ao), 0.55 * (1.0 - smoothstep(0.15, 0.6, uSun.y)));   // deep valleys stay dim under a low sun
#ifdef IO
  // lava lakes and flows on the floors of the dark paterae: fresh, nearly black crust, broken by cracks that glow orange
  float lm = texture2D(uLavaM, ((p.xz - uFarP.x) / uFarP.y + 0.5) / uFarP.z).r;
  float glow = 0.0;
  if (lm > 0.0) {
    vec4 lf = texture2D(uNoise, p.xz / 2600.0 + 0.53), lg = texture2D(uNoise, p.xz / 420.0 + 0.2);
    float crack = smoothstep(0.55, 0.85, lf.b * 0.55 + lg.r * 0.45);          // crust broken where it is still moving
    glow = lm * (0.18 + 0.82 * crack) * (0.85 + 0.3 * sin(uTime * 0.5 + lg.a * 30.0));
    alb *= 1.0 - 0.6 * lm;
  }
#endif
  vec3 col = alb * (uSunCol * dif * shd + amb + bounce + uMoonCol * max(dot(N, uMoon.xyz), 0.0) + alpenglow(p, N));
#ifdef IO
  col += vec3(1.0, 0.32, 0.06) * glow * (0.04 + 0.96 * uNightGlow) * 2.2;
#endif
  col = applyFog(col, cameraPosition, V, dist);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ───────────── boulders: one lumpy stone, instanced and scattered in the vertex shader around the walker ─────────────
export const BOULDER_VS = PATCH + /* glsl */ `
attribute vec4 aPos;    // x, ground height, z, size: placed by the game, which also uses them for collisions
attribute vec3 aSeed;
uniform sampler2D uNoise, uNorm;
uniform float uCell, uSnowAdd;
uniform vec3 uCenter;
varying vec3 vW;
varying vec2 vUv;
varying vec4 vInfo;   // x: tone, y: metres above the ground at its middle, z: presence, w: snow lying round it
varying vec3 vN;
varying vec3 vL;      // position on the stone, metres from its middle: small numbers, so noise lookups and facets stay exact up close
varying vec3 vOff;    // xy: where in the noise this stone reads, z: fresh snow dusting it
void main() {
  float pres = 1.0 - smoothstep(104.0, 120.0, length(aPos.xz - uCenter.xz));
  float sz = aPos.w * pres, r2 = aSeed.y;
  vec3 v = position;
  float lump = 1.0 + 0.17 * sin(dot(v, vec3(3.1, 2.3, 4.7)) + aSeed.x * 40.0) + 0.11 * sin(dot(v, vec3(-4.9, 5.1, 2.3)) + aSeed.z * 50.0) + 0.07 * sin(dot(v, vec3(9.1, -7.3, 8.2)) + aSeed.y * 60.0);
  vec3 sc = vec3(0.80 + 0.5 * r2, 0.50 + 0.35 * aSeed.z, 0.80 + 0.5 * fract(r2 * 7.0));
  v *= lump * sc;
  vec3 nr = normalize(v / vec3(1.0, 0.45, 1.0));
  // broken faces: a boulder is a lump with pieces split off it. Each cut is a flat plane; what stands proud of it is pressed back onto it.
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    vec3 pn = normalize(vec3(sin(aSeed.x * 40.0 + fi * 2.4), 0.30 + 0.85 * sin(aSeed.y * 31.0 + fi * 1.7), cos(aSeed.z * 50.0 + fi * 3.1)));
    float over = dot(v, pn) - length(pn * sc) * (0.60 + 0.27 * fract(aSeed.y * 13.0 + fi * 0.618));
    if (over > 0.0) { v -= pn * over; nr = normalize(mix(nr, pn, smoothstep(0.0, 0.05, over))); }
  }
  float up = (v.y + 0.14) * sz;
  float a = aSeed.x * 6.2832, c = cos(a), s = sin(a);
  v.xz = mat2(c, -s, s, c) * v.xz; nr.xz = mat2(c, -s, s, c) * nr.xz;
  vN = nr;
  vec3 wp = vec3(aPos.x, aPos.y + 0.14 * sz, aPos.z) + v * sz;
  // the snow that lies on the ground here (the same patches as the terrain and the grass), and the dusting a storm leaves
  vUv = (aPos.xz / uCell + 0.5) / 2049.0;
  vec4 n0 = textureLod(uNoise, aPos.xz / 4200.0, 0.0), nt = textureLod(uNorm, vUv, 0.0);
  float n1 = textureLod(uNoise, aPos.xz / 620.0 + 0.37, 0.0).r;
  float snowLine = 3080.0 - 950.0 * uSnowAdd + (n0.r - 0.5) * 520.0 + (nt.y * 2.0 - 1.0) * 380.0 - (1.0 - nt.z) * 520.0;
  float over = aPos.y + (n1 - 0.5) * 240.0 - snowLine;
#ifdef OFFW
  over = -1e5;
#endif
  vW = wp; vL = v * sz;
  vOff = vec3(aSeed.xz * 7.3, smoothstep(-600.0, -100.0, over) * smoothstep(0.02, 0.25, uSnowAdd));
  vInfo = vec4(r2, up, pres, smoothstep(0.44, 0.56, snowField(smoothstep(-130.0, 130.0, over), aPos.xz)));
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;
export const BOULDER_FS = COMMON + /* glsl */ `
uniform sampler2D uShadow;
varying vec3 vW;
varying vec2 vUv;
varying vec4 vInfo;
varying vec3 vN;
varying vec3 vL;
varying vec3 vOff;
void main() {
  if (vInfo.z < 0.02) discard;
  vec3 V = vW - cameraPosition;
  float dist = length(V);
  V /= dist;
  vec3 Nf = normalize(cross(dFdx(vL), dFdy(vL)));
  if (dot(Nf, V) > 0.0) Nf = -Nf;
  vec3 an = abs(Nf);
  vec2 tp = an.y > max(an.x, an.z) ? vL.xz : (an.x > an.z ? vL.zy : vL.xy);      // one flat projection per face, so the grain does not smear down the sides
  vec4 n = texture2D(uNoise, tp * 0.9 + vOff.xy);
  vec4 nf = texture2D(uNoise, tp * 6.0 + vOff.xy * 3.1);
  float nearK = 1.0 - smoothstep(10.0, 60.0, dist);
  // smooth where the stone is rounded, flat on its broken faces (the cuts carry their own normal); only a trace of the mesh's own facets
  vec3 N = normalize(mix(normalize(vN), Nf, 0.18) + vec3(n.g - 0.5, 0.0, n.b - 0.5) * 0.45 + vec3(nf.g - 0.5, 0.0, nf.b - 0.5) * 0.9 * nearK);
#ifdef OFFW
#ifdef IO
  vec3 own = mix(vec3(0.14, 0.115, 0.075), vec3(0.38, 0.32, 0.20), vInfo.x) * (0.72 + 0.36 * n.r + 0.28 * nf.a);      // blocks off the mountain, sulfur-stained
#elif defined(MOON)
  vec3 own = mix(vec3(0.075, 0.073, 0.070), vec3(0.24, 0.23, 0.215), vInfo.x) * (0.72 + 0.36 * n.r + 0.28 * nf.a);      // breccia boulders, grey
#else
  vec3 own = mix(vec3(0.10, 0.078, 0.064), vec3(0.24, 0.15, 0.10), vInfo.x) * (0.72 + 0.36 * n.r + 0.28 * nf.a);      // vesicular basalt, dusted red
#endif
#else
  vec3 own = mix(vec3(0.17, 0.16, 0.15), vec3(0.40, 0.37, 0.33), vInfo.x) * (0.72 + 0.36 * n.r + 0.28 * nf.a);
#endif
  vec3 ph = texture2D(uOrtho, vW.xz / MAPSZ, 2.5).rgb;
  float pl = dot(ph, vec3(0.30, 0.59, 0.11)), psat = (max(ph.r, max(ph.g, ph.b)) - min(ph.r, min(ph.g, ph.b))) / max(pl, 0.02);
#ifdef OFFW
  float psnow = 0.0;
#else
  float psnow = smoothstep(0.40, 0.58, pl) * (1.0 - smoothstep(0.12, 0.30, psat));          // snow in the photo says nothing about the stone
#endif
  vec3 gnd = ph * 0.5;                                                                    // stones take after the ground they lie on, a shade greyer
  vec3 alb = mix(own * mix(0.75, 1.0, psnow), mix(vec3(dot(gnd, vec3(0.30, 0.59, 0.11))), gnd, 0.45) * (0.80 + 0.5 * n.r + 0.3 * nf.a) * 1.05, 0.7 * uOrthoOn * (1.0 - psnow));
  alb *= 0.88 + 0.22 * N.y;                                                               // weathered pale on top, dark and damp underneath
  float up = vInfo.y;
  float bank = vInfo.w * (1.0 - smoothstep(0.03, 0.12 + 0.16 * n.r, up));                 // snow drifted against its foot
  float cap = vInfo.w * smoothstep(0.34, 0.62, N.y + (n.r - 0.5) * 0.45);                 // and lying on whatever faces up
  float dust = vOff.z * smoothstep(0.50, 0.85, N.y + (nf.r - 0.5) * 0.4) * 0.85;
  float sn = max(max(cap, bank), dust);
#ifndef OFFW
  alb = mix(alb, vec3(0.30, 0.31, 0.10) * (0.6 + 0.8 * nf.r), smoothstep(0.60, 0.74, n.a) * 0.45 * (1.0 - vInfo.w) * (1.0 - sn));    // lichen
#endif
  alb = mix(alb, vec3(0.82, 0.85, 0.91), sn);
  float shd = texture2D(uShadow, vUv).r * cloudShadow(vW);
  float foot = mix(mix(0.50, 1.0, smoothstep(-0.02, 0.24, up)), 1.0, bank);
  vec3 amb = skyFill((skyBase(vec3(0.0, 1.0, 0.0)) * (0.55 + 0.45 * N.y) + skyBase(normalize(vec3(N.x, 0.12, N.z))) * 0.35) * foot);
  vec3 col = alb * ((uSunCol * max(dot(N, uSun), 0.0) * shd + amb) * mix(1.0, SNOW_STOP, sn * smoothstep(-0.05, 0.22, uSun.y)) + nightLight(vW, N, shd));
  col = applyFog(col, cameraPosition, V, dist);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
// What a boulder does to the ground: the dark line where it meets it, and the shadow it throws. A flat patch laid on the terrain under
// each stone and multiplied into what is already drawn.
export const BSHADOW_VS = GROUND + /* glsl */ `
attribute vec4 aPos;
attribute vec3 aSeed;
uniform float uCell;
uniform vec3 uCenter, uLight;
varying vec3 vW;
varying vec2 vUv;
varying vec2 vS;      // across the patch, 1 at its rim
varying vec3 vD;      // xy: from the stone's middle, in its radii; z: how long the thrown shadow is, in radii
varying float vK;
void main() {
  float sz = aPos.w, R = sz * (0.80 + 0.25 * (aSeed.y + fract(aSeed.y * 7.0))) * 0.84, topH = sz * (0.50 + 0.35 * aSeed.z) * 0.9;
  vec2 ts = uLight.xz / max(length(uLight.xz), 0.05);
  float L = topH * clamp(length(uLight.xz) / max(uLight.y, 0.08), 0.0, 3.0) * step(0.03, uLight.y);
  float Rw = R * 1.12 + 0.04;
  vec2 xz = aPos.xz - ts * L * 0.5 - ts * position.x * (Rw + L * 0.5) + vec2(-ts.y, ts.x) * position.y * Rw;
  vW = vec3(xz.x, groundH(xz / uCell) + 0.03, xz.y);
  vUv = (xz / uCell + 0.5) / 2049.0;
  vS = position.xy;
  vD = vec3((xz - aPos.xz) / R, L / R);
  vK = 1.0 - smoothstep(96.0, 114.0, length(aPos.xz - uCenter.xz));
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}
`;
export const BSHADOW_FS = COMMON + /* glsl */ `
uniform sampler2D uShadow;
uniform float uLinOut;      // 1 when the picture is tone-mapped afterwards (the light is still linear here), 0 when this is already the screen
varying vec3 vW;
varying vec2 vUv;
varying vec2 vS;
varying vec3 vD;
varying float vK;
void main() {
  float sunK = texture2D(uShadow, vUv).r * cloudShadow(vW) * smoothstep(0.02, 0.15, uLight.y) * smoothstep(0.0, 0.5, dot(uSunCol, vec3(0.33)));
  float thrown = (1.0 - smoothstep(0.66, 1.0, length(vS))) * sunK * 0.95 * smoothstep(0.04, 0.45, vD.z);
  float ao = 0.55 * (1.0 - smoothstep(0.75, 1.30, length(vD.xy)));
  vec3 V = vW - cameraPosition;
  float dist = length(V);
  V /= dist;
  float clear = (applyFog(vec3(1.0), cameraPosition, V, dist) - applyFog(vec3(0.0), cameraPosition, V, dist)).g;
  float a = max(thrown, ao) * vK * clear;
#ifdef OFFW
#ifdef AIRLESS
  vec3 m = mix(vec3(1.0), vec3(0.07), a);          // no sky: a shadow on the Moon is nearly black
#else
  vec3 m = mix(vec3(1.0), vec3(0.40, 0.30, 0.24), a);          // what is left when the sun is taken away: skylight, which here is butterscotch
#endif
#else
  vec3 m = mix(vec3(1.0), vec3(0.25, 0.31, 0.45), a);          // what is left when the sun is taken away: skylight, bluish
#endif
  gl_FragColor = vec4(uLinOut > 0.5 ? m : pow(m, vec3(0.45)), 1.0);
}
`;

// ───────────── built things: huts and the summit cross, flat-shaded with baked vertex colours ─────────────
export const PROP_VS = /* glsl */ `
attribute vec3 color;
attribute float aGlow;      // 1: window pane, 2: roof (holds snow)
attribute vec3 aLocal;      // position from the building's own origin, world-aligned: small numbers for grain and facets
attribute vec2 aEave;       // the building's eaves: height of their edge above its floor, and their overhang (0, 0: none)
uniform float uCell;
varying vec3 vW, vC, vL;
varying vec2 vUv, vEave;
varying float vGlow;
void main() {
  vW = position; vL = aLocal; vC = color; vGlow = aGlow; vEave = aEave;
  vUv = (position.xz / uCell + 0.5) / 2049.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`;
export const PROP_FS = COMMON + /* glsl */ `
uniform sampler2D uShadow;
uniform float uSnowAdd;
varying vec3 vW, vC, vL;
varying vec2 vUv, vEave;
varying float vGlow;
void main() {
  vec3 V = vW - cameraPosition;
  float dist = length(V);
  V /= dist;
  vec3 N = normalize(cross(dFdx(vL), dFdy(vL)));
  if (dot(N, V) > 0.0) N = -N;
  vec4 n = texture2D(uNoise, vL.xz * 0.35 + vL.y * 0.9);
  vec4 nf = texture2D(uNoise, vec2(vL.x + vL.z, vL.y) * 1.7);
  float pane = step(0.5, vGlow) * step(vGlow, 1.5), roof = step(1.5, vGlow);
  vec3 alb = vC * (0.80 + 0.25 * n.r + 0.20 * nf.a);
  float wall = (1.0 - max(pane, roof)) * (1.0 - smoothstep(0.25, 0.5, abs(N.y)));
  float course = fract(vL.y * mix(2.6, 0.0, max(pane, roof)));
  alb *= 1.0 - 0.22 * step(0.80, course) * (1.0 - abs(N.y));      // courses of stone and board
#ifndef OFFW
  // what the courses are made of, read off the paint: brown is board (grain along it, each board its own tone, grey where the weather gets at it),
  // the rest is stone or render (upright joints, staggered course by course). A slate roof lies in rows.
  float along = dot(vL.xz, vec2(-N.z, N.x)), row = floor(vL.y * 2.6), nearP = 1.0 - smoothstep(25.0, 110.0, dist);
  float wood = wall * smoothstep(1.15, 1.45, vC.r / max(vC.b, 0.01));
  float grain = texture2D(uNoise, vec2(along * 0.11 + row * 0.37, vL.y * 5.0)).r;
  alb *= mix(1.0, (0.78 + 0.5 * grain) * (0.90 + 0.22 * fract(sin(row * 12.9898 + floor(along * 0.31 + row * 0.5) * 78.233) * 43758.5453)), wood * nearP);
  alb = mix(alb, vec3(dot(alb, vec3(0.33))) * 1.25, wood * 0.30 * smoothstep(0.35, 0.75, n.a));
  float stoneW = wall * (1.0 - wood) * (1.0 - smoothstep(0.30, 0.50, dot(vC, vec3(0.33))));          // dressed stone shows its joints; white render does not
  alb *= 1.0 - 0.16 * stoneW * nearP * step(0.93, fract(along * 1.15 + 0.5 * row)) * step(course, 0.80);
  float slate = roof * nearP, sy = vL.y * 3.4, srow = floor(sy);          // a row of slates every 30 cm of height up the pitch
  alb *= 1.0 - slate * (0.20 * step(0.84, fract(sy)) + 0.10 * step(0.90, fract(along * 1.9 + 0.5 * srow)) - 0.10 * (fract(sin(srow * 7.13) * 91.7) - 0.5));
  alb *= 1.0 - 0.20 * wall * (1.0 - smoothstep(0.0, 0.7, vL.y));          // splashed and dirty at the foot
#endif
#ifdef OFFW
  float snowy = 0.0;
#else
  float snowy = clamp(smoothstep(2900.0, 3400.0, vW.y) * 0.9 + uSnowAdd * 1.3 - 0.08, 0.0, 1.0);
#endif
  float sn = roof * snowy * smoothstep(0.25, 0.55, N.y + (n.a - 0.5) * 0.5 + snowy * 0.3);
  alb = mix(alb, vec3(0.82, 0.85, 0.91), sn);
  float shd = texture2D(uShadow, vUv).r * cloudShadow(vW);
  // the eaves: their shadow falls down a sunlit wall as far as the sun's height throws it, and the wall under them is dim in any light
  float occ = 1.0;
  if (vEave.y > 0.0 && wall > 0.0) {
    float under = vEave.x - vL.y, ndl = dot(N, uSun);
    float reach = vEave.y * max(uSun.y, 0.0) / max(ndl, 0.06);
    shd *= mix(1.0, smoothstep(reach - 0.05, reach + 0.07, under), wall * step(0.0, ndl) * step(-0.2, under));
    occ = mix(1.0, 0.55 + 0.45 * smoothstep(-0.1, 1.3, under), wall * step(-0.3, under));
  }
  vec3 amb = skyFill((skyBase(vec3(0.0, 1.0, 0.0)) * (0.55 + 0.45 * N.y) + skyBase(normalize(vec3(N.x, 0.12, N.z))) * 0.40) * occ);
  vec3 col = alb * ((uSunCol * max(dot(N, uSun), 0.0) * shd + amb) * mix(1.0, SNOW_STOP, sn * smoothstep(-0.05, 0.22, uSun.y)) + nightLight(vW, N, shd));
  col += uSunCol * pow(max(dot(reflect(V, N), uSun), 0.0), 180.0) * shd * pane * 1.6;          // the sun in a window
  // panes mirror the sky by day and are lit from inside at night
  float night = 1.0 - smoothstep(-0.06, 0.10, uSun.y);
  col = mix(col, skyBase(reflect(V, N)) * 0.55, pane * 0.7);
  col += pane * vec3(1.0, 0.62, 0.26) * (2.6 * night + 0.5 * uStorm * (1.0 - night));
  col = applyFog(col, cameraPosition, V, dist);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ───────────── the lights of the valley after dark ─────────────
export const TOWN_VS = COMMON + /* glsl */ `
attribute vec3 aK;          // brightness, a random number, 1: a white street lamp
uniform float uPx;
varying vec3 vC;
void main() {
  vec4 mv = viewMatrix * vec4(position, 1.0); float d = length(mv.xyz);
  float on = 1.0 - smoothstep(-0.10 - 0.06 * aK.y, 0.01 - 0.06 * aK.y, uSun.y);          // they come on one after another as it gets dark
  float od = uFog.x * exp(-uFog.y * cameraPosition.y) * d * 0.35, tw = 0.86 + 0.14 * sin(uTime * (2.0 + 5.0 * aK.y) + aK.y * 60.0);
  vC = mix(vec3(1.0, 0.62, 0.28), vec3(0.86, 0.93, 1.0), aK.z) * aK.x * on * tw * exp(-od) * (1.0 - uStorm) * 2.4;
  gl_PointSize = clamp(9000.0 / d, 1.3, 5.0) * (0.7 + 0.8 * aK.x) * uPx;
  gl_Position = on > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
}
`;
export const TOWN_FS = /* glsl */ `
varying vec3 vC;
void main() { vec2 q = gl_PointCoord - 0.5; float r = dot(q, q) * 4.0; gl_FragColor = vec4(vC * exp(-r * 3.0) * smoothstep(1.0, 0.5, r), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
// ───────────── the banner cloud off the summit ─────────────
export const BANNER_VS = COMMON + /* glsl */ `
attribute vec4 aS;
uniform vec3 uTop; uniform vec2 uDir; uniform float uAmt, uPhase, uScr;
varying vec4 vC; varying float vR;
void main() {
  float u = fract(aS.x + uPhase * (0.7 + 0.6 * aS.y)), L = 260.0 + 1250.0 * uAmt, x = u * L, w = 10.0 + x * 0.17;
  vec2 side = vec2(-uDir.y, uDir.x);
  float wob = sin(x * 0.012 - uTime * 0.35 + aS.z * 2.0) * w * 0.35;
  vec3 p = uTop + vec3(uDir.x * x + side.x * ((aS.z - 0.5) * w * 1.7 + wob), -26.0 + (aS.w - 0.30) * w * 1.1 + x * 0.035, uDir.y * x + side.y * ((aS.z - 0.5) * w * 1.7 + wob));
  vec4 mv = viewMatrix * vec4(p, 1.0); float d = length(mv.xyz), size = (26.0 + x * 0.20) * (0.7 + 0.6 * aS.y);
  float a = smoothstep(0.0, 0.05, u) * pow(1.0 - u, 1.4) * uAmt * 0.17 * smoothstep(40.0, 260.0, d) * (1.0 - uStorm);
  float fwd = pow(max(dot(normalize(p - cameraPosition), uSun), 0.0), 6.0);
  vec3 lit = uSunCol * (0.24 + 0.55 * fwd) + skyBase(vec3(0.0, 1.0, 0.0)) * 0.9 + alpenglow(p, vec3(normalize(uSun.xz + vec2(1e-5)).x, 0.0, normalize(uSun.xz + vec2(1e-5)).y)) * 0.8 + uMoonCol * 0.5;
  vC = vec4(applyFog(lit, cameraPosition, normalize(p - cameraPosition), d), a); vR = aS.y * 6.28;
  gl_PointSize = min(size * projectionMatrix[1][1] * uScr * 0.5 / d, 420.0);
  gl_Position = a > 0.002 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
}
`;
export const BANNER_FS = COMMON + /* glsl */ `
varying vec4 vC; varying float vR;
void main() { vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0, n = texture2D(uNoise, mat2(cos(vR), sin(vR), -sin(vR), cos(vR)) * q * 0.22 + vR).r;
  float a = vC.a * smoothstep(1.0, 0.15, r + (n - 0.5) * 0.9); if (a < 0.003) discard;
  gl_FragColor = vec4(vC.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
