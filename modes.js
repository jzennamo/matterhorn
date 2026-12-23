// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// Two more games on the same ground.
// Rescue: someone is hurt out there. Find them by beacon and by voice, and bring them home against a clock: a storm on the
//   Matterhorn, their oxygen on Mars, the Moon and Io (take the rover), their air in the trench.
// Hunted: packs come in from one side of the night. Run, find the supply drops, and use what flares you have: a hit drives one
//   off, and a flare burning on the ground holds the pack back.
// Either can be played as the daily challenge: the same call, the same sides and drops, for everyone that day.
// Neither touches the saved climb or the logbook. main.js owns the world and calls in here: begin, update, hud, action, key, rate, died, drive.
export function makeModes(x) {
  const { THREE: T, S, CFG, U, $, toast, clamp, lerp, store, WID } = x;
  const M = { kind: 'climb', over: false, daily: false };
  const SPACE = x.OFF && !x.SEA, HORN = WID === 'matterhorn';
  const PLACE = { matterhorn: 'Matterhorn', olympus: 'Olympus Mons', moon: 'Hadley Delta', io: 'Boösaule', trench: 'Challenger Deep' }[WID] || 'Matterhorn';
  // two sources of chance: the plan of a round (seeded on the day for the daily challenge), and everything incidental
  let seed = 0, seeded = false;
  const prand = () => { if (!seeded) return Math.random(); seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const prnd = (a, b) => a + prand() * (b - a), ppick = (a) => a[(prand() * a.length) | 0];
  const rnd = (a, b) => a + Math.random() * (b - a);
  const today = () => new Date().toISOString().slice(0, 10);
  const reseed = () => { seeded = M.daily; if (!seeded) return; let h = 2166136261; for (const c of `${today()}|${M.kind}|${WID}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619); seed = h | 0; };
  const mmss = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const fmtD = (d) => (d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`);
  const sp = (n) => Math.round(n).toLocaleString('en').replace(',', ' ');
  const WINDS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const wind = (b) => WINDS[Math.round(((b % 6.2832) + 6.2832) % 6.2832 / 0.7854) % 8];          // a bearing, clockwise from north (north is −z)
  const bearing = (fx, fz, tx, tz) => Math.atan2(tx - fx, -(tz - fz));
  const panTo = (tx, tz) => { const a = Math.atan2(tx - S.pos.x, tz - S.pos.z) - S.yaw; return clamp(-Math.sin(a) * 1.2, -1, 1); };          // where a sound is, for the ears
  const _v = new T.Vector3(), _w = new T.Vector3();
  const readJ = (k) => { try { return JSON.parse(store.get(k) || 'null'); } catch (e) { return null; } };
  const tagAt = (el, X, Y, Z, text) => {
    const w = innerWidth, hh = innerHeight; _v.set(X, Y, Z).project(x.camera); let sx = (_v.x * 0.5 + 0.5) * w, sy = (-_v.y * 0.5 + 0.5) * hh;
    if (_v.z > 1) { sx = w - sx; sy = hh - 230; }
    el.style.transform = `translate(${clamp(sx, 70, w - 70).toFixed(0)}px, ${clamp(sy, 64, hh - 215).toFixed(0)}px)`; if (text != null) el.lastElementChild.textContent = text;
  };
  const mkTag = (cls, name) => { const el = document.createElement('div'); el.className = cls; el.innerHTML = '<b></b><span></span>'; el.firstElementChild.textContent = name; el.style.opacity = 0; $('tags').appendChild(el); return el; };

  // ───────────── the daily challenge: tries today, and a line to pass on ─────────────
  const DKEY = 'mh-daily-v1', dslot = () => `${M.kind}|${WID}`;
  const dailyGet = () => { const d = readJ(DKEY); return d && d.date === today() ? d : { date: today() }; };
  const dailyTry = () => { const d = dailyGet(); d[dslot()] = { ...(d[dslot()] || {}), tries: ((d[dslot()] || {}).tries || 0) + 1 }; store.set(DKEY, JSON.stringify(d)); return d[dslot()].tries; };
  let tryNo = 0, shareText = '';
  function share(line) {          // after a card is up: the button that copies the result
    shareText = `${PLACE} ${M.kind === 'rescue' ? 'Rescue' : 'Hunted'} · ${M.daily ? `daily ${today()} · try ${tryNo}` : 'free play'} · ${line}\n${location.origin}${location.pathname}${HORN ? '' : `?world=${WID}`}`;
    const b = $('share'); if (b) { b.hidden = false; b.textContent = 'Copy result'; }
  }
  M.copy = () => { const b = $('share'), ok = () => { b.textContent = 'Copied'; }, no = () => { b.textContent = shareText.split('\n')[0]; }; try { navigator.clipboard.writeText(shareText).then(ok, no); } catch (e) { no(); } };

  // ───────────── flares: the pistol's, and the casualty's signal. They light the ground (shaders.js) and the figures ─────────────
  const FL = { pool: [], lights: [], ready: false, power: 60, glow: 3.6 };
  let glowT = null;
  function glowTex() {
    if (glowT) return glowT;
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.18, 'rgba(255,255,255,.55)'); r.addColorStop(0.5, 'rgba(255,255,255,.13)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); glowT = new T.CanvasTexture(c); glowT.colorSpace = T.SRGBColorSpace; return glowT;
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
          if (f.p.y <= gy + 0.12) { f.air = false; f.p.y = gy + 0.14; f.life = f.mine ? 10 : 3; f.t = 0; x.sfx.burst('highpass', 3400, 0.6, 0.9, 0.05, 0, 0.005, panTo(f.p.x, f.p.z)); }
        }
        if (f.on && f.air && f.t > f.life) flareOff(f);
      } else if (f.t > f.life) flareOff(f);
      if (f.on) { const fade = f.air ? 1 : clamp((f.life - f.t) / 1.5, 0, 1); f.halo.scale.setScalar((f.air ? 4.2 : 7) * fade * (0.85 + 0.3 * Math.sin(S.t * 31 + f.born * 7))); }
    }
    const lit = FL.pool.filter((f) => f.on).sort((a, b) => b.born - a.born), UF = U.uFlare.value;
    for (let i = 0; i < 2; i++) {
      const f = lit[i], l = FL.lights[i], k = f ? (f.air ? 0.75 : clamp((f.life - f.t) / 1.5, 0, 1)) * (0.85 + 0.3 * Math.sin(S.t * 27 + i * 2)) : 0;
      if (f) { l.position.copy(f.p); l.position.y += 0.6; UF[i].set(f.p.x, f.p.y + 1.1, f.p.z, FL.glow * k); } else UF[i].w = 0;
      l.intensity = FL.power * k;
    }
  }
  const flaresClear = () => { for (const f of FL.pool) flareOff(f); for (const l of FL.lights) l.intensity = 0; for (const u of U.uFlare.value) u.w = 0; for (const u of U.uFlareSh.value) u.w = 0; };
  const groundFlares = () => FL.pool.filter((f) => f.on && !f.air && f.mine && f.life - f.t > 0.4);

  // ───────────── Hunted ─────────────
  const NAMES = { matterhorn: ['Yeti', 'yetis', 'The yetis'], olympus: ['Crawler', 'dust crawlers', 'The crawlers'], moon: ['Crawler', 'crawlers', 'The crawlers'], io: ['Crawler', 'sulphur crawlers', 'The crawlers'], trench: ['Stalker', 'stalkers', 'The stalkers'] }[WID] || ['Yeti', 'yetis', 'The yetis'];
  const DAWN = !x.AIRLESS && !x.SEA;          // a night that ends: elsewhere you hold out for the pickup
  const HUNT = 420, FLARES = 2, FMAX = 6, HBEST = `mh-hunted-${WID}-v1`;
  const H = { list: [], wave: 0, off: 0, shots: 0, left: HUNT, lull: 0, flares: FLARES, reload: 0, knocks: 0, lives: 3, drops: 0, dropN: 0, dropT: 0, waveT: 0, side: 0, charge: 100, flat: false, plan: null, crate: null };
  const BIG = !x.OFF, HR = BIG ? 1.7 : 1.5, HT = BIG ? 3.9 : 2.5;
  const steep = (X, Z, ax, az) => { const g = x.gradAt(X, Z), gl = Math.hypot(g.x, g.z); return gl > 1.0 && g.x * ax + g.z * az > -0.6 * gl; };          // 45° stops them, unless it is the way down
  function makeHunter() {
    const f = BIG ? x.buildYeti() : x.buildCrawler(WID); f.group.visible = false; x.scene.add(f.group);
    return Object.assign(f, { el: mkTag('tag yeti', NAMES[0]), pos: new T.Vector3(), heading: 0, state: 'off', phase: 0, t: 0, slot: 0, away: 0, cool: 0, dist: 1e9, v: 0, chk: 1.5, stuck: 0, det: 0, detT: 0, sx: 0, sz: 0, foot: 0 });
  }
  const ground = (X, Z, maxG, dy) => { const g = x.gradAt(X, Z); return Math.hypot(g.x, g.z) <= maxG && !x.isWater(X, Z) && Math.abs(x.hAt(X, Z) - S.pos.y) <= dy; };
  // a spot at about this bearing and range from you, on ground that can be stood on: the bearing gives way before the range does
  const walkable = (X, Z) => { const p = S.pos, n = Math.ceil(Math.hypot(X - p.x, Z - p.z) / 5); for (let i = 1; i < n; i++) { const t = i / n, qx = lerp(p.x, X, t), qz = lerp(p.z, Z, t), g = x.gradAt(qx, qz); if (Math.hypot(g.x, g.z) > 0.62 || x.isWater(qx, qz)) return false; } return true; };          // nothing steep or wet on the straight line there
  function spotAt(b, r, out, path) {
    const p = S.pos, SZ = x.SIZE;
    for (let pass = 0; pass < 4; pass++) for (let i = 0; i < 60; i++) {
      const bb = b + (i ? (Math.random() - 0.5) * (0.25 + pass * 0.9 + i * 0.01) : 0), rr = r * (i ? rnd(0.9, 1.1) : 1) * (pass === 3 ? 0.6 : 1), X = p.x + Math.sin(bb) * rr, Z = p.z - Math.cos(bb) * rr;
      if (X < 70 || Z < 70 || X > SZ - 70 || Z > SZ - 70 || !ground(X, Z, 0.42 + pass * 0.2, 80 + pass * 60) || (path && pass < 3 && !walkable(X, Z))) continue;
      out.set(X, x.hDraw(X, Z), Z); return true;
    }
    return false;
  }
  function spawnWave() {
    H.wave++; const n = Math.min(1 + H.wave, 6), c = new T.Vector3(); H.side = H.plan.sides[(H.wave - 1) % H.plan.sides.length];
    if (!spotAt(H.side, 150, c)) { H.lull = 3; H.wave--; return; }
    H.side = bearing(S.pos.x, S.pos.z, c.x, c.z);
    for (let i = 0; i < n; i++) {
      let h = H.list.find((q) => q.state === 'off'); if (!h) { if (H.list.length >= 6) break; h = makeHunter(); H.list.push(h); }
      let ok = false; for (let k = 0; k < 30 && !ok; k++) { const X = c.x + rnd(-13, 13), Z = c.z + rnd(-13, 13), g = x.gradAt(X, Z); if (Math.hypot(g.x, g.z) < 0.7 && !x.isWater(X, Z)) { h.pos.set(X, x.hDraw(X, Z), Z); ok = true; } }
      if (!ok) h.pos.copy(c);
      Object.assign(h, { state: 'hunt', t: rnd(0, 2), slot: (i - (n - 1) / 2) * 4.5, away: 0, cool: rnd(0, 2), chk: 1.5, stuck: 0, detT: 0, det: 0, sx: h.pos.x, sz: h.pos.z, heading: Math.atan2(S.pos.x - h.pos.x, S.pos.z - h.pos.z) });
      h.group.visible = true; h.group.rotation.x = 0;
    }
    H.waveT = 62 + 6 * Math.min(H.wave, 8);
    const pn = panTo(c.x, c.z); x.roar(pn, 1); setTimeout(() => x.roar(pn, 0.7), 500);
    toast(`${H.wave === 1 ? 'They are coming' : `Wave ${H.wave}`}: ${n} ${NAMES[1]}, from the ${wind(H.side)}. ${H.flares ? 'Run, or hold them with a flare' : 'No flares: run for the drop'}`, 4600);
  }
  function hunterHit(f) {
    for (const h of H.list) {
      if (h.state === 'off' || h.state === 'flee') continue;
      if (Math.hypot(f.p.x - h.pos.x, f.p.z - h.pos.z) > HR || f.p.y < h.pos.y - 0.5 || f.p.y > h.pos.y + HT) continue;
      h.state = 'flee'; h.t = 9; H.off++; const pn = panTo(h.pos.x, h.pos.z); x.sfx.burst('bandpass', 420, 1.2, 0.7, 0.35, 0, 0.005, pn); x.sfx.burst('highpass', 2600, 0.7, 0.5, 0.12, 0, 0.005, pn);
      toast(`Hit. Driven off: ${H.off}`, 1500); return true;
    }
    return false;
  }
  function fire() {
    if (H.reload > 0 || S.fall || S.deep) return;
    if (H.flares <= 0) { const c = H.crate; toast(`No flares. The drop is ${c && c.on ? `${fmtD(S.pos.distanceTo(c.pos))} to the ${wind(bearing(S.pos.x, S.pos.z, c.pos.x, c.pos.z))}` : 'on its way'}`, 2400); x.sfx.clink(); H.reload = 0.4; return; }
    const cam = x.camera; cam.getWorldDirection(_w); _v.copy(cam.position).addScaledVector(_w, 70);          // aimed at what the circle is on
    const from = _w.set(S.pos.x, S.pos.y + 1.5, S.pos.z); _v.sub(from).normalize().multiplyScalar(62); _v.y += 1.2;
    from.addScaledVector(_v, 0.012); flareShoot(from, _v, true);
    H.flares--; H.shots++; H.reload = 0.8; x.sfx.burst('bandpass', 620, 0.7, 0.28, 0.5); x.sfx.burst('highpass', 3000, 0.6, 1.1, 0.07, 0.05);
  }
  function knock(h) {
    H.knocks++; H.lives--; x.flash(0.75); x.sfx.step('land', 2); x.roar(panTo(h.pos.x, h.pos.z));
    if (S.drive && x.rover) x.rover.v = 0;
    for (const q of H.list) if (q.state === 'charge' || q.state === 'hunt' || q.state === 'tired') { const near = q === h || q.dist < 12; q.state = 'tired'; q.t = near ? 4 : 2; q.away = near ? 3 : 0; q.cool = 4; }
    S.health = Math.max(1, H.lives * 33.4); if (H.lives <= 0) return huntEnd(false);
    toast(`${BIG ? 'A yeti' : `A ${NAMES[0].toLowerCase()}`} knocked you ${S.drive ? 'out of your seat' : 'down'}. ${H.lives > 1 ? 'You can take one more like that' : 'One more and the night is over'}`, 3200);
  }
  function huntEnd(won) {
    M.over = true; const b = readJ(HBEST) || { off: 0, won: false }, best = H.off > b.off || (won && !b.won);
    if (best) store.set(HBEST, JSON.stringify({ off: Math.max(H.off, b.off), won: won || b.won }));
    const acc = H.shots ? Math.round(100 * H.off / H.shots) : 0, tail = `Driven off: ${H.off}. Waves: ${Math.max(0, H.wave - (won ? 0 : 1))}. Drops reached: ${H.drops}. Flares fired: ${H.shots} (${acc}% hit). Knocked down: ${H.knocks}.\n${best ? 'Your best night here.' : `Your best here: ${b.off} driven off${b.won ? ', and you have seen it through' : ''}.`}`;
    for (const h of H.list) if (h.state !== 'off') { h.state = 'flee'; h.t = 6; }
    if (won) x.showCard(DAWN ? 'First light' : 'Pickup', DAWN ? 'You made it to dawn' : 'You held out', `${DAWN ? `The sky is going grey, and ${NAMES[1]} do not like the light.` : `The lander is down, and ${NAMES[1]} are keeping their distance.`} ${tail}`, 'Another night');
    else x.showCard('Hunted', 'The night got you', `${NAMES[2]} had you down with ${mmss(H.left)} still to go${DAWN ? ' before dawn' : ''}. ${x.OFF ? 'The pickup crew found you' : 'The hut guardian found you'} in the morning, sore and embarrassed. ${tail}`, 'Try again');
    share(`${won ? (DAWN ? 'saw the dawn' : 'held out') : `caught with ${mmss(H.left)} to go`} · ${H.off} driven off · ${H.drops} drop${H.drops === 1 ? '' : 's'} · ${H.knocks} knock-down${H.knocks === 1 ? '' : 's'}`);
  }
  // the supply drop: a crate under a strobe. Flares, now and then a first-aid kit, and a cell for the rover
  function crateMake() {
    const g = new T.Group(), box = new T.Mesh(new T.BoxGeometry(0.9, 0.55, 0.6), new T.MeshLambertMaterial({ color: 0xd8641c })); box.position.y = 0.3; g.add(box);
    const band = new T.Mesh(new T.BoxGeometry(0.94, 0.12, 0.64), new T.MeshLambertMaterial({ color: 0xf1efe8 })); band.position.y = 0.36; g.add(band);
    const lamp = new T.Mesh(new T.SphereGeometry(0.09, 10, 8), new T.MeshBasicMaterial({ color: 0xbfffd0, fog: false })); lamp.position.y = 0.68; g.add(lamp);
    const sm = (o) => new T.Sprite(new T.SpriteMaterial({ map: glowTex(), color: 0x6dffa0, blending: T.AdditiveBlending, depthWrite: false, transparent: true, fog: false, opacity: o }));
    const halo = sm(1); halo.position.y = 0.7; g.add(halo);
    const beam = sm(0.4); beam.scale.set(1.6, 70, 1); beam.position.y = 30; g.add(beam);
    g.visible = false; x.scene.add(g);
    return { g, halo, beam, pos: g.position, on: false, kit: false, t: 0, el: mkTag('tag', 'Flares') };
  }
  function crateDrop(first) {
    const c = H.crate, k = H.plan.drops[H.dropN % H.plan.drops.length], live = H.list.filter((h) => h.state === 'hunt' || h.state === 'charge' || h.state === 'tired');
    let b = H.side + Math.PI + k.a;          // away from the side they come from, give or take
    if (live.length) { let mx = 0, mz = 0; for (const h of live) { mx += h.pos.x; mz += h.pos.z; } b = bearing(mx / live.length, mz / live.length, S.pos.x, S.pos.z) + k.a; }
    if (!spotAt(b, first ? 110 : k.r, c.pos, true)) { H.dropT = 2; return; }
    H.dropN++; c.on = true; c.kit = H.dropN % 3 === 0; c.t = 0; c.g.visible = true; c.el.firstElementChild.textContent = c.kit ? 'Flares + first aid' : 'Flares';
    x.sfx.ping(880, 0.25, 0.05); x.sfx.ping(1320, 0.3, 0.05, 0.18);
    if (!first) toast(`A supply drop: ${c.kit ? 'flares and a first-aid kit' : 'flares'}, ${fmtD(S.pos.distanceTo(c.pos))} to the ${wind(bearing(S.pos.x, S.pos.z, c.pos.x, c.pos.z))}`, 3800);
  }
  function crateUpdate(dt) {
    const c = H.crate;
    if (!c.on) { H.dropT -= dt; if (H.dropT <= 0) crateDrop(false); return; }
    c.t += dt; const blink = Math.sin(c.t * 5) > 0.2 ? 1 : 0.25; c.halo.scale.setScalar(2.6 * blink); c.beam.material.opacity = 0.16 + 0.22 * blink;
    const d = S.pos.distanceTo(c.pos);
    if (d > 520) { c.on = false; c.g.visible = false; H.dropT = 1; return; }          // left far behind: another comes down nearer
    if (d < (S.drive ? 10 : 4.2) && S.mode === 'play') {
      const got = Math.min(3, FMAX - H.flares); H.flares += got; H.drops++; c.on = false; c.g.visible = false; H.dropT = 14; x.sfx.clink();
      if (c.kit) H.lives = Math.min(3, H.lives + 1);
      if (SPACE) { H.charge = Math.min(100, H.charge + 50); H.flat = false; }
      toast(`${got ? `${got} flare${got > 1 ? 's' : ''}` : 'Your pockets are full of flares'}${c.kit ? ', and a first-aid kit' : ''}${SPACE ? ', and a cell for the rover' : ''}. ${H.flares} in hand`, 3000);
    }
  }
  function huntBegin() {
    const P = x.POI, s = P[0], f = P[1] || P[3];
    x.teleport([s.x + 8, s.z + 8], [f.x, f.z]); S.pitch = 0.02;
    if (DAWN) { S.hour = 21.5; x.setWeather('clear', false, 500); }
    x.lampOn(); S.warnSleep = S.t + 1e6;          // and no word about sleeping at the hut
    const sides = []; let b = prand() * 6.2832; for (let i = 0; i < 24; i++) { sides.push(b); b += prnd(1.3, 4.98); }          // never twice from the same side running
    const drops = []; for (let i = 0; i < 40; i++) drops.push({ a: prnd(-1.15, 1.15), r: prnd(180, 300) });
    Object.assign(H, { wave: 0, off: 0, shots: 0, left: HUNT, lull: 7, flares: FLARES, reload: 0, knocks: 0, lives: 3, drops: 0, dropN: 0, dropT: 0, waveT: 0, side: sides[0], charge: 100, flat: false, plan: { sides, drops } });
    for (const h of H.list) { h.state = 'off'; h.group.visible = false; h.el.style.opacity = 0; }
    if (!H.crate) H.crate = crateMake(); H.crate.on = false; H.crate.g.visible = false; H.crate.el.style.opacity = 0;
    crateDrop(true);
    const c = H.crate, where = c.on ? ` A supply drop is ${fmtD(S.pos.distanceTo(c.pos))} to the ${wind(bearing(S.pos.x, S.pos.z, c.pos.x, c.pos.z))}: go.` : '';
    toast(`${DAWN ? 'Night' : 'Dark'}, and you are not alone. ${Math.round(HUNT / 60)} minutes until ${DAWN ? 'dawn' : 'the pickup'}, and only ${FLARES} flares.${where}`, 6200);
  }
  function huntUpdate(dt) {
    H.left -= dt; H.reload = Math.max(0, H.reload - dt);
    if (H.left <= 0) return huntEnd(true);
    S.health = Math.max(1, H.lives * 33.4);          // three knock-downs end it, whatever else the night does to you; a first-aid kit takes one back
    crateUpdate(dt);
    const live = H.list.filter((h) => h.state === 'hunt' || h.state === 'charge' || h.state === 'tired');
    if (!live.length) {
      if (H.lull <= 0) { H.lull = 9; if (H.wave) toast(`Wave ${H.wave} is off your back. Listen…`, 2800); }
      else { H.lull -= dt; if (H.lull <= 0) spawnWave(); }
    } else if ((H.waveT -= dt) <= 0) {          // they have had enough of this chase
      for (const h of live) { h.state = 'flee'; h.t = 8; } H.lull = 9; toast('The pack falls back into the dark. Catch your breath', 3000);
    }
    const pl = S.pos, V = CFG.walk * Math.min(1.6, 1.1 + 0.08 * H.wave), GF = groundFlares(), SZ = x.SIZE, SH = U.uFlareSh.value;
    let near = 0, charging = live.filter((h) => h.state === 'charge').length;
    H.list.forEach((h, hi) => {
      SH[hi].w = 0; if (h.state === 'off' || M.over) return;
      const p = h.pos, dx = pl.x - p.x, dz = pl.z - p.z, d = Math.hypot(dx, dz), toP = Math.atan2(dx, dz); h.dist = Math.hypot(d, pl.y - p.y);
      h.cool = Math.max(0, h.cool - dt); h.away = Math.max(0, h.away - dt);
      let want = toP, speed = V, turn = 4;
      if (h.state === 'flee') { want = toP + Math.PI; speed = V * 1.9; h.t -= dt; if (h.t <= 0 || d > 230) { h.state = 'off'; h.group.visible = false; return; } }
      else {
        let fl = null, fd = 13; for (const f of GF) { const q = Math.hypot(f.p.x - p.x, f.p.z - p.z); if (q < fd) { fd = q; fl = f; } }
        if (fl) { want = Math.atan2(p.x - fl.p.x, p.z - fl.p.z); if (h.state === 'charge') { h.state = 'tired'; h.t = 2; } }          // it will not come near the light
        else if (h.away > 0) { want = toP + Math.PI; speed = V * 0.9; }
        else if (h.state === 'charge') { speed = CFG.walk * 1.9; turn = 2.1; h.t -= dt; if (h.t <= 0 || d > 60) { h.state = 'tired'; h.t = 3; h.cool = 5; } }
        else if (h.state === 'tired') { speed = CFG.walk * 0.5; h.t -= dt; if (h.t <= 0) h.state = 'hunt'; }
        else {          // the pack, shoulder to shoulder: each keeps its place in the line until they are on you
          const k = clamp((d - 10) / 30, 0, 1), tx = pl.x + Math.cos(toP) * h.slot * k, tz = pl.z - Math.sin(toP) * h.slot * k; want = Math.atan2(tx - p.x, tz - p.z);
          if (d > 90) speed = V * 1.2;
          if (d < 24 && h.cool <= 0 && charging < 2 && S.mode === 'play') { h.state = 'charge'; h.t = 3.4; charging++; x.roar(panTo(p.x, p.z), 0.8); }
        }
      }
      const g0 = x.gradAt(p.x, p.z), gx = g0.x, gz = g0.z, gl = Math.hypot(gx, gz), deg = Math.atan(gl) * 57.3; let dir = null;
      if (h.state !== 'flee') {          // held up: first a way round, then another way in altogether
        h.chk -= dt; if (h.chk <= 0) { h.chk = 1.5; h.stuck = speed > 0 && Math.hypot(p.x - h.sx, p.z - h.sz) < 1.2 ? h.stuck + 1 : 0; h.sx = p.x; h.sz = p.z; if (h.stuck === 2 || h.stuck === 3) { h.det = (Math.random() < 0.5 ? -1 : 1) * 1.6; h.detT = 3; } else if (h.stuck >= 5) { h.stuck = 0; spotAt(bearing(pl.x, pl.z, p.x, p.z), Math.max(60, d), p); } }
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
      if (h.state !== 'flee') SH[hi].set(p.x, p.y + HT * 0.5, p.z, HR * 0.95);          // it stands in the flare light
      const foot = Math.floor(h.phase / Math.PI);          // footfalls, from where they are: the nearest few
      if (foot !== h.foot) { h.foot = foot; if (h.dist < 75 && speed > 0.5 && near++ < 3) x.sfx.burst('lowpass', BIG ? 85 : 150, 0.7, BIG ? 0.16 : 0.08, (BIG ? 0.55 : 0.3) * Math.pow(1 - h.dist / 75, 1.5), 0, 0.005, panTo(p.x, p.z)); }
      if (h.state !== 'flee' && h.cool <= 0.5 && h.away <= 0 && h.dist < (S.drive ? 3.2 : 2.4) && S.mode === 'play' && !S.fall && !S.deep) knock(h);
      // pose
      const G = h.group, sw = Math.sin(h.phase), k = Math.min(1, dt * 8), rage = h.state === 'charge';
      G.position.copy(p); G.rotation.y = h.heading; G.rotation.x = lerp(G.rotation.x, BIG ? (rage ? 0.3 : 0.14) : 0, k);
      const base = BIG ? (rage ? -2.6 : -0.15) : 0, amp = speed > 0.1 ? (BIG ? 0.75 : 0.55) : 0.2;
      h.armL.rotation.x = lerp(h.armL.rotation.x, base + sw * amp, k); h.armR.rotation.x = lerp(h.armR.rotation.x, base - sw * amp, k);
      h.legL.rotation.x = -sw * amp * 0.9; h.legR.rotation.x = sw * amp * 0.9;
      if (h.head) h.head.rotation.x = lerp(h.head.rotation.x, rage ? -0.25 : 0, k);
    });
  }
  function huntHud() {
    const live = H.list.some((h) => h.state === 'hunt' || h.state === 'charge' || h.state === 'tired');
    $('next').textContent = `${DAWN ? 'Dawn' : 'Pickup'} in ${mmss(H.left)} · ${live ? `wave ${H.wave}, from the ${wind(H.side)}` : H.wave ? 'quiet' : 'listen'}`;
    $('found').textContent = `Flares ${H.flares} · driven off ${H.off}${SPACE ? ` · rover ${Math.round(H.charge)}%` : ''}`;
    for (const h of H.list) {
      const show = (h.state === 'hunt' || h.state === 'charge' || h.state === 'tired') && h.dist < 170 && S.mode === 'play';
      if (show) { tagAt(h.el, h.pos.x, h.pos.y + HT, h.pos.z, `${Math.round(h.dist)} m`); h.el.firstElementChild.textContent = h.state === 'charge' ? 'Charging' : NAMES[0]; }
      h.el.style.opacity = show ? 1 : 0;
    }
    const c = H.crate, show = c && c.on && S.mode === 'play';
    if (show) tagAt(c.el, c.pos.x, c.pos.y + 2.2, c.pos.z, fmtD(S.pos.distanceTo(c.pos)));
    if (c) c.el.style.opacity = show ? 1 : 0;
  }
  M.drive = (dt, moving) => {          // at the rover's wheel in Hunted: false once the charge is gone
    if (moving && !H.flat) { H.charge = Math.max(0, H.charge - 1.5 * dt); if (H.charge <= 0) { H.flat = true; toast('The rover is out of charge. A supply drop carries a spare cell', 4200); } }
    else if (!moving) { H.charge = Math.min(100, H.charge + 0.5 * dt); if (H.flat && H.charge > 12) H.flat = false; }
    return !H.flat;
  };

  // ───────────── Rescue ─────────────
  const HOME = HORN ? 1 : 0, RBEST = HORN ? 'mh-rescue-v1' : `mh-rescue-${WID}-v1`;
  const PEOPLE = ['Anna', 'Luca', 'Mara', 'Jonas', 'Elin', 'Reto', 'Sofia', 'Tobias'];
  const HURTS = HORN ? ['a twisted knee', 'a broken wrist', 'a sprained ankle', 'a dislocated shoulder', 'a cracked rib'] : x.SEA ? ['a jammed thruster pack', 'a fouled tether', 'a dead suit heater', 'a cracked lamp housing and no light'] : ['a torn suit knee, patched', 'a failed cooling loop', 'a twisted ankle', 'a cracked visor, taped', 'a dead rover and a sprained wrist'];
  const AIR = HORN ? '' : x.SEA ? 'air' : 'oxygen';          // what the clock is made of, away from the Matterhorn
  const DRAIN = HORN ? [0.1, 0.05] : x.SEA ? [0.18, 0.06] : [0.2, 0.07];          // per second: while they wait, and once you are with them
  const R = { fig: null, el: null, line: null, sub: null, pos: new T.Vector3(), state: 'search', cond: 100, name: '', hurt: '', beepT: 0, shoutT: 0, sigT: 8, trail: [], fallSeen: false, warn: -99, phase: 0, heading: 0, answer: 0, moving: false, t0: 0, aboard: false, airT: 0, told: false };
  const home = () => x.POI[HOME];
  const stormIn = () => (S.wx === 'storm' ? 0 : ((S.wx === 'overcast' ? 0 : (S.wxQ[0] ? S.wxQ[0].d : 0)) + S.wxTimer) / x.wxSpeed());
  const condName = (c) => (HORN ? (c > 70 ? 'stable' : c > 40 ? 'cold' : c > 15 ? 'getting worse' : 'critical') : AIR);
  const clockTxt = () => { if (!HORN) return `${AIR} for ${mmss(R.cond / DRAIN[R.state === 'search' ? 0 : 1])}`; const si = stormIn(); return si > 0 ? `storm in ${mmss(si)}` : 'storm'; };
  function rescueFig() {
    if (R.fig) return; R.fig = x.buildClimber(x.OFF); x.scene.add(R.fig.group);
    R.fig.group.traverse((o) => {          // a blue jacket and a white helmet (or a blue cast to the suit): not you. The figure's colours are painted on its vertices
      const c = o.geometry && o.geometry.attributes.color; if (!c || !o.material || !o.material.vertexColors) return;
      o.geometry = o.geometry.clone(); const a = o.geometry.attributes.color;
      for (let k = 0; k < a.count; k++) { const r = a.getX(k), g = a.getY(k), b = a.getZ(k); if (r > 0.05 && r > 4 * g && r > 4 * b) a.setXYZ(k, r * 0.07, r * 0.36, r * 1.05); else if (r > 0.1 && b < 0.1 * r && g > 0.3 * r) a.setXYZ(k, r, r * 0.97, r * 0.9); else if (x.OFF && r > 0.55 && g > 0.55 && b > 0.5) a.setXYZ(k, r * 0.62, g * 0.8, b * 1.02); }
    });
    R.el = mkTag('tag', '');
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(6), 3));
    R.line = new T.Line(g, new T.LineBasicMaterial({ color: 0x35e0c8 })); R.line.frustumCulled = false; R.line.visible = false; x.scene.add(R.line);
    if (x.SEA) {          // the one-seat submersible they came down in, on its skids with the lights out
      const s = new T.Group(), L = (c, e = 0) => new T.MeshLambertMaterial({ color: c, emissive: e }), hull = new T.Mesh(new T.CapsuleGeometry(0.75, 1.9, 6, 14), L(0xe3b21c)); hull.rotation.x = Math.PI / 2; hull.position.y = 1.05; s.add(hull);
      const dome = new T.Mesh(new T.SphereGeometry(0.62, 14, 10), L(0x1b2a33, 0x05080a)); dome.position.set(0, 1.25, 1.25); s.add(dome);
      for (const sx of [-1, 1]) { const sk = new T.Mesh(new T.BoxGeometry(0.12, 0.1, 2.6), L(0x3a3f45)); sk.position.set(sx * 0.6, 0.06, 0); s.add(sk); const th = new T.Mesh(new T.CylinderGeometry(0.2, 0.2, 0.5, 10), L(0x3a3f45)); th.rotation.x = Math.PI / 2; th.position.set(sx * 0.95, 1.05, -1.2); s.add(th); }
      const fin = new T.Mesh(new T.BoxGeometry(0.08, 0.7, 0.7), L(0xc8641c)); fin.position.set(0, 1.9, -1.2); s.add(fin);
      s.visible = false; x.scene.add(s); R.sub = s;
    }
  }
  function rescuePlace() {
    const hm = home(), RT = x.ROUTE, SZ = x.SIZE;
    if (HORN) {
      const c = RT.filter((q) => q.y > hm.y + 90 && q.y < hm.y + 330 && Math.hypot(q.x - hm.x, q.z - hm.z) < 900), pool = c.length ? c : RT.filter((q) => q.y > hm.y + 40);
      for (let i = 0; i < 300; i++) {
        const q = ppick(pool), a = prand() * 6.283, r = prnd(14, 42), X = q.x + Math.sin(a) * r, Z = q.z + Math.cos(a) * r, g = x.gradAt(X, Z), y = x.hAt(X, Z);
        if (Math.hypot(g.x, g.z) > 0.85 || Math.abs(y - q.y) > 32 || RT.some((o) => Math.hypot(o.x - X, o.z - Z) < 9) || x.isWater(X, Z)) continue;
        R.pos.set(X, x.hDraw(X, Z), Z); return;
      }
      const q = ppick(pool); R.pos.set(q.x + 6, x.hDraw(q.x + 6, q.z + 4), q.z + 4); return;
    }
    const [r0, r1] = x.SEA ? [350, 700] : [800, 1700];          // out on the open ground, well off the marked line
    for (let pass = 0; pass < 3; pass++) for (let i = 0; i < 300; i++) {
      const a = prand() * 6.283, r = prnd(r0, r1) * (pass === 2 ? 0.6 : 1), X = hm.x + Math.sin(a) * r, Z = hm.z + Math.cos(a) * r;
      if (X < 150 || Z < 150 || X > SZ - 150 || Z > SZ - 150) continue;
      const g = x.gradAt(X, Z);
      if (Math.hypot(g.x, g.z) > (x.SEA ? 0.5 : 0.3) + pass * 0.12 || RT.some((o) => Math.hypot(o.x - X, o.z - Z) < 40)) continue;
      R.pos.set(X, x.hDraw(X, Z), Z); return;
    }
    R.pos.set(hm.x + 300, x.hDraw(hm.x + 300, hm.z + 200), hm.z + 200);
  }
  function rescueBegin() {
    const P = x.POI, hm = home(), up = P[HOME + 1]; rescueFig();
    x.teleport([hm.x + 8, hm.z + 8], [up.x, up.z]); S.pitch = HORN ? 0.1 : 0.02;
    if (HORN) { S.hour = prnd(12.6, 14.4); x.setWeather('fair', false, prnd(170, 230)); S.wxQ.length = 0; S.wxQ.push({ k: 'overcast', d: 230 }, { k: 'storm', d: 4000 }, { k: 'storm', d: 4000 }); }
    else if (!x.AIRLESS && !x.SEA) { S.hour = prnd(9.5, 13.5); x.setWeather('clear', false, 900); }
    Object.assign(R, { state: 'search', cond: 100, name: ppick(PEOPLE), hurt: ppick(HURTS), beepT: 1, shoutT: 0, sigT: 10, fallSeen: false, warn: -99, answer: 0, heading: prand() * 6.28, t0: S.playMs, aboard: false, airT: 0, told: false }); R.trail.length = 0;
    rescuePlace();
    R.fig.group.visible = true; R.line.visible = false; R.el.firstElementChild.textContent = R.name;
    if (R.sub) { R.sub.visible = true; R.sub.position.set(R.pos.x + 2.4, x.hDraw(R.pos.x + 2.4, R.pos.z + 0.6), R.pos.z + 0.6); R.sub.rotation.y = R.heading; }
    const d = Math.hypot(R.pos.x - hm.x, R.pos.z - hm.z), F = x.isTouch ? (HORN ? 'Shout' : 'The Radio button') : 'F';
    if (HORN) {
      const hh = Math.floor(S.hour), mm = Math.floor((S.hour - hh) * 60), lo = Math.floor((R.pos.y - prnd(30, 70)) / 50) * 50;
      x.showCard(`Rescue call · ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, `${R.name} is down on the Hörnligrat`, `${R.name} has ${R.hurt} and cannot get down alone: off the marked line, somewhere between ${sp(lo)} and ${sp(lo + 150)} m. The beacon gives you the distance, not the direction, and it beeps faster as you close in. ${F} calls out: ${R.name} answers if the wind lets it through. A storm is due in about ${Math.round(stormIn() / 60)} minutes. Rope up together and get back down to the Hörnli hut.`, 'Go');
    } else {
      const lo = Math.floor(d * prnd(0.72, 0.9) / 100) * 100, band = x.SEA ? 200 : 500, w = wind(bearing(hm.x, hm.z, R.pos.x, R.pos.z)), mins = Math.round(100 / DRAIN[0] / 60);
      x.showCard(x.SEA ? 'Mayday · hydrophone' : 'Mayday · suit radio', `${R.name} is down ${x.SEA ? 'on the trench floor' : `out on ${WID === 'olympus' ? 'the plain' : 'the regolith'}`}`,
        `${R.name} has ${R.hurt}, ${x.SEA ? 'a submersible that will not lift,' : 'no way back,'} and ${AIR} for about ${mins} minutes. Last fix: ${w} of ${hm.name}, between ${fmtD(lo)} and ${fmtD(lo + band)} out, off the marked line. The beacon gives you the distance, not the direction. ${F} calls on the ${x.SEA ? 'hydrophone' : 'radio'}: ${R.name} can tell you where they are once your lamp is in sight. ${SPACE ? 'Take the rover (C). ' : ''}Plug in your spare ${AIR}, and bring ${R.name} back to ${hm.name}.`, 'Go');
    }
  }
  function rescueEnd(won) {
    M.over = true; const sec = (S.playMs - R.t0) / 1000, falls = S.falls, par = HORN ? 10 : x.SEA ? 8 : 6, score = Math.round(R.cond - falls * 5 - Math.max(0, sec / 60 - par) * 3), medal = score >= 75 ? 'Gold' : score >= 50 ? 'Silver' : 'Bronze', hm = home();
    if (!won) {
      if (HORN) x.showCard('Rescue', 'The helicopter took over', `${R.name} was in no state to go on, ${R.state === 'search' ? 'and you had not reached them' : 'still above the hut'}. The crew flew a long line in through a gap in the cloud after ${mmss(sec)}. Everyone is down, but it was not your rescue. Falls: ${falls}.`, 'Try again');
      else x.showCard('Rescue', x.SEA ? 'The surface ship took over' : 'The lander took over', `${R.name}'s ${AIR} ran down to the reserve ${R.state === 'search' ? 'before you got there' : `on the way back to ${hm.name}`}. ${x.SEA ? 'A recovery sled was dropped from the ship' : 'The emergency hopper was sent out'} after ${mmss(sec)}. Everyone is safe, but it was not your rescue. Falls: ${falls}.`, 'Try again');
      return share(`not this time · ${mmss(sec)} · ${R.state === 'search' ? 'not found' : 'found'}`);
    }
    const b = readJ(RBEST), best = !b || score > b.score; if (best) store.set(RBEST, JSON.stringify({ score, sec: Math.round(sec), medal }));
    const tail = `${medal} rescue, ${score} points.\n${best ? 'Your best rescue here.' : `Your best here: ${b.medal}, ${b.score} points in ${mmss(b.sec)}.`}`;
    if (HORN) x.showCard('Hörnlihütte · 3 260 m', 'Down safe, both of you', `${R.name} is in the hut with ${R.hurt}, a blanket and a bowl of soup. Time: ${mmss(sec)}. Condition on arrival: ${Math.round(R.cond)}% (${condName(R.cond)}). Your falls: ${falls}. ${tail}`, 'Another call');
    else x.showCard(hm.name, 'Back safe, both of you', `${R.name} is through the ${x.SEA ? 'wet lock' : 'airlock'} at ${hm.name} with ${R.hurt} and ${Math.round(R.cond)}% of a tank to spare. Time: ${mmss(sec)}. Your falls: ${falls}. ${tail}`, 'Another call');
    share(`${medal}, ${score} pts · ${mmss(sec)} · ${falls} fall${falls === 1 ? '' : 's'}`);
  }
  function shout() {
    if (S.t < R.shoutT) return; R.shoutT = S.t + 5;
    if (HORN) { x.sfx.burst('bandpass', 760, 3, 0.5, 0.22); x.sfx.burst('bandpass', 560, 3, 0.6, 0.18, 0.18); } else { x.sfx.burst('highpass', 2400, 0.8, 0.18, 0.08); x.sfx.ping(1500, 0.12, 0.04, 0.2); }
    R.answer = S.t + 1.4;
  }
  function answer() {
    const p = S.pos, d = p.distanceTo(R.pos), reach = HORN ? (S.w.snow > 0.5 ? 150 : 320) : x.SEA ? 170 : 520;
    if (d > reach) return toast(HORN ? (S.w.snow > 0.5 ? 'No answer: the storm swallows your voice' : 'No answer. Too far, or the ridge is in the way') : `${R.name}: “I cannot see your lamp yet. Keep coming.”`, 2800);
    let a = Math.atan2(R.pos.x - p.x, R.pos.z - p.z) - S.yaw; a = Math.atan2(Math.sin(a), Math.cos(a)) * 57.3; const A = Math.abs(a), side = a > 0 ? 'left' : 'right', dy = R.pos.y - p.y;
    const dir = A < 22 ? 'straight ahead' : A < 68 ? `ahead and to the ${side}` : A < 115 ? `to your ${side}` : A < 160 ? `behind you, to the ${side}` : 'behind you', vert = dy > 12 ? 'above you' : dy < -12 ? 'below you' : 'about level with you';
    const pn = panTo(R.pos.x, R.pos.z); x.sfx.burst('bandpass', 1900, 6, 0.5, 0.1, 0, 0.01, pn); x.sfx.burst('bandpass', 1900, 6, 0.5, 0.1, 0.7, 0.01, pn);
    toast(HORN ? `A whistle answers: ${dir}, ${vert}` : `${R.name}: “I have your lamp. I am ${dir}, ${vert}.”`, 3800);
  }
  function rescueAction() {
    if (R.state === 'search') return shout();
    const d = S.pos.distanceTo(R.pos);
    if (R.state === 'roped') { if (R.aboard) return toast(`${R.name} is in the seat beside you`, 1800); R.state = 'found'; R.line.visible = false; return toast(`${R.name} is off the ${HORN ? 'rope' : 'tether'} and waits here`, 2200); }
    if (d > 7) return toast(`Go back to ${R.name} to ${HORN ? 'rope up' : 'clip on'}`, 2200);
    R.state = 'roped'; R.trail.length = 0; R.line.visible = true; x.sfx.clink();
    toast(HORN ? `Roped together. ${R.name} follows where you go: slowly, and not down steep rock without an anchor (${x.isTouch ? 'Anchor' : 'E'}) or the fixed ropes`
      : `Clipped together. ${R.name} follows where you go, slowly${SPACE ? ', and rides beside you in the rover: pull up close and wait a moment' : ''}`, 5600);
  }
  function rescueUpdate(dt) {
    const p = S.pos, c = R.pos, d = p.distanceTo(c), storm = HORN && S.w.snow > 0.5, hm = home(), rv = x.rover;
    R.cond -= dt * DRAIN[R.state === 'search' ? 0 : 1] * (storm ? 2.5 : 1);
    if (R.answer && S.t > R.answer) { R.answer = 0; answer(); }
    R.moving = false;
    if (R.state === 'search') {
      R.beepT -= dt; if (R.beepT <= 0) { R.beepT = clamp(d / (HORN ? 170 : 420), 0.16, 2.6); x.sfx.ping(d < 25 ? 1760 : 1320, 0.07, 0.045); }
      R.sigT -= dt; if (R.sigT <= 0 && d < (HORN ? 280 : x.SEA ? 160 : 700)) { R.sigT = 24; _v.set(rnd(-2, 2), 34, rnd(-2, 2)); flareShoot(_w.set(c.x, c.y + 1.4, c.z), _v, false); if (d > 30) toast(`A red flare goes up, to the ${wind(bearing(p.x, p.z, c.x, c.z))}`, 2600); }
      if (d < (S.drive ? 9 : 4.5) && !S.fall) {
        R.state = 'found'; R.cond = Math.min(100, R.cond + (HORN ? 4 : 8)); x.sfx.clink();
        toast(HORN ? `You reached ${R.name}: ${R.hurt}, cold but talking. ${x.isTouch ? 'Rope' : 'F'} ropes you together for the way down` : `You reached ${R.name}: ${R.hurt}. Your spare ${AIR} is plugged in. ${S.drive ? 'Get out (C) and clip' : 'Clip'} on with ${x.isTouch ? 'Clip' : 'F'}`, 6200);
      }
    } else if (R.state === 'roped') {
      if (R.aboard) {          // beside you in the rover
        if (!S.drive || !rv) { R.aboard = false; if (rv) { const s = Math.sin(rv.yaw), k = Math.cos(rv.yaw); c.set(rv.x - k * 2.1, 0, rv.z + s * 2.1); } R.trail.length = 0; R.line.visible = true; }
        else {
          c.set(rv.x, rv.y, rv.z); R.heading = rv.yaw;
          if (rv.air) R.airT += dt; else { if (R.airT > 1.6) { R.cond -= 4; toast(`A hard landing. Go easier on ${R.name}`, 2400); } R.airT = 0; }
        }
      } else if (S.drive && rv && Math.hypot(rv.x - c.x, rv.z - c.z) < 7 && Math.abs(rv.v) < 3) { R.aboard = true; R.line.visible = false; R.airT = 0; x.sfx.clink(); toast(`${R.name} is aboard. Back to ${hm.name}`, 2600); }
      if (!R.aboard) {
        const tr = R.trail, last = tr[tr.length - 1];
        if (!S.air && !S.fall && (!last || Math.hypot(last.x - p.x, last.z - p.z) > 0.7)) { tr.push({ x: p.x, z: p.z }); if (tr.length > 400) tr.shift(); }
        const left = Math.hypot(p.x - c.x, p.z - c.z);          // how far behind: after a fall or an abseil of yours, a long way
        if (left > 70 && !S.drive) { c.set(p.x + 1.6, 0, p.z + 0.8); tr.length = 0; }          // you were carried off: they are brought to you
        while (tr.length > 1 && Math.hypot(tr[0].x - c.x, tr[0].z - c.z) < 0.4) tr.shift();
        if (tr.length && left > 2.6) {
          const tx = tr[0].x - c.x, tz = tr[0].z - c.z, td = Math.hypot(tx, tz) || 1, st = Math.min(td, (left > 8 ? 4.6 : 3.4) * dt);
          c.x += tx / td * st; c.z += tz / td * st; R.heading = Math.atan2(tx, tz); R.phase += st * 2.2; R.moving = true;
        }
        c.y = x.hDraw(c.x, c.z);
        if (S.drive && left > 12 && !R.told) { R.told = true; toast(`${R.name} is not aboard: pull up beside them and wait a moment`, 3400); }
        if (S.moveKind === 'climb' && S.moving && !S.rap && !x.roped() && !x.onFixed()) { R.cond -= 1.2 * dt; if (S.t - R.warn > 7) { R.warn = S.t; toast(`Too steep to bring ${R.name} down on a short rope: place an anchor (${x.isTouch ? 'Anchor' : 'E'})${HORN ? ', or keep to the fixed ropes' : ''}`, 3800); } }
        if (S.fall && !R.fallSeen) { R.fallSeen = true; R.cond -= 7; toast(`Your fall pulled ${R.name} off balance`, 2600); }
      }
      if (R.cond > 0 && Math.hypot(hm.x - p.x, hm.z - p.z) < (HORN ? 28 : 40) && Math.hypot(hm.x - c.x, hm.z - c.z) < 55) return rescueEnd(true);
    }
    if (!S.fall) R.fallSeen = false;
    if (R.cond <= 0) { R.cond = 0; return rescueEnd(false); }
    // the figure: sitting and waving, limping along behind you, or in the seat beside you
    const f = R.fig, G = f.group, k = Math.min(1, dt * 8), walk = R.state === 'roped' && R.moving && !R.aboard;
    if (!R.aboard && (R.state !== 'roped' || !R.moving)) { const a = Math.atan2(p.x - c.x, p.z - c.z); let dh = a - R.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); R.heading += dh * Math.min(1, dt * 3); }
    const sit = R.state !== 'roped' || R.aboard, sw = Math.sin(R.phase);
    if (R.aboard) { G.quaternion.copy(rv.group.quaternion); G.position.set(-0.38, 0.02, -0.25).applyQuaternion(G.quaternion).add(rv.group.position); }
    else { G.position.set(c.x, c.y - (sit ? 0.5 : 0), c.z); G.rotation.set(0, R.heading, 0); }
    f.legL.rotation.x = lerp(f.legL.rotation.x, sit ? -1.5 : walk ? sw * 0.45 : 0, k); f.legR.rotation.x = lerp(f.legR.rotation.x, sit ? -1.4 : walk ? -sw * 0.2 : 0, k);
    if (f.shinL) { f.shinL.rotation.x = lerp(f.shinL.rotation.x, R.aboard ? 1.3 : sit ? 0.5 : 0.1, k); f.shinR.rotation.x = lerp(f.shinR.rotation.x, R.aboard ? 1.3 : sit ? 0.3 : 0.1, k); }
    f.armL.rotation.x = lerp(f.armL.rotation.x, walk ? -sw * 0.35 : -0.25, k);
    f.armR.rotation.x = lerp(f.armR.rotation.x, R.state === 'search' && d < 90 ? -2.75 + Math.sin(S.t * 7) * 0.35 : walk ? sw * 0.35 : -0.25, k);
    if (R.line.visible) { const a = R.line.geometry.attributes.position; a.setXYZ(0, p.x, p.y + 1.0, p.z); a.setXYZ(1, c.x, c.y + 1.0, c.z); a.needsUpdate = true; }
  }
  function rescueHud() {
    const p = S.pos, d = p.distanceTo(R.pos), hm = home();
    const q = d > 200 ? Math.round(d / 20) * 20 : d > 50 ? Math.round(d / 10) * 10 : d > 15 ? Math.round(d / 5) * 5 : Math.round(d);
    $('next').textContent = R.state === 'search' ? `Beacon ${q >= 1000 ? `${(q / 1000).toFixed(2)} km` : `${q} m`} · ${clockTxt()}` : `${hm.name} ${fmtD(Math.hypot(hm.x - p.x, hm.z - p.z))} · ${clockTxt()}`;
    $('found').textContent = `${R.name}: ${condName(R.cond)} ${Math.round(R.cond)}%${R.aboard ? ' · aboard' : R.state === 'roped' ? (HORN ? ' · roped' : ' · clipped on') : R.state === 'found' ? (HORN ? ' · not roped' : ' · not clipped on') : ''}`;
    const show = (R.state !== 'search' || d < 45) && d > 6 && !R.aboard && S.mode === 'play';
    if (show) tagAt(R.el, R.pos.x, R.pos.y + 2.4, R.pos.z, `${Math.round(d)} m`);
    R.el.style.opacity = show ? 1 : 0;
    const b = $('bFire'); if (b) b.textContent = R.state === 'search' ? (HORN ? 'Shout' : 'Radio') : HORN ? 'Rope' : 'Clip';
  }

  // ───────────── what main.js calls ─────────────
  M.begin = () => {
    M.over = false; flareInit(); flaresClear(); x.reset(); reseed(); tryNo = M.daily ? dailyTry() : 0;
    x.yeti.placed = false; if (x.yeti.group) x.yeti.group.visible = false; if (x.yeti.el) x.yeti.el.style.opacity = 0;
    S.summited = true; S.done = true; S.jumped = true;          // no summit card, no logbook line
    document.body.classList.add('special', `game-${M.kind}`);
    const b = $('bFire'); if (b) b.textContent = M.kind === 'hunted' ? 'Fire' : HORN ? 'Shout' : 'Radio';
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
  M.no = (what) => {          // sleeping, the drone, trees, changing the weather: not in these games. The rover is.
    if (M.kind === 'climb') return false;
    if (what === 'tree' && (M.kind !== 'hunted' || x.OFF)) return false;
    if (what !== 'weather') toast(what === 'sleep' ? 'No time to sleep' : what === 'fly' ? 'No drone on this one' : 'No time to climb trees', 1800);
    return true;
  };
  M.rate = (base) => (M.kind === 'hunted' && DAWN ? 8.5 / HUNT : base);          // the hunted night is as long as the round
  M.speedK = () => (M.kind === 'rescue' && R.state === 'roped' && !R.aboard ? 0.62 : 1);
  M.died = () => {
    if (M.kind === 'rescue' && R.state === 'roped') { R.aboard = false; R.cond -= 15; R.pos.set(S.pos.x + 1.6, 0, S.pos.z + 0.8); R.pos.y = x.hDraw(R.pos.x, R.pos.z); R.trail.length = 0; R.line.visible = true; toast(`That cost ${R.name} dearly. You are both back at your last anchor or post`, 4200); }
    if (M.kind === 'hunted') for (const h of H.list) if (h.state === 'charge' || h.state === 'hunt') { h.state = 'tired'; h.t = 4; h.away = 3; }
  };
  // the title screen: which game
  const hm0 = () => (x.POI[HOME] ? x.POI[HOME].name : 'base'), st0 = () => (x.POI[0] ? x.POI[0].name : 'base');
  const LEDE = {
    rescue: () => (HORN ? 'A climber is hurt somewhere on the Hörnligrat above the hut, off the marked line. Find them with the beacon and your voice, rope up together, and bring them down to the Hörnli hut before the storm takes hold. A round takes 10 to 15 minutes.'
      : x.SEA ? `A pilot is down on the trench floor in a submersible that will not lift, a few hundred metres from ${hm0()} and running out of air. Find them with the beacon and the hydrophone, clip on, and walk them back.`
      : `Someone is stranded out on the open ground, a kilometre or more from ${hm0()}, and their oxygen is running down. Take the rover, find them with the beacon and the radio, and drive them back.`),
    hunted: () => `Night at ${st0()}, and the ${NAMES[1]} are out. They come in a pack, from one side at a time, and you start with two flares. Run for the supply drops: a flare drives one of them off, and a flare burning on the ground holds the whole pack back for a few seconds. ${SPACE ? 'The rover outruns them while its charge lasts. ' : ''}Hold out for seven minutes, until ${DAWN ? 'dawn' : 'the pickup'}.`,
  };
  let lede0 = null;
  M.title = () => {          // after main.js has set the title screen up for the climb
    for (const b of document.querySelectorAll('[data-game]')) { const on = b.dataset.game === M.kind; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }
    const le = $('tLede'), db = $('dailyBtn'); if (lede0 === null) lede0 = le.textContent;
    if (db) { db.hidden = M.kind === 'climb'; db.classList.toggle('on', M.daily); db.setAttribute('aria-checked', M.daily); }
    if (M.kind === 'climb') { le.textContent = lede0; return; }
    const tries = M.daily ? ((dailyGet()[dslot()] || {}).tries || 0) : 0;
    le.textContent = LEDE[M.kind]() + (M.daily ? ` Daily challenge, ${today()}: the same ${M.kind === 'rescue' ? 'call' : 'night'} for everyone today.${tries ? ` You have tried it ${tries} time${tries > 1 ? 's' : ''}.` : ''}` : '');
    $('continue').hidden = true; $('saveInfo').hidden = true; $('start').classList.remove('second'); $('start').textContent = M.kind === 'rescue' ? (M.daily ? 'Take today’s call' : 'Take the call') : M.daily ? 'Start tonight’s hunt' : 'Start the night';
    const b = readJ(M.kind === 'rescue' ? RBEST : HBEST), li = $('logInfo');
    li.hidden = !b; if (b) li.textContent = M.kind === 'rescue' ? `Best rescue here: ${b.medal}, ${b.score} points in ${mmss(b.sec)}` : `Best night here: ${b.off} driven off${b.won ? ` · ${DAWN ? 'dawn seen' : 'held out'}` : ''}`;
  };
  const keep = () => { try { sessionStorage.setItem('mh-game', M.kind); sessionStorage.setItem('mh-daily', M.daily ? '1' : ''); } catch (e) { /* not kept */ } };
  M.set = (kind) => { M.kind = kind; keep(); x.refreshTitle(); };
  M.init = () => {
    for (const b of document.querySelectorAll('[data-game]')) b.addEventListener('click', () => M.set(b.dataset.game));
    const db = $('dailyBtn'); if (db) db.addEventListener('click', () => { M.daily = !M.daily; keep(); x.refreshTitle(); });
    const sb = $('share'); if (sb) sb.addEventListener('click', () => M.copy());
    let k = 'climb'; try { k = sessionStorage.getItem('mh-game') || 'climb'; M.daily = sessionStorage.getItem('mh-daily') === '1'; } catch (e) { /* not kept */ }
    M.kind = ['climb', 'rescue', 'hunted'].includes(k) ? k : 'climb';
  };
  M.debug = { H, R, FL, fire, flareShoot, spawnWave };
  return M;
}
