// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// Finding the trail. The way is worked out on the real ground: along the mapped footpaths where there are any, over easy ground where there is a
// choice, up a cliff only where there is no way round it, and never down one. Then posts are set along it so that each stands at the end of a
// line you can walk (or climb) straight from the last.

// env: h(x, z) height, slope(x, z) degrees, wet(x, z), trail(x, z) → 0..1 (1: on a mapped path), off(x, z) → extra cost per metre, size
export function findTrail(a, b, env, step, pad) {
  const x0 = Math.max(40, Math.min(a[0], b[0]) - pad), z0 = Math.max(40, Math.min(a[1], b[1]) - pad), x1 = Math.min(env.size - 40, Math.max(a[0], b[0]) + pad), z1 = Math.min(env.size - 40, Math.max(a[1], b[1]) + pad);
  const W = Math.ceil((x1 - x0) / step) + 1, H = Math.ceil((z1 - z0) / step) + 1, N = W * H, ux = b[0] - a[0], uz = b[1] - a[1], ul = Math.hypot(ux, uz) || 1;
  const cost = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), K = new Float32Array(N).fill(-1), Y = new Float32Array(N), SL = new Uint8Array(N);
  const X = (n) => x0 + (n % W) * step, Z = (n) => z0 + Math.floor(n / W) * step, id = (p) => Math.round((p[1] - z0) / step) * W + Math.round((p[0] - x0) / step);
  const look = (n) => {          // what a metre of this ground costs
    const x = X(n), z = Z(n), s = env.slope(x, z), across = Math.abs((x - a[0]) * uz - (z - a[1]) * ux) / ul; Y[n] = env.h(x, z); SL[n] = Math.min(90, s);
    let k = s < 16 ? 1 : s < 33 ? 1 + (s - 16) * 0.045 : s < 48 ? 2.2 + (s - 33) * 0.16 : 5.5 + (s - 48) * 0.45;
    k *= 1 - 0.62 * env.trail(x, z); if (env.off) k += env.off(x, z);
    if (across > pad) k += 50; if (env.wet(x, z)) k += 400;
    K[n] = k;
  };
  const hk = [], hn = [];          // a heap: costs and cells
  const push = (k, n) => { let i = hk.length; hk.push(k); hn.push(n); while (i) { const j = (i - 1) >> 1; if (hk[j] <= k) break; hk[i] = hk[j]; hn[i] = hn[j]; i = j; } hk[i] = k; hn[i] = n; };
  const pop = () => { const n = hn[0], k = hk.pop(), m = hn.pop(), L = hk.length; if (L) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= L) break; if (c + 1 < L && hk[c + 1] < hk[c]) c++; if (hk[c] >= k) break; hk[i] = hk[c]; hn[i] = hn[c]; i = c; } hk[i] = k; hn[i] = m; } return n; };
  const s = id(a), e = id(b), ex = X(e), ez = Z(e), guess = (n) => Math.hypot(X(n) - ex, Z(n) - ez) * 0.38, done = new Uint8Array(N);
  look(s); cost[s] = 0; push(guess(s), s);
  while (hk.length) {
    const n = pop(); if (n === e) break; if (done[n]) continue; done[n] = 1;
    const i = n % W, j = (n - i) / W;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const u = i + di, v = j + dj; if ((!di && !dj) || u < 0 || v < 0 || u >= W || v >= H) continue;
      const m = v * W + u; if (done[m]) continue; if (K[m] < 0) look(m);
      const d = step * (di && dj ? 1.4142 : 1), g = (Y[m] - Y[n]) / d, sl = Math.max(SL[n], SL[m]);
      let w = (K[n] + K[m]) * 0.5 * d * Math.sqrt(1 + g * g);
      if (g < -0.12) w += d * 3 * (-g - 0.12);                    // height given away has to be won back
      if (g < -0.40) w += d * 40 * (-g - 0.40) * (sl > 40 ? 3 : 1);          // and nobody marks a trail down a drop
      if (sl > 44 && Math.abs(g) < 0.5) w += d * 2.5;                // across a wall is worse than up it
      const c = cost[n] + w; if (c < cost[m]) { cost[m] = c; from[m] = n; push(c + guess(m), m); }
    }
  }
  const P = []; for (let n = e; n >= 0; n = from[n]) { P.push({ x: X(n), z: Z(n) }); if (n === s) break; } P.reverse();
  P[0] = { x: a[0], z: a[1] }; P[P.length - 1] = { x: b[0], z: b[1] };
  for (let k = 0; k < 2; k++) for (let i = 1; i < P.length - 1; i++) { P[i] = { x: (P[i - 1].x + P[i].x * 2 + P[i + 1].x) / 4, z: (P[i - 1].z + P[i].z * 2 + P[i + 1].z) / 4 }; }          // rub off the corners of the grid
  return P;
}

// The worst of the straight line from p to q: how steeply it goes down over a few metres, and whether it gets wet.
export function worstDrop(p, q, env) {
  const L = Math.hypot(q.x - p.x, q.z - p.z), n = Math.max(2, Math.ceil(L / 3)), hs = []; let bad = 0;
  for (let i = 0; i <= n; i++) { const x = p.x + (q.x - p.x) * i / n, z = p.z + (q.z - p.z) * i / n; if (env.wet(x, z)) return 9; hs.push(env.h(x, z)); if (i > 1) bad = Math.max(bad, (hs[i - 2] - hs[i]) / (2 * L / n)); }
  return bad;
}
export function setPosts(P, env, far, near, stray) {
  const out = [P[0]]; let i = 0;
  while (i < P.length - 1) {
    let j = i + 1, pick = i + 1, run = 0, pathDrop = 0;
    for (; j < P.length; j++) {
      run += Math.hypot(P[j].x - P[j - 1].x, P[j].z - P[j - 1].z); pathDrop = Math.max(pathDrop, worstDrop(P[j - 1], P[j], env));
      if (run > far * 1.25) break;
      const A = P[i], B = P[j], l = Math.hypot(B.x - A.x, B.z - A.z) || 1; if (l > far) break;
      let dev = 0; for (let k = i + 1; k < j; k++) dev = Math.max(dev, Math.abs((P[k].x - A.x) * (B.z - A.z) - (P[k].z - A.z) * (B.x - A.x)) / l);
      if (run <= near || (dev < stray && worstDrop(A, B, env) <= Math.max(0.55, pathDrop + 0.05))) pick = j; else if (dev > stray * 2) break;
    }
    i = pick; out.push(P[i]);
  }
  return out;
}
