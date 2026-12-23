// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// GLSL for the Matterhorn prototype. World axes: +x east, +y up, +z south (metres).
import { WORLD_GLSL } from './world.js';

export const COMMON = WORLD_GLSL + /* glsl */ `
const float SKY_FILL = 1.45;          // see skyFill()
const float SNOW_STOP = 0.60;          // how far the eye stops down on snow in daylight (the ground and the snow lying on boulders share it)
uniform vec3 uSun;      // unit vector towards the sun
uniform vec3 uSunCol;   // linear radiance of direct sunlight
// Open shade on a clear day is full of light: the whole sky's, and what the sunlit ground all round throws back into it. skyBase() overhead
// alone left shade close to black beside sunlit ground. By day only: the night keeps its own darkness.
// And it is paler than the zenith it is measured from: the horizon is nearly white and the ground's light is the sun's. (Left as the zenith's
// own blue, snow in shade came out the blue of the sky itself.)
#ifdef SEA
vec3 skyFill(vec3 amb) { return amb; }          // no sky down here
#else
vec3 skyFill(vec3 amb) { return mix(amb, mix(amb, vec3(dot(amb, vec3(0.2126, 0.7152, 0.0722))), 0.5) * SKY_FILL, smoothstep(-0.05, 0.20, uSun.y)); }
#endif
uniform float uTime;
uniform vec2 uFog;      // x: density at y=0, y: falloff per metre
uniform float uStorm;   // 0 clear .. 1 whiteout
uniform sampler2D uNoise;
uniform float uCloud;   // cloud cover 0..1
uniform vec2 uWind;
uniform float uCloudQ;  // 0: flat deck, 1: volumetric
uniform sampler2D uOrtho;       // swisstopo aerial photo of the whole map
uniform float uOrthoOn;
uniform mat3 uStarM;            // star catalogue (equatorial) frame -> world, turning with the hour
uniform vec4 uLamp;             // headlamp: xyz where it is, w strength (0 = off)
uniform vec3 uLampDir;
uniform vec4 uMoon;             // xyz towards the moon, w: how much moonlight there is, 0..1
uniform vec3 uMoonCol;          // linear radiance of the moonlight
uniform vec3 uLight;            // what throws the shadows: the sun by day, the moon at night
uniform vec4 uPing;             // the last sonar ping: xyz where it was sent from, w when (uTime)

uniform vec4 uFlare[2];          // burning flares: xyz where, w how bright (0 = none)
uniform vec4 uFlareSh[6];       // what stands in their light and throws a shadow: xyz centre, w radius (0 = none)

// The red light of a flare on a point p with normal N, less where something stands between the two.
vec3 flareLight(vec3 p, vec3 N) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 2; i++) {
    if (uFlare[i].w <= 0.0) continue;
    vec3 L = uFlare[i].xyz - p;
    float d2 = dot(L, L);
    if (d2 > 4900.0) continue;
    float d = sqrt(d2);
    L /= max(d, 1e-3);
    float nl = dot(N, N) > 0.0 ? 0.3 + 0.7 * max(dot(N, L), 0.0) : 0.6, sh = 1.0;
    for (int k = 0; k < 6; k++) {
      vec4 s = uFlareSh[k];
      if (s.w <= 0.0) continue;
      vec3 c = s.xyz - p;
      float t = clamp(dot(c, L), 0.0, d);
      sh *= 0.25 + 0.75 * smoothstep(s.w * 0.5, s.w * 1.3, length(c - L * t));
    }
    sum += vec3(1.0, 0.2, 0.09) * uFlare[i].w * nl * sh / (1.0 + 0.03 * d2) * (1.0 - smoothstep(45.0, 70.0, d));
  }
  return sum;
}

// Light of the headlamp on a point p with normal N. Thin things (grass) pass N = vec3(0) and are lit from any side.
vec3 headLamp(vec3 p, vec3 N) {
  if (uLamp.w <= 0.0) return vec3(0.0);
  vec3 L = uLamp.xyz - p;
  float d2 = dot(L, L), d = sqrt(d2);
  if (d > 75.0) return vec3(0.0);
  L /= max(d, 1e-3);
  float c = dot(-L, uLampDir);
  float cone = smoothstep(0.76, 0.965, c) + 0.09 * smoothstep(0.15, 0.8, c);        // the beam, and a little spill around it
  float nl = dot(N, N) > 0.0 ? max(dot(N, L), 0.0) : 0.6;
  return vec3(1.0, 0.94, 0.82) * uLamp.w * cone * nl / (1.0 + 0.035 * d2) * (1.0 - smoothstep(50.0, 75.0, d));
}
vec3 lampLight(vec3 p, vec3 N) { return headLamp(p, N) + flareLight(p, N); }

// Everything that lights the night: the headlamp, and the moon where the shadows (shd) let it through.
vec3 nightLight(vec3 p, vec3 N, float shd) {
  float nl = dot(N, N) > 0.0 ? max(dot(N, uMoon.xyz), 0.0) : 0.5;
  return lampLight(p, N) + uMoonCol * nl * shd;
}

// One cloud field for the sky and for the shadows the clouds throw on the ground.
#ifdef OFFW
const float CLB = 24000.0, CLT = 25500.0;       // thin water-ice clouds, far above the highest ground
#else
const float CLB = 5300.0, CLT = 6200.0;
#endif
#ifdef OFFW
// Wisps and streaks in drifting patches: the octaves are turned against each other and warped, so the tile never lines up,
// and a field of patches far larger than the map decides where there is any cloud at all.
float cloudField(vec2 xz, float hf) {
  vec2 q = xz / 46000.0 + uWind * uTime * 0.0005;
  float pf = texture2D(uNoise, q * 0.137 + vec2(0.21, 0.57)).r * 0.65 + texture2D(uNoise, mat2(0.8, 0.6, -0.6, 0.8) * q * 0.311 + 0.43).a * 0.35;
  vec2 w = vec2(texture2D(uNoise, q * 0.71 + 0.17).a, texture2D(uNoise, q * 0.71 + 0.63).r) - 0.5;
  vec2 s = mat2(0.55, 0.835, -0.835, 0.55) * (q + w * 0.55);
  s *= vec2(1.0, 3.1);                                                   // drawn out along the wind into streaks
  float d = texture2D(uNoise, s).r * 0.55 + texture2D(uNoise, mat2(0.28, -0.96, 0.96, 0.28) * s * 2.31 + 0.31 + hf * 0.04).a * 0.30 + texture2D(uNoise, s * 5.73 + w + 0.77 - hf * 0.07).r * 0.15;
  return d * smoothstep(0.30, 0.72, pf) * 1.25;
}
#else
float cloudField(vec2 xz, float hf) {
  vec2 q = xz / 15000.0 + uWind * uTime * 0.0016;
  return texture2D(uNoise, q).r * 0.55 + texture2D(uNoise, q * 2.7 + 0.31 + hf * 0.04).a * 0.30 + texture2D(uNoise, q * 7.1 + 0.77 - hf * 0.07).r * 0.15;
}
#endif
float cloudShadow(vec3 p) {
#ifdef AIRLESS
  return 1.0;
#endif
  if (uLight.y < 0.03) return 1.0;
  vec2 q = p.xz + uLight.xz * ((CLB + 300.0 - p.y) / max(uLight.y, 0.12));
  float cov = mix(0.64, 0.30, uCloud);
#ifdef OFFW
  return 1.0 - 0.12 * smoothstep(cov + 0.03, cov + 0.24, cloudField(q, 0.25)) * (1.0 - uStorm);
#else
  return 1.0 - 0.62 * smoothstep(cov + 0.03, cov + 0.24, cloudField(q, 0.25)) * (1.0 - uStorm);
#endif
}

// Huts are boxes to the sun: slab test from the shaded point towards it.
uniform vec4 uHutA[3], uHutB[3];
float hutShadow(vec3 ro) {
  float sh = 1.0;
  for (int i = 0; i < 3; i++) {
    vec2 d = ro.xz - uHutA[i].xy;
    if (uHutB[i].x <= 0.0 || abs(d.x) + abs(d.y) > 110.0) continue;
    vec2 cs = uHutA[i].zw;
    vec3 o = vec3(d.x * cs.x + d.y * cs.y, ro.y - uHutB[i].z, -d.x * cs.y + d.y * cs.x);
    vec3 r = vec3(uLight.x * cs.x + uLight.z * cs.y, uLight.y, -uLight.x * cs.y + uLight.z * cs.x);
    r += vec3(1e-4) * (step(0.0, r) * 2.0 - 1.0);
    vec3 b = vec3(uHutB[i].x, uHutB[i].w, uHutB[i].y);
    vec3 t0 = (vec3(-b.x, -9.0, -b.z) - o) / r, t1 = (b - o) / r;
    vec3 tn = min(t0, t1), tf = max(t0, t1);
    float a = max(max(max(tn.x, tn.y), tn.z), 0.0), e = min(min(tf.x, tf.y), tf.z);
    sh = min(sh, 1.0 - smoothstep(0.0, 0.5 + a * 0.06, e - a));
  }
  return sh;
}

vec3 skyBase(vec3 rd) {
#ifdef SEA
  // Eleven kilometres down no daylight is left at all: the water round about gives back next to nothing
  return vec3(0.00035, 0.0008, 0.0012);
#elif defined(AIRLESS)
  // The Moon has no sky: this is only the light that reaches a surface from round about it, which is sunlit ground (and a little earthshine at night).
  // The sky itself is drawn black.
  float day = smoothstep(-0.02, 0.10, uSun.y) * (0.35 + 0.65 * smoothstep(0.0, 0.5, uSun.y));
  float side = 1.0 - smoothstep(0.0, 0.7, rd.y);
  return vec3(0.034, 0.033, 0.031) * day * (0.12 + 0.88 * side) + vec3(0.0012, 0.0015, 0.0022);
#elif defined(OFFW)
  // Mars: fine dust makes the day sky butterscotch; it scatters blue light forwards, so round a low sun the sky turns blue
  float day = smoothstep(-0.10, 0.20, uSun.y);
  float low = 1.0 - smoothstep(0.0, 0.35, uSun.y);
  float mu = clamp(rd.y, 0.0, 1.0);
  float cs = max(dot(rd, uSun), 0.0);
  vec3 zen = mix(vec3(0.005, 0.005, 0.008), vec3(0.20, 0.125, 0.074), day);
  vec3 hor = mix(vec3(0.010, 0.009, 0.012), vec3(0.58, 0.40, 0.25), day);
  vec3 col = mix(hor, zen, pow(mu, 0.55));
  col *= 1.0 - 0.6 * low * day * (1.0 - cs * cs * cs * cs);                              // at dusk the sky away from the sun goes dark brown
  float aur = pow(cs, 14.0) * 0.6 + pow(cs, 70.0) * 0.8;
  float dusk = smoothstep(-0.16, 0.0, uSun.y) * (0.12 + 0.88 * low);
  col = mix(col, vec3(0.16, 0.32, 0.62) * (0.35 + 0.9 * day), clamp(aur * dusk, 0.0, 0.92));
  col += uSunCol * (0.010 * pow(cs, 5.0) + 0.04 * pow(cs, 48.0));
  vec3 dust = vec3(0.44, 0.28, 0.16) * (0.06 + 0.94 * day);
  return mix(col, dust, uStorm * 0.93);
#else
  float day = smoothstep(-0.12, 0.18, uSun.y);
  float low = 1.0 - smoothstep(0.0, 0.42, uSun.y);
  float mu = clamp(rd.y, 0.0, 1.0);
  float cs = max(dot(rd, uSun), 0.0);
  vec3 zen = mix(vec3(0.010, 0.016, 0.040), vec3(0.050, 0.165, 0.50), day);
  vec3 hor = mix(vec3(0.022, 0.030, 0.060), vec3(0.40, 0.58, 0.84), day);
  zen += vec3(0.010, 0.016, 0.034) * uMoon.w * (1.0 - day);          // a moonlit night is a blue one
  hor += vec3(0.016, 0.022, 0.040) * uMoon.w * (1.0 - day);
  vec3 warm = mix(vec3(1.0, 0.34, 0.11), vec3(1.0, 0.64, 0.34), smoothstep(-0.05, 0.25, uSun.y));
  float glow = low * smoothstep(-0.16, 0.02, uSun.y) * (0.16 + 0.84 * pow(cs, 3.0));
  hor = mix(hor, warm * 0.95, glow * 0.78);
  vec3 col = mix(hor, zen, pow(mu, 0.42));
  col += uSunCol * (0.012 * pow(cs, 6.0) + 0.05 * pow(cs, 48.0));
  float tw = smoothstep(-0.17, -0.05, uSun.y) * (1.0 - smoothstep(0.03, 0.15, uSun.y));
  if (tw > 0.0) {
    float opp = smoothstep(-0.25, 0.75, -dot(normalize(rd.xz + vec2(1e-5)), normalize(uSun.xz + vec2(1e-5)))), top = 0.035 + clamp(-uSun.y, 0.0, 0.2) * 1.1;
    float above = smoothstep(top - 0.030, top + 0.045, rd.y), belt = above * exp(-max(rd.y - top - 0.05, 0.0) / 0.10);
    col = mix(col, col * vec3(0.62, 0.72, 0.92), (1.0 - above) * opp * tw * 0.85);
    col += vec3(0.30, 0.115, 0.150) * belt * opp * tw * (0.45 + 0.55 * day);
  }
  vec3 grey = vec3(0.50, 0.54, 0.60) * (0.10 + 0.90 * day);
  return mix(col, grey, uStorm * 0.93);
#endif
}

#ifdef SEA
// Open water: black, but your own lamp's beam lights the particles in it, brightest straight along the beam
vec3 waterCol(vec3 rd) {
  float c = max(dot(rd, uLampDir), 0.0);
  return skyBase(rd) + vec3(0.26, 0.62, 0.74) * uLamp.w * (0.0010 * pow(c, 12.0) + 0.00018 * c * c);
}
// Sonar: a ping runs out at the speed of sound in sea water (1.5 km a second) and paints what it reaches with depth contours,
// every 20 m and brighter every 100 m, which fade over a few seconds.
vec3 sonar(vec3 p, float d) {
  float age = uTime - uPing.w;
  if (age < 0.0 || age > 9.0) return vec3(0.0);
  float r = length(p - uPing.xyz), tr = age * 1500.0;
  float reached = smoothstep(tr + 40.0, tr - 10.0, r), since = max(age - r / 1500.0, 0.0);
  float fade = exp(-since * 0.5) * (1.0 - smoothstep(2600.0, 4000.0, r)) * smoothstep(3.0, 12.0, d);
  float w = 0.5 + d * 0.0011;                  // line half-width in metres of height, wider far off (this runs in vertex shaders too: no fwidth)
  float line = 1.0 - smoothstep(0.0, w, abs(mod(p.y + 10.0, 20.0) - 10.0));
  float big = 1.0 - smoothstep(0.0, w * 1.5, abs(mod(p.y + 50.0, 100.0) - 50.0));
  float front = exp(-abs(r - tr) / 30.0);
  return vec3(0.08, 0.80, 0.74) * reached * fade * (0.025 + 0.22 * line + 0.45 * big + 0.8 * front);
}
#endif
vec3 applyFog(vec3 col, vec3 ro, vec3 rd, float d) {
#ifdef SEA
  col *= exp(-d * vec3(0.11, 0.030, 0.042));                 // the water takes the reds out first
  col = mix(col, waterCol(rd), 1.0 - exp(-d * 0.05));
  return col + sonar(ro + rd * d, d);
#endif
  float k = rd.y * uFog.y;
  float integ = abs(k) < 1e-6 ? d : (1.0 - exp(-d * k)) / k;
  float od = uFog.x * exp(-uFog.y * ro.y) * integ;
  float f = 1.0 - exp(-od);
  vec3 fd = normalize(vec3(rd.x, max(rd.y, 0.0) * 0.35 + 0.03, rd.z));
  col = mix(col, skyBase(fd), f);
#ifndef OFFW
  // haze lying in the valleys: thickest when the sun is low, and lit up when you look towards it
  float lowS = (1.0 - smoothstep(0.10, 0.55, uSun.y)) * smoothstep(-0.16, 0.02, uSun.y), hk = rd.y / 320.0;
  float hz = (0.00007 + 0.00034 * lowS) * exp(-(ro.y - 1750.0) / 320.0) * (abs(hk) < 1e-6 ? d : (1.0 - exp(-d * hk)) / hk);
  vec3 hc = skyBase(normalize(vec3(rd.x, 0.06, rd.z))) * 0.92 + uSunCol * 0.16 * pow(max(dot(rd, uSun), 0.0), 5.0);
  col = mix(col, hc, (1.0 - exp(-hz)) * 0.88 * (1.0 - uStorm));
#endif
  return col;
}
// Alpenglow: with the sun just under the horizon the highest ground still catches its last red light, and the edge of the Earth's shadow climbs the mountain.
vec3 alpenglow(vec3 p, vec3 N) {
#ifdef OFFW
  return vec3(0.0);
#else
  float a = smoothstep(-0.115, -0.045, uSun.y) * (1.0 - smoothstep(0.015, 0.11, uSun.y)); if (a <= 0.0) return vec3(0.0);
  float edge = mix(4650.0, 2100.0, smoothstep(-0.10, 0.005, uSun.y));
  vec2 s = normalize(uSun.xz + vec2(1e-5));
  float face = 0.30 + 0.70 * clamp(dot(N.xz, s) * 1.5 + 0.15, 0.0, 1.0);
  return mix(vec3(1.0, 0.30, 0.24), vec3(1.0, 0.46, 0.26), smoothstep(-0.07, 0.03, uSun.y)) * 0.95 * a * face * smoothstep(edge - 350.0, edge + 450.0, p.y) * (1.0 - uStorm);
#endif
}
`;

// ground height at any point, in grid cells: the 4 m grid plus the 2 m detail layer where it is loaded
// ── bedded, jointed rock: real ledges and blocks added to the survey surface wherever the mountain is steep.
// main.js carries the same function (relief) so the ground you stand on is the ground you see. Every term is continuous,
// so the two agree to a millimetre even where float rounding puts a point in a different bed or block.
export const RELIEF = WORLD_GLSL + /* glsl */ `
float rh21(vec2 p) { uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673u, 3812015801u); uint n = (q.x ^ q.y) * 1597334673u; return float(n >> 8) * (1.0 / 16777215.0); }
float rvn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(rh21(i), rh21(i + vec2(1.0, 0.0)), f.x), mix(rh21(i + vec2(0.0, 1.0)), rh21(i + vec2(1.0, 1.0)), f.x), f.y);
}
// value noise with plateaus: blocks on a grid, and short ramps (the joints) between them
float rpl(vec2 p, float w) {
  vec2 i = floor(p), f = smoothstep(0.5 - w, 0.5 + w, fract(p));
  return mix(mix(rh21(i), rh21(i + vec2(1.0, 0.0)), f.x), mix(rh21(i + vec2(0.0, 1.0)), rh21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float gRelFr = 0.0, gRelE = 0.0, gRelH = 0.0;          // also set by relief(): where in its bed the point lies (the riser runs from 0.5 - e to 0.5 + e), and how high the bed's step rises (m, at full relief: riserAt() in main.js)
float gRelJoint = 0.0, gRelGroove = 0.0;          // near a joint between two big blocks (a crack line, a metre or so wide), and in the groove itself
float gRelOcc = 0.0, gRelLip = 0.0, gRelFine = 0.0;          // set by relief(): the shaded corner at the foot of a step, its worn top edge, and the fine part of the shape
// Where the rock is a smooth slab: beds fused, few ledges, few holds. Patches some tens of metres across.
float slabAt(vec2 xz) { return smoothstep(0.53, 0.65, rvn(xz / 31.0 + 113.0) * 0.65 + rvn(xz / 11.0 + 57.0) * 0.35); }
// Metres to add to the survey height at xz, where the smooth ground stands at height h and rises at ts (tan of its slope).
// slab: slabAt(xz). fine: the small steps and blocks only shading can show.
float relief(vec2 xz, float h, float ts, float slab, float fine) {
  vec2 w = vec2(rvn(xz / 9.0 + 5.3), rvn(xz / 9.0 + 71.9)) - 0.5;
  vec2 q = vec2(xz.x * 0.8 - xz.y * 0.6, xz.x * 0.6 + xz.y * 0.8) + w * 4.2;           // two sets of joints at angles to the map grid and to each other, both wandering:
  vec2 q2 = vec2(xz.x * 0.94 + xz.y * 0.34, xz.y * 0.94 - xz.x * 0.34) - w.yx * 2.8;   // big blocks split into smaller ones, none of them square
  vec2 pb = q / vec2(5.2, 7.6) + 3.7;
  float blk = rpl(pb, 0.035) * 0.6 + rpl(q2 / vec2(2.1, 3.1) + 9.4, 0.08) * 0.4;      // each block sits a little proud or shy of its neighbours
  vec2 jd = abs(fract(pb) - 0.5) * vec2(5.2, 7.6);                                     // metres to the nearest joint between big blocks:
  // not every joint is open: a crack runs along its joint for a few blocks, then closes. These are the lines a climber follows
  vec2 jw = vec2(smoothstep(0.50, 0.62, rvn(vec2(rh21(vec2(floor(pb.x), 3.0)) * 40.0, pb.y * 0.37))),
                 smoothstep(0.50, 0.62, rvn(vec2(pb.x * 0.37, rh21(vec2(floor(pb.y), 11.0)) * 40.0)))) * (1.0 - 0.75 * slab);
  vec2 jj = (1.0 - smoothstep(vec2(0.3), vec2(0.7), jd)) * jw, jg = (1.0 - smoothstep(vec2(0.0), vec2(0.40), jd)) * jw;
  gRelJoint = max(jj.x, jj.y); gRelGroove = max(jg.x, jg.y);
  float hw = h + (rvn(vec2(h / 5.3, 3.3)) - 0.5) * 2.0 + (rvn(vec2(h / 19.0, 8.7)) - 0.5) * 3.0;      // beds of uneven thickness
  float u = (hw + xz.x * 0.30 - xz.y * 0.19 + (rvn(xz / 13.0 + 17.0) - 0.5) * 3.4 + (rvn(xz / 3.9 + 29.0) - 0.5) * 0.8) / 1.7 + blk * 1.37;      // rolling beds dipping about 20° (so ledges cut across a face instead of following its contours), offset from block to block
  float k = floor(u), f = u - k;
  float s = (0.65 + 0.45 * rh21(vec2(k, 7.0))) * (0.06 + 0.94 * smoothstep(0.27, 0.53, rvn(vec2(q.x / 4.5 + k * 3.1, k * 1.7))));      // how square this bed's step is: ledges come and go along their length, and die out altogether in places
  s *= 1.0 - 0.7 * slab;
  float e = min(max(0.09 + 0.08 * rh21(vec2(k, 23.0)), 0.06 * ts), 0.45);      // and how steep its riser (never thinner than a hand's breadth)
  gRelFr = f; gRelE = e; gRelH = 1.7 * (s * (1.0 - 2.0 * e) + 2.0 * e);
  float st = smoothstep(0.5 - e, 0.5 + e, f);
  float d = (st - f) * s * 1.7 + (blk - 0.5) * 0.4 - gRelGroove * 0.20;
  gRelOcc = s * smoothstep(0.5 - e - 0.20, 0.5 - e, f) * (1.0 - smoothstep(0.5 - e, 0.5 + e * 0.4, f));
  gRelLip = s * smoothstep(0.5 + e * 0.5, 0.5 + e, f) * (1.0 - smoothstep(0.5 + e, 0.5 + e + 0.07, f));
  gRelFine = 0.0;
  if (fine > 0.0) {            // too small for the mesh: returned apart, for the shading only
    float u2 = u * 3.3 + 0.41, k2 = floor(u2), f2 = u2 - k2;
    float s2 = 0.15 + 0.6 * rh21(vec2(k2, 41.0)), e2 = 0.10 + 0.08 * rh21(vec2(k2, 57.0));
    gRelFine = ((smoothstep(0.5 - e2, 0.5 + e2, f2) - f2) * s2 * 0.5 + (rpl(q2 / vec2(0.62, 0.95) + 9.1, 0.10) - 0.5) * 0.11) * fine;
  }
  return d;
}
// relief() at three points at once, for the slope of the rock: x: a step re along x, y: a step along z, z: the point itself (the same number
// relief() gives, and the globals are set from it). gb: how fast the smooth ground rises along x and z. The random numbers are the costly part, and
// over so short a step they are the same ones, so they are drawn once: a step that leaves its cell stays on that cell's edge, where the noise is level.
vec3 rmix3(vec2 i, vec3 fx, vec3 fy) { return mix(mix(vec3(rh21(i)), vec3(rh21(i + vec2(1.0, 0.0))), fx), mix(vec3(rh21(i + vec2(0.0, 1.0))), vec3(rh21(i + vec2(1.0, 1.0))), fx), fy); }
vec3 rvn3(vec3 x, vec3 y) {
  vec2 i = floor(vec2(x.z, y.z)); vec3 fx = clamp(x - i.x, 0.0, 1.0), fy = clamp(y - i.y, 0.0, 1.0);
  return rmix3(i, fx * fx * (3.0 - 2.0 * fx), fy * fy * (3.0 - 2.0 * fy));
}
vec3 rpl3(vec3 x, vec3 y, float w) { vec2 i = floor(vec2(x.z, y.z)); return rmix3(i, smoothstep(0.5 - w, 0.5 + w, x - i.x), smoothstep(0.5 - w, 0.5 + w, y - i.y)); }
vec3 rvn3(vec3 x, float y) {          // along a line
  float i = floor(x.z), j = floor(y), fy = y - j; vec3 fx = clamp(x - i, 0.0, 1.0); fx = fx * fx * (3.0 - 2.0 * fx); fy = fy * fy * (3.0 - 2.0 * fy);
  return mix(vec3(mix(rh21(vec2(i, j)), rh21(vec2(i, j + 1.0)), fy)), vec3(mix(rh21(vec2(i + 1.0, j)), rh21(vec2(i + 1.0, j + 1.0)), fy)), fx);
}
vec3 relief3(vec2 xz, float h, vec2 gb, float re, float ts, float slab, float fine, out vec3 fine3) {
  vec3 X = xz.x + vec3(re, 0.0, 0.0), Z = xz.y + vec3(0.0, re, 0.0), Y = h + vec3(re * gb, 0.0);
  vec3 wx = rvn3(X / 9.0 + 5.3, Z / 9.0 + 5.3) - 0.5, wy = rvn3(X / 9.0 + 71.9, Z / 9.0 + 71.9) - 0.5;
  vec3 qx = X * 0.8 - Z * 0.6 + wx * 4.2, qy = X * 0.6 + Z * 0.8 + wy * 4.2, q2x = X * 0.94 + Z * 0.34 - wy * 2.8, q2y = Z * 0.94 - X * 0.34 - wx * 2.8;
  vec3 px = qx / 5.2 + 3.7, py = qy / 7.6 + 3.7;
  vec3 blk = rpl3(px, py, 0.035) * 0.6 + rpl3(q2x / 2.1 + 9.4, q2y / 3.1 + 9.4, 0.08) * 0.4;
  vec3 jx = abs(fract(px) - 0.5) * 5.2, jy = abs(fract(py) - 0.5) * 7.6;
  vec2 jw = vec2(smoothstep(0.50, 0.62, rvn(vec2(rh21(vec2(floor(px.z), 3.0)) * 40.0, py.z * 0.37))),
                 smoothstep(0.50, 0.62, rvn(vec2(px.z * 0.37, rh21(vec2(floor(py.z), 11.0)) * 40.0)))) * (1.0 - 0.75 * slab);
  vec3 groove = max((1.0 - smoothstep(0.0, 0.40, jx)) * jw.x, (1.0 - smoothstep(0.0, 0.40, jy)) * jw.y);
  gRelJoint = max((1.0 - smoothstep(0.3, 0.7, jx.z)) * jw.x, (1.0 - smoothstep(0.3, 0.7, jy.z)) * jw.y); gRelGroove = groove.z;
  vec3 hw = Y + (rvn3(Y / 5.3, 3.3) - 0.5) * 2.0 + (rvn3(Y / 19.0, 8.7) - 0.5) * 3.0;
  vec3 u = (hw + X * 0.30 - Z * 0.19 + (rvn3(X / 13.0 + 17.0, Z / 13.0 + 17.0) - 0.5) * 3.4 + (rvn3(X / 3.9 + 29.0, Z / 3.9 + 29.0) - 0.5) * 0.8) / 1.7 + blk * 1.37;
  vec3 f3 = fract(u); float k = floor(u.z), f = u.z - k;
  float s = (0.65 + 0.45 * rh21(vec2(k, 7.0))) * (0.06 + 0.94 * smoothstep(0.27, 0.53, rvn(vec2(qx.z / 4.5 + k * 3.1, k * 1.7))));
  s *= 1.0 - 0.7 * slab;
  float e = min(max(0.09 + 0.08 * rh21(vec2(k, 23.0)), 0.06 * ts), 0.45);
  gRelFr = f; gRelE = e; gRelH = 1.7 * (s * (1.0 - 2.0 * e) + 2.0 * e);
  gRelOcc = s * smoothstep(0.5 - e - 0.20, 0.5 - e, f) * (1.0 - smoothstep(0.5 - e, 0.5 + e * 0.4, f));
  gRelLip = s * smoothstep(0.5 + e * 0.5, 0.5 + e, f) * (1.0 - smoothstep(0.5 + e, 0.5 + e + 0.07, f));
  fine3 = vec3(0.0);
  if (fine > 0.0) {
    vec3 u2 = u * 3.3 + 0.41, f2 = fract(u2); float k2 = floor(u2.z);
    float s2 = 0.15 + 0.6 * rh21(vec2(k2, 41.0)), e2 = 0.10 + 0.08 * rh21(vec2(k2, 57.0));
    fine3 = ((smoothstep(0.5 - e2, 0.5 + e2, f2) - f2) * s2 * 0.5 + (rpl3(q2x / 0.62 + 9.1, q2y / 0.95 + 9.1, 0.10) - 0.5) * 0.11) * fine;
  }
  gRelFine = fine3.z;
  return (smoothstep(0.5 - e, 0.5 + e, f3) - f3) * s * 1.7 + (blk - 0.5) * 0.4 - groove * 0.20;
}
`;
export const GROUND = RELIEF + /* glsl */ `
uniform sampler2D uHeight;
uniform sampler2D uRes;
uniform sampler2D uRelief;      // how much rock relief each cell carries (steep, bare ground only)
uniform vec3 uRelC;             // the fine rock mesh round the climber: centre x, z; 1 when it is drawn
uniform vec3 uRelF;             // its relief fades out between these two distances from the centre; z: world metres -> map uv
uniform float uResOn;
float resAt(ivec2 q) { float t = (texelFetch(uRes, q, 0).r * 255.0 - 128.0) / 127.0; return sign(t) * pow(abs(t), 1.2) * 14.0; }
float baseH(vec2 g) {
  g = clamp(g, 0.0, 2047.999);
  ivec2 i = ivec2(g); vec2 f = fract(g);
  float h = mix(mix(texelFetch(uHeight, i, 0).r, texelFetch(uHeight, i + ivec2(1, 0), 0).r, f.x),
                mix(texelFetch(uHeight, i + ivec2(0, 1), 0).r, texelFetch(uHeight, i + ivec2(1, 1), 0).r, f.x), f.y);
  if (uResOn > 0.5) {
    vec2 g2 = g * 2.0; ivec2 j = ivec2(g2); vec2 f2 = fract(g2);
    h += mix(mix(resAt(j), resAt(j + ivec2(1, 0)), f2.x), mix(resAt(j + ivec2(0, 1)), resAt(j + ivec2(1, 1)), f2.x), f2.y);
  }
  return h;
}
// the relief as it is built into the ground: full round the climber, gone where the mesh gets too coarse to carry it
float reliefAt(vec2 xz, float h) {
  vec2 d = abs(xz - uRelC.xy);
  float a = uRelC.z * (1.0 - smoothstep(uRelF.x, uRelF.y, max(d.x, d.y)));
  if (a <= 0.0) return 0.0;
  a *= texture2D(uRelief, xz * uRelF.z + 0.5 / 2049.0).r;
  if (a <= 0.0) return 0.0;
  vec2 g = xz * (uRelF.z * 2049.0), o = vec2(uRelF.z * 2049.0, 0.0);          // in cells; o: one metre
  float ts = length(vec2(baseH(g + o.xy) - baseH(g - o.xy), baseH(g + o.yx) - baseH(g - o.yx))) * 0.5;
  return a * relief(xz, h, ts, slabAt(xz), 0.0);
}
float groundH(vec2 g) { float h = baseH(g); return h + reliefAt(g / (uRelF.z * 2049.0), h); }
`;
// Where things grow. Hash noise in world metres, so nothing repeats; stony ground, flower drifts and
// the species in each drift all come from here, for the ground colour, the grass and the flowers alike.
export const PATCH = WORLD_GLSL + /* glsl */ `
float h21(vec2 p) { uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673u, 3812015801u); uint n = (q.x ^ q.y) * 1597334673u; return float(n >> 8) * (1.0 / 16777215.0); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2(vec2 p) { return vn(p) * 0.58 + vn(p * 2.13 + 7.1) * 0.29 + vn(p * 4.7 + 3.3) * 0.13; }
float stonyAt(vec2 xz) { return smoothstep(0.655, 0.73, fbm2(xz / 13.0) * 0.8 + vn(xz / 2.7 + 9.0) * 0.2) * smoothstep(0.40, 0.65, vn(xz / 170.0 + 3.1)); }
float bloomAt(vec2 xz) { return smoothstep(0.50, 0.66, fbm2(xz / 17.0 + 11.3)) * smoothstep(0.30, 0.55, vn(xz / 140.0 + 31.7)); }
int speciesAt(vec2 xz) { return int(clamp(vn(xz / 38.0 + 77.7) * 1.7 - 0.35, 0.0, 0.999) * 5.0); }
// Snow lies in patches, not as a tint. c: how much of the ground it covers here (0..1). The edge of a patch is where this
// crosses 0.5. The ground, the grass and the flowers all ask it, so a blade never stands green in the middle of a drift.
float snowField(float c, vec2 xz) {
  float pn = fbm2(xz / 11.0 + 41.0) * 0.70 + vn(xz / 2.3 + 5.0) * 0.22 + vn(xz / 0.5 + 2.0) * 0.08;
  return c + (pn - 0.5) * 6.4 * c * (1.0 - c);
}
// buttercup, gentian, alpine clover, ox-eye daisy, bellflower
const vec3 PETAL[5] = vec3[5](vec3(0.90, 0.60, 0.03), vec3(0.045, 0.085, 0.62), vec3(0.74, 0.10, 0.30), vec3(0.86, 0.86, 0.80), vec3(0.32, 0.15, 0.64));
`;

export const TERRAIN_VS = GROUND + /* glsl */ `
attribute vec2 aOff;
uniform float uCell;
varying vec3 vW;
varying float vH;
void main() {
  vec2 g = clamp(aOff + position.xz, 0.0, 2048.0);
  vH = baseH(g);
  vW = vec3(g.x * uCell, vH - position.y, g.y * uCell);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}
`;
// The fine mesh that follows the climber: 16 cm posts, so ledges, steps and blocks are real geometry at arm's length.
export const ROCK_VS = GROUND + /* glsl */ `
uniform float uCell, uRockStep;
uniform vec2 uTerr;          // x: half the square, m; y: the step of the ground mesh it sits in, in grid cells
varying vec3 vW;
varying float vH;
// The height the chunked ground mesh has at g: flat triangles between its posts, cut the same way as its index buffer.
float meshH(vec2 g, float s) {
  vec2 q = floor(g / s), f = g / s - q, a = q * s;
  float ha = baseH(a), hb = baseH(a + vec2(s, 0.0)), hc = baseH(a + vec2(0.0, s)), hd = baseH(a + vec2(s));
  return f.x + f.y < 1.0 ? ha + (hb - ha) * f.x + (hc - ha) * f.y : hd + (hc - hd) * (1.0 - f.x) + (hb - hd) * (1.0 - f.y);
}
void main() {
  vec2 xz = clamp(uRelC.xy + position.xz, 0.0, 2048.0 * uCell), dc = abs(position.xz);
  float ic = 1.0 / uCell, r = 0.0;
  vH = baseH(xz * ic);
  // Round its rim it settles onto the ground mesh's own triangles, so the two meet without a crack to see the sky through.
  float rim = smoothstep(uTerr.x - 1.6, uTerr.x - 0.4, max(dc.x, dc.y));
  if (rim > 0.0) vH = mix(vH, meshH(xz * ic, uTerr.y), rim);
  float a = uRelC.z * (1.0 - smoothstep(uRelF.x, uRelF.y, max(dc.x, dc.y)));
  if (a > 0.0) a *= texture2D(uRelief, xz * uRelF.z + 0.5 / 2049.0).r;
  if (a > 0.0) {
    vec2 gd = vec2(baseH((xz + vec2(1.0, 0.0)) * ic) - baseH((xz - vec2(1.0, 0.0)) * ic), baseH((xz + vec2(0.0, 1.0)) * ic) - baseH((xz - vec2(0.0, 1.0)) * ic)) * 0.5;
    float ts = length(gd), sb = slabAt(xz);
    r = relief(xz, vH, ts, sb, 0.0);
    // A grid of posts cannot follow a step edge that runs across it: the riser comes out as teeth. So the posts nearest the foot
    // and the lip of each riser slide up or down the slope onto that line, and the edges are built clean.
    if (position.y == 0.0 && ts > 0.3) {
      vec2 up = gd / ts;
      float ft = gRelFr < 0.5 ? 0.5 - gRelE : 0.5 + gRelE, ds = (ft - gRelFr) * 1.7 / ts;
      if (abs(ds) < 0.9 * uRockStep) {          // close enough that a triangle of this post could straddle the line
        for (int i = 0; i < 4; i++) {
          xz += up * ds; vH = baseH(xz * ic); r = relief(xz, vH, ts, sb, 0.0);
          ds = clamp((ft - gRelFr) * 1.7 / ts, -0.4 * uRockStep, 0.4 * uRockStep);
        }
      }
    }
    r *= a;
  }
  vW = vec3(xz.x, vH + r - position.y, xz.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
}
`;

export const SHADOW_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Soft terrain self-shadowing: march the heightfield towards the sun for every texel.
export const SHADOW_FS = /* glsl */ `
uniform sampler2D uHeight;
uniform vec3 uSun;
uniform float uCell, uHmax;
varying vec2 vUv;
float H(vec2 g) {
  g = clamp(g, 0.0, 2047.999);
  ivec2 i = ivec2(g);
  vec2 f = fract(g);
  float a = texelFetch(uHeight, i, 0).r, b = texelFetch(uHeight, i + ivec2(1, 0), 0).r;
  float c = texelFetch(uHeight, i + ivec2(0, 1), 0).r, d = texelFetch(uHeight, i + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
void main() {
  vec2 g = vUv * 2049.0 - 0.5;
  float hl = max(length(uSun.xz), 1e-4);
  vec2 dir = uSun.xz / hl / uCell;
  float tanE = uSun.y / hl;
  float h0 = H(g) + 0.6;
  float sh = 1.0, t = 5.0;
  if (uSun.y <= 0.0) { sh = 0.0; }
  else for (int i = 0; i < 280; i++) {
    vec2 q = g + dir * t;
    float hr = h0 + tanE * t;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 2048.0 || q.y > 2048.0 || hr > uHmax) break;
    sh = min(sh, 0.5 + 0.5 * (hr - H(q)) / (t * 0.03 + 1.0));
    if (sh <= 0.0) break;
    t += max(4.0, t * 0.016);
  }
  gl_FragColor = vec4(vec3(clamp(sh, 0.0, 1.0)), 1.0);
}
`;

export const SKY_VS = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 mv = viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_Position.z = gl_Position.w;          // on the far plane itself: behind the plains a hundred kilometres off as well (depth test passes on equal)
}
`;

export const SKY_FS = COMMON + /* glsl */ `
varying vec3 vDir;
uniform float uAurora;
uniform sampler2D uMilky; uniform float uMilkyK;          // 1: the real map, 0: the painted one
float gPx;          // the size of a pixel on the sky, in radians: planets choose their own mip level by it (left to the hardware, the level is undefined where the disc ends)
#define MILKY 0.21
// Density inside the cloud slab: flat bases, tops that thin out, so thick parts of the field tower.
float cloudD(vec3 p) {
  float hf = (p.y - CLB) / (CLT - CLB);
  float cov = mix(0.64, 0.30, uCloud);
  float d = cloudField(p.xz, hf) - 0.26 * hf * hf - 0.22 * (1.0 - smoothstep(0.0, 0.22, hf));
  return smoothstep(cov, cov + 0.17, d);
}
const float MOONR = 0.0210;        // the moon's radius in the sky, radians: four to five times life size so the phase reads
float seaM(vec2 q, vec2 c, float r) { vec2 d = (q - c) / r; return 1.0 - smoothstep(0.35, 1.0, dot(d, d)); }
#ifdef OFFW
uniform vec4 uPhobos, uDeimos;          // xyz towards each moon, w its radius in the sky (radians)
// A dark, lumpy moon lit by the sun from where the sun really is, so it shows its phase.
vec3 marsMoon(vec3 col, vec3 rd, vec4 m, float lumpy, float nightM) {
  if (m.y < -0.01) return col;
  float ecl = m.w < 0.0 ? 0.05 : 1.0; m.w = abs(m.w);
  vec3 c = cross(rd, m.xyz);
  float ang = length(c);
  if (dot(rd, m.xyz) < 0.0 || ang > m.w * 3.0) return col;
  vec3 pole = vec3(0.0, 1.0, 0.0);
  vec3 my = normalize(pole - m.xyz * dot(pole, m.xyz)), mx = cross(m.xyz, my);
  vec2 q = vec2(dot(rd, mx), dot(rd, my)) / m.w;
  q = mat2(0.86, 0.5, -0.5, 0.86) * q * vec2(1.0, 1.0 + 0.25 * lumpy);           // potato-shaped
  float a = atan(q.y, q.x), edge = 1.0 + lumpy * (0.07 * sin(a * 3.0 + 1.3) + 0.05 * sin(a * 5.0 + 0.4));
  float r = length(q) / edge;
  if (r >= 1.0) return col;
  float z = sqrt(1.0 - r * r);
  vec3 n = q.x * mx + q.y * my - z * m.xyz;
  float ndl = dot(n, uSun);
  float lit = smoothstep(-0.05, 0.15, ndl) * (0.55 + 0.45 * clamp(ndl, 0.0, 1.0));
  float nz = texture2D(uNoise, q * 0.31 + m.w * 40.0).r;
  float nz2 = texture2D(uNoise, q * 0.93 + 0.61).a;
  float alb = (0.70 + 0.45 * nz) * (0.80 + 0.35 * nz2) - 0.30 * lumpy * seaM(q, vec2(-0.45, 0.10), 0.38);          // Stickney crater on Phobos
  vec3 mcol = vec3(0.50, 0.44, 0.38) * alb * lit * ecl * mix(0.20, 0.85, nightM) * (0.35 + 0.65 * smoothstep(-0.02, 0.2, rd.y));
  return mix(col, col * (1.0 - nightM * 0.95) + mcol, (1.0 - smoothstep(0.85, 1.0, r)) * (1.0 - uStorm));
}
// Jupiter from Io: 20° across, flattened, banded, turning once in ten hours, lit from where the sun really is.
// a.xyz is its pole in the sky (Io's axis, so on Boösaule the bands stand nearly upright), a.w how far it has turned.
#ifdef IO
uniform sampler2D uJupMap;          // Jupiter's face: Cassini's global colour map (or, until it arrives, one painted when Io loads)
uniform float uJupReal;             // 1 once the Cassini map is in
uniform vec4 uEuropa, uGanymede;     // xyz towards each moon; |w| its size (+10 when it is nearer than Jupiter), negative in Jupiter's shadow
uniform float uSunI;                 // the sun's strength out in space: it lights Jupiter, the moons and the plumes whether or not it is up here
uniform vec4 uPlume[2];              // x, base height, z, height of each volcanic plume (metres, in the map's frame)
uniform vec4 uPlumeR;                // their canopy radii
float bump(float L, float c, float w) { return 1.0 - smoothstep(w * 0.55, w, abs(L - c)); }
vec3 jupiterDisc(vec3 col, vec3 rd, vec4 m, vec4 a) {
  if (dot(rd, m.xyz) < 0.0) return col;
  vec3 jy = normalize(a.xyz - m.xyz * dot(a.xyz, m.xyz)), jx = cross(m.xyz, jy);
  vec2 q = vec2(dot(rd, jx), dot(rd, jy) / 0.935) / m.w;
  float r = length(q);
  float behind = smoothstep(0.985, 0.999, dot(m.xyz, uSun));                  // the sun is behind it: its air lights up round the rim
  // the ring of lit air: brightest where the sun is just behind the edge, fainter round the far side as the sun goes deeper
  vec2 qs = vec2(dot(uSun, jx), dot(uSun, jy) / 0.935) / m.w;
  float near = exp(-length(q / max(r, 1e-3) - qs) * 2.2);
  vec3 halo = mix(vec3(1.0, 0.80, 0.55), vec3(1.0, 0.92, 0.80), near) * behind * (0.25 + 1.6 * near) * exp(-abs(r - 1.0) * (r > 1.0 ? 45.0 : 140.0));
  if (r > 1.0) return col + halo;
  float z = sqrt(1.0 - r * r);
  vec3 n = q.x * jx + q.y * jy - z * m.xyz;
  float sl = dot(n, a.xyz), lat = asin(clamp(sl, -1.0, 1.0)), Ld = lat * 57.2958;
  vec3 e = normalize(n - a.xyz * sl), e0 = normalize(-m.xyz + a.xyz * dot(m.xyz, a.xyz)), e1 = cross(a.xyz, e0);
  float lon0 = atan(dot(e, e1), dot(e, e0));
  float lon = lon0 - a.w * (1.0 + 0.003 * sin(lat * 9.0));          // east longitude of what faces us: it turns eastwards; the bands slide past each other a little
  vec3 c;
  float jl = log2(max(float(textureSize(uJupMap, 0).x) / 6.2831853 * gPx / m.w / max(z, 0.2), 1.0));
  if (uJupReal > 0.5) c = textureLod(uJupMap, vec2(-lon / 6.2831853, 0.5 - lat / 3.1415927), jl).rgb * 1.08;          // Cassini's map: west longitude to the right, north at the top
  else c = pow(textureLod(uJupMap, vec2(lon / 6.2831853, lat / 3.1415927 + 0.5), jl).rgb, vec3(1.45)) * 1.2;          // the painted map is soft: give it Jupiter's contrast
  float ndl = dot(n, uSun);
  float lit = smoothstep(-0.10, 0.10, ndl) * pow(clamp(0.12 + 0.88 * max(ndl, 0.0), 0.0, 1.0), 0.8) * (0.55 + 0.45 * z);
  c = mix(c, c.g * vec3(0.72, 0.80, 0.95), pow(1.0 - z, 3.0) * 0.45);          // a blue haze at the limb
  vec3 jc = c * lit * uSunI * vec3(1.0, 0.985, 0.96) * 0.34;
  // lightning in the night side's storms, as Juno saw it: a cell flickers now and then
  vec2 lc = floor(vec2(lon * 40.0, Ld * 0.9));
  float fl = fract(sin(dot(lc, vec2(12.9898, 78.233)) + floor(uTime * 4.0) * 0.618) * 43758.5);
  float band = bump(abs(Ld), 18.0, 14.0) + 0.5 * bump(abs(Ld), 36.0, 8.0);
  jc += vec3(0.75, 0.82, 1.0) * step(0.99985, fl) * band * (1.0 - smoothstep(0.0, 0.15, lit)) * 0.35 * z;
  return mix(col, jc, 1.0 - smoothstep(0.994, 1.0, r)) + halo;
}
// Europa (bright ice, crossed by brown cracks) and Ganymede (dark, with paler grooved lands), lit from where the sun is
vec3 galilean(vec3 col, vec3 rd, vec4 m, float kind) {
  if (m.w == 0.0 || dot(rd, m.xyz) < 0.0) return col;
  float rr = mod(abs(m.w), 10.0), ecl = m.w < 0.0 ? 0.0 : 1.0;
  vec3 c3 = cross(rd, m.xyz); float ang = length(c3);
  if (ang > rr * 1.6) return col;
  vec3 my = normalize(vec3(0.0, 1.0, 0.0) - m.xyz * m.y), mx = cross(m.xyz, my);
  vec2 q = vec2(dot(rd, mx), dot(rd, my)) / rr;
  float r = length(q);
  if (r >= 1.0) return col;
  float z = sqrt(1.0 - r * r);
  vec3 n = q.x * mx + q.y * my - z * m.xyz;
  vec4 t = texture2D(uNoise, q * 0.35 + kind * 0.5), t2 = texture2D(uNoise, q * 1.1 + 0.2 + kind);
  vec3 alb;
  if (kind < 0.5) {
    float lines = max(1.0 - smoothstep(0.0, 0.06, abs(sin(dot(q, vec2(5.0, 2.0)) + t.r * 4.0))), 1.0 - smoothstep(0.0, 0.05, abs(sin(dot(q, vec2(-2.0, 6.0)) + t2.g * 5.0))));
    alb = mix(vec3(0.88, 0.84, 0.76), vec3(0.62, 0.45, 0.32), lines * 0.6) * (0.92 + 0.16 * t2.a);
  } else {
    alb = mix(vec3(0.34, 0.31, 0.27), vec3(0.62, 0.60, 0.56), smoothstep(0.45, 0.6, t.r * 0.7 + t2.a * 0.3)) * (0.9 + 0.2 * t.g);
  }
  float lit = smoothstep(-0.05, 0.1, dot(n, uSun)) * max(dot(n, uSun), 0.0) * (0.6 + 0.4 * z);
  return mix(col, alb * lit * ecl * uSunI * 0.65, 1.0 - smoothstep(0.85, 1.0, r));
}
// A volcanic plume, far off: an umbrella of SO2 frost and dust thrown up to a hundred kilometres and falling back in a ring.
// The ray meets a vertical sheet through the plume's axis; on that sheet the canopy is a dome, brightest along its rim and at its edges.
vec3 plumes(vec3 col, vec3 rd) {
  for (int i = 0; i < 2; i++) {
    vec4 P = uPlume[i]; float Rm = i == 0 ? uPlumeR.x : uPlumeR.y, Hm = P.w;
    if (Hm <= 0.0) continue;
    vec3 base = P.xyz, toB = base - cameraPosition;
    vec3 nrm = normalize(vec3(toB.x, 0.0, toB.z)); float den = dot(rd, nrm);
    if (den < 0.02) continue;
    vec3 H = cameraPosition + rd * (dot(toB, nrm) / den), sd = vec3(-nrm.z, 0.0, nrm.x);
    float x = dot(H - base, sd) / Rm, y = (H.y - base.y) / Hm;
    if (abs(x) > 1.2 || y < -0.05 || y > 1.3) continue;
    vec4 nn = texture2D(uNoise, vec2(x * 1.7, y * 1.1) + float(i) * 0.37 + vec2(0.0, uTime * 0.0004)), nf = texture2D(uNoise, vec2(x * 6.0, y * 4.0) + float(i) * 0.71);
    float env = 1.0 - x * x + (nn.r - 0.5) * 0.12;
    float shell = exp(-pow((y - env) / (0.07 + 0.05 * nn.g), 2.0)) * smoothstep(1.08, 0.85, abs(x)) * (1.0 + 1.4 * smoothstep(0.55, 1.0, abs(x)));
    float fill = 0.22 * smoothstep(0.0, 0.25, env - y) * step(abs(x), 1.0) * smoothstep(-0.05, 0.1, y);
    float column = exp(-pow(x / 0.06, 2.0)) * smoothstep(1.05, 0.6, y) * 0.6;
    float d = (shell + fill + column) * (0.55 + 0.9 * nf.r) * smoothstep(-0.05, 0.05, y);
    float th = length(toB.xz) / 1821600.0;          // the plume stands on ground curved away by this angle
    vec3 upP = vec3(0.0, cos(th), 0.0) + vec3(toB.x, 0.0, toB.z) / length(toB.xz) * sin(th);
    float sunlit = smoothstep(-0.02, 0.02, dot(uSun, upP) + sqrt(2.0 * max(y * Hm, 0.0) / 1821600.0));          // high up it catches the sun after sunset at its foot
    float ph = 0.35 + 1.6 * pow(max(dot(rd, uSun), 0.0), 6.0);                                          // fine dust shines brightest looking towards the sun
    col += vec3(0.72, 0.84, 1.0) * d * sunlit * ph * uSunI * 0.045;
  }
  return col;
}
#endif
// The Earth from the Moon: blue sea, brown and green land, white cloud and ice, lit by the sun from where it really is, with a thin blue rim of air.
vec3 earthDisc(vec3 col, vec3 rd, vec4 m) {
  if (m.y < -0.02 || dot(rd, m.xyz) < 0.0) return col;
  float ang = length(cross(rd, m.xyz));
  if (ang > m.w * 1.2) return col;
  vec3 pole = vec3(0.0, 1.0, 0.0);
  vec3 my = normalize(pole - m.xyz * dot(pole, m.xyz)), mx = cross(m.xyz, my);
  vec2 q = vec2(dot(rd, mx), dot(rd, my)) / m.w;
  float r = length(q);
  float glowA = 1.0 - smoothstep(1.0, 1.05, r);
  vec3 n = q.x * mx + q.y * my - sqrt(max(1.0 - r * r, 0.0)) * m.xyz;
  float ndl = dot(n, uSun);
  if (r >= 1.0) return col + vec3(0.10, 0.22, 0.55) * 0.25 * glowA * smoothstep(-0.2, 0.3, ndl);
  float z = sqrt(1.0 - r * r);
  vec2 sp = vec2(atan(q.x, z) + uTime * 0.00073, asin(clamp(q.y, -1.0, 1.0)));          // turning, slowly, once a day
  float land = smoothstep(0.52, 0.60, textureLod(uNoise, sp * 0.21 + vec2(0.31, 0.12), 1.0).r * 0.7 + textureLod(uNoise, sp * 0.63 + 0.5, 1.0).a * 0.3);
  float cloud = smoothstep(0.45, 0.75, textureLod(uNoise, sp * vec2(0.42, 0.9) + vec2(uTime * 0.00002, 0.37), 1.0).r * 0.6 + textureLod(uNoise, sp * 1.7 + 0.2, 1.0).a * 0.4);
  float ice = smoothstep(0.80, 0.92, abs(q.y));
  vec3 sea = vec3(0.02, 0.06, 0.20), ground = mix(vec3(0.20, 0.16, 0.08), vec3(0.06, 0.12, 0.04), textureLod(uNoise, sp * 0.9, 1.0).r);
  vec3 alb = mix(mix(sea, ground, land), vec3(0.80), max(cloud * 0.85, ice));
  float lit = smoothstep(-0.06, 0.12, ndl) * (0.25 + 0.75 * clamp(ndl, 0.0, 1.0));
  vec3 e = alb * lit * 3.2 + vec3(0.12, 0.25, 0.6) * 0.30 * smoothstep(-0.1, 0.3, ndl) * pow(1.0 - z, 3.0);          // air glows blue round the limb
  return mix(col + vec3(0.10, 0.22, 0.55) * 0.25 * smoothstep(-0.2, 0.3, ndl), e, 1.0 - smoothstep(1.0 - 1.5 * gPx / m.w, 1.0, r));
}
#endif
void main() {
  vec3 rd = normalize(vDir);
  gPx = max(length(fwidth(rd)), 1e-5);
#ifdef SEA
  gl_FragColor = vec4(waterCol(rd), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  return;
#endif
#ifdef AIRLESS
  vec3 col = vec3(0.0);
#else
  vec3 col = skyBase(rd);
#endif
  float cs = max(dot(rd, uSun), 0.0);
  // sun disc
#ifdef IO
  col += uSunCol * (14.0 * smoothstep(0.999995, 0.999998, cs) + 0.004 * pow(cs, 2000.0) + 0.0003 * pow(cs, 60.0));       // five times further off than from Earth: a brilliant point
#elif defined(MOON)
  col += uSunCol * (8.0 * smoothstep(0.99985, 0.99995, cs) + 0.0025 * pow(cs, 400.0) + 0.0004 * pow(cs, 40.0));       // no air to spread it: a hard white disc and only the glare in your visor round it
#elif defined(OFFW)
  col += uSunCol * 6.0 * smoothstep(0.99993, 0.99998, cs) * (1.0 - uStorm);       // two thirds the size it is from Earth
#else
  col += uSunCol * 6.0 * smoothstep(0.99985, 0.99995, cs) * (1.0 - uStorm);
#endif
  // the Milky Way, where it really is: its map (MILKY_FS) turned to the hour with the stars.
  // (The stars themselves are drawn as points from the Yale Bright Star Catalogue.)
  float night = 1.0 - smoothstep(-0.16, -0.03, uSun.y);
#ifdef AIRLESS
  night = mix(0.25, 1.0, night);          // no air: the stars are out in the day too, if your eyes are shaded from the glare
#endif
  if (night > 0.0 && rd.y > -0.02) {
    vec3 e = rd * uStarM;                                             // back into the catalogue's frame
    const vec3 GP = vec3(-0.8676, 0.4560, -0.1981), GC = vec3(-0.0550, -0.4839, -0.8734);
    float lon = atan(-dot(e, cross(GP, GC)), dot(e, GC)), lat = asin(clamp(dot(e, GP), -1.0, 1.0));          // galactic longitude and latitude (this frame is left-handed, hence the sign)
    vec2 mu = vec2(0.5 - lon / 6.2831853, 0.5 + lat / 1.7453293);
    if (mu.y > 0.0 && mu.y < 1.0) {
      vec3 mw = textureLod(uMilky, mu, 0.0).rgb; mw *= mw * mix(1.0, 2.6, uMilkyK);                                    // stored as a square root, for the faint end
#ifdef AIRLESS
      float ext = 1.0;                                                                       // nothing between you and it
#else
      float ext = smoothstep(-0.02, 0.30, rd.y);
      mw = mix(mw * vec3(1.0, 0.80, 0.60), mw, smoothstep(0.0, 0.35, rd.y));                   // reddened by the thick air low down
#endif
      mw *= smoothstep(0.0, 0.05, mu.y) * (1.0 - smoothstep(0.95, 1.0, mu.y));                // no edge where the map ends
#ifdef AIRLESS
      mw = mix(vec3(dot(mw, vec3(0.30, 0.55, 0.15))), mw, 0.95);
#else
      mw = mix(vec3(dot(mw, vec3(0.30, 0.55, 0.15))) * vec3(0.92, 0.98, 1.10), mw, 0.50);
#endif                              // the dark-adapted eye sees little colour
      col += mw * MILKY * night * (1.0 - uStorm) * ext * (1.0 - 0.82 * uMoon.w);              // moonlight drowns it
    }
  }
  // Northern lights. This far south they only show in a strong solar storm, and then low in the north: a green arc on the
  // horizon with red rays standing over it.
  if (uAurora > 0.001 && night > 0.0 && rd.y > 0.0 && rd.z < 0.35) {
    float az = atan(rd.x, -rd.z), el = asin(clamp(rd.y, 0.0, 1.0)), t = uTime * 0.012;
    float ray = texture2D(uNoise, vec2(az * 0.55 + t * 0.30, 0.37 + t * 0.11)).r, rayF = texture2D(uNoise, vec2(az * 2.3 - t * 0.50, 0.71 + t * 0.07)).a;
    float rays = 0.30 + 1.6 * smoothstep(0.35, 0.80, ray) * (0.5 + rayF);
    float sway = (texture2D(uNoise, vec2(az * 0.30 + t * 0.20, 0.13)).r - 0.5) * 0.07;
    float span = exp(-az * az / 1.1);
    float ag = smoothstep(0.015, 0.06, el + sway) * exp(-max(el + sway - 0.06, 0.0) / 0.07) * (0.7 + 0.3 * rays);
    float ar = smoothstep(0.04, 0.16, el) * exp(-max(el - 0.16, 0.0) / 0.22) * rays;
    col += (vec3(0.16, 0.85, 0.40) * ag * 0.30 + vec3(0.95, 0.12, 0.30) * ar * 0.28) * span * uAurora * night * (1.0 - uStorm) * (1.0 - 0.5 * uMoon.w);
  }
  // The moon: a ball lit by the sun from wherever the sun really is, so the phase and the tilt of the crescent come out by themselves.
  float mc = dot(rd, uMoon.xyz);
  float nightM = 1.0 - smoothstep(-0.10, 0.05, uSun.y);
#ifdef IO
  if (false) {          // (uMoon points at Jupiter here, for its light: no moon to draw)
#else
  if (uMoon.y > -0.04) {
#endif
    col += vec3(0.55, 0.66, 0.92) * uMoon.w * (0.07 * pow(max(mc, 0.0), 1800.0) + 0.012 * pow(max(mc, 0.0), 50.0)) * (1.0 - uStorm);      // its glow in the air
    if (mc > 0.9997) {
      vec3 pole = uStarM * vec3(0.0, 1.0, 0.0);
      vec3 my = normalize(pole - uMoon.xyz * dot(pole, uMoon.xyz)), mx = cross(uMoon.xyz, my);      // north up, west to the right, as it hangs in the sky
      vec2 q = vec2(dot(rd, mx), dot(rd, my)) / MOONR;
      float r = length(q);
      if (r < 1.0) {
        float z = sqrt(1.0 - r * r);
        vec3 n = q.x * mx + q.y * my - z * uMoon.xyz;
        float ndl = dot(n, uSun);
        float lit = smoothstep(-0.02, 0.10, ndl) * (0.62 + 0.38 * clamp(ndl, 0.0, 1.0));
        // the seas of the near side, roughly where they are
        float sea = seaM(q, vec2(-0.25, 0.52), 0.29) + seaM(q, vec2(0.27, 0.45), 0.19) + seaM(q, vec2(0.42, 0.15), 0.21) + seaM(q, vec2(0.78, 0.28), 0.11)
          + seaM(q, vec2(0.68, -0.07), 0.15) + seaM(q, vec2(0.50, -0.27), 0.10) + seaM(q, vec2(-0.62, 0.20), 0.33) + seaM(q, vec2(-0.22, -0.36), 0.22)
          + seaM(q, vec2(-0.58, -0.40), 0.12) + seaM(q, vec2(-0.02, 0.80), 0.12) * 0.6;
        float nz = texture2D(uNoise, q * 0.21 + 0.37).r;
        float alb = (1.0 - 0.52 * clamp(sea * (0.75 + 0.5 * nz), 0.0, 1.0)) * (0.90 + 0.20 * nz);
        alb += 0.22 * seaM(q, vec2(-0.10, -0.68), 0.07) + 0.12 * seaM(q, vec2(-0.35, 0.15), 0.05);      // Tycho and Copernicus
        float ext = smoothstep(-0.02, 0.22, rd.y);                       // low moons are dim and orange
        vec3 tint = mix(vec3(1.0, 0.52, 0.22), vec3(1.0, 0.97, 0.90), ext);
        vec3 mcol = tint * alb * lit * mix(0.34, 2.1, nightM) * (0.30 + 0.70 * ext) + vec3(0.016, 0.020, 0.028) * alb * nightM;      // sunlight, and earthshine on the dark part
        col = mix(col, col * (1.0 - nightM) + mcol, (1.0 - smoothstep(0.92, 1.0, r)) * (1.0 - uStorm));
      }
    }
  }
#ifdef IO
  if (abs(uEuropa.w) < 5.0) col = galilean(col, rd, uEuropa, 0.0);
  if (abs(uGanymede.w) < 5.0) col = galilean(col, rd, uGanymede, 1.0);
  col = jupiterDisc(col, rd, uPhobos, uDeimos);
  if (abs(uEuropa.w) > 5.0) col = galilean(col, rd, uEuropa, 0.0);
  if (abs(uGanymede.w) > 5.0) col = galilean(col, rd, uGanymede, 1.0);
  col = plumes(col, rd);
#elif defined(MOON)
  col = earthDisc(col, rd, uPhobos);
#elif defined(OFFW)
  {
    float nightM = 1.0 - smoothstep(-0.10, 0.05, uSun.y);
    col = marsMoon(col, rd, uPhobos, 1.0, nightM);
    // Deimos is a few pixels across even at four times its size: a bright star with a small glow, dimmed by the day sky.
    if (uDeimos.y > -0.01 && dot(rd, uDeimos.xyz) > 0.0) {
      float ang = length(cross(rd, uDeimos.xyz)), lit = (0.5 + 0.5 * dot(-uDeimos.xyz, uSun)) * (uDeimos.w < 0.0 ? 0.05 : 1.0);
      col += vec3(1.0, 0.94, 0.86) * lit * (exp(-ang * ang / (uDeimos.w * uDeimos.w)) * 1.4 + exp(-ang * 300.0) * 0.05) * mix(0.10, 1.0, nightM) * (1.0 - uStorm);
    }
  }
#endif
  // clouds: a slab between 5300 and 6500 m, above every summit on the map
#ifdef AIRLESS
  if (false) {
#else
  if (rd.y > 0.012) {
#endif
    vec3 ro = cameraPosition;
    float day = smoothstep(-0.12, 0.15, uSun.y);
    float hz = smoothstep(0.012, 0.10, rd.y);
    vec3 hazeC = skyBase(vec3(rd.x, 0.02, rd.z));
    vec3 shade = vec3(0.30, 0.34, 0.42) * (0.12 + 0.88 * day + 0.22 * uMoon.w);
    if (uCloudQ > 0.5) {
      // march through the slab; each sample looks twice towards the sun for its own shadow
      float t0 = (CLB - ro.y) / rd.y, t1 = min((CLT - ro.y) / rd.y, t0 + 12000.0);
      float dt = (t1 - t0) / 24.0, T = 1.0;
      float j = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
      float ph = 0.50 + 1.3 * pow(cs, 7.0);          // silver lining towards the sun
      vec3 L = vec3(0.0);
      for (int i = 0; i < 24; i++) {
        vec3 p = ro + rd * (t0 + (float(i) + j) * dt);
        float d = cloudD(p);
        if (d > 0.01) {
          float ds = cloudD(p + uSun * 150.0) + cloudD(p + uSun * 420.0);
          float hf = (p.y - CLB) / (CLT - CLB);
          vec3 c = shade * (0.50 + 0.75 * hf) + uSunCol * ph * exp(-ds * 1.25) * 0.40;
#ifdef OFFW
          float a = 1.0 - exp(-d * dt * 0.0009);          // thin water-ice cloud: a veil, never a heap
#else
          float a = 1.0 - exp(-d * dt * 0.0040);
#endif
          L += T * a * c; T *= 1.0 - a;
          if (T < 0.03) break;
        }
      }
      float nearF = exp(-t0 / 70000.0);
      L = mix((1.0 - T) * hazeC, L, nearF);
      col = mix(col, col * T + L, hz);
    } else {
      // one flat layer of the same field
      float t = (CLB + 300.0 - ro.y) / (rd.y + 0.05);
      vec2 q = ro.xz + rd.xz * t;
      float d = cloudField(q, 0.25);
      float cov = mix(0.64, 0.30, uCloud);
#ifdef OFFW
      float m = smoothstep(cov + 0.05, cov + 0.45, d) * 0.30;
#else
      float m = smoothstep(cov, cov + 0.22, d);
#endif
      float dl = cloudField(q + uSun.xz * 300.0, 0.25);
      float lit = clamp(0.55 + (d - dl) * 5.0, 0.0, 1.0);
      vec3 cl = mix(shade, vec3(0.16) + uSunCol * 0.34, lit);
      cl = mix(cl, hazeC, 0.25);
      col = mix(col, cl, m * smoothstep(0.012, 0.16, rd.y) * 0.92);
    }
  }
  // in a snowstorm you are inside the cloud: the sky is the same grey murk as the air round you
  float sod = uFog.x * exp(-uFog.y * cameraPosition.y) / (uFog.y * max(rd.y, 0.04));
  col = mix(col, skyBase(normalize(vec3(rd.x, max(rd.y, 0.0) * 0.35 + 0.03, rd.z))), (1.0 - exp(-sod)) * smoothstep(0.5, 0.9, uStorm));
  gl_FragColor = vec4(clamp(col, 0.0, 60.0), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const SNOW_VS = COMMON + GROUND + /* glsl */ `
// Falling and blowing snow: every flake is a short streak along the way it is moving, as the eye smears it.
// Three nested boxes round the camera (thick near, thin far) plus spindrift that runs along the ground.
attribute vec4 aSeed;
uniform vec3 uWindV, uDrift;      // the wind now (m/s) and how far it has carried the snow so far (m)
uniform float uAmount, uSpin, uCell;
uniform vec2 uView;               // aspect, screen height in pixels
varying vec3 vQ;                  // x: across, y: along, z: streak length, all in flake radii
varying vec4 vCol;
void main() {
  float r = aSeed.w, r1 = fract(r * 37.7), r2 = fract(r * 91.3), r3 = fract(r * 153.1);
  vec3 cam = cameraPosition;
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec3(0.0); vCol = vec4(0.0);
  if (r3 > uAmount) return;                     // a storm comes on flake by flake
  bool drift = r < 0.14;                        // spindrift
  float B, rad, fall, sp;
  if (drift) { B = 34.0; rad = 0.009 + 0.011 * r1; fall = 0.0; sp = 1.1 + 0.5 * r2; }
  else if (r < 0.40) { B = 9.0; rad = 0.0032 + 0.0042 * r1; fall = 1.0 + 1.2 * r2; sp = 0.8 + 0.4 * r1; }
  else if (r < 0.82) { B = 24.0; rad = 0.0045 + 0.0065 * r1; fall = 0.9 + 1.3 * r2; sp = 0.8 + 0.4 * r1; }
  else { B = 52.0; rad = 0.009 + 0.012 * r1; fall = 0.9 + 1.2 * r2; sp = 0.8 + 0.4 * r1; }
#ifdef SEA
  if (drift) return;
  fall *= 0.03; rad *= 0.6;                     // marine snow: flecks of dead plankton and dust, sinking slowly through the lamplight
#endif
  vec3 vel = vec3(uWindV.x * sp, -fall, uWindV.z * sp);
  vec3 p = aSeed.xyz * B + vec3(uDrift.x * sp, -fall * uTime, uDrift.z * sp);
  float ph = r * 628.0;                         // each flake wanders on its own little spiral
  float ws = length(uWindV);
  vec3 fl = vec3(sin(uTime * (1.3 + r1) + ph), 0.35 * sin(uTime * (2.1 + r2) + ph * 1.7), cos(uTime * (1.1 + r2) + ph * 0.7)) * (0.10 + 0.25 * r2) * (1.0 + 0.3 * ws);      // the harder it blows, the wilder
#ifdef SEA
  fl *= 0.2;
#endif
  p += fl;
  p = mod(p - cam, B) - B * 0.5 + cam;
  float a = 1.0;
  if (drift) {
    float lift = r1 * r1;
    p.y = baseH(p.xz / uCell) + 0.03 + 0.8 * lift + 0.08 * sin(uTime * 3.0 + ph);
    vel.y = 0.0;
    a = uSpin * (1.0 - 0.6 * lift) * smoothstep(0.42, 0.66, textureLod(uNoise, (p.xz - uDrift.xz * 0.8) / 23.0, 0.0).r);     // it runs in streamers
  }
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float depth = -mv.z, dist = length(p - cam);
  vec3 tail = mv.xyz - mat3(viewMatrix) * (vel + vec3(fl.z * (1.3 + r1), 0.0, -fl.x * (1.1 + r2))) * 0.013;
  if (a < 0.01 || depth < 0.12 || -tail.z < 0.12) return;
  vec4 ch = projectionMatrix * mv, ct = projectionMatrix * vec4(tail, 1.0);
  vec2 asp = vec2(uView.x, 1.0);
  vec2 sh = ch.xy / ch.w, st = ct.xy / ct.w, d = (sh - st) * asp;
  float len = length(d);
  vec2 dir = len > 1e-5 ? d / len : vec2(0.0, 1.0);
  float rN = rad * projectionMatrix[1][1] / depth, minR = 1.5 / uView.y;
  float maxR = 9.0 / uView.y, thin = min(1.0, rN / minR) * min(1.0, maxR / rN);          // never less than a pixel, never a blob in your face
  rN = clamp(rN, minR, maxR);
  float L = len / rN;
  vec2 q = mix(sh, st, position.y) * asp + dir * rN * (1.0 - 2.0 * position.y) + vec2(-dir.y, dir.x) * rN * position.x;
  gl_Position = vec4(q / asp, ch.z / ch.w, 1.0);
  vQ = vec3(position.x, position.y < 0.5 ? -1.0 : L + 1.0, L);
  a *= thin * smoothstep(B * 0.5, B * 0.36, dist) * smoothstep(0.15, 0.9, depth) * (2.2 / (2.2 + L));
  a *= exp(-0.6 * uFog.x * exp(-uFog.y * cam.y) * dist);
#ifdef SEA
  a *= 0.55 * exp(-dist * 0.11);          // lost in the dark a few metres past the lamp
#endif
  vec3 lit = skyBase(vec3(0.0, 1.0, 0.0)) * 1.5 + uSunCol * 0.30 + lampLight(p, vec3(0.0)) * 4.0 + uMoonCol * 0.6;
#ifdef OFFW
  lit *= vec3(0.72, 0.47, 0.30); a *= 0.6;          // not snow but blown dust
#endif
  vCol = vec4(lit, min(1.0, a * (0.75 + 0.5 * r2)));
}
`;

export const SNOW_FS = /* glsl */ `
varying vec3 vQ;
varying vec4 vCol;
void main() {
  float yc = clamp(vQ.y, 0.0, vQ.z);
  float a = smoothstep(1.0, 0.2, length(vec2(vQ.x, vQ.y - yc))) * vCol.a;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vCol.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const GRASS_VS = GROUND + PATCH + /* glsl */ `
attribute vec3 aSeed;   // xz: where it stands in its square, y: how tall
attribute vec4 aRnd;    // dice of its own, so nothing about a blade follows from where it stands (that drew stripes)
uniform sampler2D uNorm, uMask, uNoise;
uniform float uCell, uTime, uSnowAdd, uStorm;
uniform vec3 uCenter;
varying vec3 vW;
varying vec2 vUv;
varying vec3 vInfo;   // x: 0 root .. 1 tip, y: hue, z: presence
varying vec4 vKind;   // x: 1 straw .. -1 broad herb, y: snow on the blade, z: its own shade, w: high-meadow tan
void main() {
  // three nested squares round the walker share the blades: thick and fine at your feet, sparse and broader further out
  float rs = aRnd.x;
  float B = rs < 0.52 ? 13.0 : rs < 0.84 ? 30.0 : 90.0;          // the outer square reaches 43 m: past that the eye sees the sward as a tone
  float wide = rs < 0.52 ? 1.0 : rs < 0.84 ? 1.7 : 3.2;
  vec2 xz = mod(aSeed.xz * B - uCenter.xz, B) - B * 0.5 + uCenter.xz;
  vec2 g = xz / uCell;
  vec2 uv = (g + 0.5) / 2049.0;
  float h = baseH(g);          // not groundH: the rock steps it adds lie on steep bare ground, where no grass grows, and working them out for every blade cost more than the blades
  vec4 cp = projectionMatrix * viewMatrix * vec4(xz.x, h + 0.15, xz.y, 1.0);          // out of view, with half a metre to spare: skip it before the costly part
  if (cp.w < -0.6 || abs(cp.x) > cp.w + 0.6 * (projectionMatrix[0][0] + 1.0) || abs(cp.y) > cp.w + 0.6 * (projectionMatrix[1][1] + 1.0)) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
  vec4 nt = textureLod(uNorm, uv, 0.0);
  vec2 nxz = nt.xy * 2.0 - 1.0;
  float slope = 1.0 - sqrt(max(1.0 - dot(nxz, nxz), 1e-3));
  vec4 mk = textureLod(uMask, uv, 0.0);
  vec4 n0 = textureLod(uNoise, xz / 4200.0, 0.0);
  float n1 = textureLod(uNoise, xz / 620.0 + 0.37, 0.0).r;
  float gAlt = 1.0 - smoothstep(2400.0, 2880.0, h + (n1 - 0.5) * 320.0 + (n0.a - 0.5) * 260.0);
  float pres = gAlt * (1.0 - smoothstep(0.14, 0.27, slope)) * (1.0 - smoothstep(0.15, 0.4, mk.r));
  // Toward the edge of its square a blade drops out at its own distance, so the sward thins over many metres instead of all of it
  // shrinking at once into a ring that walks with you.
  float edgeK = 1.0 - smoothstep(B * 0.16, B * 0.48, length(xz - uCenter.xz));
  pres *= step(fract(aRnd.w * 71.31 + aRnd.y * 13.17), edgeK) * (0.6 + 0.4 * edgeK);
  if (pres < 0.002) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }          // no blade here: skip the rest
  pres *= 1.0 - 0.85 * stonyAt(xz);          // bare, stony patches
  // the sward stands in tussocks with shorter turf between, and is cropped shorter the higher you go
  vec2 tq = mat2(0.80, 0.60, -0.60, 0.80) * xz;          // turned, so the tussocks do not sit in rows along the map
  float tuft = mix(vn(tq * 1.45 + 3.7), vn(tq.yx * 2.9 + 41.0), 0.35), sward = vn(tq / 7.0 + 19.0);
  float r1 = aRnd.y, r2 = aRnd.z, r3 = aRnd.w;
  float straw = step(r1, 0.13);                               // last year's dead stalks
  float leaf = step(0.13, r1) * step(r1, 0.24);               // broad-leaved herbs, low
  float high = smoothstep(2450.0, 2900.0, h);
  float ht = (0.07 + 0.20 * aSeed.y) * (0.45 + 1.1 * tuft * tuft + 0.5 * sward) * mix(1.0, 0.6, high) * (1.0 + 0.45 * straw - 0.55 * leaf);
  // snow: the same patches as the ground. A drift buries the grass; only a stalk here and there stands through,
  // and where a patch has just melted back the grass lies flat and yellow
  float snowLine = 3080.0 - 950.0 * uSnowAdd + (n0.r - 0.5) * 520.0 + nxz.y * 380.0 - (1.0 - nt.z) * 520.0;
  float sM = snowField(smoothstep(-130.0, 130.0, h + (n1 - 0.5) * 240.0 - snowLine), xz);
  float sn = smoothstep(0.46, 0.54, sM), rim = smoothstep(0.30, 0.48, sM) * (1.0 - sn);
  float poke = step(0.80, r2);
  ht *= mix(1.0, poke * (0.35 + 0.4 * straw), sn) * (1.0 - 0.45 * rim);
  pres *= mix(1.0, poke, sn);
  ht *= pres;
  float ang = fract(r3 * 9.37) * 6.2832;
  vec2 dir = vec2(cos(ang), sin(ang));
  float t = position.y;
  float wind = (sin(uTime * 1.7 + xz.x * 0.35 + xz.y * 0.27) * 0.5 + sin(uTime * 3.1 + xz.x * 1.3) * 0.2) * (1.0 + 1.6 * uStorm) + 1.1 * uStorm;
  vec3 wp = vec3(xz.x, h + t * ht, xz.y);
  wp.xz += dir * position.x * (0.0035 + 0.0045 * r3) * wide * (1.0 + 1.6 * leaf - 0.35 * straw) * step(0.02, pres);
  vec2 lean = vec2(dir.y, -dir.x) * (fract(r3 * 23.7) - 0.5) * (0.9 + 0.8 * leaf + 1.2 * rim) + vec2(0.95, 0.31) * wind * 0.22;
  wp.xz += lean * t * t * ht;
  wp.y -= min(dot(lean, lean) * 0.35, 0.6) * t * t * ht;          // a bent blade stands lower
  vW = wp;
  vUv = uv;
  vInfo = vec3(t, fract(r3 * 3.71), pres);
  float dust = smoothstep(-600.0, -100.0, h + (n1 - 0.5) * 240.0 - snowLine) * smoothstep(0.02, 0.25, uSnowAdd) * (0.45 + 0.4 * r2);          // new snow catches on the blades first
  vKind = vec4(mix(straw - leaf, 1.0, 0.75 * rim), max(smoothstep(0.22, 0.50, sM), dust), 0.78 + 0.44 * r2, high);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

export const GRASS_FS = COMMON + /* glsl */ `
uniform sampler2D uShadow;
varying vec3 vW;
varying vec2 vUv;
varying vec3 vInfo;
varying vec4 vKind;
void main() {
  if (vInfo.z < 0.02) discard;
  vec3 root = mix(vec3(0.030, 0.11, 0.012), vec3(0.06, 0.17, 0.02), vInfo.y);
  vec3 tip = mix(vec3(0.11, 0.30, 0.04), vec3(0.30, 0.40, 0.08), vInfo.y);
  vec3 alb = mix(root, tip, vInfo.x);
  vec3 ph = texture2D(uOrtho, vW.xz / MAPSZ, 2.0).rgb;
  float green = smoothstep(0.98, 1.12, ph.g / max(max(ph.r, ph.b), 0.01));       // only where the photo is meadow too
  alb = mix(alb, max(mix(vec3(dot(ph, vec3(0.3, 0.59, 0.11))), ph, 1.55), 0.0) * mix(0.32, 0.80, vInfo.x), 0.6 * green * uOrthoOn);
  float straw = max(vKind.x, 0.0), leaf = max(-vKind.x, 0.0);
  alb = mix(alb, alb * vec3(0.55, 0.85, 0.72), leaf);                             // herbs: darker, bluer green
  alb = mix(alb, mix(vec3(0.15, 0.115, 0.05), vec3(0.50, 0.42, 0.21), vInfo.x), clamp(straw + vKind.w * 0.45 * (0.4 + vInfo.y), 0.0, 1.0));
  alb *= vKind.z;
  alb = mix(alb, vec3(0.84, 0.88, 0.94), vKind.y * smoothstep(0.2, 0.8, vInfo.x) * 0.8);      // snow caught on the blades
  float shd = texture2D(uShadow, vUv).r * cloudShadow(vW) * hutShadow(vW + vec3(0.0, 0.1, 0.0));
  vec3 V = vW - cameraPosition;
  float dist = length(V);
  V /= dist;
  float back = pow(max(dot(V, uSun), 0.0), 3.0) * vInfo.x;
  vec3 sun = uSunCol * (0.30 + 0.45 * max(uSun.y, 0.0) + 0.7 * back) * shd * (0.50 + 0.50 * vInfo.x);      // the roots stand in each other's shade
  vec3 amb = skyFill(skyBase(vec3(0.0, 1.0, 0.0)) * (0.25 + 0.75 * vInfo.x));
  vec3 col = alb * (sun + amb + nightLight(vW, vec3(0.0), shd));
  col = applyFog(col, cameraPosition, V, dist);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Wildflowers: instanced plants in a square that follows the walker, like the grass.
export const FLOWER_VS = GROUND + PATCH + /* glsl */ `
attribute vec3 aSeed;
attribute float aPart;      // 0 stem, 1 petal, 2 centre, 3 leaf
uniform sampler2D uNorm, uMask, uNoise;
uniform float uCell, uTime, uSnowAdd;
uniform vec3 uCenter;
varying vec3 vW;
varying vec2 vUv;
varying vec4 vCol;          // rgb albedo, a: light factor
const float HT[5] = float[5](0.27, 0.10, 0.16, 0.22, 0.25);
const float RAD[5] = float[5](0.036, 0.032, 0.042, 0.042, 0.032);
const vec3 EYE[5] = vec3[5](vec3(0.55, 0.26, 0.01), vec3(0.75, 0.80, 0.85), vec3(0.85, 0.45, 0.50), vec3(0.85, 0.55, 0.03), vec3(0.80, 0.75, 0.40));
void main() {
  const float B = 40.0;
  vec2 xz = mod(aSeed.xz * B - uCenter.xz, B) - B * 0.5 + uCenter.xz;
  vec2 g = xz / uCell;
  vec2 uv = (g + 0.5) / 2049.0;
  float h = baseH(g);          // see GRASS_VS
  vec4 cp = projectionMatrix * viewMatrix * vec4(xz.x, h + 0.15, xz.y, 1.0);          // out of view, with half a metre to spare: skip it before the costly part
  if (cp.w < -0.6 || abs(cp.x) > cp.w + 0.6 * (projectionMatrix[0][0] + 1.0) || abs(cp.y) > cp.w + 0.6 * (projectionMatrix[1][1] + 1.0)) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }
  vec4 nt = textureLod(uNorm, uv, 0.0);
  vec2 nxz = nt.xy * 2.0 - 1.0;
  float slope = 1.0 - sqrt(max(1.0 - dot(nxz, nxz), 1e-3));
  vec4 mk = textureLod(uMask, uv, 0.0);
  vec4 n04 = textureLod(uNoise, xz / 4200.0, 0.0);
  float n0 = n04.a;
  float n1 = textureLod(uNoise, xz / 620.0 + 0.37, 0.0).r;
  float gAlt = 1.0 - smoothstep(2400.0, 2880.0, h + (n1 - 0.5) * 320.0 + (n0 - 0.5) * 260.0);
  float pres = gAlt * (1.0 - smoothstep(0.14, 0.27, slope)) * (1.0 - smoothstep(0.15, 0.4, mk.r));
  if (pres < 0.35) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); return; }          // none here (see keep below): skip the rest
  pres *= 1.0 - stonyAt(xz);
  float r1 = fract(aSeed.y * 57.31), r2 = fract(aSeed.y * 113.7);
  float keep = step(aSeed.y, bloomAt(xz) * 0.95 + 0.03) * step(0.35, pres) * (1.0 - smoothstep(B * 0.34, B * 0.48, length(xz - uCenter.xz)));
  float snowLine = 3080.0 - 950.0 * uSnowAdd + (n04.r - 0.5) * 520.0 + nxz.y * 380.0 - (1.0 - nt.z) * 520.0;
  keep *= step(snowField(smoothstep(-130.0, 130.0, h + (n1 - 0.5) * 240.0 - snowLine), xz), 0.40);          // none in the snow, or where it has only just gone
  int sp = speciesAt(xz);
  if (r2 > 0.86) sp = int(r1 * 4.999);                     // strays from the next drift over
  float grow = keep * (0.75 + 0.5 * r1);
  float ht = HT[sp] * grow, rad = RAD[sp] * (0.8 + 0.4 * r2) * keep;
  float ang = r1 * 6.2832;
  vec2 dir = vec2(cos(ang), sin(ang)), perp = vec2(dir.y, -dir.x);
  float wind = sin(uTime * 1.7 + xz.x * 0.35 + xz.y * 0.27) * 0.5 + sin(uTime * 3.1 + xz.x * 1.3) * 0.2;
  vec2 lean = (dir * (r2 - 0.5) * 0.5 + vec2(0.8, 0.3) * wind * 0.28) * ht;
  vec3 base = vec3(xz.x, h, xz.y), wp, col;
  float lit = 1.0;
  if (aPart < 0.5) {
    float t = position.y;
    wp = base + vec3(lean.x * t * t, t * ht, lean.y * t * t);
    wp.xz += perp * position.x * 0.0035;
    col = mix(vec3(0.04, 0.13, 0.02), vec3(0.10, 0.26, 0.04), t); lit = 0.6 + 0.4 * t;
  } else if (aPart > 2.5) {
    vec2 o = (dir * position.x + perp * position.z) * 0.075 * grow;
    wp = base + vec3(o.x, position.y * 0.06 * grow, o.y);
    col = mix(vec3(0.04, 0.14, 0.02), vec3(0.09, 0.24, 0.04), abs(position.x)); lit = 0.85;
  } else {
    vec2 o = dir * position.x + perp * position.z;
    vec2 ld = lean / max(length(lean), 1e-4);
    wp = base + vec3(lean.x, ht, lean.y) + vec3(o.x, position.y + dot(o, ld) * 0.45, o.y) * rad;
    float r = length(position.xz);
    col = aPart > 1.5 ? EYE[sp] : mix(PETAL[sp] * 0.55, PETAL[sp], smoothstep(0.15, 0.8, r));
  }
  vW = wp;
  vUv = uv;
  vCol = vec4(col, lit);
  gl_Position = keep > 0.5 ? projectionMatrix * viewMatrix * vec4(wp, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const FLOWER_FS = COMMON + /* glsl */ `
uniform sampler2D uShadow;
varying vec3 vW;
varying vec2 vUv;
varying vec4 vCol;
void main() {
  float shd = texture2D(uShadow, vUv).r;
  vec3 V = vW - cameraPosition;
  float dist = length(V);
  V /= dist;
  float back = pow(max(dot(V, uSun), 0.0), 3.0);
  vec3 sun = uSunCol * (0.34 + 0.5 * max(uSun.y, 0.0) + 0.5 * back) * shd;
  vec3 amb = skyFill(skyBase(vec3(0.0, 1.0, 0.0)) * 0.75);
  vec3 col = vCol.rgb * (sun + amb + nightLight(vW, vec3(0.0), shd)) * vCol.a;
  col = applyFog(col, cameraPosition, V, dist);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ───────────── stars: the Yale Bright Star Catalogue as points, placed for Zermatt's latitude and the hour ─────────────
// Jupiter's face, painted once into a 2048 × 1024 map when Io loads: belts and zones pulled into long streaks by the jets,
// eddies along their edges, festoons, white ovals, brown barges, mottled poles, and the Great Red Spot with its collar and wake.
export const JUPMAP_VS = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
export const JUPMAP_FS = /* glsl */ `
varying vec2 vUv;
float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++) { s += a * n3(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; } return s / 0.984; }
float bump(float L, float c, float w) { return 1.0 - smoothstep(w * 0.5, w, abs(L - c)); }
vec2 rel(float lon, float lat, float lon0, float lat0) { return vec2((mod(lon - lon0 + 3.14159265, 6.2831853) - 3.14159265) * cos(lat), lat - lat0); }
void main() {
  float lon = vUv.x * 6.2831853, lat = (vUv.y - 0.5) * 3.1415927, Ld = degrees(lat);
  vec3 sp = vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
  // the Great Red Spot first: the clouds round it are dragged into its spin
  vec2 g = rel(lon, lat, 1.0, radians(-22.0)) / vec2(radians(11.5), radians(5.2));
  float gr = length(g), swirl = 2.4 * exp(-gr * gr * 0.6);
  float ca = cos(swirl), sa = sin(swirl);
  vec2 gs = mat2(ca, -sa, sa, ca) * g;
  vec3 spw = gr < 2.5 ? normalize(sp + 0.08 * vec3(gs - g, 0.0).xzy * (1.0 - smoothstep(1.5, 2.5, gr))) : sp;
  // streaks: noise stretched east–west, warped by more noise
  vec3 p1 = spw * vec3(4.0, 4.0, 26.0);
  vec3 wv = vec3(fbm(p1 + 1.3), fbm(p1 + 5.2), fbm(p1 + 9.7)) - 0.5;
  float tex = fbm(p1 * 2.3 + wv * vec3(4.0, 4.0, 2.0));
  vec3 wv2 = vec3(fbm(spw * vec3(12.0, 12.0, 60.0) + wv * 3.0), fbm(spw * vec3(12.0, 12.0, 60.0) + 4.4), 0.0) - 0.5;
  float fine = fbm(spw * vec3(20.0, 20.0, 110.0) + wv2 * 5.0 + wv * 2.0);
  float edge = 0.4 + bump(Ld, 7.0, 4.0) + bump(Ld, 18.0, 4.0) + bump(Ld, -7.0, 4.0) + bump(Ld, -20.0, 4.0) + 0.6 * bump(Ld, 25.0, 3.0) + 0.6 * bump(Ld, -27.0, 3.0);
  float L = Ld + (tex - 0.5) * 4.5 * edge + (fine - 0.5) * 2.0;
  // belts and zones
  vec3 zone = vec3(0.86, 0.80, 0.66), eqz = vec3(0.88, 0.78, 0.58);
  vec3 c = mix(zone, eqz, bump(L, 0.0, 7.5));
  c = mix(c, vec3(0.47, 0.31, 0.20), bump(L, 12.5, 6.8));                     // north equatorial belt: the darkest, reddest
  vec3 seb = mix(vec3(0.58, 0.41, 0.28), vec3(0.80, 0.70, 0.56), 0.55 * smoothstep(-2.0, 0.0, -abs(rel(lon, lat, 1.0, 0.0).x) / radians(14.0) + 1.0));   // pale where the Red Spot sits in it
  c = mix(c, seb, bump(L, -13.5, 7.2) * 0.95);
  c = mix(c, vec3(0.64, 0.50, 0.38), bump(L, 25.5, 3.6) * 0.85);              // north temperate belt
  c = mix(c, vec3(0.62, 0.52, 0.42), bump(L, -29.0, 3.4) * 0.8);              // south temperate belt
  c = mix(c, vec3(0.70, 0.60, 0.50), bump(L, 34.5, 2.6) * 0.6 + bump(L, -38.0, 2.6) * 0.55 + bump(L, 42.0, 2.0) * 0.45);
  float pol = smoothstep(42.0, 62.0, abs(L));
  float cells = fbm(sp * 34.0 + wv * 2.0);
  c = mix(c, vec3(0.50, 0.47, 0.44) * (0.75 + 0.5 * cells), pol);             // the grey-brown polar hoods, full of small storms
  c *= 0.86 + 0.28 * fine;                                                     // streaky texture everywhere
  c *= 1.0 + 0.18 * (tex - 0.5) * edge;
  // festoons: blue-grey plumes off the south edge of the north belt, slanting into the equatorial zone
  float fe = smoothstep(0.58, 0.70, fbm(sp * vec3(7.0, 7.0, 3.0) + wv * 1.5)) * bump(Ld + (lon - floor(lon / 0.35) * 0.35) * 9.0 - 1.5, 5.5, 3.5);
  c = mix(c, vec3(0.32, 0.36, 0.44), fe * 0.8);
  // white ovals in the south temperate zone, and dark brown barges in the north belt
  for (int k = 0; k < 7; k++) {
    float fk = float(k);
    vec2 o = rel(lon, lat, fk * 0.9 + 0.35 + 0.2 * sin(fk * 3.1), radians(-33.5 + 1.2 * sin(fk * 1.7))) / vec2(radians(2.6), radians(1.7));
    float ro = length(o);
    c = mix(c, vec3(0.62, 0.55, 0.47), (1.0 - smoothstep(1.0, 1.4, ro)) * smoothstep(0.7, 1.0, ro) * 0.6);
    c = mix(c, vec3(0.97, 0.95, 0.90), (1.0 - smoothstep(0.55, 1.0, ro)));
    vec2 bb = rel(lon, lat, fk * 0.85 + 2.4, radians(15.5 + 0.6 * sin(fk * 2.3))) / vec2(radians(3.2), radians(1.0));
    c = mix(c, vec3(0.30, 0.17, 0.11), (1.0 - smoothstep(0.5, 1.0, length(bb))) * 0.75);
  }
  // the Great Red Spot: a pale collar, then spiralling bands of salmon and brick round a deeper core
  float ga = atan(g.y, g.x);
  float spiral = sin(ga * 2.0 + gr * 9.0 + (fbm(sp * 40.0) - 0.5) * 6.0);
  vec3 grs = mix(vec3(0.72, 0.36, 0.24), vec3(0.86, 0.56, 0.40), 0.5 + 0.5 * spiral);
  grs = mix(vec3(0.62, 0.30, 0.20), grs, smoothstep(0.0, 0.6, gr));
  c = mix(c, vec3(0.93, 0.87, 0.75), (1.0 - smoothstep(1.15, 1.6, gr)) * smoothstep(0.85, 1.1, gr) * 0.85);
  c = mix(c, grs, 1.0 - smoothstep(0.82, 1.0, gr));
  // its turbulent wake, trailing west
  vec2 wk = rel(lon, lat, 1.0 - radians(24.0), radians(-19.0)) / vec2(radians(16.0), radians(4.0));
  c = mix(c, c * vec3(1.08, 1.05, 1.0) + 0.06 * (fine - 0.5), (1.0 - smoothstep(0.6, 1.0, length(wk))) * 0.8);
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;
// The climbing rope: a ribbon turned to face you, never thinner than a pixel and a half, a red kernmantle with a twisted pattern.
export const ROPE_VS = /* glsl */ `
attribute vec3 aOther;
attribute float aSide, aU;
uniform vec2 uRes;
varying float vSide, vU;
void main() {
  vec4 a = projectionMatrix * viewMatrix * vec4(position, 1.0), b = projectionMatrix * viewMatrix * vec4(aOther, 1.0);
  vec2 sa = a.xy / max(a.w, 0.05), sb = b.xy / max(b.w, 0.05), asp = vec2(uRes.x / uRes.y, 1.0);
  vec2 d = (sb - sa) * asp; d = length(d) > 1e-6 ? normalize(d) : vec2(1.0, 0.0);
  float hw = max(0.0055 * projectionMatrix[1][1] / max(a.w, 0.05), 1.5 / uRes.y);          // 11 mm rope, or 1.5 px
  a.xy += vec2(-d.y, d.x) / asp * hw * aSide * a.w;
  vSide = aSide; vU = aU;
  gl_Position = a;
}
`;
export const ROPE_FS = /* glsl */ `
uniform vec3 uSun, uSunCol;
varying float vSide, vU;
void main() {
  float tw = fract(vU * 9.0 + vSide * 0.25);
  vec3 c = mix(vec3(0.55, 0.06, 0.04), vec3(0.85, 0.75, 0.15), step(0.82, tw));          // red sheath, yellow tracer twisting along it
  float round_ = 1.0 - 0.55 * vSide * vSide;
  vec3 col = c * round_ * (0.06 + 0.32 * uSunCol * max(uSun.y + 0.25, 0.0));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
export const STAR_VS = COMMON + /* glsl */ `
attribute vec3 aInfo;     // magnitude, colour index B-V, a random number (below zero: a planet or a satellite, which shines steadily)
uniform float uStarPx;
varying vec3 vCol;
#ifdef IO
uniform vec4 uPhobos;          // Jupiter: no stars through it
#endif
void main() {
  vec3 d = uStarM * position;
  float flux = pow(2.512, -aInfo.x);                            // Vega = 1
  float night = 1.0 - smoothstep(-0.15, -0.03, uSun.y);
  if (aInfo.z < 0.0) night = mix(night, 1.0 - smoothstep(-0.085, 0.0, uSun.y), clamp(flux / 25.0, 0.0, 1.0));      // the brightest planets come out in the dusk
  float air = smoothstep(-0.01, 0.24, d.y);                     // the thick air near the horizon dims and steadies nothing: stars there flicker
  float t = (CLB + 300.0 - cameraPosition.y) / (max(d.y, 0.0) + 0.05);
  float cov = mix(0.64, 0.30, uCloud);
  float cl = smoothstep(cov - 0.02, cov + 0.16, cloudField(cameraPosition.xz + d.xz * t, 0.25));
#ifdef AIRLESS
  night = mix(0.30, 1.0, night); air = 1.0; cl = 0.0;          // no air: steady stars, day and night
#endif
  float vis = night * (0.20 + 0.80 * air) * step(0.0, d.y) * (1.0 - cl) * (1.0 - uStorm);
  vis *= step(dot(d, uMoon.xyz), 0.99978) * (1.0 - 0.45 * uMoon.w);          // none in front of the moon, fewer in its light
#ifdef IO
  vis *= step(uPhobos.w * 1.01, length(cross(d, uPhobos.xyz))) + step(dot(d, uPhobos.xyz), 0.0);
#endif
  float tw = aInfo.z < 0.0 ? 1.0 : 1.0 + (0.08 + 0.40 * (1.0 - air)) * sin(uTime * (4.0 + 9.0 * aInfo.z) + aInfo.z * 40.0);
  float k = clamp((aInfo.y + 0.3) / 2.0, 0.0, 1.0);             // blue-white through yellow to orange
  vec3 c = k < 0.3 ? mix(vec3(0.68, 0.79, 1.0), vec3(1.0), k / 0.3) : mix(vec3(1.0), vec3(1.0, 0.66, 0.38), (k - 0.3) / 0.7);
  vCol = c * min(pow(flux, 0.56) * 5.5, 16.0) * tw * vis;
  gl_PointSize = clamp(1.5 + 2.5 * pow(flux, 0.40), 1.8, aInfo.z < 0.0 ? 9.0 : 6.5) * uStarPx;
  vec4 p = projectionMatrix * viewMatrix * vec4(d, 0.0);
  gl_Position = vis > 0.002 ? vec4(p.xy, p.w, p.w) : vec4(2.0, 2.0, 2.0, 1.0);          // on the far plane: never in front of distant ground
}
`;
export const STAR_FS = /* glsl */ `
varying vec3 vCol;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float r2 = dot(q, q) * 4.0;
  gl_FragColor = vec4(vCol * exp(-r2 * 3.2) * smoothstep(1.0, 0.55, r2), 1.0);      // round, however bright
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ───────────── shooting stars: a streak between two directions in the sky, bright at the head ─────────────
export const METEOR_VS = COMMON + /* glsl */ `
uniform vec3 uHead, uTail;
uniform vec2 uRes;
uniform float uI, uW;
varying vec2 vQ;
varying float vVis;
void main() {
  mat4 pv = projectionMatrix * viewMatrix;
  vec4 a = pv * vec4(uTail, 0.0), b = pv * vec4(uHead, 0.0);
  vec4 p = mix(a, b, position.x);
  vec2 dir = normalize((b.xy / max(b.w, 1e-4) - a.xy / max(a.w, 1e-4)) * uRes + vec2(1e-4, 0.0));
  p.xy += vec2(-dir.y, dir.x) * position.y * uW / uRes * 2.0 * p.w;
  float t = (CLB + 300.0 - cameraPosition.y) / (max(uHead.y, 0.0) + 0.05);
  float cov = mix(0.64, 0.30, uCloud);
  float cl = smoothstep(cov - 0.02, cov + 0.16, cloudField(cameraPosition.xz + uHead.xz * t, 0.25));
  vVis = uI * (1.0 - cl) * (1.0 - uStorm) * smoothstep(0.0, 0.12, uHead.y);
  vQ = position.xy;
  gl_Position = (a.w > 0.0 && b.w > 0.0 && vVis > 0.002) ? vec4(p.xy, p.w * 0.99995, p.w) : vec4(2.0, 2.0, 2.0, 1.0);
}
`;
export const METEOR_FS = /* glsl */ `
uniform vec3 uCol;
varying vec2 vQ;
varying float vVis;
void main() {
  float side = exp(-vQ.y * vQ.y * 5.0), h = 1.0 - vQ.x;
  float a = pow(vQ.x, 2.2) * side + 2.5 * exp(-h * h * 900.0) * side;
  gl_FragColor = vec4(uCol * a * vVis, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// ───────────── the Milky Way's map: painted once, x galactic longitude (180° at the left edge, the centre in the middle, -180° right), y latitude ±50° ─────────────
// Not a photograph. The glow of the disc and the bulge, and the clouds that stand out in it (star clouds, dark nebulae, the Magellanic Clouds, Andromeda),
// are put at their real places; the texture between them is noise shaped like the real thing: patchy star clouds, and dust in torn filaments.
export const MILKY_FS = /* glsl */ `
precision highp float;
varying vec2 vUv;
float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float per;          // longitude cells round the sky at this octave, so the map closes on itself
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define HC(o) h21(vec2(mod(i.x + (o).x, per), i.y + (o).y) + per * 0.017)
  return mix(mix(HC(vec2(0.0)), HC(vec2(1.0, 0.0)), f.x), mix(HC(vec2(0.0, 1.0)), HC(vec2(1.0)), f.x), f.y); }
float fbm(vec2 g, float deg, int oct) { float a = 0.5, s = 0.0, n = 0.0; per = 360.0 / deg; vec2 p = g / deg; for (int i = 0; i < 8; i++) { if (i >= oct) break; s += a * vn(p); n += a; a *= 0.55; p *= 2.0; per *= 2.0; p.y += 17.3; } return s / n; }
float ridge(vec2 g, float deg, int oct) { float a = 0.5, s = 0.0, n = 0.0; per = 360.0 / deg; vec2 p = g / deg; for (int i = 0; i < 8; i++) { if (i >= oct) break; float r = 1.0 - abs(2.0 * vn(p) - 1.0); s += a * r * r; n += a; a *= 0.55; p *= 2.0; per *= 2.0; p.y += 9.1; } return s / n; }
float dl(float l, float c) { return mod(l - c + 180.0, 360.0) - 180.0; }
float blob(vec2 g, float l, float b, float sl, float sb) { vec2 d = vec2(dl(g.x, l) / sl, (g.y - b) / sb); return exp(-dot(d, d)); }
float tilt(vec2 g, float l, float b, float sl, float sb, float a) { vec2 d = vec2(dl(g.x, l), g.y - b); a = radians(a); d = vec2(cos(a) * d.x + sin(a) * d.y, -sin(a) * d.x + cos(a) * d.y) / vec2(sl, sb); return exp(-dot(d, d)); }
void main() {
  vec2 g0 = vec2(180.0 - vUv.x * 360.0, vUv.y * 100.0 - 50.0);          // degrees
  vec2 gp = vec2(g0.x + 180.0, g0.y);
  vec2 w1 = vec2(fbm(gp + vec2(0.0, 31.0), 12.0, 5), fbm(gp + vec2(0.0, 77.0), 12.0, 5)) - 0.5, w2 = vec2(fbm(gp + vec2(0.0, 131.0), 3.0, 5), fbm(gp + vec2(0.0, 177.0), 3.0, 5)) - 0.5;
  vec2 g = g0 + w1 * vec2(5.0, 3.6) + w2 * vec2(1.6, 1.4);              // torn edges
  float L = dl(g.x, 0.0), aL = abs(L), b = g.y, c = 0.5 + 0.5 * cos(radians(L));
  // light: a thin disc in a thicker one, and the bulge
  float hz = mix(5.0, 3.6, c);
  float disc = (0.16 + 0.60 * pow(c, 2.2)) * (0.62 * exp(-abs(b + 0.6) / hz) + 0.38 * exp(-abs(b) / (hz * 2.7)));
  float bulge = 1.05 * exp(-pow(pow(aL / 13.0, 2.0) + pow(abs(b + 1.0) / 8.0, 2.0), 0.62));
  float patches = 0.45 + 1.15 * smoothstep(0.22, 0.80, fbm(gp, 9.0, 6)) * (0.55 + 0.9 * fbm(gp + vec2(0.0, 220.0), 2.4, 5));
  float cl = 0.85 * blob(g, 3.0, -4.0, 5.0, 2.6) + 0.42 * blob(g, 12.7, -1.5, 1.5, 0.9) + 0.60 * blob(g, 27.0, -3.0, 4.2, 2.4)          // the Large and Small Sagittarius clouds, Scutum
    + 0.42 * tilt(g, 72.0, 1.5, 11.0, 3.2, 8.0) + 0.16 * blob(g, 112.0, -1.0, 9.0, 3.2) + 0.12 * blob(g, 135.0, -3.0, 5.0, 2.4)              // Cygnus, Cassiopeia, Perseus
    + 0.55 * blob(g, 287.0, -0.8, 5.0, 1.9) + 0.42 * blob(g, 331.0, -2.0, 6.0, 2.4) + 0.38 * blob(g, 309.0, -1.0, 6.0, 2.4) + 0.14 * blob(g, 240.0, -2.0, 10.0, 3.0);          // Carina, Norma, Centaurus, Puppis
  float light = (disc * patches + bulge * (0.70 + 0.55 * patches) + cl * (0.45 + 0.7 * patches) * 0.75);
  // dust: the Great Rift from Cygnus through Aquila and Ophiuchus to Centaurus, and the dark clouds with names
  float lane = 3.6 * exp(-pow((L - 32.0) / 17.0, 2.0)) + 1.5 * exp(-pow((L - 4.0) / 12.0, 2.0)) + 0.6 * exp(-pow((L - 72.0) / 15.0, 2.0)) - 0.4 * exp(-pow((L + 45.0) / 20.0, 2.0));
  float inner = smoothstep(125.0, 60.0, aL), wide = mix(1.5, 2.9, exp(-pow((L - 22.0) / 24.0, 2.0)));
  float fil = ridge(gp + w1 * 9.0, 7.0, 7), fil2 = ridge(gp + w2 * 5.0 + vec2(0.0, 60.0), 2.6, 6), cloud = fbm(gp + w1 * 8.0 + vec2(0.0, 300.0), 6.0, 7);
  float tau = inner * 2.7 * exp(-pow(abs(b - lane) / wide, 1.7)) * (0.30 + 1.25 * smoothstep(0.30, 0.66, cloud))
    + 1.9 * exp(-pow(abs(b - lane * 0.5) / 6.5, 2.0)) * smoothstep(0.42, 0.80, fil * 0.62 + cloud * 0.42) * mix(0.55, 1.0, inner)
    + 0.7 * exp(-pow(b / 8.0, 2.0)) * smoothstep(0.45, 0.85, fil2);
  float n = 0.45 + 1.1 * smoothstep(0.25, 0.70, cloud);
  tau += 3.2 * smoothstep(0.35, 0.75, tilt(g0 + w2 * 2.2, 302.0, -0.3, 3.9, 2.9, 25.0)) + n * (1.9 * tilt(g, 0.5, 5.2, 4.6, 1.1, -22.0) + 1.5 * tilt(g, 355.0, 15.5, 4.5, 2.2, 30.0) + 1.0 * tilt(g, 357.5, 10.0, 6.0, 1.0, 62.0)          // the Coalsack, the Pipe, Rho Ophiuchi and its streamers
    + 0.9 * tilt(g, 27.0, 6.5, 8.0, 3.0, 28.0) + 1.5 * tilt(g, 92.0, 2.5, 4.5, 2.6, 20.0) + 0.9 * blob(g, 170.0, -14.0, 7.0, 4.0) + 0.7 * blob(g, 265.0, 1.0, 7.0, 2.2));          // Aquila, the Northern Coalsack, Taurus, Vela
  vec3 tint = mix(vec3(0.74, 0.84, 1.0), vec3(1.0, 0.86, 0.66), clamp(0.75 * exp(-pow(aL / 32.0, 2.0)) * exp(-pow(b / 14.0, 2.0)) + 0.15, 0.0, 1.0));          // old yellow stars in the middle, young blue ones out along the arms
  vec3 col = tint * light * exp(-tau * vec3(0.82, 1.0, 1.25));
  // glowing gas: Carina, the Lagoon, the North America nebula, Orion
  col += vec3(1.0, 0.36, 0.42) * (0.30 * blob(g, 287.6, -0.7, 0.9, 0.7) + 0.24 * blob(g, 6.0, -1.2, 0.5, 0.4) + 0.12 * blob(g, 85.2, -0.9, 1.2, 0.9)) + vec3(0.85, 0.55, 0.70) * 0.30 * blob(g0, 209.0, -19.4, 0.5, 0.4);
  // other galaxies: the Magellanic Clouds and Andromeda
  float mot = 0.55 + 0.9 * fbm(gp, 1.6, 5);
  col += vec3(0.82, 0.88, 1.0) * mot * (0.26 * tilt(g, 280.5, -32.9, 3.6, 2.4, 20.0) + 0.26 * tilt(g0, 279.8, -33.4, 1.9, 0.5, 12.0) + 0.20 * tilt(g, 302.8, -44.3, 1.6, 0.9, 50.0)) + vec3(1.0, 0.92, 0.80) * 0.16 * tilt(g0, 121.2, -21.6, 1.1, 0.28, 35.0);
  // stars too faint to be in the catalogue: a fine grain where the light is thick, and brighter ones here and there
  vec2 px = floor(vUv * vec2(MWW, MWH)); float s1 = h21(px + 7.0), s2 = h21(px + 91.0), lum = dot(col, vec3(0.33));
  col *= 0.80 + 0.40 * s1; col += mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.85, 0.65), s2) * step(1.0 - 0.055 * smoothstep(0.02, 0.55, lum) - 0.002, s1) * (0.10 + 0.55 * s2 * s2 * s2);
  col *= smoothstep(50.0, 47.0, abs(g0.y));
  gl_FragColor = vec4(sqrt(clamp(col * 0.62, 0.0, 1.0)), 1.0);
}
`;
