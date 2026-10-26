# Render host in Electron (`test/render`)

The render host (`src/render`, plan item REN-9) drawing the shipped v0 mazes, built by the v0
reference loader (`src/compat/v0`), in Electron 44.7.0 with a real WebGL context. Two uses:

## Development page

`host.html` with `hostPage.ts` stands in for the scene window around the host: it owns the canvas,
its size and the window's `requestAnimationFrame`, loads one maze, and sends the host a pose about
every 20 ms, as the motion worker will. The host itself never touches the page.

```sh
npm run dev
# then open http://localhost:5173/test/render/host.html?maze=Hallway04
```

| Parameter | Values |
|---|---|
| `maze` | `Example01`, `Hallway01`, `Hallway02`, `Hallway04` (default), `HallwaySerialMigrated`, `Hallway_fog`; in smoke mode also `missing-texture`, `missing-sky`, `hanging-texture` (below) |
| `mode` | `walk` (default): along the corridor and back, from the start to 50 units ahead, through the start to 50 units behind and back to it every 20 s, looking up to 0.6 rad left and right every 8 s; `still`: stand at the start; `smoke`: used by the smoke test |
| `dpr` | the pixel ratio given to the host (default: the display's) |
| `present` | how the host presents the poses (REN-10): `smooth` (default; interpolated with a delay of one feed period, 20 ms, plus 1 ms) or `latest` (the newest pose); the smoke modes always use `latest` |

The page loads the maze with the host's loaders, warms it up (`host.warmUp()`, plan item REN-8) and
draws from ready on; it logs a warning every 5 s if a program or texture count rose after ready. The
page is not part of the app's build (`vite build` builds `index.html` only).

## Smoke test

```sh
npm run test:render                                  # the six shipped mazes, three asset failures, the long-task check
node test/render/smoke.mjs --only Hallway04,missing-sky --software-gl --out <empty folder>
node test/render/smoke.mjs --skip-long-tasks         # the mazes only
```

`smoke.mjs` builds the page into a fresh folder (`build-page.mjs`, with the repository's
`vite.config.js`), serves it on a free port, and runs `smoke-main.cjs` in Electron, which opens each
maze in a hidden offscreen window (1280 × 720, pixel ratio 1; frames painted at a fixed 60 Hz, as in
the e2e bench). There the page loads the maze with the host's loaders, makes every mesh a cue and
hides half of them, warms up (plan item REN-8), shows them all again, draws five canonical poses with
`renderFrame()` and reads each frame back, draws 600 frames of the scripted walk, one per animation
frame, showing or hiding the next cue every 10 frames, then runs the host's frame loop on the
window's `requestAnimationFrame` for 1 s. No window is shown.
It takes the bench lock shared (`test/e2e/lib/benchLock.mjs`), so it waits while a timing measurement
holds the lock; it needs no fixed port.

Checks per maze: no page error, console error or crashed renderer; every asset loaded, with its
SHA-256; a ready report with shader programs and one hash per asset; after the 600 frames and every
cue toggle, the program and texture counts of the ready report and no post-ready rise (ADR-0003 1b);
the effective renderer settings of owner decision D7 a (no tone mapping, sRGB output, black clear
colour, no shadow maps, the pixel ratio given, the high-performance GPU asked for); colour textures
sRGB and no point light casting shadows; every canonical pose drew the scene, at least one with draw
calls and more than a tenth of the frame other than black (from its start, Example01's small room
shows only a strip of floor); at least 10 frames from the loop in its second.

Three more cases load a maze with an asset that cannot load (REN-8: an error, not a hang or a
silent fallback): `missing-texture` (Hallway04, one texture missing: 404), `missing-sky` (Hallway02,
its EXR sky missing: 404) and `hanging-texture` (Hallway04, one texture whose request the server never
answers, `/__hang/`, with a 1.5 s asset timeout). Each must end in an error that names the asset by
its JSON pointer and status (failed or timeout) within its timeout plus 5 s.

Then the long-task check (plan items REN-11 and REN-12), once, on the first shipped maze listed: the
page (`?mode=longtasks`) warms the maze up and runs the host's frame loop with the frame log and the
long-task observer, both started at ready, for about 2.5 s. It injects busy-waits of 60, 120 and
40 ms as tasks of their own, 400 ms apart, then of 10 and 1 ms inside a timed handler, and returns
every report the host sent. Checks: the page observes both `longtask` and `long-animation-frame`;
every report is valid under the link protocol (`src/protocol/validate.js`); the frame indices run
from 0 without a gap; the 60 and 120 ms busy-waits each overlap exactly one `longtask` entry,
lasting from the busy-wait's measured length minus 2 ms to its nominal length plus 15 ms
(`LONG_TASK_TOLERANCE_MS`, fixed before any result); the 40 ms one overlaps none; the 10 ms handler
gives one `handler` entry within the same bounds and the 1 ms one none. `long-animation-frame`
entries are counted, not checked: their frames include rendering as well as the injected task.

Output, in the folder printed at the start (a new temporary folder unless `--out` is given):
`results.json` (per maze: what was loaded, with its status and hash, the ready report and the
warm-up time, the walk's counts and rises, the policy applied, the effective settings, renderer
counters, per pose the outcome, draw calls and pixel statistics, the loop's frames, console messages;
per failure case the error and when it came; for the long-task check: the injections, the host's
reports and the frame log's counters) and `<maze>.png`, the frame of the first canonical pose.

A window that is only hidden (not offscreen) does not do here: in Electron 44.7.0 a hidden window
that draws WebGL on its main thread gets only one or two `requestAnimationFrame` callbacks a second,
while an `OffscreenCanvas` worker in the same window keeps drawing, at about 55 frames a second on
Chromium's timer rather than the display's 60 Hz (probes of 2026-10-22 on the development machine).

Not checked here: whether the pixels equal v0.3's `TextureLoader` path at equal settings, and the
host in a worker on an `OffscreenCanvas` (ADR-0003 test 3, plan item REN-19).
