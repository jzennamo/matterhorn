// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// Two more games on the same ground. Rescue (Matterhorn): find a hurt climber above the Hörnli hut and bring them down before the storm.
// Hunted (every world): the night is full of things that circle and charge; a flare drives one off, and one burning on the ground keeps them back.
// Neither touches the saved climb or the logbook. main.js owns the world and calls in here: begin, update, hud, action, key, rate, died.
export function makeModes(x) {
  const { THREE: T, S, CFG, U, $, toast, clamp, lerp, store, WID } = x;
  const M = { kind: 'climb', over: false };
  const rnd = (a, b) => a + Math.random() * (b - a), pick = (a) => a[(Math.random() * a.length) | 0];
  const mmss = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const fmtD = (d) => (d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`);
  const KEY = x.isTouch ? 'Tap' : 'Press';
  const _v = new T.Vector3(), _w = new T.Vector3();
  const readBest = (k) => { try { return JSON.parse(store.get(k) || 'null'); } catch (e) { return null; } };

  // ───────────── flares: the pistol's, and the casualty's signal ─────────────
  const FL = { pool: [], lights: [], ready: false };
  function glowTex() {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,.55)'); r.addColorStop(0.5, 'rgba(255,255,255,.13)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t;
  }
  function flareInit() {
    if (FL.ready) return; FL.ready = true; const tex = glowTex();
    for (let i = 0; i < 7; i++) {
      const g = new T.Group(), core = new T.Mesh(new T.SphereGeometry(0.11, 8, 6), new T.MeshBasicMaterial({ color: 0xffe2c4, fog: false }));
      const halo = new T.Sprite(new T.SpriteMaterial({ map: tex, color: 0xff4a26, blending: T.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
      g.add(core, halo); g.visible = false; x.scene.add(g);
      FL.pool.push({ g, halo, on: false, air: false, p: g.position, v: new T.Vector3(), t: 0, life: 0, mine: true, born: 0 });
    }
    for (let i = 0; i < 2; i++) { const l = new T.PointLight(0xff5a30, 0, 46, 1.5); x.scene.add(l); FL.lights.push(l); }          // made once: a change in the number of lights would rebuild every figure's shader
  }
  function flareShoot(from, vel, mine) {
    let f = FL.pool.find((q) => !q.on); if (!f) f = FL.pool.reduce((a, b) => (a.born < b.born ? a : b));
    f.on = true; f.air = true; f.p.copy(from); f.v.copy(vel); f.t = 0; f.life = 7; f.mine = mine; f.born = S.t; f.g.visible = true; return f;
  }
  const flareOff = (f) => { f.on = false; f.g.visible = false; };
  function flaresUpdate(dt) {
    const g = 9 * (x.GRAV || 1);
    for (const f of FL.pool) {
      if (!f.on) continue; f.t += dt;
      if (f.air) {
        for (let k = 0; k < 3 && f.air; k++) {
          const h = dt / 3; f.v.y -= g * h; f.p.addScaledVector(f.v, h);
          if (f.mine && M.kind === 'hunted' && hunterHit(f)) { flareOff(f); break; }
          const gy = x.hDraw(f.p.x, f.p.z);
          if (f.p.y <= gy + 0.12) { f.air = false; f.p.y = gy + 0.14; f.life = f.mine ? 10 : 3; f.t = 0; x.sfx.burst('highpass', 3400, 0.6, 0.9, 0.05); }
        }
        if (f.on && f.air && f.t > f.life) flareOff(f);
      } else if (f.t > f.life) flareOff(f);
      if (f.on) { const fade = f.air ? 1 : clamp((f.life - f.t) / 1.5, 0, 1); f.halo.scale.setScalar((f.air ? 4.2 : 7) * fade * (0.85 + 0.3 * Math.sin(S.t * 31 + f.born * 7))); }
    }
    const lit = FL.pool.filter((f) => f.on).sort((a, b) => b.born - a.born);
    FL.lights.forEach((l, i) => { const f = lit[i]; if (f) { l.position.copy(f.p); l.position.y += 0.6; l.intensity = FL.power * (f.air ? 0.7 : clamp((f.life - f.t) / 1.5, 0, 1)) * (0.85 + 0.3 * Math.sin(S.t * 27 + i)); } else l.intensity = 0; });
  }
  FL.power = 60;
  const flaresClear = () => { for (const f of FL.pool) flareOff(f); for (const l of FL.lights) l.intensity = 0; };
  const groundFlares = () => FL.pool.filter((f) => f.on && !f.air && f.mine && f.life - f.t > 0.4);

  // ───────────── Hunted ─────────────
  const NAMES = { matterhorn: ['Yeti', 'yetis', 'The yetis'], olympus: ['Crawler', 'dust crawlers', 'The crawlers'], moon: ['Crawler', 'crawlers', 'The crawlers'], io: ['Crawler', 'sulphur crawlers', 'The crawlers'], trench: ['Stalker', 'stalkers', 'The stalkers'] }[WID] || ['Yeti', 'yetis', 'The yetis'];
  const DAWN = !x.AIRLESS && !x.SEA;          // a night that ends: elsewhere you hold out for the pickup
  const HUNT = 420, FLARES = 6, HBEST = `mh-hunted-${WID}-v1`;
  const H = { list: [], wave: 0, off: 0, shots: 0, left: HUNT, lull: 0, flares: FLARES, reload: 0, trickle: 0, knocks: 0, told: false };
  const BIG = !x.OFF, HR = BIG ? 1.7 : 1.5, HT = BIG ? 3.9 : 2.5;
  function makeHunter() {
    const f = BIG ? x.buildYeti() : x.buildCrawler(WID); f.group.visible = false; x.scene.add(f.group);
    const el = document.createElement('div'); el.className = 'tag yeti'; el.innerHTML = `<b>${NAMES[0]}</b><span></span>`; el.style.opacity = 0; $('tags').appendChild(el);
    return Object.assign(f, { el, pos: new T.Vector3(), heading: 0, state: 'off', phase: 0, t: 0, side: 1, ring: 26, away: 0, cool: 0, dist: 1e9, v: 0 });
  }
  const steep = (X, Z, ax, az) => { const g = x.gradAt(X, Z), gl = Math.hypot(g.x, g.z); return gl > 1.0 && g.x * ax + g.z * az > -0.6 * gl; };          // 45° stops them, unless it is the way down
  function hunterPlace(h) {
    const p = S.pos, SZ = x.SIZE;
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < 200; i++) {
      const a = Math.random() * 6.283, r = rnd(110, 190) + pass * 40, X = clamp(p.x + Math.sin(a) * r, 60, SZ - 60), Z = clamp(p.z + Math.cos(a) * r, 60, SZ - 60), g = x.gradAt(X, Z);
      if (Math.hypot(g.x, g.z) > 0.4 + pass * 0.25 || x.isWater(X, Z) || (pass < 2 && Math.abs(x.hAt(X, Z) - p.y) > 90)) continue;
      h.pos.set(X, x.hDraw(X, Z), Z); h.heading = Math.atan2(p.x - X, p.z - Z); return true;
    }
    return false;
  }
  function spawnWave() {
    H.wave++; const n = Math.min(H.wave, 5);
    for (let i = 0; i < n; i++) {
      let h = H.list.find((q) => q.state === 'off'); if (!h) { if (H.list.length >= 6) break; h = makeHunter(); H.list.push(h); }
      if (!hunterPlace(h)) continue;
      h.state = 'stalk'; h.t = rnd(3, 6) + i * 2.5; h.side = Math.random() < 0.5 ? -1 : 1; h.ring = rnd(20, 30); h.away = 0; h.cool = 0; h.chk = 1.5; h.stuck = 0; h.detT = 0; h.det = 0; h.sx = h.pos.x; h.sz = h.pos.z; h.group.visible = true; h.group.rotation.x = 0;
    }
    x.roar(); toast(H.wave === 1 ? `Something is moving out there. ${x.isTouch ? 'Fire' : 'F or click'} shoots a flare` : `Wave ${H.wave}: ${n} of them`, 3600);
  }
  function hunterHit(f) {
    for (const h of H.list) {
      if (h.state === 'off' || h.state === 'flee') continue;
      if (Math.hypot(f.p.x - h.pos.x, f.p.z - h.pos.z) > HR || f.p.y < h.pos.y - 0.5 || f.p.y > h.pos.y + HT) continue;
      h.state = 'flee'; h.t = 9; H.off++; x.sfx.burst('bandpass', 420, 1.2, 0.7, 0.35); x.sfx.burst('highpass', 2600, 0.7, 0.5, 0.12);
      toast(`Hit. Driven off: ${H.off}`, 1500); return true;
    }
    return false;
  }
  function fire() {
    if (H.reload > 0 || S.fall || S.deep) return;
    if (H.flares <= 0) { toast('Out of flares. Keep moving: you will find another in your pack', 2200); x.sfx.clink(); H.reload = 0.4; return; }
    const cam = x.camera; cam.getWorldDirection(_w); _v.copy(cam.position).addScaledVector(_w, 70);          // aimed at what the cross is on
    const from = _w.set(S.pos.x, S.pos.y + 1.5, S.pos.z); _v.sub(from).normalize().multiplyScalar(62); _v.y += 1.2;
    from.addScaledVector(_v, 0.012); flareShoot(from, _v, true);
    H.flares--; H.shots++; H.reload = 0.8; x.sfx.burst('bandpass', 620, 0.7, 0.28, 0.5); x.sfx.burst('highpass', 3000, 0.6, 1.1, 0.07, 0.05);
  }
  function knock(h) {
    H.knocks++; S.health -= 34; x.flash(0.75); x.sfx.step('land', 2); x.roar();
    for (const q of H.list) if (q.state === 'charge' || q === h) { q.state = 'stalk'; q.t = rnd(4, 7); q.away = q === h ? 3.2 : 1.6; q.cool = 3.5; }
    if (S.health <= 0) { S.health = 1; return huntEnd(false); }
    toast(`${BIG ? 'A yeti' : `A ${NAMES[0].toLowerCase()}`} knocked you down. ${S.health > 34 ? 'You can take one more like that' : 'One more and the night is over'}`, 3200);
  }
  function huntEnd(won) {
    M.over = true; const b = readBest(HBEST) || { off: 0, won: false }, best = H.off > b.off || (won && !b.won);
    if (best) store.set(HBEST, JSON.stringify({ off: Math.max(H.off, b.off), won: won || b.won }));
    const acc = H.shots ? Math.round(100 * H.off / H.shots) : 0, tail = `Driven off: ${H.off}. Waves: ${Math.max(0, H.wave - (won ? 0 : 1))}. Flares fired: ${H.shots} (${acc}% hit). Knocked down: ${H.knocks}.\n${best ? 'Your best night here.' : `Your best here: ${b.off} driven off${b.won ? ', and you have seen the dawn' : ''}.`}`;
    for (const h of H.list) if (h.state !== 'off') { h.state = 'flee'; h.t = 6; }
    if (won) x.showCard(DAWN ? 'First light' : 'Pickup', DAWN ? 'You made it to dawn' : 'You held out', `${DAWN ? `The sky is going grey, and ${NAMES[1]} do not like the light.` : `The lander is down, and ${NAMES[1]} are keeping their distance.`} ${tail}`, 'Another night');
    else x.showCard('Hunted', 'The night got you', `${NAMES[2]} had you down with ${mmss(H.left)} still to go${DAWN ? ' before dawn' : ''}. The hut guardian found you in the morning, sore and embarrassed. ${tail}`, 'Try again');
  }
  function huntBegin() {
    const P = x.POI, s = P[0], f = P[1] || P[3];
    x.teleport([s.x + 8, s.z + 8], [f.x, f.z]); S.pitch = 0.02;
    if (DAWN) { S.hour = 21.5; x.setWeather('clear', false, 500); }
    x.lampOn(); S.warnSleep = S.t + 1e6;          // and no word about sleeping at the hut
    Object.assign(H, { wave: 0, off: 0, shots: 0, left: HUNT, lull: 4, flares: FLARES, reload: 0, trickle: 0, knocks: 0 });
    for (const h of H.list) { h.state = 'off'; h.group.visible = false; h.el.style.opacity = 0; }
    toast(`${DAWN ? 'Night' : 'Dark'}, and you are not alone. Hold out for ${Math.round(HUNT / 60)} minutes${DAWN ? ', until dawn' : ', until the pickup'}. ${FLARES} flares.`, 5200);
  }
  function huntUpdate(dt) {
    H.left -= dt; H.reload = Math.max(0, H.reload - dt);
    if (H.left <= 0) return huntEnd(true);
    if (H.flares < 2) { H.trickle += dt; if (H.trickle > 18) { H.trickle = 0; H.flares++; toast('Another flare from the bottom of your pack', 1800); } } else H.trickle = 0;
    const live = H.list.filter((h) => h.state === 'stalk' || h.state === 'charge');
    if (!live.length) {
      if (H.lull <= 0) { H.lull = 7; if (H.wave) { H.flares = Math.min(FLARES + 2, H.flares + 2); toast(`Wave ${H.wave} driven off. Two more flares. Listen…`, 3200); } }
      else { H.lull -= dt; if (H.lull <= 0) spawnWave(); }
    }
    const pl = S.pos, V = CFG.walk * Math.min(1.42, 1.08 + 0.05 * H.wave), GF = groundFlares(), charging = live.filter((h) => h.state === 'charge').length, SZ = x.SIZE;
    for (const h of H.list) {
      if (h.state === 'off') continue;
      const p = h.pos, dx = pl.x - p.x, dz = pl.z - p.z, d = Math.hypot(dx, dz), toP = Math.atan2(dx, dz); h.dist = Math.hypot(d, pl.y - p.y);
      h.cool = Math.max(0, h.cool - dt); h.away = Math.max(0, h.away - dt);
      let want = toP, speed = V, turn = 5;
      if (h.state === 'flee') { want = toP + Math.PI; speed = V * 1.9; h.t -= dt; if (h.t <= 0 || d > 230) { h.state = 'off'; h.group.visible = false; continue; } }
      else {
        let fl = null, fd = 13; for (const f of GF) { const q = Math.hypot(f.p.x - p.x, f.p.z - p.z); if (q < fd) { fd = q; fl = f; } }
        if (fl) { want = Math.atan2(p.x - fl.p.x, p.z - fl.p.z); if (h.state === 'charge') { h.state = 'stalk'; h.t = rnd(3, 5); } }          // it will not come near the light
        else if (h.away > 0) { want = toP + Math.PI; speed = V * 0.9; }
        else if (h.state === 'charge') { speed = V * 1.6; turn = 1.9; h.t -= dt; if (h.t <= 0 || d > 90) { h.state = 'stalk'; h.t = rnd(3, 6); } }
        else {
          if (d > h.ring + 6) speed = V * (d > 70 ? 1.25 : 1); else if (d < h.ring - 6) { want = toP + Math.PI; speed = V * 0.7; } else { want = toP + h.side * 1.45; speed = V * 0.55; }
          if (d < h.ring + 16) h.t -= dt;          // it takes its time once it has you in sight
          if (h.t <= 0) { if (charging < 1 + (H.wave > 3 ? 1 : 0) && S.mode === 'play') { h.state = 'charge'; h.t = 7; x.roar(); } else h.t = rnd(1, 3); }
        }
      }
      const g0 = x.gradAt(p.x, p.z), gx = g0.x, gz = g0.z, gl = Math.hypot(gx, gz), deg = Math.atan(gl) * 57.3; let dir = null;
      if (h.state !== 'flee') {          // held up: first a way round, then another way in altogether
        h.chk -= dt; if (h.chk <= 0) { h.chk = 1.5; h.stuck = speed > 0 && Math.hypot(p.x - h.sx, p.z - h.sz) < 1.2 ? h.stuck + 1 : 0; h.sx = p.x; h.sz = p.z; if (h.stuck === 2 || h.stuck === 3) { h.det = (Math.random() < 0.5 ? -1 : 1) * 1.6; h.detT = 3; } else if (h.stuck >= 5) { h.stuck = 0; hunterPlace(h); } }
        h.detT -= dt; if (h.detT > 0) want += h.det;
      }
      for (const off of [0, 0.45, -0.45, 0.9, -0.9, 1.5, -1.5, 2.3, -2.3]) {
        const a = want + off, ax = Math.sin(a), az = Math.cos(a);
        if (steep(p.x + ax * 1.2, p.z + az * 1.2, ax, az) || steep(p.x + ax * 4, p.z + az * 4, ax, az) || steep(p.x + ax * 9, p.z + az * 9, ax, az) || x.isWater(p.x + ax * 6, p.z + az * 6)) continue;
        dir = a; break;
      }
      if (dir === null) { dir = want; speed = 0; h.phase += dt * 3; }
      speed *= deg < 25 ? 1 : deg < 38 ? 0.65 : 0.45;
      let dh = dir - h.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); h.heading += clamp(dh, -turn * dt, turn * dt);
      if (speed > 0) {
        const ax = Math.sin(h.heading), az = Math.cos(h.heading), grade = gx * ax + gz * az, hs = speed / Math.sqrt(1 + grade * grade), nx = clamp(p.x + ax * hs * dt, 40, SZ - 40), nz = clamp(p.z + az * hs * dt, 40, SZ - 40);
        if (!x.isWater(nx, nz) && !steep(nx, nz, ax, az)) { p.x = nx; p.z = nz; h.phase += speed * dt * (BIG ? 1.1 : 1.6); } else speed = 0;
      }
      for (const o of H.list) if (o !== h && o.state !== 'off') { const ex = p.x - o.pos.x, ez = p.z - o.pos.z, e = Math.hypot(ex, ez); if (e < 3.2 && e > 0.01) { p.x += ex / e * (3.2 - e) * 0.5; p.z += ez / e * (3.2 - e) * 0.5; } }
      x.hutPush(p, 1.3); x.boulderPush(p, 0.8); p.y = x.hDraw(p.x, p.z); h.v = speed;
      if (h.state !== 'flee' && h.cool <= 0 && h.away <= 0 && h.dist < 2.4 && S.mode === 'play' && !S.fall && !S.deep) { knock(h); if (M.over) return; }
      // pose
      const G = h.group, sw = Math.sin(h.phase), k = Math.min(1, dt * 8), rage = h.state === 'charge';
      G.position.copy(p); G.rotation.y = h.heading; G.rotation.x = lerp(G.rotation.x, BIG ? (rage ? 0.3 : 0.14) : 0, k);
      const base = BIG ? (rage ? -2.6 : -0.15) : 0, amp = speed > 0.1 ? (BIG ? 0.75 : 0.55) : 0.2;
      h.armL.rotation.x = lerp(h.armL.rotation.x, base + sw * amp, k); h.armR.rotation.x = lerp(h.armR.rotation.x, base - sw * amp, k);
      h.legL.rotation.x = -sw * amp * 0.9; h.legR.rotation.x = sw * amp * 0.9;
      if (h.head) h.head.rotation.x = lerp(h.head.rotation.x, rage ? -0.25 : 0, k);
    }
  }
  function huntHud() {
    $('next').textContent = `${DAWN ? 'Dawn' : 'Pickup'} in ${mmss(H.left)} · wave ${Math.max(1, H.wave)}`;
    $('found').textContent = `Flares ${H.flares} · driven off ${H.off}`;
    const cam = x.camera, w = innerWidth, hh = innerHeight;
    for (const h of H.list) {
      const show = (h.state === 'stalk' || h.state === 'charge') && h.dist < 160 && S.mode === 'play';
      if (show) {
        _v.set(h.pos.x, h.pos.y + HT, h.pos.z).project(cam); let sx = (_v.x * 0.5 + 0.5) * w, sy = (-_v.y * 0.5 + 0.5) * hh;
        if (_v.z > 1) { sx = w - sx; sy = hh - 230; }
        h.el.style.transform = `translate(${clamp(sx, 70, w - 70).toFixed(0)}px, ${clamp(sy, 64, hh - 215).toFixed(0)}px)`;
        h.el.firstElementChild.textContent = h.state === 'charge' ? 'Charging' : NAMES[0]; h.el.lastElementChild.textContent = `${Math.round(h.dist)} m`;
      }
      h.el.style.opacity = show ? 1 : 0;
    }
  }

  // ───────────── Rescue ─────────────
  const RBEST = 'mh-rescue-v1', PEOPLE = ['Anna', 'Luca', 'Mara', 'Jonas', 'Elin', 'Reto', 'Sofia', 'Tobias'], HURTS = ['a twisted knee', 'a broken wrist', 'a sprained ankle', 'a dislocated shoulder', 'a cracked rib'];
  const R = { fig: null, el: null, line: null, pos: new T.Vector3(), state: 'search', cond: 100, name: '', hurt: '', beepT: 0, shoutT: 0, sigT: 8, trail: [], fallSeen: false, warn: -99, phase: 0, heading: 0, answer: 0, moving: false, t0: 0 };
  const stormIn = () => (S.wx === 'storm' ? 0 : ((S.wx === 'overcast' ? 0 : (S.wxQ[0] ? S.wxQ[0].d : 0)) + S.wxTimer) / x.wxSpeed());
  const condName = (c) => (c > 70 ? 'stable' : c > 40 ? 'cold' : c > 15 ? 'getting worse' : 'critical');
  function rescueFig() {
    if (R.fig) return; R.fig = x.buildClimber(false); x.scene.add(R.fig.group);
    R.fig.group.traverse((o) => {          // a blue jacket and a white helmet: not you. The figure's colours are painted on its vertices
      const c = o.geometry && o.geometry.attributes.color; if (!c || !o.material || !o.material.vertexColors) return;
      o.geometry = o.geometry.clone(); const a = o.geometry.attributes.color;
      for (let k = 0; k < a.count; k++) { const r = a.getX(k), g = a.getY(k), b = a.getZ(k); if (r > 0.05 && r > 4 * g && r > 4 * b) a.setXYZ(k, r * 0.07, r * 0.36, r * 1.05); else if (r > 0.1 && b < 0.1 * r && g > 0.3 * r) a.setXYZ(k, r, r * 0.97, r * 0.9); }
    });
    const el = document.createElement('div'); el.className = 'tag'; el.innerHTML = '<b></b><span></span>'; el.style.opacity = 0; $('tags').appendChild(el); R.el = el;
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(6), 3));
    R.line = new T.Line(g, new T.LineBasicMaterial({ color: 0x35e0c8 })); R.line.frustumCulled = false; R.line.visible = false; x.scene.add(R.line);
  }
  function rescuePlace() {
    const hut = x.POI[1], RT = x.ROUTE, c = RT.filter((q) => q.y > hut.y + 90 && q.y < hut.y + 330 && Math.hypot(q.x - hut.x, q.z - hut.z) < 900);
    const pool = c.length ? c : RT.filter((q) => q.y > hut.y + 40);
    for (let i = 0; i < 300; i++) {
      const q = pick(pool), a = Math.random() * 6.283, r = rnd(14, 42), X = q.x + Math.sin(a) * r, Z = q.z + Math.cos(a) * r, g = x.gradAt(X, Z), y = x.hAt(X, Z);
      if (Math.hypot(g.x, g.z) > 0.85 || Math.abs(y - q.y) > 32 || RT.some((o) => Math.hypot(o.x - X, o.z - Z) < 9) || x.isWater(X, Z)) continue;
      R.pos.set(X, x.hDraw(X, Z), Z); return q;
    }
    const q = pick(pool); R.pos.set(q.x + 6, x.hDraw(q.x + 6, q.z + 4), q.z + 4); return q;
  }
  function rescueBegin() {
    const P = x.POI, hut = P[1], up = P[2]; rescueFig();
    x.teleport([hut.x + 8, hut.z + 8], [up.x, up.z]); S.pitch = 0.1;
    S.hour = rnd(12.6, 14.4); x.setWeather('fair', false, rnd(170, 230)); S.wxQ.length = 0; S.wxQ.push({ k: 'overcast', d: 230 }, { k: 'storm', d: 4000 }, { k: 'storm', d: 4000 });
    const q = rescuePlace(), lo = Math.floor((q.y - rnd(30, 70)) / 50) * 50;
    Object.assign(R, { state: 'search', cond: 100, name: pick(PEOPLE), hurt: pick(HURTS), beepT: 1, shoutT: 0, sigT: 10, fallSeen: false, warn: -99, answer: 0, heading: Math.random() * 6.28, t0: S.playMs }); R.trail.length = 0;
    R.fig.group.visible = true; R.line.visible = false; R.el.firstElementChild.textContent = R.name;
    const hh = Math.floor(S.hour), mm = Math.floor((S.hour - hh) * 60);
    x.showCard(`Rescue call · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, `${R.name} is down on the Hörnligrat`, `${R.name} has ${R.hurt} and cannot get down alone: off the marked line, somewhere between ${lo.toLocaleString('en').replace(',', ' ')} and ${(lo + 150).toLocaleString('en').replace(',', ' ')} m. The beacon gives you the distance, not the direction, and it beeps faster as you close in. ${x.isTouch ? 'Shout' : 'F'} calls out: ${R.name} answers if the wind lets it through. A storm is due in about ${Math.round(stormIn() / 60)} minutes. Rope up together and get back down to the Hörnli hut.`, 'Go');
  }
  function rescueEnd(won) {
    M.over = true; const sec = (S.playMs - R.t0) / 1000, falls = S.falls, score = Math.round(R.cond - falls * 5 - Math.max(0, sec / 60 - 10) * 3), medal = score >= 75 ? 'Gold' : score >= 50 ? 'Silver' : 'Bronze';
    if (!won) return x.showCard('Rescue', 'The helicopter took over', `${R.name} was in no state to go on, ${R.state === 'search' ? 'and you had not reached them' : 'still above the hut'}. The crew flew a long line in through a gap in the cloud after ${mmss(sec)}. Everyone is down, but it was not your rescue. Falls: ${falls}.`, 'Try again');
    const b = readBest(RBEST), best = !b || score > b.score; if (best) store.set(RBEST, JSON.stringify({ score, sec: Math.round(sec), medal }));
    x.showCard('Hörnlihütte · 3 260 m', 'Down safe, both of you', `${R.name} is in the hut with ${R.hurt}, a blanket and a bowl of soup. Time: ${mmss(sec)}. Condition on arrival: ${Math.round(R.cond)}% (${condName(R.cond)}). Your falls: ${falls}. ${medal} rescue, ${score} points.\n${best ? 'Your best rescue.' : `Your best: ${b.medal}, ${b.score} points in ${mmss(b.sec)}.`}`, 'Another call');
  }
  function shout() {
    if (S.t < R.shoutT) return; R.shoutT = S.t + 5; x.sfx.burst('bandpass', 760, 3, 0.5, 0.22); x.sfx.burst('bandpass', 560, 3, 0.6, 0.18, 0.18);
    R.answer = S.t + 1.4;
  }
  function answer() {
    const p = S.pos, d = p.distanceTo(R.pos), reach = S.w.snow > 0.5 ? 150 : 320;
    if (d > reach) return toast(S.w.snow > 0.5 ? 'No answer: the storm swallows your voice' : 'No answer. Too far, or the ridge is in the way', 2600);
    let a = Math.atan2(R.pos.x - p.x, R.pos.z - p.z) - S.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)) * 57.3; const A = Math.abs(a), side = a > 0 ? 'left' : 'right', dy = R.pos.y - p.y;
    const dir = A < 22 ? 'straight ahead' : A < 68 ? `ahead and to the ${side}` : A < 115 ? `to your ${side}` : A < 160 ? `behind you, to the ${side}` : 'behind you';
    x.sfx.ping(1900, 0.5, 0.05); x.sfx.ping(1900, 0.5, 0.05, 0.7);
    toast(`A whistle answers: ${dir}, ${dy > 12 ? 'above you' : dy < -12 ? 'below you' : 'about level with you'}`, 3600);
  }
  function rescueAction() {
    if (R.state === 'search') return shout();
    const d = S.pos.distanceTo(R.pos);
    if (R.state === 'roped') { R.state = 'found'; R.line.visible = false; return toast(`${R.name} is off the rope and waits here`, 2200); }
    if (d > 7) return toast(`Go back to ${R.name} to rope up`, 2200);
    R.state = 'roped'; R.trail.length = 0; R.line.visible = true; x.sfx.clink();
    toast(`Roped together. ${R.name} follows where you go: slowly, and not down steep rock without an anchor (${x.isTouch ? 'Anchor' : 'E'}) or the fixed ropes`, 5600);
  }
  function rescueUpdate(dt) {
    const p = S.pos, c = R.pos, d = p.distanceTo(c), storm = S.w.snow > 0.5;
    R.cond -= dt * (R.state === 'search' ? 0.1 : 0.05) * (storm ? 2.5 : 1);
    if (R.answer && S.t > R.answer) { R.answer = 0; answer(); }
    R.moving = false;
    if (R.state === 'search') {
      R.beepT -= dt; if (R.beepT <= 0) { R.beepT = clamp(d / 170, 0.16, 2.6); x.sfx.ping(d < 25 ? 1760 : 1320, 0.07, 0.045); }
      R.sigT -= dt; if (R.sigT <= 0 && d < 280) { R.sigT = 24; _v.set(rnd(-2, 2), 34, rnd(-2, 2)); flareShoot(_w.set(c.x, c.y + 1.4, c.z), _v, false); if (d > 30) toast('A red flare goes up', 2200); }
      if (d < 4.5 && !S.fall) { R.state = 'found'; R.cond = Math.min(100, R.cond + 4); x.sfx.clink(); toast(`You reached ${R.name}: ${R.hurt}, cold but talking. ${x.isTouch ? 'Rope' : 'F'} ropes you together for the way down`, 6200); }
    } else if (R.state === 'roped') {
      const tr = R.trail, last = tr[tr.length - 1];
      if (!S.air && !S.fall && (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.7)) { tr.push({ x: p.x, z: p.z }); if (tr.length > 400) tr.shift(); }
      if (Math.hypot(p.x - c.x, p.z - c.z) > 70) { c.set(p.x + 1.6, 0, p.z + 0.8); tr.length = 0; }          // you were carried off: they are brought to you
      const left = Math.hypot(p.x - c.x, p.z - c.z);          // how far behind: after a fall or an abseil of yours, a long way
      while (tr.length > 1 && Math.hypot(tr[0].x - c.x, tr[0].z - c.z) < 0.4) tr.shift();
      if (tr.length && left > 2.6) {
        const tx = tr[0].x - c.x, tz = tr[0].z - c.z, td = Math.hypot(tx, tz) || 1, st = Math.min(td, (left > 8 ? 4.6 : 3.4) * dt);
        c.x += tx / td * st; c.z += tz / td * st; R.heading = Math.atan2(tx, tz); R.phase += st * 2.2; R.moving = true;
      }
      c.y = x.hDraw(c.x, c.z);
      if (S.moveKind === 'climb' && S.moving && !S.rap && !x.roped() && !x.onFixed()) { R.cond -= 1.2 * dt; if (S.t - R.warn > 7) { R.warn = S.t; toast(`Too steep to bring ${R.name} down on a short rope: place an anchor (${x.isTouch ? 'Anchor' : 'E'}), or keep to the fixed ropes`, 3800); } }
      if (S.fall && !R.fallSeen) { R.fallSeen = true; R.cond -= 7; toast(`Your fall pulled ${R.name} off balance`, 2600); }
      const hut = x.POI[1]; if (Math.hypot(hut.x - p.x, hut.z - p.z) < 28 && Math.hypot(hut.x - c.x, hut.z - c.z) < 45) return rescueEnd(true);
    }
    if (!S.fall) R.fallSeen = false;
    if (R.cond <= 0) { R.cond = 0; return rescueEnd(false); }
    // the figure: sitting and waving, or limping along behind you
    const f = R.fig, G = f.group, k = Math.min(1, dt * 8), walk = R.state === 'roped' && R.moving;
    if (R.state !== 'roped' || !R.moving) { const a = Math.atan2(p.x - c.x, p.z - c.z); let dh = a - R.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); R.heading += dh * Math.min(1, dt * 3); }
    const sit = R.state !== 'roped', sw = Math.sin(R.phase);
    G.position.set(c.x, c.y - (sit ? 0.5 : 0), c.z); G.rotation.set(0, R.heading, 0);
    f.legL.rotation.x = lerp(f.legL.rotation.x, sit ? -1.5 : walk ? sw * 0.45 : 0, k); f.legR.rotation.x = lerp(f.legR.rotation.x, sit ? -1.4 : walk ? -sw * 0.2 : 0, k);
    if (f.shinL) { f.shinL.rotation.x = lerp(f.shinL.rotation.x, sit ? 0.5 : 0.1, k); f.shinR.rotation.x = lerp(f.shinR.rotation.x, sit ? 0.3 : 0.1, k); }
    f.armL.rotation.x = lerp(f.armL.rotation.x, walk ? -sw * 0.35 : -0.25, k);
    f.armR.rotation.x = lerp(f.armR.rotation.x, R.state === 'search' && d < 90 ? -2.75 + Math.sin(S.t * 7) * 0.35 : walk ? sw * 0.35 : -0.25, k);
    if (R.line.visible) { const a = R.line.geometry.attributes.position; a.setXYZ(0, p.x, p.y + 1.0, p.z); a.setXYZ(1, c.x, c.y + 1.0, c.z); a.needsUpdate = true; }
  }
  function rescueHud() {
    const p = S.pos, d = p.distanceTo(R.pos), si = stormIn(), st = si > 0 ? `storm in ${mmss(si)}` : 'storm';
    const q = d > 200 ? Math.round(d / 20) * 20 : d > 50 ? Math.round(d / 10) * 10 : d > 15 ? Math.round(d / 5) * 5 : Math.round(d);
    if (R.state === 'search') $('next').textContent = `Beacon ${q} m · ${st}`;
    else { const hut = x.POI[1]; $('next').textContent = `${hut.name} ${fmtD(Math.hypot(hut.x - p.x, hut.z - p.z))} · ${st}`; }
    $('found').textContent = `${R.name}: ${condName(R.cond)} ${Math.round(R.cond)}%${R.state === 'roped' ? ' · roped' : R.state === 'found' ? ' · not roped' : ''}`;
    const show = (R.state !== 'search' || d < 45) && d > 6 && S.mode === 'play';
    if (show) {
      const w = innerWidth, hh = innerHeight; _v.set(R.pos.x, R.pos.y + 2.4, R.pos.z).project(x.camera); let sx = (_v.x * 0.5 + 0.5) * w, sy = (-_v.y * 0.5 + 0.5) * hh;
      if (_v.z > 1) { sx = w - sx; sy = hh - 230; }
      R.el.style.transform = `translate(${clamp(sx, 70, w - 70).toFixed(0)}px, ${clamp(sy, 64, hh - 215).toFixed(0)}px)`; R.el.lastElementChild.textContent = `${Math.round(d)} m`;
    }
    R.el.style.opacity = show ? 1 : 0;
    const b = $('bFire'); if (b) b.textContent = R.state === 'search' ? 'Shout' : 'Rope';
  }

  // ───────────── what main.js calls ─────────────
  M.begin = () => {
    M.over = false; flareInit(); flaresClear(); x.reset();
    x.yeti.placed = false; if (x.yeti.group) x.yeti.group.visible = false; if (x.yeti.el) x.yeti.el.style.opacity = 0;
    S.summited = true; S.done = true; S.jumped = true;          // no summit card, no logbook line
    document.body.classList.add('special', `game-${M.kind}`);
    const b = $('bFire'); if (b) b.textContent = M.kind === 'hunted' ? 'Fire' : 'Shout';
    if (M.kind === 'hunted') huntBegin(); else rescueBegin();
    S.dayPrev.copy(S.pos);
  };
  M.update = (dt) => {
    if (M.kind === 'climb' || S.mode === 'title') return;
    if (M.over) { if (!x.cardOn()) M.begin(); return; }          // the card is read: the next round
    flaresUpdate(dt);
    if (S.mode !== 'play') return;
    if (M.kind === 'hunted') huntUpdate(dt); else rescueUpdate(dt);
  };
  M.hud = () => { if (M.kind === 'hunted') huntHud(); else if (M.kind === 'rescue') rescueHud(); };
  M.action = () => { if (M.kind === 'climb' || S.mode !== 'play' || M.over) return; if (M.kind === 'hunted') fire(); else rescueAction(); };
  M.key = (code) => {          // true: the key was this game's, or is not for this game
    if (code === 'KeyF') { M.action(); return true; }
    return /^Digit[1-5]$/.test(code) || code === 'KeyT' || code === 'KeyG';
  };
  M.no = (what) => {          // sleeping, the drone, trees and the rover, changing the weather: not tonight
    if (M.kind === 'climb') return false;
    if (what === 'tree' && M.kind !== 'hunted') return false;
    if (what !== 'weather') toast(what === 'sleep' ? 'No time to sleep' : what === 'fly' ? 'No drone on this one' : M.kind === 'hunted' && x.OFF ? 'The rover stays parked tonight' : 'No time to climb trees', 1800);
    return true;
  };
  M.rate = (base) => (M.kind === 'hunted' && DAWN ? 8.5 / HUNT : base);          // the hunted night is as long as the round
  M.speedK = () => (M.kind === 'rescue' && R.state === 'roped' ? 0.62 : 1);
  M.died = () => {
    if (M.kind === 'rescue' && R.state === 'roped') { R.cond -= 15; R.pos.set(S.pos.x + 1.6, 0, S.pos.z + 0.8); R.pos.y = x.hDraw(R.pos.x, R.pos.z); R.trail.length = 0; toast(`That cost ${R.name} dearly. You are both back at your last anchor or post`, 4200); }
    if (M.kind === 'hunted') for (const h of H.list) if (h.state === 'charge' || h.state === 'stalk') { h.state = 'stalk'; h.t = rnd(4, 7); h.away = 3; }
  };
  // the title screen: which game
  const LEDE = {
    rescue: 'A climber is hurt somewhere on the Hörnligrat above the hut, off the marked line. Find them with the beacon and your voice, rope up together, and bring them down to the Hörnli hut before the storm takes hold. A round takes 10 to 15 minutes.',
    hunted: BIG ? 'Night at Schwarzsee, and the yetis are out. They circle, and then they charge. A flare drives one off; a flare burning on the ground keeps them all back for a few seconds. Hold out for seven minutes, until dawn.'
      : `The ${NAMES[1]} come out in the dark. They circle, and then they charge. A flare drives one off; a flare burning on the ground keeps them all back for a few seconds. Hold out for seven minutes, until ${DAWN ? 'dawn' : 'the pickup'}.`,
  };
  let lede0 = null;
  M.title = () => {          // after main.js has set the title screen up for the climb
    for (const b of document.querySelectorAll('[data-game]')) { const on = b.dataset.game === M.kind; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }
    const le = $('tLede'); if (lede0 === null) lede0 = le.textContent; le.textContent = M.kind === 'climb' ? lede0 : LEDE[M.kind];
    if (M.kind === 'climb') return;
    $('continue').hidden = true; $('saveInfo').hidden = true; $('start').classList.remove('second'); $('start').textContent = M.kind === 'rescue' ? 'Take the call' : 'Start the night';
    const b = readBest(M.kind === 'rescue' ? RBEST : HBEST), li = $('logInfo');
    li.hidden = !b; if (b) li.textContent = M.kind === 'rescue' ? `Best rescue: ${b.medal}, ${b.score} points in ${mmss(b.sec)}` : `Best night: ${b.off} driven off${b.won ? ' · dawn seen' : ''}`;
  };
  M.set = (kind) => {
    if (kind === 'rescue' && WID !== 'matterhorn') kind = 'climb';
    M.kind = kind; try { sessionStorage.setItem('mh-game', kind); } catch (e) { /* not kept */ }
    x.refreshTitle();
  };
  M.init = () => {
    for (const b of document.querySelectorAll('[data-game]')) b.addEventListener('click', () => M.set(b.dataset.game));
    let k = 'climb'; try { k = sessionStorage.getItem('mh-game') || 'climb'; } catch (e) { /* not kept */ }
    M.kind = ['climb', 'rescue', 'hunted'].includes(k) && !(k === 'rescue' && WID !== 'matterhorn') ? k : 'climb';
  };
  M.debug = { H, R, FL, fire, flareShoot };
  return M;
}
