// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// Controllers. Two ways in, one state out:
//  - anything the browser's Gamepad API sees (Xbox, PlayStation, Switch 1 pads, a virtual pad from a driver);
//  - Switch 2 controllers (Joy-Con 2, Pro Controller 2), which macOS does not list as gamepads. Chrome can talk to them
//    directly over Bluetooth LE, so no driver is needed. The packet layout below is the one the community worked out
//    (joycon2cpp, Joy2Win, JoyCon2Mac): one input characteristic that notifies a report of 60-odd bytes.
// Buttons are numbered as in the W3C "standard gamepad": 0 bottom, 1 right, 2 left, 3 top, 4 L, 5 R, 6 ZL, 7 ZR,
// 8 minus/select, 9 plus/start, 10 left stick, 11 right stick, 12-15 d-pad up/down/left/right, 16 home.

const SVC = 'ab7de9be-89fe-49ad-828f-118f09df7fd0', SVC2 = '00c5af5d-1964-4e30-8f51-1956f96bd280';
const CH_INPUT = 'ab7de9be-89fe-49ad-828f-118f09df7fd2', CH_COMMAND = '649d4ac9-8eb7-4e6c-af44-1ea54fe5f005';
const NINTENDO = 0x0553;
const NB = 17;

export const pad = {
  mx: 0, mz: 0,            // left stick: right, forward
  lx: 0, ly: 0,            // right stick: right, up
  btn: new Array(NB).fill(false),
  family: 'nintendo',      // whose letters to print: nintendo, xbox or ps
  last: false,             // the pad was the last thing touched (hints then name its buttons)
  joycons: [],             // Switch 2 controllers connected over Bluetooth
  gamepads: 0,
  status: '',
};
const prev = new Array(NB).fill(false);

// ───────── Switch 2 controllers over Bluetooth ─────────
const mkStick = () => ({ cx: 2048, cy: 2048, ok: false, n: 0, sx: 0, sy: 0, px: -1, py: -1, x: 0, y: 0 });
// 12-bit pairs packed in three bytes. A stick the controller does not have reads zero and never calibrates.
function readStick(dv, o, s) {
  const b0 = dv.getUint8(o), b1 = dv.getUint8(o + 1), b2 = dv.getUint8(o + 2);
  const rx = ((b1 & 0x0f) << 8) | b0, ry = (b2 << 4) | (b1 >> 4);
  const neutral = rx >= 1500 && rx <= 2600 && ry >= 1500 && ry <= 2600;
  if (neutral && Math.abs(rx - s.px) <= 6 && Math.abs(ry - s.py) <= 6) {
    s.n++; s.sx += rx; s.sy += ry;
    if (s.n >= 20) { s.cx = s.sx / s.n; s.cy = s.sy / s.n; s.ok = true; s.n = 0; s.sx = s.sy = 0; }      // resting: that is the centre
  } else { s.n = 0; s.sx = s.sy = 0; }
  s.px = rx; s.py = ry;
  if (!s.ok) { s.x = s.y = 0; return; }
  s.x = Math.max(-1, Math.min(1, (rx - s.cx) / 2048 * 1.7)); s.y = Math.max(-1, Math.min(1, (ry - s.cy) / 2048 * 1.7));
}
// One report. Byte 4: right-hand buttons, byte 5: the middle ones, byte 6: left-hand buttons; sticks at 10 and 13.
export function parseReport(jc, dv) {
  if (dv.byteLength < 16) return;
  const r = dv.getUint8(4), m = dv.getUint8(5), l = dv.getUint8(6), b = jc.btn;
  b[2] = !!(r & 0x01); b[0] = !!(r & 0x02); b[3] = !!(r & 0x04); b[1] = !!(r & 0x08);      // Y (left), B (bottom), X (top), A (right)
  b[5] = !!(r & 0x40) || !!(l & 0x10); b[7] = !!(r & 0x80);                                  // R (and the left rail's SR), ZR
  b[8] = !!(m & 0x01); b[9] = !!(m & 0x02); b[11] = !!(m & 0x04); b[10] = !!(m & 0x08); b[16] = !!(m & 0x10);
  b[13] = !!(l & 0x01); b[12] = !!(l & 0x02); b[15] = !!(l & 0x04); b[14] = !!(l & 0x08);    // d-pad down, up, right, left
  b[4] = !!(l & 0x40) || !!(r & 0x20); b[6] = !!(l & 0x80);                                  // L (and the right rail's SL), ZL
  readStick(dv, 10, jc.ls); readStick(dv, 13, jc.rs);
  jc.reports++;
}
export const bluetoothOK = () => typeof navigator !== 'undefined' && !!navigator.bluetooth && !!navigator.bluetooth.requestDevice;

// Ask Chrome for one controller (its chooser opens: this must be called from a click) and start listening to it.
// Call it once per Joy-Con. Returns the device's name.
export async function connectJoyCon(any = false) {
  if (!bluetoothOK()) throw new Error('This browser has no Web Bluetooth. Use Chrome or Edge.');
  // A Joy-Con 2 broadcasts in two ways. After a plain button press it calls the console it belongs to (that console's address sits in
  // bytes 10-15 of its Nintendo data) and ignores everyone else: a link to it opens and dies within a fifth of a second. Only in pairing
  // mode (sync button held, those bytes zero) does it accept a new host. So the list offers only controllers in pairing mode.
  const SYNC_AD = { companyIdentifier: NINTENDO, dataPrefix: new Uint8Array(16), mask: Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255) };
  const opt = any ? { acceptAllDevices: true, optionalServices: [SVC, SVC2] } : { filters: [{ manufacturerData: [SYNC_AD] }], optionalServices: [SVC, SVC2] };
  // Chrome remembers controllers it was allowed to use and lists them as "Paired" whether or not they are in pairing mode now.
  // Forget the ones not in use, where Chrome lets us, so the list shows only what can really be linked.
  if (navigator.bluetooth.getDevices) {
    try { for (const d of await navigator.bluetooth.getDevices()) if (!(d.gatt && d.gatt.connected) && d.forget) await d.forget(); } catch (e) { /* not available here */ }
  }
  return attach(await navigator.bluetooth.requestDevice(opt));
}
// Open the link to a controller Chrome has handed us and start listening to it. One attempt per controller at a time, and slowly:
// a Joy-Con 2 that is tried again and again in quick succession stops answering for minutes.
const INPUT_ALT = ['cc1bbbb5-7354-4d32-a716-a81cb241a32a', 'd5a9e01e-2ffc-4cca-b20c-8b67142bf442', '7492866c-ec3e-4619-8258-32755ffcc0f8'];      // the same report under each model's own name: left, right, Pro
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const linking = new Map(), byDev = new WeakMap();
function attach(dev) {
  if (linking.has(dev.id)) return linking.get(dev.id);
  const p = attach1(dev).finally(() => linking.delete(dev.id));
  linking.set(dev.id, p); return p;
}
async function attach1(dev) {
  const say = (m) => { pad.status = m; if (pad.onChange) pad.onChange(m, true); };
  const old = pad.joycons.find((j) => j.dev === dev || j.dev.id === dev.id);
  if (old && old.dev.gatt.connected && old.reports) return old.name;
  if (old) pad.joycons.splice(pad.joycons.indexOf(old), 1);
  say('Linking to the controller…');
  let gatt = null, why = '', stale = false;
  for (let i = 0, gap = 1500; i < 3 && !gatt; i++, gap *= 2) {
    let timer = 0;
    try {
      gatt = await Promise.race([dev.gatt.connect(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('no answer in 6 s')), 6000); })]);
    } catch (e) {
      why = e && e.message ? e.message : String(e);
      if (/no answer/.test(why)) { try { dev.gatt.disconnect(); } catch (e2) { /* nothing to stop */ } stale = true; break; }      // stop asking
      if (i < 2) await wait(gap);
    } finally { clearTimeout(timer); }
  }
  if (!gatt) {
    if (dev.forget) { try { await dev.forget(); } catch (e) { /* keep it then */ } }      // so a dead entry is not offered as "Paired" again
    throw new Error(stale ? 'The controller is not in pairing mode: it is calling its own console and ignores this computer. HOLD its small round sync button (on the rail side) for about three seconds, until the lights run back and forth, then press Connect again straight away.'
      : `Could not link to the controller (${why}). Leave it alone for a few minutes, then hold its small sync button until the lights run and try once more.`);
  }
  say('Link open. Finding its controls…');
  let input = null, alt = null, command = null;
  for (const s of await gatt.getPrimaryServices()) {
    let cs = []; try { cs = await s.getCharacteristics(); } catch (e) { /* a service we may not read */ }
    for (const c of cs) { if (c.uuid === CH_INPUT) input = c; else if (INPUT_ALT.includes(c.uuid)) alt = alt || c; else if (c.uuid === CH_COMMAND) command = c; }
  }
  input = input || alt;
  if (!input) { gatt.disconnect(); throw new Error('That device does not speak the Switch 2 controller protocol.'); }
  const jc = { dev, name: dev.name || 'Switch 2 controller', btn: new Array(NB).fill(false), ls: mkStick(), rs: mkStick(), reports: 0, raw: 0, len: 0, keep: 0 };
  input.addEventListener('characteristicvaluechanged', (e) => { jc.raw++; jc.len = e.target.value.byteLength; parseReport(jc, e.target.value); });
  await input.startNotifications();
  if (!byDev.has(dev)) dev.addEventListener('gattserverdisconnected', () => {
    const q = byDev.get(dev), i = pad.joycons.indexOf(q); if (q) clearInterval(q.keep);
    if (i >= 0) { pad.joycons.splice(i, 1); if (pad.onChange) pad.onChange(`${q.name} disconnected`); }
  });
  byDev.set(dev, jc);
  pad.joycons.push(jc);
  const send = async (bytes) => { if (!command || !gatt.connected) return; try { await (command.writeValueWithoutResponse ? command.writeValueWithoutResponse(bytes) : command.writeValue(bytes)); } catch (e) { /* refused: carry on */ } };
  // What Mac and Linux clients known to work send first: say which reports are wanted, wait, switch them on. Then a player lamp, so the
  // controller knows it has a host and stops its pairing lights.
  const led = Uint8Array.of(0x09, 0x91, 0x01, 0x07, 0x00, 0x08, 0x00, 0x00, pad.joycons.length === 1 ? 0x01 : 0x03, 0, 0, 0, 0, 0, 0, 0);
  say('Link open. Waking the controller…');
  await wait(500); await send(Uint8Array.of(0x0c, 0x91, 0x01, 0x02, 0x00, 0x04, 0x00, 0x00, 0xff, 0x00, 0x00, 0x00));
  await wait(500); await send(Uint8Array.of(0x0c, 0x91, 0x01, 0x04, 0x00, 0x04, 0x00, 0x00, 0xff, 0x00, 0x00, 0x00));
  await wait(200); await send(led);
  await wait(900);
  if (!jc.reports && gatt.connected) { try { await input.startNotifications(); } catch (e) { /* already on */ } await wait(1500); }
  jc.keep = setInterval(() => { if (gatt.connected) send(led); else clearInterval(jc.keep); }, 30000);      // a word every half minute keeps it from dozing off
  if (!gatt.connected) throw new Error('The controller dropped the link. If it is paired in the Mac\'s own Bluetooth settings, remove it there (Forget This Device), then try again.');
  if (jc.reports) { pad.status = ''; if (pad.onChange) pad.onChange(`${jc.name} connected`); }
  else say(jc.raw ? `${jc.name}: linked, but its reports are a kind this game does not know (${jc.len} bytes).` : `${jc.name}: linked, but silent so far. Press a button on it.`);
  return jc.name;
}

// ───────── every frame ─────────
const dz = (x, y, d = 0.14) => { const l = Math.hypot(x, y); if (l < d) return [0, 0]; const k = Math.min(1, (l - d) / (1 - d)) / l; return [x * k, y * k]; };
let gpBlocked = false;
// Reads everything connected, fills `pad`, and returns the buttons that went down since the last call.
export function pollPad() {
  const b = pad.btn; b.fill(false);
  let mx = 0, mz = 0, lx = 0, ly = 0, n = 0, fam = null;
  let gps = [];
  if (!gpBlocked) { try { gps = navigator.getGamepads ? navigator.getGamepads() : []; } catch (e) { gpBlocked = true; } }      // some embedded pages are not allowed to
  for (const g of gps) {
    if (!g || !g.connected) continue;
    n++;
    for (let i = 0; i < Math.min(NB, g.buttons.length); i++) if (g.buttons[i].pressed || g.buttons[i].value > 0.45) b[i] = true;
    mx += g.axes[0] || 0; mz -= g.axes[1] || 0; lx += g.axes[2] || 0; ly -= g.axes[3] || 0;
    if (!fam) fam = /nintendo|switch|joy-?con|057e/i.test(g.id) ? 'nintendo' : /playstation|dualsense|dualshock|054c|wireless controller/i.test(g.id) ? 'ps' : 'xbox';
  }
  for (const j of pad.joycons) {
    for (let i = 0; i < NB; i++) if (j.btn[i]) b[i] = true;
    mx += j.ls.x; mz += j.ls.y; lx += j.rs.x; ly += j.rs.y; fam = 'nintendo';
  }
  pad.gamepads = n;
  if (fam) pad.family = fam;
  [pad.mx, pad.mz] = dz(Math.max(-1, Math.min(1, mx)), Math.max(-1, Math.min(1, mz)));
  [pad.lx, pad.ly] = dz(Math.max(-1, Math.min(1, lx)), Math.max(-1, Math.min(1, ly)));
  const down = [];
  for (let i = 0; i < NB; i++) { if (b[i] && !prev[i]) down.push(i); prev[i] = b[i]; }
  if (down.length || pad.mx || pad.mz || pad.lx || pad.ly) pad.last = true;
  return down;
}
// Leaving or reloading the page: let go of the controllers cleanly. A link that is simply dropped leaves a controller searching for its
// old host, and it will not show up in the chooser again until its sync button is pressed.
if (typeof addEventListener === 'function') addEventListener('pagehide', () => { for (const j of pad.joycons) { try { j.dev.gatt.disconnect(); } catch (e) { /* already gone */ } } });
export const padConnected = () => pad.gamepads > 0 || pad.joycons.length > 0;
export const padBlocked = () => gpBlocked;
// The letters printed on the controller in the player's hands.
const NAMES = {
  nintendo: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'left stick', 'right stick', '▲', '▼', '◀', '▶', 'Home'],
  xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'left stick', 'right stick', '▲', '▼', '◀', '▶', 'Xbox'],
  ps: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create', 'Options', 'left stick', 'right stick', '▲', '▼', '◀', '▶', 'PS'],
};
export const padName = (i) => NAMES[pad.family][i];
