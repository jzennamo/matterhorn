// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// Life in the Mariana Trench, each animal only at the depths it has really been seen at (in metres below sea level):
//  swimming: Mariana snailfish Pseudoliparis swirei (6 900–8 180, the deepest fish ever filmed), cusk-eels (6 000–8 400),
//    rattails Coryphaenoides yaquinae (to ~7 000), Dumbo octopus Grimpoteuthis (to 6 957), hadal jellyfish and comb jellies,
//    the swimming sea cucumber Peniagone, and swarms of the amphipod Hirondellea gigas right down to the bottom of the Deep;
//  on the bottom: Elpidia sea cucumbers, xenophyophores (single cells as big as a fist, found at 10 641 m), hadal anemones,
//    stalked sea lilies (Bathycrinus), brittle stars, glass sponges and the sea pen Umbellula higher up.
// There are no plants: no light has ever reached this deep. Animals are kept in a ring round you and replaced as you move.

export function makeSea(THREE, scene, hAt) {
  const rnd = Math.random, TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const slopeAt = (x, z) => { const a = hAt(x + 1, z) - hAt(x - 1, z), b = hAt(x, z + 1) - hAt(x, z - 1); return Math.hypot(a, b) / 2; };
  const uT = { value: 0 };

  // ---- geometry: a few primitives merged, each part with its own vertex colour
  function part(g, col, m) {
    if (m) g.applyMatrix4(m);
    g = g.index ? g.toNonIndexed() : g;
    const n = g.attributes.position.count, c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { c[i * 3] = col[0]; c[i * 3 + 1] = col[1]; c[i * 3 + 2] = col[2]; }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    return g;
  }
  function merge(parts) {
    let n = 0; for (const g of parts) n += g.attributes.position.count;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0;
    for (const g of parts) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); C.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3));
    return g;
  }
  const M = () => new THREE.Matrix4();
  const T = (x, y, z) => M().makeTranslation(x, y, z);
  const S3 = (x, y, z) => M().makeScale(x, y, z);
  const RX = (a) => M().makeRotationX(a), RY = (a) => M().makeRotationY(a), RZ = (a) => M().makeRotationZ(a);
  const mul = (...ms) => ms.reduce((a, b) => a.multiply(b), M());
  // a body of revolution along +z (head forward): prof is [z, radius] from tail to head
  function lathe(prof, seg = 10) {
    const g = new THREE.LatheGeometry(prof.map(([z, r]) => new THREE.Vector2(Math.max(r, 0.0005), z)), seg);
    g.applyMatrix4(RX(Math.PI / 2)); g.applyMatrix4(S3(1, 1, -1)); return g;      // lathe axis y → z
  }
  const fin = (w, h) => new THREE.CircleGeometry(1, 10).applyMatrix4(S3(w, h, 1));

  function snailfish() {            // a pale pink tadpole, all gelatinous head and a long fringed tail
    const pink = [0.95, 0.78, 0.76], eye = [0.08, 0.07, 0.08];
    return merge([
      part(lathe([[-0.13, 0.002], [-0.08, 0.009], [-0.02, 0.018], [0.03, 0.028], [0.07, 0.032], [0.10, 0.026], [0.12, 0.012], [0.125, 0.001]]), pink),
      part(fin(0.11, 0.022), [0.92, 0.80, 0.80], mul(T(0, 0.012, -0.06), RY(Math.PI / 2))),       // the fin round the tail, above
      part(fin(0.11, 0.020), [0.92, 0.80, 0.80], mul(T(0, -0.012, -0.06), RY(Math.PI / 2))),
      part(fin(0.025, 0.03), pink, mul(T(0.03, -0.01, 0.055), RY(1.2))), part(fin(0.025, 0.03), pink, mul(T(-0.03, -0.01, 0.055), RY(-1.2))),
      part(new THREE.SphereGeometry(0.005, 6, 4), eye, T(0.018, 0.012, 0.1)), part(new THREE.SphereGeometry(0.005, 6, 4), eye, T(-0.018, 0.012, 0.1)),
    ]);
  }
  function cuskeel() {
    const c = [0.80, 0.74, 0.66];
    return merge([
      part(lathe([[-0.22, 0.002], [-0.14, 0.012], [-0.02, 0.022], [0.10, 0.026], [0.15, 0.022], [0.18, 0.004]]), c),
      part(fin(0.17, 0.016), [0.74, 0.68, 0.60], mul(T(0, 0.02, -0.06), RY(Math.PI / 2))),
      part(fin(0.17, 0.014), [0.74, 0.68, 0.60], mul(T(0, -0.02, -0.06), RY(Math.PI / 2))),
      part(new THREE.SphereGeometry(0.004, 6, 4), [0.05, 0.05, 0.05], T(0.015, 0.012, 0.15)), part(new THREE.SphereGeometry(0.004, 6, 4), [0.05, 0.05, 0.05], T(-0.015, 0.012, 0.15)),
    ]);
  }
  function rattail() {             // big head, big eyes, a body that tapers away to a point
    const c = [0.42, 0.42, 0.44];
    return merge([
      part(lathe([[-0.42, 0.001], [-0.25, 0.012], [-0.08, 0.035], [0.05, 0.055], [0.13, 0.05], [0.18, 0.02], [0.20, 0.003]]), c),
      part(fin(0.04, 0.05), c, mul(T(0, 0.07, 0.02), RY(Math.PI / 2))),
      part(fin(0.3, 0.012), [0.36, 0.36, 0.38], mul(T(0, -0.03, -0.18), RY(Math.PI / 2))),
      part(new THREE.SphereGeometry(0.014, 8, 6), [0.02, 0.02, 0.03], T(0.04, 0.025, 0.12)), part(new THREE.SphereGeometry(0.014, 8, 6), [0.02, 0.02, 0.03], T(-0.04, 0.025, 0.12)),
    ]);
  }
  function dumbo() {               // a soft bell with two ear fins and a webbed skirt of arms
    const c = [0.98, 0.70, 0.55], w = [0.95, 0.62, 0.50];
    const parts = [part(new THREE.SphereGeometry(0.075, 14, 10), c, S3(1, 1.15, 1)),
      part(new THREE.SphereGeometry(0.05, 10, 6), c, mul(T(0.095, 0.03, 0), S3(1, 0.25, 0.7))), part(new THREE.SphereGeometry(0.05, 10, 6), c, mul(T(-0.095, 0.03, 0), S3(1, 0.25, 0.7))),
      part(new THREE.ConeGeometry(0.13, 0.1, 16, 1, true), w, T(0, -0.08, 0)),
      part(new THREE.SphereGeometry(0.008, 6, 4), [0.03, 0.03, 0.03], T(0.035, -0.01, 0.06)), part(new THREE.SphereGeometry(0.008, 6, 4), [0.03, 0.03, 0.03], T(-0.035, -0.01, 0.06))];
    return merge(parts);
  }
  function jelly() {               // a hadal medusa: a deep red bell, and long fine tentacles
    const bell = [0.55, 0.10, 0.14], ten = [0.75, 0.35, 0.40], parts = [part(new THREE.SphereGeometry(0.09, 14, 7, 0, TAU, 0, Math.PI / 2), bell, S3(1, 0.7, 1))];
    for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; parts.push(part(new THREE.CylinderGeometry(0.002, 0.001, 0.36, 3), ten, T(Math.cos(a) * 0.075, -0.18, Math.sin(a) * 0.075))); }
    parts.push(part(new THREE.SphereGeometry(0.03, 8, 5), [0.85, 0.30, 0.20], T(0, 0.01, 0)));
    return merge(parts);
  }
  function ctenoBody() { return merge([part(new THREE.SphereGeometry(0.05, 12, 10), [0.75, 0.82, 0.90], S3(1, 1.5, 1))]); }
  function ctenoCombs() {          // eight rows of beating plates that split the lamplight into rainbows
    const parts = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU, h = (i / 8 + 0.1) % 1, c = new THREE.Color().setHSL(h, 1, 0.55);
      for (let k = 0; k < 6; k++) { const t = (k / 5 - 0.5) * 2.4, y = Math.sin(t) * 0.07, r = Math.cos(t) * 0.051; parts.push(part(new THREE.BoxGeometry(0.008, 0.008, 0.003), [c.r, c.g, c.b], mul(T(Math.cos(a) * r, y, Math.sin(a) * r), RY(-a)))); }
    }
    return merge(parts);
  }
  function peniagone() {           // a swimming sea cucumber: a translucent pink body with a veil held up in front
    const c = [0.92, 0.55, 0.62];
    return merge([part(new THREE.SphereGeometry(0.06, 12, 8), c, S3(0.8, 0.55, 1.4)), part(new THREE.SphereGeometry(0.05, 10, 6), [0.95, 0.65, 0.70], mul(T(0, 0.05, 0.06), RX(-0.7), S3(1.1, 0.12, 0.9)))]);
  }
  function amphipod() {            // Hirondellea: a curled, pale, many-legged shrimp a few centimetres long
    const c = [0.92, 0.86, 0.74], parts = [part(new THREE.SphereGeometry(0.012, 8, 6), c, S3(0.8, 0.8, 2.0))];
    for (let i = 0; i < 4; i++) parts.push(part(new THREE.CylinderGeometry(0.0012, 0.0008, 0.02, 3), c, mul(T(0, -0.012, -0.012 + i * 0.008), RZ(0.3))));
    parts.push(part(new THREE.CylinderGeometry(0.001, 0.0006, 0.03, 3), c, mul(T(0, 0.006, 0.03), RX(0.9))));
    return merge(parts);
  }
  // ---- on the bottom (y up, standing at 0)
  function elpidia() { const c = [0.90, 0.62, 0.66]; const parts = [part(new THREE.SphereGeometry(0.04, 12, 8), c, mul(T(0, 0.02, 0), S3(0.7, 0.55, 1.6)))]; for (let i = 0; i < 6; i++) parts.push(part(new THREE.ConeGeometry(0.006, 0.03, 5), c, mul(T((i % 2 ? 1 : -1) * 0.022, 0.04, -0.03 + (i >> 1) * 0.03), RZ((i % 2 ? -1 : 1) * 0.5)))); return merge(parts); }
  function xeno() {                // lumpy, crumbly, sediment-coloured: one cell
    const g = new THREE.IcosahedronGeometry(0.06, 2), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), n = 1 + 0.28 * Math.sin(x * 70 + 1.3) * Math.sin(z * 60) + 0.18 * Math.sin(y * 90 + x * 40); p.setXYZ(i, x * n, Math.max(y * n * 0.75, -0.01) + 0.035, z * n); }
    g.computeVertexNormals(); return merge([part(g, [0.62, 0.56, 0.46])]);
  }
  function anemone() {
    const c = [0.93, 0.90, 0.86], parts = [part(new THREE.CylinderGeometry(0.03, 0.04, 0.09, 12), c, T(0, 0.045, 0))];
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU; parts.push(part(new THREE.ConeGeometry(0.004, 0.09, 4), [0.97, 0.86, 0.80], mul(T(Math.cos(a) * 0.035, 0.11, Math.sin(a) * 0.035), RY(-a), RZ(-0.9)))); }
    return merge(parts);
  }
  function crinoid() {             // a sea lily: a long stalk, and a crown of feathery arms
    const c = [0.85, 0.80, 0.70], parts = [part(new THREE.CylinderGeometry(0.004, 0.006, 0.5, 5), c, T(0, 0.25, 0))];
    for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU; parts.push(part(new THREE.ConeGeometry(0.006, 0.16, 4), [0.92, 0.82, 0.62], mul(T(Math.cos(a) * 0.05, 0.56, Math.sin(a) * 0.05), RY(-a), RZ(-0.55)))); }
    return merge(parts);
  }
  function sponge() {              // a glass sponge: a pale lattice vase
    const g = new THREE.LatheGeometry([[0.03, 0], [0.06, 0.1], [0.09, 0.25], [0.11, 0.38], [0.105, 0.4]].map(([r, y]) => new THREE.Vector2(r, y)), 14);
    return merge([part(g, [0.88, 0.88, 0.84])]);
  }
  function seapen() {              // Umbellula: a stalk a metre tall, with a few big polyps nodding at the top
    const parts = [part(new THREE.CylinderGeometry(0.003, 0.005, 1.0, 5), [0.85, 0.82, 0.75], T(0, 0.5, 0))];
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; parts.push(part(new THREE.ConeGeometry(0.02, 0.09, 6), [0.96, 0.92, 0.88], mul(T(Math.cos(a) * 0.035, 1.0, Math.sin(a) * 0.035), RY(-a), RZ(-1.9)))); }
    return merge(parts);
  }
  function brittle() {
    const c = [0.80, 0.70, 0.58], parts = [part(new THREE.CylinderGeometry(0.02, 0.02, 0.008, 10), c, T(0, 0.006, 0))];
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; parts.push(part(new THREE.ConeGeometry(0.004, 0.16, 4), c, mul(T(Math.cos(a) * 0.09, 0.005, Math.sin(a) * 0.09), RY(-a), RZ(-Math.PI / 2)))); }
    return merge(parts);
  }

  // ---- materials, with the motion in the vertex shader: a wave down a fish, a pulse round a bell, a sway on a stalk
  const MOTION = {
    swim: 'float k = clamp((uM.z - transformed.z) / uM.w, 0.0, 1.0); transformed.x += sin(uT * uM.x + aPh * 6.2832 - transformed.z * uM.y) * uAmp * k * k;',
    bell: 'float s = 1.0 + 0.14 * sin(uT * 2.1 + aPh * 6.2832); if (transformed.y > -0.005) transformed.xz *= s; else transformed.x += sin(uT * 1.3 + transformed.y * 9.0 + aPh * 6.2832) * 0.05 * -transformed.y;',
    flap: 'transformed.y += sin(uT * 2.4 + aPh * 6.2832) * 0.035 * smoothstep(0.06, 0.13, abs(transformed.x)); transformed.xz *= 1.0 + 0.10 * sin(uT * 1.2 + aPh * 6.2832) * step(transformed.y, -0.04);',
    sway: 'transformed.xz += vec2(sin(uT * 0.7 + aPh * 6.2832), cos(uT * 0.55 + aPh * 4.0)) * uAmp * transformed.y * transformed.y;',
    arms: 'float r = length(transformed.xz); transformed.y += max(sin(uT * 0.9 + atan(transformed.z, transformed.x) * 2.0 + aPh * 6.2832), 0.0) * uAmp * r;',
    still: '',
  };
  function mat(motion, o = {}) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: o.rough ?? 0.55, metalness: 0, transparent: !!o.opacity, opacity: o.opacity ?? 1, depthWrite: !o.opacity, side: o.side ?? THREE.FrontSide,
      emissive: new THREE.Color(o.emissive || 0x000000), emissiveIntensity: 1 });
    const uM = { value: new THREE.Vector4(...(o.wave || [8, 30, 0.1, 0.3])) }, uAmp = { value: o.amp ?? 0.02 };
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uT = uT; sh.uniforms.uM = uM; sh.uniforms.uAmp = uAmp;
      sh.vertexShader = 'uniform float uT; uniform vec4 uM; uniform float uAmp; attribute float aPh;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + MOTION[motion]);
    };
    m.customProgramCacheKey = () => 'sea-' + motion;
    return m;
  }
  const glowMat = (base) => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: base });

  // ---- species. y0, y1: the depths it lives between; n: how many round you at most; R: the ring they are kept in
  // where: 'swim' (alt: height above the bottom), 'mud', 'rock', 'any' (on the bottom)
  const SP = [
    { name: 'amphipod', geo: amphipod(), mat: mat('swim', { wave: [18, 60, 0.03, 0.05], amp: 0.006 }), n: 140, y0: -11500, y1: -6000, dens: (y) => 0.35 + 0.65 * sstep(-8000, -10500, y), where: 'swim', alt: [0.05, 0.8], v: [0.25, 0.7], turn: 4, R: 9, size: [0.8, 1.5], swarm: true },
    { name: 'snailfish', geo: snailfish(), mat: mat('swim', { wave: [6, 22, 0.12, 0.25], amp: 0.03, opacity: 0.82 }), n: 10, y0: -8180, y1: -6900, dens: () => 1, where: 'swim', alt: [0.3, 2.5], v: [0.12, 0.35], turn: 0.7, R: 26, size: [0.9, 1.3] },
    { name: 'cusk-eel', geo: cuskeel(), mat: mat('swim', { wave: [5, 18, 0.18, 0.4], amp: 0.03 }), n: 4, y0: -8400, y1: -6000, dens: () => 1, where: 'swim', alt: [0.2, 1.5], v: [0.15, 0.4], turn: 0.5, R: 28, size: [0.9, 1.3] },
    { name: 'rattail', geo: rattail(), mat: mat('swim', { wave: [3.5, 9, 0.2, 0.62], amp: 0.05, rough: 0.4 }), n: 3, y0: -7400, y1: -4000, dens: () => 1, where: 'swim', alt: [0.5, 3], v: [0.2, 0.45], turn: 0.4, R: 30, size: [0.9, 1.3] },
    { name: 'dumbo', geo: dumbo(), mat: mat('flap', { opacity: 0.92 }), n: 2, y0: -7100, y1: -3000, dens: () => 1, where: 'swim', alt: [1, 5], v: [0.05, 0.15], turn: 0.3, R: 26, size: [1, 1.6] },
    { name: 'jelly', geo: jelly(), mat: mat('bell', { opacity: 0.7, side: THREE.DoubleSide, emissive: 0x220008 }), n: 6, y0: -11500, y1: -6000, dens: () => 1, where: 'swim', alt: [2, 14], v: [0.02, 0.06], turn: 0.2, R: 30, size: [0.8, 1.8], drift: true, glow: 0x3060ff },
    { name: 'comb jelly', geo: ctenoBody(), mat: mat('still', { opacity: 0.35 }), glowGeo: ctenoCombs(), n: 5, y0: -9500, y1: -6000, dens: () => 1, where: 'swim', alt: [1, 10], v: [0.03, 0.08], turn: 0.3, R: 26, size: [0.8, 1.4], drift: true },
    { name: 'peniagone', geo: peniagone(), mat: mat('flap', { opacity: 0.78 }), n: 4, y0: -9800, y1: -6000, dens: () => 1, where: 'swim', alt: [0.4, 3], v: [0.04, 0.1], turn: 0.3, R: 26, size: [0.9, 1.5] },
    { name: 'elpidia', geo: elpidia(), mat: mat('still', { opacity: 0.88 }), n: 50, y0: -11500, y1: -6000, dens: (y) => 0.5 + 0.5 * sstep(-8000, -10600, y), where: 'mud', R: 24, size: [0.8, 1.4], crawl: 0.01 },
    { name: 'xenophyophore', geo: xeno(), mat: mat('still', { rough: 0.95 }), n: 70, y0: -11500, y1: -6000, dens: () => 1, where: 'mud', R: 24, size: [0.6, 1.8] },
    { name: 'anemone', geo: anemone(), mat: mat('sway', { amp: 0.6 }), n: 30, y0: -11500, y1: -6000, dens: () => 1, where: 'rock', R: 26, size: [0.7, 1.5] },
    { name: 'crinoid', geo: crinoid(), mat: mat('sway', { amp: 0.25 }), n: 26, y0: -9800, y1: -6000, dens: () => 1, where: 'rock', R: 28, size: [0.8, 1.3] },
    { name: 'brittle star', geo: brittle(), mat: mat('arms', { amp: 0.25 }), n: 40, y0: -10800, y1: -6000, dens: () => 1, where: 'any', R: 24, size: [0.8, 1.4], crawl: 0.004 },
    { name: 'glass sponge', geo: sponge(), mat: mat('sway', { amp: 0.02, opacity: 0.85, side: THREE.DoubleSide, rough: 0.3 }), n: 14, y0: -8000, y1: -4000, dens: () => 1, where: 'rock', R: 34, size: [0.7, 1.5] },
    { name: 'sea pen', geo: seapen(), mat: mat('sway', { amp: 0.07 }), n: 14, y0: -7400, y1: -4000, dens: () => 1, where: 'mud', R: 34, size: [0.8, 1.3] },
  ];
  const INFO = {
    amphipod: 'Amphipods (Hirondellea gigas): scavengers that swarm on anything that sinks to the bottom, right down to the deepest point',
    snailfish: 'Mariana snailfish: the deepest fish ever filmed, at 8 178 m. Below about 8 200 m no fish can live',
    'cusk-eel': 'Cusk-eel: one of the deepest-living fish, found down to about 8 400 m',
    rattail: 'Rattail (grenadier): a big-eyed scavenger of the abyss, here near the bottom of its range',
    dumbo: 'Dumbo octopus: the deepest octopus known, filmed at 6 957 m. It swims by flapping its ear fins',
    jelly: 'Deep-sea jellyfish: touch the water near it and it lights up blue',
    'comb jelly': 'Comb jelly: rows of beating plates split the lamplight into rainbows',
    peniagone: 'Peniagone: a sea cucumber that swims, holding up a veil in front',
    elpidia: 'Elpidia sea cucumbers: they plough slowly through the mud, eating it as they go',
    xenophyophore: 'Xenophyophore: a single cell as big as a fist, built of mud it glues together',
    anemone: 'Hadal sea anemone, sifting the water for falling food',
    crinoid: 'Stalked sea lily: an animal, not a plant. Nothing grows from light down here',
    'brittle star': 'Brittle star: five thin arms that wave along the bottom',
    'glass sponge': 'Glass sponge: a lattice skeleton made of silica',
    'sea pen': 'Sea pen (Umbellula): a colony of polyps a metre up on one stalk, catching food in the current',
  };
  for (const sp of SP) sp.info = INFO[sp.name];
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _s = new THREE.Vector3(), _p = new THREE.Vector3();
  for (const sp of SP) {
    const ph = new Float32Array(sp.n); for (let i = 0; i < sp.n; i++) ph[i] = rnd();
    sp.geo.setAttribute('aPh', new THREE.InstancedBufferAttribute(ph, 1));
    sp.mesh = new THREE.InstancedMesh(sp.geo, sp.mat, sp.n); sp.mesh.frustumCulled = false; sp.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(sp.mesh);
    if (sp.glowGeo) {          // parts that shine by themselves share the animal's place
      sp.glowGeo.setAttribute('aPh', sp.geo.attributes.aPh);
      sp.gmesh = new THREE.InstancedMesh(sp.glowGeo, glowMat(0x777777), sp.n); sp.gmesh.instanceMatrix = sp.mesh.instanceMatrix; sp.gmesh.frustumCulled = false; scene.add(sp.gmesh);
    }
    sp.a = Array.from({ length: sp.n }, () => ({ on: false, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, v: 0, s: 1, alt: 1, retry: 0, tilt: 0 }));
  }
  const jellySp = SP.find((s) => s.name === 'jelly');

  function depthOK(sp, y) { return y > sp.y0 && y < sp.y1 ? sp.dens(y) * sstep(sp.y0, sp.y0 + 250, y) * sstep(sp.y1, sp.y1 - 250, y) : 0; }
  function place(sp, a, c, first, i) {
    a.on = false;
    if (i >= Math.round(sp.n * depthOK(sp, c.y))) { a.retry = 2 + rnd() * 3; return; }          // fewer of them towards the ends of their range
    for (let k = 0; k < 8; k++) {
      const ang = rnd() * TAU, d = sp.R * Math.sqrt(first ? rnd() : 0.36 + 0.64 * rnd());
      let x = c.x + Math.cos(ang) * d, z = c.z + Math.sin(ang) * d;
      if (sp.swarm && sp.hub) { x = sp.hub.x + (rnd() - 0.5) * 6; z = sp.hub.z + (rnd() - 0.5) * 6; }
      const g = hAt(x, z);
      if (sp.where !== 'swim') {
        const sl = slopeAt(x, z);
        if (sp.where === 'mud' && sl > 0.45) continue;
        if (sp.where === 'rock' && sl < 0.35 && rnd() > 0.15) continue;
      }
      a.on = true; a.x = x; a.z = z; a.yaw = rnd() * TAU; a.s = sp.size[0] + rnd() * (sp.size[1] - sp.size[0]);
      a.alt = sp.alt ? sp.alt[0] + rnd() * (sp.alt[1] - sp.alt[0]) : 0;
      a.y = g + a.alt; a.v = sp.v ? sp.v[0] + rnd() * (sp.v[1] - sp.v[0]) : sp.crawl || 0;
      a.tilt = (rnd() - 0.5) * 0.3; a.pitch = 0; a.flash = 0;
      return;
    }
    a.retry = 1;
  }

  // ---- bioluminescence: blue sparks where you stir the water (your boots, your thrusters), and flashes from animals you touch
  const NSP = 360, spP = new Float32Array(NSP * 3), spC = new Float32Array(NSP * 3), spL = new Float32Array(NSP), spV = new Float32Array(NSP * 3);
  const spGeo = new THREE.BufferGeometry(); spGeo.setAttribute('position', new THREE.BufferAttribute(spP, 3)); spGeo.setAttribute('color', new THREE.BufferAttribute(spC, 3));
  const sparks = new THREE.Points(spGeo, new THREE.PointsMaterial({ size: 0.055, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  sparks.frustumCulled = false; scene.add(sparks);
  let spI = 0, spAcc = 0;
  function spark(x, y, z, k = 1) { const i = spI++ % NSP; spP[i * 3] = x; spP[i * 3 + 1] = y; spP[i * 3 + 2] = z; spL[i] = (0.5 + rnd() * 1.1) * k; spV[i * 3] = (rnd() - 0.5) * 0.15; spV[i * 3 + 1] = 0.02 + rnd() * 0.08; spV[i * 3 + 2] = (rnd() - 0.5) * 0.15; }

  let bait = [];
  let first = true; const lastC = { x: 1e9, z: 1e9 };
  // small lights on the mud, in drifts: seen only once your own lamp is out
  const NG = 900, gP = new Float32Array(NG * 3), gC = new Float32Array(NG * 3), gK = new Float32Array(NG), gGeo = new THREE.BufferGeometry(); let gx = 1e9, gz = 1e9, dark = 0;
  gGeo.setAttribute('position', new THREE.BufferAttribute(gP, 3)); gGeo.setAttribute('color', new THREE.BufferAttribute(gC, 3));
  const embers = new THREE.Points(gGeo, new THREE.PointsMaterial({ size: 0.13, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, map: (() => { const cv = document.createElement('canvas'); cv.width = cv.height = 32; const g = cv.getContext('2d'), q = g.createRadialGradient(16, 16, 0, 16, 16, 16); q.addColorStop(0, '#fff'); q.addColorStop(0.25, 'rgba(255,255,255,.55)'); q.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = q; g.fillRect(0, 0, 32, 32); return new THREE.CanvasTexture(cv); })() }));
  embers.frustumCulled = false; embers.visible = false; scene.add(embers);
  const hash = (a, b, c) => { const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return v - Math.floor(v); };
  function sowEmbers(c) {          // the same lights in the same places, whichever way you come
    gx = c.x; gz = c.z; let n = 0; const S = 8, R = 6, ci = Math.floor(c.x / S), cj = Math.floor(c.z / S);
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) { const a = ci + i, b = cj + j, m = Math.floor(Math.pow(hash(a, b, 1), 2.6) * 26); const ox = hash(a, b, 2) * S, oz = hash(a, b, 3) * S;
      for (let k = 0; k < m && n < NG; k++) { const x = a * S + ox + (hash(a, b, k + 10) - 0.5) * 7, z = b * S + oz + (hash(a, b, k + 50) - 0.5) * 7; gP[n * 3] = x; gP[n * 3 + 1] = hAt(x, z) + 0.05 + 0.25 * Math.pow(hash(a, b, k + 90), 4); gP[n * 3 + 2] = z; gK[n] = hash(a, b, k + 130); n++; } }
    gGeo.setDrawRange(0, n); gGeo.attributes.position.needsUpdate = true;
  }
  function update(dt, t, c, stir, lampOff = false) {
    uT.value = t; dt = Math.min(dt, 0.1);
    if (Math.hypot(c.x - lastC.x, c.z - lastC.z) > 15) { first = true; for (const sp of SP) for (const a of sp.a) { a.on = false; a.retry = 0; } }          // jumped somewhere new: fill the whole ring at once
    lastC.x = c.x; lastC.z = c.z;
    for (const sp of SP) {
      if (sp.swarm) {          // amphipods gather on anything that has sunk; otherwise they roam in a loose swarm near you
        const b = bait.find((q) => Math.hypot(q.x - c.x, q.z - c.z) < 40);
        if (b && (!sp.hub || sp.hub !== b.hub)) { b.hub = b.hub || { x: b.x, z: b.z }; sp.hub = b.hub; for (const a of sp.a) a.retry = Math.min(a.retry, rnd()); for (const a of sp.a) if (a.on && rnd() < 0.7) a.on = false; }
        else if (!b && (!sp.hub || Math.hypot(sp.hub.x - c.x, sp.hub.z - c.z) > 14)) { const ang = rnd() * TAU, d = first ? 3 : 8; sp.hub = { x: c.x + Math.cos(ang) * d, z: c.z + Math.sin(ang) * d }; }
      }
      for (let i = 0; i < sp.n; i++) {
        const a = sp.a[i];
        if (!a.on) { if ((a.retry -= dt) <= 0) place(sp, a, c, first, i); }
        else if (Math.hypot(a.x - c.x, a.z - c.z) > sp.R * 1.25) place(sp, a, c, false, i);
        if (!a.on) { _m.makeScale(0, 0, 0); sp.mesh.setMatrixAt(i, _m); continue; }
        if (sp.where === 'swim') {
          // wander: turn a little at random, hold a height above the bottom, shy away from the diver
          a.yaw += (Math.sin(t * 0.37 + i * 7.1) + Math.sin(t * 0.83 + i * 3.3)) * sp.turn * dt;
          if (sp.swarm && sp.hub) { const dx = sp.hub.x - a.x, dz = sp.hub.z - a.z; if (dx * dx + dz * dz > 9) { let d = Math.atan2(dx, dz) - a.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); a.yaw += d * dt * 2.5; } a.yaw += (rnd() - 0.5) * 6 * dt; }
          const dx = a.x - c.x, dz = a.z - c.z, dd = Math.hypot(dx, dz);
          if (dd < 1.6 && !sp.drift) { let d = Math.atan2(dx, dz) - a.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); a.yaw += d * dt * 3; a.flash = 1; }
          const sp2 = sp.drift ? 0.3 : 1;
          a.x += Math.sin(a.yaw) * a.v * dt * sp2; a.z += Math.cos(a.yaw) * a.v * dt * sp2;
          const g = hAt(a.x, a.z), ty = g + a.alt + (sp.drift ? Math.sin(t * 0.3 + i) * 0.4 : 0), vy = clamp((ty - a.y) * 0.6, -0.3, 0.3);
          a.y += vy * dt; if (a.y < g + 0.03) a.y = g + 0.03;
          a.pitch += (clamp(-vy / Math.max(a.v, 0.05), -0.6, 0.6) - a.pitch) * Math.min(1, dt * 2);
          _e.set(sp.drift ? a.tilt : a.pitch, sp.drift ? 0 : a.yaw, sp.drift ? a.tilt * 0.7 : 0);
        } else {
          if (sp.crawl) { a.yaw += Math.sin(t * 0.1 + i) * 0.1 * dt; a.x += Math.sin(a.yaw) * a.v * dt; a.z += Math.cos(a.yaw) * a.v * dt; }
          a.y = hAt(a.x, a.z) - 0.01;
          _e.set(a.tilt * 0.4, a.yaw, a.tilt * 0.3);
        }
        a.flash = Math.max(0, (a.flash || 0) - dt * 0.8);
        _q.setFromEuler(_e); _s.setScalar(a.s); _p.set(a.x, a.y, a.z);
        _m.compose(_p, _q, _s); sp.mesh.setMatrixAt(i, _m);
        if (a.flash > 0.9 && sp.where === 'swim' && rnd() < 0.3) for (let k = 0; k < 3; k++) spark(a.x + (rnd() - 0.5) * 0.3, a.y + (rnd() - 0.5) * 0.3, a.z + (rnd() - 0.5) * 0.3, 0.7);
      }
      sp.mesh.instanceMatrix.needsUpdate = true;
    }
    first = false;
    // the comb rows shimmer; jellies glow a slow blue when something brushes them
    const cs = SP.find((s) => s.name === 'comb jelly'); if (cs.gmesh) cs.gmesh.material.color.setScalar(0.45 + 0.35 * Math.sin(t * 3.0));
    let jf = 0; for (const a of jellySp.a) if (a.on) jf = Math.max(jf, a.flash || 0, 1 - clamp(Math.hypot(a.x - c.x, a.y - c.y - 1, a.z - c.z) / 3, 0, 1));
    jellySp.mat.emissive.setRGB(0.13 + 0.15 * jf, 0.03 + 0.25 * jf, 0.05 + 0.9 * jf);
    // with the lamp out, your eyes find what the lamp drowned: most things down here carry a little light of their own
    dark += ((lampOff ? 1 : 0) - dark) * Math.min(1, dt * 0.5);
    for (const sp of SP) { if (sp === jellySp || !sp.mat || !sp.mat.emissive) continue; let f = 0; for (const a of sp.a || []) if (a.on) f = Math.max(f, a.flash || 0); const k = dark * (0.34 + 0.16 * Math.sin(t * 0.9 + sp.n) + 0.60 * f); sp.mat.emissive.setRGB(0.10 * k, 0.75 * k, 1.0 * k); }
    if (dark > 0.4 && rnd() < dt * 1.6) { const a = rnd() * TAU, r = 4 + rnd() * 16, n = 12 + rnd() * 26, x = c.x + Math.cos(a) * r, z = c.z + Math.sin(a) * r, y = Math.max(hAt(x, z) + 0.4, c.y + rnd() * 7 - 1); for (let k = 0; k < n; k++) spark(x + (rnd() - 0.5) * 1.6, y + (rnd() - 0.5) * 1.2, z + (rnd() - 0.5) * 1.6, 1.3); }          // something out there flashes back
    embers.visible = dark > 0.02;
    if (embers.visible) {
      if (Math.hypot(c.x - gx, c.z - gz) > 8) sowEmbers(c);
      for (let i = 0; i < gGeo.drawRange.count; i++) { const d = Math.hypot(gP[i * 3] - c.x, gP[i * 3 + 2] - c.z), near = d < 2.5 ? 1.6 : 1, k = dark * near * Math.exp(-d * 0.045) * (0.30 + 0.70 * Math.pow(0.5 + 0.5 * Math.sin(t * (0.5 + gK[i]) + gK[i] * 40), 2)); gC[i * 3] = 0.10 * k; gC[i * 3 + 1] = (0.55 + 0.35 * gK[i]) * k; gC[i * 3 + 2] = (1.0 - 0.35 * gK[i]) * k; }
      gGeo.attributes.color.needsUpdate = true;
    }
    // sparks: a few with every step, a stream from the thrusters
    spAcc += dt * (stir === 2 ? 70 : stir === 1 ? 14 : 0);
    while (spAcc >= 1) { spAcc -= 1; spark(c.x + (rnd() - 0.5) * 0.9, c.y + rnd() * (stir === 2 ? 0.6 : 0.3), c.z + (rnd() - 0.5) * 0.9, stir === 2 ? 1.2 : 1); }
    for (let i = 0; i < NSP; i++) {
      if (spL[i] <= 0) { spC[i * 3] = spC[i * 3 + 1] = spC[i * 3 + 2] = 0; continue; }
      spL[i] -= dt; const k = clamp(spL[i], 0, 1) * (0.6 + 0.4 * Math.sin(t * 23 + i));
      spP[i * 3] += spV[i * 3] * dt; spP[i * 3 + 1] += spV[i * 3 + 1] * dt; spP[i * 3 + 2] += spV[i * 3 + 2] * dt;
      spC[i * 3] = 0.12 * k; spC[i * 3 + 1] = 0.55 * k; spC[i * 3 + 2] = 1.0 * k;
    }
    spGeo.attributes.position.needsUpdate = true; spGeo.attributes.color.needsUpdate = true;
  }
  // what is in the lamp: the nearest animal in front of you, for the HUD
  function spotted(c, dir) {
    let best = null, bs = 0;
    for (const sp of SP) for (const a of sp.a) {
      if (!a.on) continue;
      const dx = a.x - c.x, dy = a.y - c.y, dz = a.z - c.z, d = Math.hypot(dx, dy, dz);
      if (d > 9 || d < 0.3) continue;
      const cos = (dx * dir.x + dy * dir.y + dz * dir.z) / d, sc = (cos - 0.9) * 10 / (0.5 + d) * (0.3 + a.s);
      if (cos > 0.9 && sc > bs) { bs = sc; best = sp; }
    }
    return best;
  }
  return { update, spotted, species: SP, setBait: (b) => { bait = b; } };
}

// ───────── things that sank. The bag is real: one was photographed on the floor of the Mariana Trench at 10 898 m.
// The whale and the ship are made up: whales do sink and feed the bottom for decades, but none has been found this deep;
// the deepest wreck yet found, the destroyer USS Samuel B. Roberts, lies at 6 865 m in the Philippine Trench.
export function makeWrecks(THREE, scene, hAt, route, U) {
  const TAU = Math.PI * 2;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const M = () => new THREE.Matrix4(), T = (x, y, z) => M().makeTranslation(x, y, z), S3 = (x, y, z) => M().makeScale(x, y, z);
  const RX = (a) => M().makeRotationX(a), RY = (a) => M().makeRotationY(a), RZ = (a) => M().makeRotationZ(a), mul = (...ms) => ms.reduce((a, b) => a.multiply(b), M());
  function part(g, col, m, jit = 0) {
    if (m) g.applyMatrix4(m);
    g = g.index ? g.toNonIndexed() : g;
    const n = g.attributes.position.count, c = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 3) { const k = 1 - jit * rnd(); for (let j = 0; j < 3; j++) { c[(i + j) * 3] = col[0] * k; c[(i + j) * 3 + 1] = col[1] * k; c[(i + j) * 3 + 2] = col[2] * k; } }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); if (!g.attributes.normal) g.computeVertexNormals();
    return g;
  }
  function merge(parts) {
    let n = 0; for (const g of parts) n += g.attributes.position.count;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0;
    for (const g of parts) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); C.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3));
    return g;
  }
  // the same sonar as the ground's, so a wreck shows up on a ping as a ghost in the contours
  function mat(o) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: o.rough ?? 0.85, metalness: o.metal ?? 0, side: o.side ?? THREE.FrontSide, transparent: !!o.opacity, opacity: o.opacity ?? 1 });
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uPing = U.uPing; sh.uniforms.uTime = U.uTime;
      sh.vertexShader = 'varying vec3 vSeaW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvSeaW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = 'varying vec3 vSeaW; uniform vec4 uPing; uniform float uTime;\n' + sh.fragmentShader.replace('#include <fog_fragment>', `#include <fog_fragment>
  { float age = uTime - uPing.w, r = length(vSeaW - uPing.xyz), tr = age * 1500.0;
    if (age > 0.0 && age < 9.0) { float since = max(age - r / 1500.0, 0.0), k = smoothstep(tr + 40.0, tr - 10.0, r) * exp(-since * 0.5) * (1.0 - smoothstep(2600.0, 4000.0, r));
      float line = 1.0 - smoothstep(0.0, 0.3, abs(mod(vSeaW.y + 2.5, 5.0) - 2.5));
      gl_FragColor.rgb += vec3(0.08, 0.80, 0.74) * k * smoothstep(3.0, 15.0, r) * (0.012 + 0.07 * line + 0.25 * exp(-abs(r - tr) / 30.0)); } }`);
    };
    m.customProgramCacheKey = () => 'wreck' + (o.opacity || '');
    return m;
  }
  const near = (h) => route.reduce((b, q) => (Math.abs(q.y - h) < Math.abs(b.y - h) ? q : b), route[0]);
  const slope = (x, z) => Math.hypot(hAt(x + 2, z) - hAt(x - 2, z), hAt(x, z + 2) - hAt(x, z - 2)) / 4;
  function site(h, side, maxSl) {          // a flat enough spot beside the route
    const q = near(h), i = route.indexOf(q), q2 = route[Math.min(i + 1, route.length - 1)], ux = q2.x - q.x, uz = q2.z - q.z, l = Math.hypot(ux, uz) || 1;
    let best = null, bs = 1e9;
    for (let k = 0; k < 40; k++) { const o = side * (0.6 + 0.8 * rnd()), a = (rnd() - 0.5) * 60, x = q.x - (uz / l) * o + (ux / l) * a, z = q.z + (ux / l) * o + (uz / l) * a, s = slope(x, z); if (s < bs) { bs = s; best = { x, z }; } if (s < maxSl) break; }
    best.y = hAt(best.x, best.z); best.yaw = Math.atan2(ux, uz) + (rnd() - 0.5) * 1.4; return best;
  }
  function seat(mesh, p, len) {             // lay it on the ground: tilt to the slope along and across it
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw), h1 = hAt(p.x + fx * len / 2, p.z + fz * len / 2), h0 = hAt(p.x - fx * len / 2, p.z - fz * len / 2);
    const sx = Math.cos(p.yaw), sz = -Math.sin(p.yaw), w1 = hAt(p.x + sx * 2, p.z + sz * 2), w0 = hAt(p.x - sx * 2, p.z - sz * 2);
    mesh.position.set(p.x, Math.min(p.y, (h0 + h1) / 2), p.z);
    mesh.rotation.set(-Math.atan2(h1 - h0, len), p.yaw, Math.atan2(w1 - w0, 4) + (p.roll || 0), 'YXZ');
    scene.add(mesh);
  }
  const sites = [], solids = [];

  // ---- the plastic bag: crumpled, half full of mud
  {
    const g = new THREE.PlaneGeometry(0.5, 0.42, 10, 8), P = g.attributes.position;
    for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i); P.setZ(i, 0.04 * Math.sin(x * 31 + y * 17) + 0.03 * Math.sin(y * 45) + 0.06 * Math.exp(-(x * x + y * y) * 20)); }
    g.computeVertexNormals(); g.applyMatrix4(RX(-Math.PI / 2));
    const c = new Float32Array(P.count * 3); for (let i = 0; i < P.count; i++) { const band = Math.abs(g.attributes.position.getZ(i) + 0.06) < 0.03; c.set(band ? [0.75, 0.12, 0.10] : [0.92, 0.92, 0.88], i * 3); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    const p = site(-10950, 9, 0.1), m = new THREE.Mesh(g, mat({ opacity: 0.8, side: THREE.DoubleSide, rough: 0.4 })); p.y += 0.04;
    seat(m, p, 0.5);
    sites.push({ name: 'Plastic bag', x: p.x, z: p.z, r: 6, info: 'A plastic bag. This one is placed by the game, but a real one was photographed on the floor of the Mariana Trench at 10 898 m: our rubbish has reached the deepest place on Earth' });
  }

  // ---- a whale skeleton, about 14 m long, picked clean and settling into the mud
  {
    const bone = [0.80, 0.76, 0.64], parts = [];
    parts.push(part(new THREE.SphereGeometry(1, 18, 10), bone, mul(T(0, 0.45, 5.6), S3(1.25, 0.45, 2.1)), 0.15));          // the skull
    parts.push(part(new THREE.ConeGeometry(0.75, 2.6, 12), bone, mul(T(0, 0.35, 8.6), RX(Math.PI / 2), S3(1, 1, 0.45)), 0.15));          // the rostrum
    for (const s of [-1, 1]) parts.push(part(new THREE.TorusGeometry(6.5, 0.14, 6, 24, 0.62), bone, mul(T(s * 1.2 - s * 6.5 * Math.cos(0.31), 0.12, 6.0), RX(Math.PI / 2), RZ(s > 0 ? Math.PI - 0.31 : -0.31)), 0.15));   // the jaws, fallen open
    const NV = 36;
    for (let i = 0; i < NV; i++) {
      const t = i / (NV - 1), z = 3.6 - t * 10.8, x = 0.5 * Math.sin(t * 3.3), r = 0.24 * (1 - 0.7 * t) + 0.04, y = r + 0.05;
      if (i > 26 && rnd() < 0.35) continue;          // a few tail bones have gone
      parts.push(part(new THREE.CylinderGeometry(r, r, 0.22, 10), bone, mul(T(x, y, z), RX(Math.PI / 2)), 0.2));
      if (t < 0.7) { parts.push(part(new THREE.CylinderGeometry(0.02, 0.035, r * 1.7, 5), bone, mul(T(x, y + r * 1.5, z - r * 0.4), RX(-0.5)), 0.2)); parts.push(part(new THREE.CylinderGeometry(0.02, 0.03, r * 2.8, 5), bone, mul(T(x, y, z), RZ(Math.PI / 2)), 0.2)); }
      if (i < 13) for (const s of [-1, 1]) {          // the ribs, splayed out flat as the body went
        const a = s * (0.9 + 0.25 * rnd());
        parts.push(part(new THREE.TorusGeometry(1.5 - i * 0.05, 0.05, 5, 14, 1.9), bone, mul(T(x, y + 0.1, z - 0.2), RY(a), RX(-0.25), RZ(s > 0 ? 0.6 : Math.PI - 2.5)), 0.2));
      }
    }
    for (const s of [-1, 1]) parts.push(part(new THREE.SphereGeometry(0.6, 10, 6), bone, mul(T(s * 1.6, 0.08, 3.0), RY(s * 0.4), S3(0.8, 0.07, 1)), 0.2));          // shoulder blades
    // bacterial mats round it, where the mud is rich with what the whale left
    for (let k = 0; k < 14; k++) parts.push(part(new THREE.CircleGeometry(0.4 + rnd() * 0.9, 12), [0.86, 0.84, 0.70], mul(T((rnd() - 0.5) * 5, 0.03, 4 - rnd() * 11), RX(-Math.PI / 2)), 0.25));
    const p = site(-10700, 24, 0.12), m = new THREE.Mesh(merge(parts), mat({ rough: 0.9 }));
    p.y -= 0.12; seat(m, p, 14);
    sites.push({ name: 'Whale skeleton', x: p.x, z: p.z, r: 14, bait: true, info: 'A whale skeleton (made up for the game). Dead whales do sink, and feed the animals of the deep for decades; none has been found this deep yet' });
  }

  // ---- a steel freighter, about 46 m long, settled upright with a list, rusted, half buried
  {
    const L = 46, B = 4.2, D = 6.0, NS = 40, NR = 18, P = [], C = [], I = [];
    const halfW = (z) => { const t = z / (L / 2); return B * (t > 0.45 ? Math.sqrt(Math.max(0, 1 - ((t - 0.45) / 0.57) ** 2)) : t < -0.8 ? 0.6 + 0.4 * Math.sqrt(Math.max(0, 1 - ((t + 0.8) / 0.22) ** 2)) : 1); };
    const ring = []; for (let j = 0; j <= NR; j++) { const u = j / NR; ring.push(u < 0.5 ? [-1, u * 2] : [1, (1 - u) * 2]); }       // port side up, starboard side down
    for (let s = 0; s <= NS; s++) {
      const z = -L / 2 + (s / NS) * L, w = Math.max(0.05, halfW(z)), sheer = 0.6 * ((z / (L / 2)) ** 2);
      for (const [side, v] of ring) {
        const y = v * (D + sheer) / 1, f = 0.35 + 0.65 * Math.sqrt(Math.min(1, y / 2.2));
        P.push(side * w * f, y, z);
        const k = 0.75 + 0.5 * rnd(), red = y < 2.6;
        C.push(...(red ? [0.34 * k, 0.11 * k, 0.07 * k] : [0.24 * k, 0.15 * k, 0.10 * k]));
      }
    }
    const R1 = NR + 1;
    for (let s = 0; s < NS; s++) for (let j = 0; j < NR; j++) { const a = s * R1 + j, b = a + R1; I.push(a, b, a + 1, b, b + 1, a + 1); }
    // the deck, and a transom at the stern
    const deck0 = P.length / 3;
    for (let s = 0; s <= NS; s++) { const z = -L / 2 + (s / NS) * L, w = Math.max(0.05, halfW(z)) * 0.98, y = D + 0.6 * ((z / (L / 2)) ** 2) - 0.05; P.push(-w, y, z, w, y, z); const k = 0.7 + 0.4 * rnd(); C.push(0.20 * k, 0.15 * k, 0.11 * k, 0.20 * k, 0.15 * k, 0.11 * k); }
    for (let s = 0; s < NS; s++) { const a = deck0 + s * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    for (let j = 1; j < NR - 1; j++) I.push(0, j + 1, j);
    let hull = new THREE.BufferGeometry(); hull.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); hull.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); hull.setIndex(I);
    hull = hull.toNonIndexed(); hull.computeVertexNormals();
    const rust = [0.30, 0.19, 0.12], parts = [hull];
    parts.push(part(new THREE.BoxGeometry(6.2, 3.2, 7), rust, T(0, D + 1.6, -12), 0.4));            // the aft house
    parts.push(part(new THREE.BoxGeometry(5.4, 2.6, 3.4), rust, T(0, D + 4.5, -11.5), 0.4));
    parts.push(part(new THREE.BoxGeometry(6.4, 2.8, 4), rust, T(0, D + 1.4, 4), 0.4));              // the bridge
    parts.push(part(new THREE.BoxGeometry(4.4, 1.6, 3), [0.36, 0.30, 0.24], T(0, D + 3.6, 4), 0.4));
    parts.push(part(new THREE.CylinderGeometry(0.9, 1.0, 4.2, 14, 1, true), [0.16, 0.10, 0.07], mul(T(0, D + 6.4, -14), RX(-0.12)), 0.3));      // funnel
    for (const z of [-3, 11, 17]) parts.push(part(new THREE.BoxGeometry(3.6, 0.7, 4.2), [0.22, 0.16, 0.11], T(0, D + 0.35, z), 0.4));      // hatches
    parts.push(part(new THREE.CylinderGeometry(0.18, 0.25, 11, 8), rust, T(0, D + 5.5, 14), 0.3));                    // the foremast
    parts.push(part(new THREE.CylinderGeometry(0.16, 0.22, 4.5, 8), rust, mul(T(0.6, D + 2.0, -5), RZ(0.5)), 0.3));    // the mainmast, snapped
    parts.push(part(new THREE.CylinderGeometry(0.14, 0.14, 6, 8), rust, mul(T(4.5, 0.3, -6), RZ(Math.PI / 2 - 0.1), RY(0.3)), 0.3));      // and its top, on the bottom beside her
    for (let k = 0; k < 26; k++) parts.push(part(new THREE.ConeGeometry(0.05 + rnd() * 0.08, 0.4 + rnd() * 0.8, 5), [0.45, 0.22, 0.10], mul(T((rnd() < 0.5 ? -1 : 1) * (B - 0.1), D - 0.3 - rnd() * 0.6, (rnd() - 0.5) * L * 0.8), RX(Math.PI)), 0.3));   // rusticles
    for (let k = 0; k < 9; k++) parts.push(part(new THREE.BoxGeometry(0.8 + rnd(), 0.6 + rnd() * 0.6, 0.8 + rnd()), [0.22, 0.17, 0.12], mul(T((rnd() < 0.5 ? -1 : 1) * (B + 2 + rnd() * 6), 0.2, (rnd() - 0.5) * L), RY(rnd() * 3)), 0.4));   // spilled cargo
    const p = site(-8900, 42, 0.12); p.roll = 0.17;
    const m = new THREE.Mesh(merge(parts), mat({ rough: 0.75, metal: 0.25, side: THREE.DoubleSide }));
    p.y -= 1.6; seat(m, p, L);
    // what grows on her glows: enough to make out the shape of a ship from the edge of the lamp
    { const g = new THREE.SphereGeometry(0.16, 8, 6), gm = new THREE.MeshBasicMaterial({ color: 0x4fd8c8, fog: false }), im = new THREE.InstancedMesh(g, gm, 90), o = new THREE.Object3D();
      for (let k = 0; k < 90; k++) { const v = (k / 89 - 0.5) * L, side = k % 3; o.position.set(side === 2 ? 0 : (side ? 1 : -1) * B * Math.sqrt(Math.max(0.05, 1 - Math.pow(2 * v / L, 4))), side === 2 ? D + 0.4 + (Math.abs(v - 14 * Math.sign(1)) < 1 ? 6 : 0) : D + 0.1, v); o.scale.setScalar(0.5 + rnd()); o.updateMatrix(); im.setMatrixAt(k, o.matrix); }
      im.frustumCulled = false; m.add(im); const l1 = new THREE.PointLight(0x58d8c8, 60, 30, 1.6); l1.position.set(B + 5, D + 5, 8); m.add(l1); }
    solids.push({ x: p.x, z: p.z, yaw: p.yaw, hw: B + 0.4, hl: L / 2 + 0.4, top: p.y + D + 1.6 });
    sites.push({ name: 'Shipwreck', x: p.x, z: p.z, r: 40, bait: true, info: 'A shipwreck (made up for the game). The deepest wreck yet found, the destroyer USS Samuel B. Roberts, lies at 6 865 m in the Philippine Trench, a little higher than here' });
  }
  for (const s of sites) s.y = hAt(s.x, s.z);
  // keep the climber out of the hull
  function push(p, r) {
    let hit = false;
    for (const o of solids) {
      if (p.y > o.top) continue;
      const dx = p.x - o.x, dz = p.z - o.z, c = Math.cos(o.yaw), s = Math.sin(o.yaw), u = dx * c - dz * s, v = dx * s + dz * c;      // u across, v along
      const eu = o.hw + r - Math.abs(u), ev = o.hl + r - Math.abs(v);
      if (eu > 0 && ev > 0) { hit = true; let nu = u, nv = v; if (eu < ev) nu = Math.sign(u || 1) * (o.hw + r); else nv = Math.sign(v || 1) * (o.hl + r); p.x = o.x + nu * c + nv * s; p.z = o.z - nu * s + nv * c; }
    }
    return hit;
  }
  return { sites, push };
}
