// © 2026 Joseph Zennamo. All rights reserved. See LICENSE.
// The worlds you can climb, and which one this page is playing. A world is chosen before anything loads
// (?world=… in the address, else the last one played), so every shader is built for it once.

export const WORLDS = {
  matterhorn: {
    id: 'matterhorn', dir: './', size: 8000, mars: false,
    g: 1,                                   // gravity, in Earth gravities
    title: 'Matterhorn Hörnligrat',
    card: { name: 'Matterhorn', where: 'Zermatt, Switzerland · Earth', blurb: 'The Hörnli ridge, from the Schwarzsee to the summit cross.' },
  },
  olympus: {
    id: 'olympus', dir: './worlds/olympus/', size: 12800, mars: true,
    g: 3.721 / 9.81,
    title: 'Olympus Mons Escarpment',
    card: { name: 'Olympus Mons', where: 'Tharsis, Mars', blurb: 'The great cliff round the tallest volcano in the solar system: 7.6 km from the plains to the rim.' },
    eyebrow: 'Tharsis · Mars · 21.81° N 137.61° W',
    h1: 'Olympus Mons',
    lede: 'Climb the north-western escarpment of the largest volcano in the solar system, from the dusty plains of Amazonis to the rim, under a butterscotch sky. Low gravity, thin air, dust storms, cold nights. The ground is real Mars: elevation from the HRSC and MOLA instruments on Mars Express and Mars Global Surveyor.',
    facts: [['Start', '−1 140 m'], ['Rim', '6 490 m'], ['Gravity', '0.38 g'], ['Sol', '24 h 40 m']],
    lat: 21.81, lon: -137.61,
    unit: 'm above datum',
    credits: 'HRSC–MOLA blended elevation (ESA/DLR/FU Berlin, NASA/JPL/GSFC) and Viking colour mosaic (NASA/USGS), via USGS Astrogeology · surface detail made up in the game',
  },
};

function pick() {
  let id = null;
  try { id = new URLSearchParams(location.search).get('world'); } catch (e) {}
  if (!WORLDS[id]) { try { id = localStorage.getItem('mh-world'); } catch (e) {} }
  return WORLDS[id] ? id : 'matterhorn';
}
export const WID = pick();
export const WLD = WORLDS[WID];
try { localStorage.setItem('mh-world', WID); } catch (e) {}
export function goWorld(id) {
  if (!WORLDS[id] || id === WID) return;
  try { localStorage.setItem('mh-world', id); } catch (e) {}
  const u = new URL(location.href); u.searchParams.set('world', id); location.href = u.toString();
}
// shared by every shader: the size of the map, and which planet
export const WORLD_GLSL = `
#ifndef WORLD_SET
#define WORLD_SET
#define MAPSZ ${WLD.size.toFixed(1)}
${WLD.mars ? '#define MARS 1' : ''}
#endif
`;
