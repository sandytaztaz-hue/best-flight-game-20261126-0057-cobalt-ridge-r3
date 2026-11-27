# Cobalt Ridge — Seven Gates Over the Mirror Lake

[![make.fun](https://make.fun/badge/best-flight-game-20261126-0057.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![rank](https://make.fun/badge/best-flight-game-20261126-0057/sandytaztaz-hue/best-flight-game-20261126-0057-cobalt-ridge-r3/rank.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)
[![reward](https://make.fun/badge/best-flight-game-20261126-0057/sandytaztaz-hue/best-flight-game-20261126-0057-cobalt-ridge-r3/reward.svg)](https://make.fun/bounty/best-flight-game-20261126-0057)

A hand-written WebGL1 ring-run flight game. No library, no engine — every
shader, mesh and flight equation is written for this game.

You are Andra "Langit" Pratama, flying Cobalt 89 over an alpine valley: seven
gates from the valley mouth to runway 09, low over a blue mirror lake, past
Snow Peak and the patchwork fields of the airbase valley. The ghost of
RAJAWALI flies the course ahead of you. Tower controller Sinta "Menara"
Wijaya talks you through it; base commander Ratna "Puncak" Sari and mechanic
Dewi "Jangkar" Lestari keep the sortie honest.

## What is in the game

- **Real 3D valley** — procedural heightfield terrain with grain, rock and
  wind-streaked snow, hundreds of conifer trees, boulders, a valley road with
  moving cars, patchwork fields, and an alpine airbase with a marked runway
  and tower.
- **A reflective blue lake** — sky-reflection water shader with a moving
  sun-glint streak and shimmer, ringed by a pale shoreline.
- **A detailed jet** — cobalt-blue livery with orange cheatlines wrapping the
  fuselage and wings, reflective canopy, panel rings, swept wings with cobalt
  tips and orange rails, twin afterburners and navigation lights. It banks and
  pitches with the terrain.
- **Drifting clouds** — soft billboards in several layers, small puffy clouds
  low over the valley, haze and a sun disc in the sky dome.
- **Dense HUD** — mission block, compass strip, fuel bars, SPD and ALT tapes,
  THR / FUEL / DMG bars with VS, G, AGL and AIRBORNE status, a bottom
  instrument strip, a circular throttle gauge, a live mini-map, and a ring
  distance label projected onto the next gate.
- **Cockpit view** — canopy frame with mullions and rivets, a lit panel of
  five round gauges with moving needles, and HUD glass with a horizon line
  that rolls with the jet.
- **The game around the flying** — 7 legs with par times, crew radio lines,
  coins on the course, an 8-upgrade hangar shop, 3 save slots, 4 weather
  states (clear dawn, light cloud, valley mist, golden dusk), a WebAudio dawn
  theme with engine hum and gate chimes, and a grade (S/A/B/C) with stars and
  a per-leg time chart when you land.

## Controls

← → bank · ↑ ↓ climb / descend · Shift throttle up · Ctrl throttle down ·
C cockpit view · M mute · V weather · P pause. Mouse buttons work too.

## Play

```sh
node serve.ts
```

Then open http://localhost:8080 in desktop Chrome. No network is needed.

## Screenshots

`1-play.jpg` is the cover: the chase view over the mirror lake with the next
yellow ring ahead. `2-cockpit.jpg`, `3-landing.jpg` and `4-title.jpg` follow.

## License

MIT — see [LICENSE](LICENSE).
