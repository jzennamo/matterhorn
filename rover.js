// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// The rover: a two-seat open car for the Moon, Mars and Io. This file builds it and drives it; main.js decides who is at the wheel.
import * as T from './three.module.min.js';

export const ROVER = {
  top: 18, fast: 26, reverse: 5,          // m/s
  accel: 4.5, brake: 9, coast: 2.2, hard: 12,          // m/s²: drive (more from rest, less near top speed), brakes, rolling on with the foot off, and the most it will ever slow by
  maxDeg: 33, base: 2.3, track: 1.15,     // steepest ground it holds on (Mars and Io fit cleated wheels: see main.js); half the wheelbase is base / 2; half the track
  wheelR: 0.42, reach: 3.2,               // how close you must stand to climb aboard
};
const D = 180 / Math.PI, clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function buildRover(accent = 0xe8601c) {
  const g = new T.Group(), mat = (c, e = 0) => new T.MeshLambertMaterial({ color: c, emissive: e });
  const grey = mat(0x7c8085), dark = mat(0x202326), steel = mat(0xa9adb2), gold = mat(0xb98a34), white = mat(0xe8e6e0), orange = mat(accent), lens = mat(0xfff2d0, 0x6a5c38);
  const box = (w, h, d, m, x, y, z, p = g) => { const b = new T.Mesh(new T.BoxGeometry(w, h, d), m); b.position.set(x, y, z); p.add(b); return b; };
  const tube = (a, b, r, m, p = g) => {
    const A = new T.Vector3(...a), B = new T.Vector3(...b), v = B.clone().sub(A), c = new T.Mesh(new T.CylinderGeometry(r, r, v.length(), 7), m);
    c.position.copy(A).add(B).multiplyScalar(0.5); c.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize()); p.add(c); return c;
  };
  box(1.5, 0.12, 3.0, grey, 0, 0.62, 0); box(1.3, 0.05, 2.7, dark, 0, 0.70, 0);          // chassis and floor pan
  for (const s of [-1, 1]) { tube([s * 0.75, 0.68, -1.45], [s * 0.75, 0.68, 1.45], 0.04, steel); box(0.05, 0.10, 2.2, orange, s * 0.79, 0.62, 0); }
  for (const s of [-1, 1]) {                                                                // two webbed seats
    box(0.52, 0.06, 0.50, white, s * 0.38, 0.92, -0.30); box(0.52, 0.52, 0.05, white, s * 0.38, 1.20, -0.58).rotation.x = -0.16;
    for (const z of [-0.5, -0.1]) tube([s * 0.38, 0.7, z], [s * 0.38, 0.9, z], 0.03, steel);
  }
  box(0.34, 0.20, 0.26, grey, 0, 1.08, 0.52).rotation.x = -0.5; tube([0, 0.7, 0.56], [0, 1.0, 0.54], 0.04, steel);          // console
  box(0.26, 0.10, 0.01, lens, 0, 1.125, 0.385).rotation.x = -0.5;
  tube([0, 0.95, 0.12], [0, 1.14, 0.16], 0.02, steel); tube([-0.09, 1.14, 0.16], [0.09, 1.14, 0.16], 0.022, dark);             // the T-handle
  box(1.2, 0.34, 0.55, white, 0, 0.90, -1.15); box(1.22, 0.06, 0.57, orange, 0, 0.98, -1.15);                                // tool pallet
  tube([-0.62, 0.7, -1.42], [-0.62, 1.85, -1.42], 0.025, steel);                                                              // mast and dish, behind the driver
  const dish = new T.Mesh(new T.ConeGeometry(0.42, 0.16, 18, 1, true), new T.MeshLambertMaterial({ color: 0xc9b47a, side: T.DoubleSide })); dish.position.set(-0.62, 1.94, -1.42); dish.rotation.x = Math.PI - 0.5; g.add(dish);
  for (const s of [-1, 1]) { const l = new T.Mesh(new T.CylinderGeometry(0.09, 0.07, 0.10, 12), lens); l.rotation.x = Math.PI / 2; l.position.set(s * 0.45, 0.72, 1.55); g.add(l); }
  const wheels = [];
  for (const z of [1, -1]) for (const s of [-1, 1]) {
    const hub = new T.Group(), spin = new T.Group(); hub.position.set(s * ROVER.track, ROVER.wheelR, z * ROVER.base / 2); hub.add(spin); g.add(hub);
    const tyre = new T.Mesh(new T.CylinderGeometry(ROVER.wheelR, ROVER.wheelR, 0.26, 20, 1, true), new T.MeshLambertMaterial({ color: 0x8f9296, side: T.DoubleSide })); tyre.rotation.z = Math.PI / 2; spin.add(tyre);
    const disc = new T.Mesh(new T.CylinderGeometry(0.27, 0.27, 0.10, 16), gold); disc.rotation.z = Math.PI / 2; spin.add(disc);
    for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2, b = box(0.27, 0.03, 0.09, dark, 0, Math.cos(a) * ROVER.wheelR, Math.sin(a) * ROVER.wheelR, spin); b.rotation.x = a; }          // treads, so you can see it turn
    tube([s * 0.72, 0.62, z * ROVER.base / 2], [s * 1.02, ROVER.wheelR, z * ROVER.base / 2], 0.045, steel);
    const f = new T.Mesh(new T.CylinderGeometry(0.52, 0.52, 0.36, 12, 1, true, -0.95, 1.9), new T.MeshLambertMaterial({ color: accent, side: T.DoubleSide })); f.rotation.set(0, 0, Math.PI / 2); f.rotation.order = 'XYZ';
    const fw = new T.Group(); fw.add(f); fw.position.copy(hub.position); fw.rotation.x = 0; f.geometry.rotateY(Math.PI / 2); g.add(fw);          // fender
    wheels.push({ hub, spin, front: z > 0 });
  }
  return { group: g, wheels, x: 0, y: 0, z: 0, yaw: 0, v: 0, vy: 0, steer: 0, air: false, maxDeg: ROVER.maxDeg, ceil: 1e9, n: new T.Vector3(0, 1, 0), stop: '' };
}

// Set it on the ground: the height is the mean of the four wheels', the tilt is the plane through them.
const _f = new T.Vector3(), _r = new T.Vector3(), _u = new T.Vector3(), _m = new T.Matrix4(), _q = new T.Quaternion(), _q2 = new T.Quaternion(), _e = new T.Euler();
export function groundUnder(r, hAt) {
  const s = Math.sin(r.yaw), c = Math.cos(r.yaw), L = ROVER.base / 2, W = ROVER.track, h = (a, b) => hAt(r.x + s * a + c * b, r.z + c * a - s * b);          // a: forward, b: to the model's +x
  const fp = h(L, W), fm = h(L, -W), bp = h(-L, W), bm = h(-L, -W);
  _f.set(s * 2 * L, (fp + fm - bp - bm) / 2, c * 2 * L); _r.set(c * 2 * W, (fp + bp - fm - bm) / 2, -s * 2 * W);
  _u.crossVectors(_f, _r).normalize();
  return (fp + fm + bp + bm) / 4;
}
export function poseRover(r, dt) {
  if (!r.air) r.n.lerp(_u, Math.min(1, dt * 8)).normalize();
  _f.set(Math.sin(r.yaw), 0, Math.cos(r.yaw)); _r.crossVectors(r.n, _f).normalize(); _f.crossVectors(_r, r.n);
  _q.setFromRotationMatrix(_m.makeBasis(_r, r.n, _f));
  const k = Math.min(1, dt * 5);          // the body on its springs: it leans out of a bend, squats under power and dips under the brakes
  r.roll = (r.roll || 0) + (clamp((r.lat || 0) * 0.007, -0.075, 0.075) - (r.roll || 0)) * k; r.dip = (r.dip || 0) + (clamp(-(r.lon || 0) * 0.006, -0.05, 0.05) - (r.dip || 0)) * k;
  r.group.quaternion.copy(_q).multiply(_q2.setFromEuler(_e.set(r.dip, 0, r.roll))); r.group.position.set(r.x, r.y, r.z);
  for (const w of r.wheels) { w.spin.rotation.x += r.v * dt / ROVER.wheelR; w.hub.rotation.y = w.front ? r.steer : -r.steer * 0.6; }          // all four wheels steer, as on the real one
}

// One step. throttle and turn: -1..1 (turn: + is right). env: hAt, slopeAt (degrees), g (m/s²), size, push(pos) → true if it hit something solid.
// It drives like a light car on loose ground: quick off the mark, it rolls on when you lift off, the slope pulls at it, the steering
// tightens up with speed (the tyres have only so much grip, and past it the tail steps out), and it eases off before ground too steep
// to hold, rather than meeting a wall there.
export function driveRover(r, inp, env, dt) {
  const s0 = Math.sin(r.yaw), c0 = Math.cos(r.yaw), v0 = r.v, y0 = r.yaw;
  r.stop = ''; r.drift = r.drift || 0;
  if (!r.air) {
    const up = (env.hAt(r.x + s0 * 1.5, r.z + c0 * 1.5) - env.hAt(r.x - s0 * 1.5, r.z - c0 * 1.5)) / 3, th = inp.throttle, dir = Math.sign(r.v || th);
    let top = (inp.fast ? ROVER.fast : ROVER.top) * clamp(1 - Math.max(0, up * dir) * 1.0, 0.25, 1), hold = 1e9, why = '';          // slower uphill
    if (dir) {          // ground too steep to hold on, or the end of the radio link, ahead: the speed it may still carry there falls to nothing
      const here = env.slopeAt(r.x, r.z), reach = 2.2 + r.v * r.v / (2 * ROVER.hard);
      for (const k of [0.3, 0.65, 1]) {
        const d = Math.max(1.6, reach * k), x = r.x + s0 * dir * d, z = r.z + c0 * dir * d, sl = env.slopeAt(x, z), high = r.y > r.ceil && env.hAt(x, z) > r.y + 0.05;
        if (!high && !(sl > r.maxDeg - 7 && sl > here - 0.2)) continue;
        const room = Math.max(0, d - 1.6), lim = high || sl >= r.maxDeg ? Math.sqrt(2 * ROVER.hard * room * 0.8) : Math.max((r.maxDeg - sl) / 7 * ROVER.top, Math.sqrt(2 * ROVER.hard * room * 0.8));
        if (lim < hold) { hold = lim; why = high ? 'high' : 'steep'; }
      }
    }
    top = Math.min(top, hold);
    const want = inp.brake ? 0 : th > 0 ? th * top : th * Math.min(ROVER.reverse, hold);
    const over = Math.abs(r.v) > hold + 0.05 && Math.sign(r.v) === dir, turning = th && Math.sign(want) !== Math.sign(r.v) && Math.abs(r.v) > 0.5;
    const rate = over ? ROVER.hard : inp.brake || turning ? ROVER.brake : th ? ROVER.accel * (1.6 - 0.9 * Math.min(1, Math.abs(r.v) / ROVER.top)) : ROVER.coast;          // most pull from rest
    r.v += clamp((over ? Math.sign(r.v) * hold : want) - r.v, -rate * dt, rate * dt);
    if ((th || Math.abs(r.v) > 0.4) && !inp.brake && !over) r.v -= env.g * 0.35 * up / Math.sqrt(1 + up * up) * dt;          // the slope pulls at it while it rolls; at rest the brakes hold
    if (hold < 0.6 && Math.abs(r.v) < 0.6 && Math.sign(r.v || th) === dir) { r.v = 0; r.stop = why; }
    // steering: full lock at a crawl; at speed, no more turn than the tyres can hold
    const av = Math.abs(r.v), grip = 14 + 0.5 * env.g, geo = 0.55 / (1 + av * 0.06), lock = Math.min(geo, Math.atan(grip * ROVER.base / (1.6 * Math.max(av * av, 1))));
    r.steer += (-inp.turn * lock - r.steer) * Math.min(1, dt * (Math.abs(inp.turn) > 0.05 ? 5 : 8));
    const w = r.v * Math.tan(r.steer) * 1.6 / ROVER.base; r.yaw += w * dt;
    const sat = clamp((geo - lock) / geo, 0, 1) * Math.abs(inp.turn) * clamp((av - 9) / 9, 0, 1) * (inp.brake ? 1.6 : 1);          // asked for more than there is: the tail slides
    r.drift = clamp(r.drift + w * dt * 0.55 * sat - r.drift * Math.min(1, dt * 3.2), -0.32, 0.32);
    r.lat = w * r.v; r.lon = (r.v - v0) / Math.max(dt, 1e-3);
  } else { r.lat = 0; r.lon = 0; }
  const s = Math.sin(r.yaw - r.drift), c = Math.cos(r.yaw - r.drift);
  if (r.stop) { r.y = groundUnder(r, env.hAt); poseRover(r, dt); return; }
  r.x = clamp(r.x + s * r.v * dt, 40, env.size - 40); r.z = clamp(r.z + c * r.v * dt, 40, env.size - 40);
  const p = { x: r.x, y: r.y, z: r.z };
  if (env.push(p)) {          // a hut or a big stone: it glances off, and only a square hit stops it
    const px = p.x - r.x, pz = p.z - r.z, d = Math.hypot(px, pz); r.x = p.x; r.z = p.z;
    if (d > 0.002) {
      const dir = Math.sign(r.v) || 1, head = clamp(-(px * s + pz * c) * dir / d, 0, 1), side = (px * c - pz * s) / d;          // how square the hit was; which side the push came from
      r.v *= Math.exp(-(1.5 + 8 * head * head) * dt); if (!r.air) r.yaw += side * dir * (1 - head) * Math.min(1.2, Math.abs(r.v) * 0.12) * dt;
      if (head > 0.7 && Math.abs(r.v) < 1.5) r.stop = 'hit';
    }
  }
  const gy = groundUnder(r, env.hAt);
  if (r.air) {
    r.vy -= env.g * dt; r.y += r.vy * dt;
    if (r.y <= gy) { r.landed = -r.vy; r.y = gy; r.air = false; r.vy = 0; }
  } else {
    const vy = clamp((gy - r.y) / Math.max(dt, 1e-3), -12, 3), fallY = r.y + r.vy * dt - env.g * dt * dt;
    if (Math.abs(r.v) > 7 && fallY > gy + 0.03) { r.air = true; r.y = fallY; r.vy -= env.g * dt; }          // over a crest at speed, all four wheels leave the ground
    else { r.y = Math.abs(gy - r.y) > 2 ? gy : r.y + (gy - r.y) * Math.min(1, dt * 18); r.vy += (vy - r.vy) * Math.min(1, dt * 12); }
  }
  r.dyaw = r.yaw - y0;
  poseRover(r, dt);
}
