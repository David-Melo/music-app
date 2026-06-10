# strudel.vj

Live code music with [Strudel](https://strudel.cc) (the JavaScript port of TidalCycles) and watch it as synesthetic WebGL visuals — a code editor and a VJ projection in one page.

## How it works

- **`index.html`** loads `@strudel/web` from a CDN, which bundles the Strudel language, mini-notation, transpiler and the superdough WebAudio engine. No build step — the whole app is static files.
- **`js/main.js`** boots Strudel with a custom `defaultOutput`. That wrapper sees every *hap* (pattern event) with its exact audio-clock timestamp before handing it to the normal WebAudio output, and it injects the `analyze` control so every voice is also routed through an FFT analyser.
- **`js/visualizer.js`** renders a fullscreen fragment shader driven by both streams:
  - **kicks** (`bd`, `kick`, …) → pulsing core + expanding shockwave rings, and each kick jumps the global hue
  - **snares / claps** (`sd`, `cp`, …) → white flash, jagged burst rings and slice glitch
  - **hi-hats / cymbals** (`hh`, `oh`, …) → twinkling starfield and glints
  - **notes / synths** → orbs placed on an arc by pitch, colored by pitch
  - the live **FFT spectrum** is uploaded as a texture each frame and drawn as a circular spectrum ring; bass/mid/high band energy drives the background nebula

Events are queued by their scheduled audio-context time and only become visible when the audio clock reaches them, so visuals stay in sync with what you hear.

## Visual presets

The visualizer cycles through five looks — **nebula**, **kaleido**, **wormhole**, **neon grid** and **vortex** — so a long session keeps evolving. Switches happen *on the beat*: every 16 kicks the next preset crossfades in (or after ~20s for kickless patterns), and the kaleidoscope fold snaps exactly on the kick. Press `V` to jump to the next preset manually.

## Controls

| Action | Key |
| --- | --- |
| Run code | `Ctrl`/`Cmd` + `Enter` |
| Stop | `Ctrl`/`Cmd` + `.` |
| Hide/show editor (VJ mode) | `Esc` |
| Next visual preset | `V` |

## Run locally

Any static file server works (audio worklets and ES modules need http, not `file://`):

```sh
npx serve .
# or
python3 -m http.server 8000
```

Then open http://localhost:8000, click **start**, and edit the pattern.

## Deploy

It's a plain static site — upload `index.html`, `style.css` and `js/` to any static host (e.g. here.now, Netlify, GitHub Pages). The only runtime dependencies are the `@strudel/web` CDN script and the `dirt-samples` pack fetched from GitHub on load.

## Tweaking the visuals

- Event → effect mapping lives in `classify()` at the bottom of `js/visualizer.js`; add sample names there to change which bucket they hit.
- Presets are plain parameter sets in the `PRESETS` array at the top of `js/visualizer.js` (kaleido segments, warp, tunnel, swirl, grid, stars, nebula/ring gain, hue spread, saturation, zoom) — add or reorder entries to make your own, and tune `KICKS_PER_PRESET` for faster/slower cycling.
- The shader (`FRAG` in `js/visualizer.js`) gets per-event data as `u_evt[]` (age, type, intensity, pitch/random) plus smoothed `u_kick`/`u_snare`/`u_hat`/`u_bass`/`u_mid`/`u_high` envelopes — everything you need to invent new reactions.

## License note

Strudel is AGPL-3.0 licensed; this app loads it unmodified from a CDN. The app code in this repo is yours to do with as you like.
