# Render host

The render host draws the experiment scene into a canvas it is given: an `HTMLCanvasElement` in the
scene window, or an `OffscreenCanvas` in a worker. It takes the canvas, its size, the pixel ratio,
poses and render-state changes as calls or messages, and owns the renderer, the scene graph and the
camera. It never touches the window, the document, DOM events or Vue, so the same code can move into
a render worker if the week-6 gate promotes one (ADR-0003 Decision 1c and Decision 3; plan item
REN-9).

Phase 1 covers the experiment scene only. Its first content is a v0 maze built by the v0 reference
loader (`src/compat/v0`, plan item TS-28); the experiment-file scene builder (TS-07) comes next. The
v0.3 scene component (`src/scenes/serial/PythonCustomScene.vue`) does not use the host yet: that
happens when it becomes a shell around the host (REN-5).

## API

```ts
import { createRenderHost, hostV0Loaders, loadV0Content } from './index.ts'

const t0 = performance.now()
const host = createRenderHost({ canvas, width, height, pixelRatio })      // eyeHeight, settings optional
host.setContent(await loadV0Content(config, hostV0Loaders()))            // timeoutMs optional
const ready = await host.warmUp({ refreshHz, loadStartedMs: t0 })       // render.report ready data
host.checkClock(displayInfo, report => send(report))                    // render.report clock data
host.start({ request: cb => requestAnimationFrame(cb), cancel: h => cancelAnimationFrame(h) })
host.handleMessage({ type: 'pose', pose })                                 // or host.setPose(pose)
host.handleMessage({ type: 'render_state', change: { seq, epoch, display: 'blank' } })
host.handleMessage({ type: 'resize', width, height, pixelRatio })
```

| Part | File | What it does |
|---|---|---|
| `createRenderHost(options)` | `RenderHost.ts` | the host: renderer, camera, content, inputs, frames, loop |
| `createStimulusRenderer`, `applyStimulusPolicy`, `describeRenderer` | `renderer.ts` | the renderer settings and the stimulus policy (below); the effective settings by name |
| `RenderContent`, `sceneTextures`, `disposeContent`, `assetHashes`, `AssetLoadError` | `content.ts` | what the host draws: a scene graph without a camera, its projection, start, assets with their load status and hash, cues |
| `createAssetLoaders`, `hostV0Loaders`, `withTimeout` | `loaders.ts` | asset loaders without the DOM, with a timeout and a load report |
| `warmUpScenes`, `rendererCounts` | `warmup.ts` | the warm-up before ready, for a list of scenes |
| `createClockCheck`, `analyzeClock` | `clockCheck.ts` | the display-based frame-clock check |
| `loadV0Content(config, loaders)` | `v0Content.ts` | content from a v0 maze JSON |

- **Size and pixel ratio** are explicit: the drawing buffer is `width × pixelRatio` by
  `height × pixelRatio`. The host never reads the window's ratio, and `setSize` never writes the
  canvas's style: sizing the element on the page is the scene window's job.
- **Camera.** The camera stands on the newest pose record: at the feet plus the eye height, turned
  by the yaw, with no other offset (ADR-0001 R1 and R3; the same rule as `eyePose` in
  `src/motion/core.ts`). The eye height comes from the rig file; without one it is 3.7, the only
  validated height. The projection (field of view, near and far planes) comes with the content; the
  aspect ratio is the drawing area's. For a v0 maze the host shows what v0.3 showed for the same
  player body: v0.3's eye was also 3.7 above the feet (v0 quirk 7).
- **Poses** are motion-core pose records (`PoseRecord`; `seq`, `epoch`, `t_dev_us`, `x`, `feetY`,
  `z`, `yaw` are read). A pose with a coordinate that is not finite, or a `seq`, `epoch` or
  `t_dev_us` that is not a whole number of at least 0, is refused. The host keeps a copy of the
  fields it read, so a caller may reuse its pose object.
- **Render-state changes** carry the stamp of their sample. `display: 'blank'` draws black,
  `display: 'on'` the world; `freeze` only marks the frames, because the motion core stops the agent
  (experiment-file actions `display` and `freeze`, ADR-0005 F5).
- **Frames.** `renderFrame()` draws one frame and returns its record: index, rAF timestamp, start and
  end times (`performance.now()`), what was drawn, the stamp of the pose drawn, the blank and
  freeze flags, and whether a program or texture count rose after ready (below). Until the content
  is warmed up and a pose has arrived, and while the display is blanked, the frame is cleared to
  black (the colour before ready and while blanked, D14 a) and still counted.
- **Frame loop.** `start(scheduler)` draws a frame on every callback of the scheduler it is given:
  the `requestAnimationFrame` of the realm the host runs in, passed in by whoever runs it. A frame
  that throws stops the loop. `stop()` cancels the next callback.
- **Messages.** `handleMessage` takes `{ type: 'pose' | 'render_state' | 'resize', ... }`, so a
  worker can pass its `MessagePort` messages straight through. Content is not a message (three.js
  objects do not cross a `postMessage`): a worker builds it from the description itself.

## Renderer settings and stimulus policy

Owner decision D7 a (2026-10-09; decision log DEC-042): shadows off by default, no point-light
shadows, no tone mapping, sRGB colour textures, an explicit pixel ratio, the high-performance GPU,
and colours as v0.3 showed them. Every setting is written out, not left to three's defaults:

| Setting | Value | v0.3 (`src/compat/v0/README.md`, quirks 8, 9, 14) |
|---|---|---|
| shadow maps | off; on only with `settings.shadows` (PCF) | always on |
| point-light shadows | never: the host switches them off in the content | cube shadows from every point light with `castShadow` (three each in Hallway01, Hallway04, HallwaySerialMigrated) |
| tone mapping | `NoToneMapping`, exposure 1, set as properties | ACES passed to the constructor, which r169 ignores: none in effect |
| output colour space | sRGB | sRGB (three's default) |
| colour textures (`map`, `emissiveMap`, ...) | sRGB, anisotropy `settings.anisotropy` (default 1, capped at the GPU's maximum) | `NoColorSpace`, anisotropy 1 |
| pixel ratio | given by the caller | 1 (no `setPixelRatio`) |
| context | antialias; `powerPreference: 'high-performance'`; alpha, depth, stencil, premultiplied alpha, preserve drawing buffer, fail-if-major-performance-caveat at three's defaults | antialias; `powerPreference: 'default'` |
| clear colour | black, alpha 1 | black (three's default) |

Material colours, lights and the sky are the content's: for a v0 maze, v0.3's own, quirks included
(colour 0 drawn white, point lights at range 50 and decay 2). The visible changes from v0.3 are the
missing shadows and the textures, whose colours are now decoded from sRGB instead of being used as
if linear.

`describeRenderer(renderer, settings)` (and `host.info().settings`) reads the effective settings back
from the renderer and its WebGL context, in the form of the render report's `settings`
(`protocol/v1/render.report.schema.json`), for the ready report and session provenance (REN-3,
REN-8). Which values the gate and v1.0-rc use, and the scene schema's renderer block, are plan item
REN-3; force_high_performance_gpu for a hybrid-GPU rig is decided there too.

## Loaders

Every asset is fetched once per loader set, with an abort signal: its bytes are hashed (SHA-256) and
decoded from the same bytes, so the hash names what is drawn (plan item REN-8). A load rejects when
the request fails, the server answers with an error status, the bytes do not decode, or nothing has
come back within the timeout (`DEFAULT_ASSET_TIMEOUT_MS`, 10 s; the request is then aborted), and
the error names the asset. `loads()` is the load report: per asset its kind, URL, status
(`loaded`, `failed`, `timeout`), hash, size, time and error. The v0 reference loader goes on
without an asset that fails, as v0.3 did (a flat colour, no sky); the content lists every asset
with its JSON pointer (`/objects/3/material/map`, `/skybox`), status and hash, and the host refuses
to warm up content with an asset that did not load (`AssetLoadError`), so a missing asset gives an
error, never a silent fallback or a hang.

`TextureLoader` decodes through an `<img>` element
(`node_modules/three/src/loaders/ImageLoader.js:39`), which a worker does not have. Colour textures
are decoded with `createImageBitmap` and the options three's `ImageBitmapLoader` would pass
(`node_modules/three/src/loaders/ImageBitmapLoader.js:24`, `:28-30`, `:93`):
`imageOrientation: 'flipY'`, `premultiplyAlpha: 'none'` and `colorSpaceConversion: 'none'`. WebGL
ignores `UNPACK_FLIP_Y_WEBGL` for an `ImageBitmap`, so the flip happens at decode and the texture's
`flipY` is false. A probe in Electron 44.7.0 (2026-10-22, a 4 × 4 image with one red corner) drew
the decoded-flipped bitmap the same way up as `TextureLoader`'s image, with the texture's `flipY`
false or true; without the flip at decode it drew upside down. Each call gives a new `Texture` (as
v0.3's loader did). The sky (an EXR) is decoded by three's `EXRLoader.parse`, in JavaScript, and
set up as `EXRLoader.load` sets it up (`exrTexture`; `test/frontend/render/loaders.test.ts` compares
the two). Whether the `ImageBitmap` path draws the same pixels as v0.3's `TextureLoader` path is
ADR-0003 test 3 (REN-19).

## Warm-up before ready and the post-ready monitor

ADR-0003 1b: nothing is compiled or uploaded to the GPU after the host reports ready, because a
first-use shader compile freezes rendering for hundreds of milliseconds (ADR-0003 Evidence 3).
`host.warmUp()` (`warmup.ts`, plan item REN-8; the design in docs-site
`design/scene-switching.md:255-289`):

1. refuses content with an asset that did not load (`AssetLoadError`, every such asset by pointer);
2. `initTexture` for every texture of the scene: material slots, background, environment
   (`node_modules/three/src/renderers/WebGLRenderer.js:2794`);
3. `await compileAsync(scene, camera)`, under a timeout (`DEFAULT_COMPILE_TIMEOUT_MS`): every
   material's program, hidden meshes included (`compile` collects materials with `scene.traverse`,
   `WebGLRenderer.js:936-1000`, `:1032`);
4. one frame into a 1 × 1 scissored viewport of the real canvas, with every cue
   (`RenderContent.cues`, objects a session shows or hides) visible and frustum culling off, so
   geometry buffers are uploaded and the background's cube map is built; not into a 1 × 1 render
   target, which compiles other program variants in r169. The canvas is cleared to black after it;
5. returns the ready report's data (`render.report`, kind `ready`): host, warm-up time (from
   `loadStartedMs`, so loading included), `renderer.info.programs.length`, `memory.textures` and
   `memory.geometries`, the drawing buffer, the pixel ratio, the refresh rate given, the effective
   settings, and each asset once with its SHA-256 (`assetHashes`: the file name as an id that fits
   the protocol's id grammar).

The API takes a list of scenes (`warmUpScenes(renderer, targets)`), so phase 2 can warm several
worlds before a session. Lights are never cues: `compile` takes lights only from visible objects
(`traverseVisible`), so a light toggled after ready changes the program keys and recompiles; the
scene and task builders keep lights fixed during a session.

From ready on, every frame compares the program and texture counts with the frame before (two
integer compares). A rise sets `FrameInfo.postReadyRise` (the frame log's flag bit 4, `16`, plan
item REN-11) and is counted in `info().postReadyRises`, with the first 100 in `info().rises`. A
gate session with one is not valid and is repeated (docs/timing/gate-analysis.md, section 6).

## No DOM

- `tsconfig.json` in this folder type-checks the host with the ES2022 and WebWorker libraries only;
  `npm run typecheck` runs it after the project-wide check. A reference to `window`, `document` or an
  HTML element type is an error there. three's own declarations name DOM types; declaration files
  are not checked (`skipLibCheck`).
- `test/frontend/render/domScan.test.ts` scans every identifier of this folder and of the modules it
  imports for the window, the document, their elements and events, DOM-bound loaders and the frame
  timer (which a worker has too, but which the host must be given); checks that this folder imports
  only three, its EXR loader and DOM-free modules; and checks that the type check above fails on a
  fixture that names the document or the window.

## Frame-clock check

ADR-0003 1d, plan item REN-4 (`clockCheck.ts`). `host.checkClock(display, onReport)` feeds the rAF
timestamp of every frame of the loop after ready to the check. `display` is what
`electron/main.js`'s `get-window-display-info` reports for the scene window (`displayFrequency`,
`isPrimary`, `primaryDisplayFrequency`). The first 5 s after ready are the self-test, then every 5 s
gives a rolling result, each as the link protocol's `render.report` clock data (`phase`, `pass`,
`intervals`, `median_hz`, `display_hz`, `spread_us`, `warnings`) for the runtime (through the motion
worker) and the control window, never for an overlay on the stimulus. A result passes when:

- the median frame rate (1 / median interval) is within 1 % of the display's refresh rate, and at
  least 1 Hz, because Electron reports whole hertz (`rate_differs_from_display` otherwise; a display
  whose rate is not known cannot pass: `display_rate_unknown`). The median interval is taken over
  10 frames at a time (`CLOCK_RATE_SPAN`: the median of the means of 10 consecutive intervals,
  late ones, over 1.5 median intervals, left out). Chromium clamps rAF timestamps to 0.1 ms, so the
  median of single intervals is up to 0.05 ms off (0.7 Hz at 120 Hz); with a whole-hertz reading
  that cuts the fraction off, locked 74.97, 119.88 and 143.98 Hz clocks (read as 74, 119 and
  143 Hz) would fail. Over 10 frames the clamp shifts the median by about 0.005 ms at most;
- the 95th-minus-5th-percentile interval spread (linear interpolation) is under 0.5 ms
  (`interval_spread` otherwise). A vsync-locked clock showed at most 0.1 ms spread, Chromium's timer
  fallback about 1.1 ms (three-maze-notes design/rendering.json, M4).

A stimulus display that is not the primary display and refreshes at a rate 2 Hz or more from the
primary's warns (`not_primary_display`; Chromium paces frames by the primary display), as the step-0
monitor did. There is no gain field: with the motion core advancing per sample, the gain no longer
depends on frames (the protocol refuses one). What a failed self-test does is owner decision D8 a: a
paper-data session does not start unless the operator overrides it, and the override is recorded;
the runtime enforces that. The offscreen e2e bench paints at a fixed 60 Hz whatever the display's
rate (`test/e2e/harness/main.cjs`, `setFrameRate(60)`), so there a failed check is information. The
v0.3 scene keeps the step-0 monitor (`src/utils/frameClock.js`) until it is retired (DPR-19).

## Tests

- `test/frontend/render/renderHost.test.ts`: settings, policy, camera, warm-up (its order, the 1 × 1
  frame with the cues visible, the ready report validated against the protocol, a refused asset, a
  compile that never ends), the post-ready monitor, frames, inputs, loop and dispose, on a stand-in
  renderer (`fakeRenderer.ts`, which counts programs and textures as three does), since Node has no
  WebGL.
- `test/frontend/render/v0Content.test.ts`: the six shipped mazes as v0.3 builds them, without its
  camera rig; colours and lights kept; the policy applied; the host's view equal to v0.3's for the
  same player body; with the host's loaders, each asset's hash and a valid ready report, 600 frames
  without a post-ready rise, and a missing texture and sky refused by their pointers.
- `test/frontend/render/loaders.test.ts`: the timeout wrapper, the decode options, the load report,
  an error status, an undecodable texture, a request that never ends, and the EXR sky set up as
  `EXRLoader.load` sets it up.
- `test/frontend/clockCheck.test.ts`: the clock check on synthetic rAF timestamps clamped to
  0.1 ms: vsync-locked clocks at 59.94 (reported as 59 and as 60), 60, 75, 120 and 144 Hz pass, and
  at 74.97, 119.88 and 143.98 Hz reported with the fraction cut off or rounded; Chromium's timer
  fallback on a 60 Hz display (about 17.66 ms, 1.1 ms spread) fails; a 1.1 ms spread fails; missed
  frames leave the median rate and show in the spread; a stimulus display at another rate than the
  primary warns; results are valid render reports without a gain; the check on the host's frame
  loop after ready.
- `test/frontend/render/domScan.test.ts`: above.
- `test/render/` (`npm run test:render`): the six shipped mazes warmed up and drawn through the host
  in Electron, 600 frames of a walk that toggles every mesh as a cue without a post-ready rise, three
  mazes with an asset that cannot load, and the development page that shows a maze through the
  host (`test/render/README.md`).

## Built on this host later

The presentation of stamped poses (newest or delay-interpolated) and of render-state changes at
the frame of their sample (REN-10: until then the newest pose is drawn and a change applies at the
next frame); the frame log (REN-11); the scene window as a shell around the host, with its error screen for a refused asset (REN-5); the same host in a worker on
an `OffscreenCanvas` (REN-19).
