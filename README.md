# Cobalt Ridge — Seven Gates Over the Mirror Lake

[![make.fun](https://make.fun/badge/best-flight-game-20261126-0057.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![rank](https://make.fun/badge/best-flight-game-20261126-0057/sandytaztaz-hue/best-flight-game-20261126-0057-cobalt-ridge-r3/rank.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![reward](https://make.fun/badge/best-flight-game-20261126-0057/sandytaztaz-hue/best-flight-game-20261126-0057-cobalt-ridge-r3/reward.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)

A real-time 3D flight game for the [make.fun best flight game bounty](https://make.fun/bounty/best-flight-game-20261126-0057).
Fly the alpine valley in Cobalt 89, thread seven glowing gates, cross the mirror lake,
climb past the Snow Peak and land at the Alpine Summit Airbase. No weapons, no enemies —
just sky, stone and nerve.

## What it is

- **Raw WebGL1 renderer, written from scratch** — hand-written shaders, buffers and
  math. No Three.js, no Babylon, no 3D library of any kind.
- **Textured procedural terrain** — a seeded heightfield whose vertex colours blend
  smoothly between snow, rock, forest and meadow by height, slope and fine detail
  noise, lit by a directional sun with per-vertex normals. Never a flat facet.
- **Mirror lake** — a water shader with sky tint, terrain-mirror gradient, moving
  shimmer streaks and a sun glint that follows the camera.
- **Atmosphere** — distance fog, a gradient sky dome with a sun disc, and soft
  drifting cloud billboards. Four weather states: Clear Dawn, Light Cloud,
  Valley Mist, Golden Dusk.
- **A detailed jet with livery** — cobalt fuselage, orange cheatlines, dark canopy,
  swept silver wings, afterburner glow at high throttle. It banks into turns and
  pitches with the terrain.
- **Glowing rings** — a big emissive yellow ring always ahead, smaller green rings
  further along the course, with additive glow sprites for depth.
- **A living valley** — ghost rival RAJAWALI flying the course ahead, a rescue
  helicopter hovering by the lake, a valley road with moving cars, and the airbase
  runway with markings and tower.
- **Full HUD** — mission block, compass strip, fuel + thrust bars, lives, instrument
  strip (airspeed, altitude, throttle, G-force, vertical speed, time, leg par) and a
  circular throttle gauge. Cockpit view with lit gauges (press C).
- **The game** — 7 legs (Valley Entry → Lake Crossing → Ridge Pass → Snow Peak →
  Glacier Turn → Airbase Approach → Runway Landing), grades S/A/B/C with a per-leg
  time chart, 8-upgrade hangar shop, 3 save slots, WebAudio dawn theme + engine hum
  + gate chimes with mute (M), and a course map.

## Play

Serve it locally and open it in a desktop browser (no network needed):

```sh
node serve.ts
# open http://localhost:8080
```

Controls: **← →** bank · **↑ ↓** climb / descend · **W / S** throttle ·
**C** cockpit · **M** mute · **V** weather · **P** quit to title.

## Hand in

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` (Node 22, standard library only) copies `game/` and `screenshots/` into
the output directory and writes `dossier.json` via the vendored `vendor/makefun-game.ts`.

## Screenshots

Rendered from the game's own `?shot=` hook at a fixed seed (1280×720):

1. `1-play.jpg` — 3D chase view, jet banking, glowing yellow ring ahead
2. `2-cockpit.jpg` — first-person cockpit with lit gauges
3. `3-landing.jpg` — runway approach with tower and markings
4. `4-title.jpg` — title screen over the 3D valley

## License

MIT — see [LICENSE](LICENSE).
