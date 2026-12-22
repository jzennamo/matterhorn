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
    card: { name: 'Olympus Mons', where: 'Tharsis, Mars', blurb: 'The great cliff round the tallest volcano in the solar system: 7.5 km from the plains to the rim.' },
    eyebrow: 'Tharsis · Mars · 21.81° N 137.61° W',
    h1: 'Olympus Mons',
    lede: 'Climb the north-western escarpment of the largest volcano in the solar system, from the dusty plains of Amazonis to the rim, under a butterscotch sky. Low gravity, thin air, dust storms, cold nights. The ground is real Mars: elevation from the HRSC and MOLA instruments on Mars Express and Mars Global Surveyor.',
    facts: [['Start', '−1 140 m'], ['Rim', '6 360 m'], ['Gravity', '0.38 g'], ['Sol', '24 h 40 m']],
    lat: 21.81, lon: -137.61, body: 'Mars', night: '−80 °C', pole: [317.681, 52.887],          // pole: right ascension and declination of the planet's north pole
    unit: 'm above datum',
    credits: 'HRSC–MOLA blended elevation (ESA/DLR/FU Berlin, NASA/JPL/GSFC) and Viking colour mosaic (NASA/USGS), via USGS Astrogeology · surface detail made up in the game',
  },
  moon: {
    id: 'moon', dir: './worlds/moon/', size: 20480, moon: true,
    g: 1.62 / 9.81,
    title: 'Hadley Delta · Apollo 15',
    eyebrow: 'Hadley–Apennine · the Moon · 26.13° N 3.63° E',
    h1: 'Hadley Delta',
    lede: 'Land where Apollo 15 did in 1971, beside Falcon on the Hadley plain, and climb Hadley Delta, 3.5 km above it, with Hadley Rille below and the Earth hanging overhead. One-sixth gravity, a black sky, no air, no weather, and a day that lasts a month. The ground is real Moon: elevation from the LRO laser altimeter and the Kaguya camera.',
    facts: [['Start', '−1 950 m'], ['Summit', '1 570 m'], ['Gravity', '0.17 g'], ['Day', '29.5 days']],
    lat: 26.13, lon: 3.63, body: 'the Moon', night: '−170 °C', pole: [270.0, 66.54],
    day: 29.530589, t0: 77, planet: { r: 4 * 6371 / 384400, libL: [6.3, 27.55], libB: [6.7, 27.21] },          // Earth in the sky: its size, and the libration in longitude and latitude (degrees, days)
    unit: 'm above datum',
    credits: 'LOLA–Kaguya merged elevation SLDEM2015 (NASA GSFC, JAXA) and LRO WAC mosaic (NASA/ASU), via USGS Astrogeology · surface detail made up in the game',
  },
  io: {
    id: 'io', dir: './worlds/io/', size: 24576, io: true, west: true,
    g: 1.796 / 9.81,
    title: 'Boösaule Montes · Io',
    eyebrow: 'Boösaule Montes · Io · 9.9° S 271.2° W',
    h1: 'Boösaule',
    lede: 'Climb the highest mountain on Io, 17 km above the sulfur plains, up its steep south-east face. Jupiter never moves in Io\'s sky, and from here it sits on the western horizon, hidden behind the mountain until you reach the top. A day lasts 42 hours, the sun sets behind Jupiter, and the ground is real: heights from Voyager and Galileo stereo images.',
    facts: [['Start', '5 670 m'], ['Summit', '17 020 m'], ['Gravity', '0.18 g'], ['Day', '42.5 hours']],
    lat: -9.905, lon: 88.83, body: 'Io', night: '−150 °C', pole: [268.06, 64.50],
    day: 1.769861, t0: 75, planet: { r: Math.asin(71492 / 421700), libL: [0.47, 1.769138], libB: [0, 1] },
    unit: 'm above datum',
    credits: 'Stereo elevation model of Io (White, Schenk, Nimmo & Hoogenboom 2014, JGR Planets) and Voyager–Galileo SSI mosaics (NASA/JPL, USGS Astrogeology) · Jupiter: Cassini colour map PIA07782 (NASA/JPL/Space Science Institute) · surface detail made up in the game',
  },
  trench: {
    id: 'trench', dir: './worlds/trench/', size: 28672, sea: true,
    g: 0.14,                                // what you weigh in the water: the suit is ballasted to just sink
    title: 'Challenger Deep · Mariana Trench',
    eyebrow: 'Mariana Trench · Pacific Ocean · 11.33° N 142.19° E',
    h1: 'Challenger Deep',
    lede: 'Start on the floor of the deepest place in the ocean, 10.9 km down, and climb the inner wall of the Mariana Trench towards the islands, 4 km up. No light has ever reached here: you have your lamp, a sonar, and a thruster pack. The water is 1.5 °C and pushes on you with a thousand atmospheres, so the hard suit is made up: no real suit could go here. On the way up lie a whale skeleton and a shipwreck. The seafloor is real: depths from NOAA\'s map of the trench, built from ships\' sonar surveys.',
    facts: [['Start', '10 954 m deep'], ['Top', '6 965 m deep'], ['Pressure', '1 090 bar'], ['Water', '1.5 °C']],
    lat: 11.33, lon: 142.19, body: 'the Mariana Trench', night: '1.5 °C', pole: [0, 90],
    unit: 'm deep',
    credits: 'Mariana Trench 6 arc-second bathymetric DEM (NOAA National Centers for Environmental Information, Lim et al. 2013), via PacIOOS · seafloor detail and animals placed by the game',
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
${WLD.mars || WLD.moon || WLD.io || WLD.sea ? '#define OFFW 1' : ''}
${WLD.sea ? '#define SEA 1' : ''}
${WLD.mars ? '#define MARS 1' : ''}
${WLD.moon ? '#define MOON 1' : ''}
${WLD.io ? '#define IO 1' : ''}
${WLD.moon || WLD.io ? '#define AIRLESS 1' : ''}
#endif
`;
