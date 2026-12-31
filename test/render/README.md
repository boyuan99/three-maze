# Render host in Electron (`test/render`)

The render host (`src/render`, plan item REN-9) drawing the v0 mazes of `public/mazes`, built by the
v0 reference loader (`src/compat/v0`), and the worlds of experiment files, in Electron 44.7.0 with a real
WebGL context. Two uses:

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
| `maze` | any maze of `public/mazes`, by name (default `Hallway04`); in smoke mode also `missing-texture`, `missing-sky`, `hanging-texture` (below) |
| `mode` | `walk` (default): along the corridor and back, from the start to 50 units ahead, through the start to 50 units behind and back to it every 20 s, looking up to 0.6 rad left and right every 8 s; `still`: stand at the start; `smoke`: used by the smoke test |
| `dpr` | the pixel ratio given to the host (default: the display's) |
| `present` | how the host presents the poses (REN-10): `smooth` (default; interpolated with a delay of one feed period, 20 ms, plus 1 ms) or `latest` (the newest pose); the smoke modes always use `latest` |

The page loads the maze with the host's loaders, warms it up (`host.warmUp()`, plan item REN-8) and
draws from ready on; it logs a warning every 5 s if a program or texture count rose after ready. The
page is not part of the app's build (`vite build` builds `index.html` only).

## Smoke test

```sh
npm run test:render                                  # every maze, three asset failures, the long-task check, several worlds
node test/render/smoke.mjs --only Hallway04,missing-sky --software-gl --out <empty folder>
node test/render/smoke.mjs --only day-to-night       # one of the experiments with several worlds
node test/render/smoke.mjs --skip-long-tasks         # all but the long-task check
```

`smoke.mjs` takes every maze in the folder (`mazes.mjs`): a maze added there is drawn and checked
without an edited list. It builds the page into a fresh folder (`build-page.mjs`, with the repository's
`vite.config.js`), serves it on a free port, and runs `smoke-main.cjs` in Electron, which opens each
maze in a hidden offscreen window (1280 × 720, pixel ratio 1; frames painted at a fixed 60 Hz, as in
the e2e bench). There the page loads the maze with the host's loaders, makes every mesh a cue and
hides half of them, warms up (plan item REN-8), shows them all again, draws five canonical poses with
`renderFrame()` and reads each frame back, draws 600 frames of the scripted walk, one per animation
frame, showing or hiding the next cue every 10 frames (several at once in a maze of more than 60
objects), then runs the host's frame loop on the window's `requestAnimationFrame` for 1 s. No window
is shown.
It takes the bench lock shared (`test/e2e/lib/benchLock.mjs`), so it waits while a timing measurement
holds the lock; it needs no fixed port.

Checks per maze: no page error, console error or crashed renderer; every asset loaded, with its
SHA-256; a ready report with shader programs, one hash per asset and one GPU texture per image,
however many objects show it (only counted in a maze without a sky: three makes textures of its own
from one); after the 600 frames and every cue toggle, the same program and texture counts and no
post-ready rise (ADR-0003 1b); the effective renderer settings of owner decision D7 a (no tone
mapping, sRGB output, black clear colour, no shadow maps, the pixel ratio given, the
high-performance GPU asked for); colour textures sRGB and no point light casting shadows; every
canonical pose drew the scene, at least one with draw calls and more than a tenth of the frame other
than black (from its start, Example01's small room shows only a strip of floor); at least 10 frames
from the loop in its second.

Three more cases load a maze with an asset that cannot load (REN-8: an error, not a hang or a
silent fallback): `missing-texture` (Hallway04, one texture missing: 404), `missing-sky` (Hallway02,
its EXR sky missing: 404) and `hanging-texture` (Hallway04, one texture whose request the server never
answers, `/__hang/`, with a 1.5 s asset timeout). Each must end in an error that names the asset by
its JSON pointer and status (failed or timeout) within its timeout plus 5 s.

Then the long-task check (plan items REN-11 and REN-12), once, on the first maze listed: the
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

Then several worlds in one host (ADR-0005, Amendment 2026-12-24), on two of the ready-made designs in
`public/experiments`: `day-to-night`, whose three worlds have skies of their own and shadows, and
`context-random`, whose two worlds share a sky and an image. And on `lamp-by-day`, which the page makes up
from the first: day, the same day with a lamp, and night, from which the walk comes to the lamp. three
makes the program of a sky for the lights of the scene, but looks for it only when the sky is another one
than in the frame before, so the warm-up has to see to it. The page (`?mode=worlds&experiment=<name>`)
loads all worlds of the experiment, warms them up and goes from one to the next as a task would: by a cut,
a fade of 1 s and a blank of 0.5 s, and around the agent, which keeps its place and goes on, by a fade and
a cut; one animation frame per 1/60 s of device time. Checks: every image and sky was uploaded once; the
same programs, textures and geometries after the walk as at ready, no upload and no post-ready rise; every
frame shows the world that its pose is in, or the one before it while a fade around the agent goes under;
over the changes around the agent every frame is a step farther, none stands still; the share of the colour
follows the device time; the frame log names the world of every frame, one per batch, in valid reports; and
after `dispose()` the graphics context is lost. At eleven moments the pixels are read back and compared with
those of a second host that was given that world alone: they must be the same, and where a colour lies over
the world, the mixture of the two to within 1.6 of 255 (`COVER_TOLERANCE`). The eleven pictures are in
`<experiment>/` in the output folder. Look at them.

Output, in the folder printed at the start (a new temporary folder unless `--out` is given):
`results.json` (per maze: what was loaded, with its status and hash, the ready report and the
warm-up time, the walk's counts and rises, the policy applied, the effective settings, renderer
counters, per pose the outcome, draw calls and pixel statistics, the loop's frames, console messages;
per failure case the error and when it came; for the long-task check: the injections, the host's
reports and the frame log's counters; per experiment with several worlds the changes, the frames, the
counts and the comparisons) and `<maze>.png`, the frame of the first canonical pose.

A window that is only hidden (not offscreen) does not do here: in Electron 44.7.0 a hidden window
that draws WebGL on its main thread gets only one or two `requestAnimationFrame` callbacks a second,
while an `OffscreenCanvas` worker in the same window keeps drawing, at about 55 frames a second on
Chromium's timer rather than the display's 60 Hz (probes of 2026-10-22 on the development machine).

Not checked here: that the host's loaders give the pixels of the `<img>` that the stimulus window of v0.3
uses (they do, but for a photograph that its file tells the browser to turn, which comes out a little
different); and the host in a worker on an `OffscreenCanvas` (ADR-0003 test 3, plan item REN-19).

## What the control window shows of a maze and of an experiment

```sh
node test/render/liveView.mjs                        # every maze, every ready-made experiment and a made-up one of each, 3 to 5 minutes
node test/render/liveView.mjs --only Hallway04,shadows,day-to-night --out <folder>
node test/render/liveView.mjs --pictures --out <folder>   # keeps pictures of every world of the experiments, to be looked at
node test/render/liveView.mjs --write-pictures       # keeps new small pictures of the mazes, see below
```

The control window shows a maze of v0.3 as the animal sees it: in the live view of a session
(`src/console/liveView.ts`), in the look round a maze (`src/console/look.ts`) and in the previews of its lists
(`src/thumbnails.ts`). The check opens the page of the stimulus window
(`src/scenes/serial/PythonCustomScene.vue`) and these beside it in a hidden offscreen window of 640 × 360, and
plays the backend (`liveViewPage.ts`). It compares the pixels of the live view with the stimulus at five places
of every maze, and those of the look at the start: not one may differ. From outside, all of the maze has to be
in the picture. The made-up maze `shadows` has what the shipped ones lack: shadows that one can see, turned and
round objects. With it the check also takes the graphics context away and gives it back, and opens and closes
20 views one after another. It takes the bench lock shared, like the smoke test.

Of an experiment file the control window shows the same, and there it is compared with the scene of v1
(`src/scenes/v1/experimentScene.ts`). The page (`designViewPage.ts`) plays the motion worker, and its clock
stands still, so that both draw the same moment. Compared are the live view in every world, where the animal
begins and in the first zones; at six moments of a fade, of a blank, of a fade into the world where the
animal is already, of the way that the task takes, of which nobody tells the view, and of a fade out of a
world that it has not seen, because it was off; and the look at the start and the preview, also with the
images built into the file. The view hears of each change a moment after it, as from the link. Once the view
is open the graphics card may compile no shader for it, whatever world it comes to. The experiments are
those of `public/experiments/` and `three-tracks` of the scenes' smoke test, whose worlds need shaders and
lights that the others do not have.

All of these load and draw a maze with the same code, so a mistake there would change them alike. Therefore
`pictures/` keeps a small picture of the stimulus at the start of each maze that ships with the app: 64 × 36
cells, each the average colour of 10 × 10 pixels. They were made with the loader of v0.3 before the stimulus
window shared its code with the others. The stimulus and the preview must not be farther from them than 12 of
255 in any cell, and 0.8 on average. That leaves room for other graphics cards, and none for a mistake:

| At the start of the shipped mazes, of 255 | The farthest cell | On average |
|---|---|---|
| the graphics card that made them (NVIDIA RTX 5070) | 0 | 0 |
| the software renderer of Windows (WARP) | up to 3 | up to 0.1 |
| the software renderer of Chromium (SwiftShader) | up to 9 | up to 0.5 |
| every light twice | 23 to 67 | 0.5 to 30 |
| an angle of view of 74 instead of 75 degrees | 22 to 56 | 0.5 to 3.5 |
| the colours of the images decoded (mazes with grey in their images) | 10 to 21 | 2 to 2.9 |
| one object less, but the smallest of `Example01` | 43 to 178 | 0.1 to 1 |

When a maze is changed on purpose, `--write-pictures` makes its picture anew. Look at it before you commit it.

## The experiments of v0.3 and their new versions

```sh
node test/render/sameLook.mjs                        # all four, half a minute
node test/render/sameLook.mjs --only hallway02 --pictures --out <folder>   # keeps a picture of every place, to be looked at
```

hallway01, hallway02, hallway04 and the L corridor are there twice: as Python files with a maze of `public/mazes`,
and as ready-made designs in `public/experiments`, made of the same mazes (`tools/gallery/designs/_v03.ts`). The
check holds that an animal sees no difference. In one hidden offscreen window of 1920 × 1080, at pixel ratio 1, it
opens the page of the stimulus window of v0.3 (`src/scenes/serial/PythonCustomScene.vue`, by `v0Stimulus.ts`) and the
scene of a session of v1 (`src/scenes/v1/experimentScene.ts`, by `v1Stimulus.ts`), puts the animal to the same place in
both and compares the pixels: at the start in four directions, at the walls and at a flat angle, before, at and past
the line, at the ends, in the corners, before and behind the pillar, at the open edge of hallway02 and in the fall
from it (`sameLookPage.ts`). Both eyes are as high as that of v0.3 is just then: its ball sinks into the floor by a
fraction of a mm, which is no matter of how the maze is drawn ([docs](../../docs/v0-migration.md#what-the-animal-sees)).

A pixel is *along an edge* if each of its colours lies between those that the old picture has around it, within 1 pixel,
or 2 past the open edge. The limits (`LIMITS` in `sameLook.mjs`) leave room for other graphics cards, and none for a mistake:

| The worst place, % of the pixels | off by more than 2 of 255 | by more than 8 | by more than 2, not along an edge |
|---|---|---|---|
| Limit in the maze | 0.05 | 0.02 | 0.02 |
| NVIDIA RTX 5070 | 0.027 | 0.0001 | 0.0004 |
| Intel UHD Graphics 770 | 0.005 | 0 | 0.0001 |
| the software renderer of Windows (WARP) | 0.008 | 0.0001 | 0 |
| the software renderer of Chromium (SwiftShader) | 0.030 | 0.016 | 0.010 |
| the image of the walls and floors decoded as it is (`Chess_Pattern.jpg`) | 23 to 63 | 3.5 to 22 | 20 to 61 |
| Limit past the open edge | 5 | 4 | 0.1 |
| these four | 3.1 to 3.5 | 2.1 to 2.5 | 0.06 |
| the sides of the floor without their stripes | 28 | 28 | 24 |

`--pictures` lays the old picture, the new one and their difference together, the difference 8 times as strong at the
left, and at the right by how much: up to 2 of 255 dark grey, up to 8 light grey, more white.
