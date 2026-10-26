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

const host = createRenderHost({
  canvas, width, height, pixelRatio,                                       // eyeHeight, settings optional
  presentation: { mode: 'smooth', samplePeriodUs: 50_000 }                 // required: no default mode (D17)
})
host.setContent(await loadV0Content(config, hostV0Loaders()))
host.start({ request: cb => requestAnimationFrame(cb), cancel: h => cancelAnimationFrame(h) })
host.handleMessage({ type: 'poses', poses })                               // or 'pose', or host.setPose(pose)
host.handleMessage({ type: 'render_state', change: { seq, epoch, display: 'blank' } })
host.handleMessage({ type: 'resize', width, height, pixelRatio })
```

| Part | File | What it does |
|---|---|---|
| `createRenderHost(options)` | `RenderHost.ts` | the host: renderer, camera, content, inputs, frames, loop |
| `createPresentation`, `checkRenderStateChange` | `presentation.ts` | which pose a frame shows and which render-state changes it applies (REN-10, below) |
| `createStimulusRenderer`, `applyStimulusPolicy`, `describeRenderer` | `renderer.ts` | the renderer settings and the stimulus policy (below); the effective settings by name |
| `RenderContent`, `checkCues`, `sceneTextures`, `disposeContent` | `content.ts` | what the host draws: a scene graph without a camera, its projection, start, assets, cue objects |
| `createColorTextureLoader`, `createSkyLoader`, `hostV0Loaders` | `loaders.ts` | asset loaders without the DOM |
| `loadV0Content(config, loaders)` | `v0Content.ts` | content from a v0 maze JSON |

- **Size and pixel ratio** are explicit: the drawing buffer is `width × pixelRatio` by
  `height × pixelRatio`. The host never reads the window's ratio, and `setSize` never writes the
  canvas's style: sizing the element on the page is the scene window's job.
- **Camera.** The camera stands on the pose the presentation shows (below): at the feet plus the eye
  height, turned by the yaw, with no other offset (ADR-0001 R1 and R3; the same rule as `eyePose` in
  `src/motion/core.ts`). The eye height comes from the rig file; without one it is 3.7, the only
  validated height. The projection (field of view, near and far planes) comes with the content; the
  aspect ratio is the drawing area's. For a v0 maze the host shows what v0.3 showed for the same
  player body: v0.3's eye was also 3.7 above the feet (v0 quirk 7).
- **Poses** are motion-core pose records (`PoseRecord`; `seq`, `epoch`, `t_dev_us`, `x`, `feetY`,
  `z`, `yaw` are read), one per sample, in seq order, with the local time they arrived
  (`setPose(pose, tLocalMs)`, default `performance.now()`; a `poses` message gives its whole batch
  the time it arrived). A pose with a coordinate that is not finite, or a `seq`, `epoch` or
  `t_dev_us` that is not a whole number of at least 0, is refused, and so is a record before the
  last one (device time or epoch going back). The pose history keeps a copy of the fields it read,
  so a caller may reuse its pose object.
- **Render-state changes** carry the stamp of their sample (`seq` with its `epoch`; a change made
  before the first sample has no `seq` and applies at the next frame).
  `display: 'blank'` draws black, `display: 'on'` the world; `freeze` only marks the frames, because
  the motion core stops the agent (experiment-file actions `display` and `freeze`, ADR-0005 F5);
  `cues: { id: true | false }` shows or hides cue objects of the content (the gate schedule's cue
  toggles, TS-30; the experiment file's `setCue` is phase 2). A change naming a cue the content does
  not have is refused.
- **Frames.** `renderFrame()` draws one frame and returns its record: index, rAF timestamp, start and
  end times (`performance.now()`), what was drawn, the pose presented, drawn or blanked (`seq`, the
  newest record at or before the device time shown; `seqNext`, the later record when the frame
  interpolated; `tDevUs`, the device time shown; `epoch`), the blank and freeze flags, and how many
  changes it applied. Until there is content and a pose, and while the display is blanked, the frame is
  cleared to black (the colour before ready and while blanked, D14 a) and still counted.
- **Frame loop.** `start(scheduler)` draws a frame on every callback of the scheduler it is given:
  the `requestAnimationFrame` of the realm the host runs in, passed in by whoever runs it. A frame
  that throws stops the loop. `stop()` cancels the next callback.
- **Messages.** `handleMessage` takes `{ type: 'pose' | 'poses' | 'render_state' | 'resize', ... }`, so a
  worker can pass its `MessagePort` messages straight through. Content is not a message (three.js
  objects do not cross a `postMessage`): a worker builds it from the description itself.

## Presentation (REN-10)

`presentation.ts` decides, for each frame, which pose the host draws and which render-state changes
take effect (ADR-0003 1a and 1d; reconciliation R2 of the phase-1 plan: the ring of pose records
and the interpolation are MOT-13's, `src/motion/poseHistory.ts`; their per-frame use is here).

- **Mode.** `'latest'` draws the newest record; `'smooth'` draws the records interpolated at the
  frame time minus the local-to-device offset (a leaky lower envelope) minus a delay D, by default
  one sample period plus 1 ms. The host's `presentation` option names the mode and the device's
  sample period, and may set D (the rig file's `motion.displayMode` and `motion.displayDelayUs`,
  `docs/rig-file-v1.md`). There is no default mode: the mode for paper data is the owner's decision
  D17, still open. `info().presentation` gives the mode, the sample period and D for the session
  record.
- **The frame's time** is its rAF timestamp in the loop (`performance.now()` at the start of a frame
  drawn outside it), on the same clock as the arrival times of the poses.
- **Epochs.** No frame interpolates between two epochs: across a teleport the frames show the old
  epoch's poses, then the new epoch's first record exactly (MOT-13). The pose shown never moves back
  along the device time and is never extrapolated past the newest record.
- **Render-state changes** apply at the first frame that shows their sample or a later one: a
  frame showing epoch E and sample S has reached a stamp (e, s) when E > e, or E = e and S >= s.
  So a blank, a freeze flag or a cue appears with the pose of the sample whose event caused it,
  in either mode, when the change arrives in time (late changes, below); in the blank inter-trial
  interval of ADR-0005 (blank, freeze, teleport at one sample) the frame that would first show the
  teleport is already black. An unstamped change applies at the next frame. Changes apply in the order they arrived, so one whose sample is not
  shown yet holds those behind it.
- **While blanked** the presentation goes on, so later changes still apply at their sample and
  every frame is counted; a blanked frame draws nothing and keeps the stamp (epoch, seq, device
  time) of the pose presented, so the frame log shows at which sample a blank began and ended.
- **Late changes.** A stamped change that arrives after a frame already showed its sample applies at
  the next frame and is counted (`info().presentation.late`). The motion worker posts a change
  right after the pose of the sample it is stamped with (`src/motion/port.ts` on the motion
  worker's branch: a change made after sample S carries seq S), in the same task. In the latest
  mode a frame that falls between the two messages shows sample S without the change, which then
  applies one frame later and is counted late; posting the change before that pose, or in one
  message with it, would avoid this, and the MOT-12 integration settles the order. In the smooth
  mode a frame shows a sample about D after it arrived, so its changes are there in time.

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

`TextureLoader` decodes through an `<img>` element
(`node_modules/three/src/loaders/ImageLoader.js:39`), which a worker does not have. Colour textures
load through `ImageBitmapLoader` with `imageOrientation: 'flipY'` and `premultiplyAlpha: 'none'`,
both written out because `setOptions` replaces the loader's default
(`node_modules/three/src/loaders/ImageBitmapLoader.js:24`, `:28-30`); three adds
`colorSpaceConversion: 'none'` itself (`:93`). WebGL ignores `UNPACK_FLIP_Y_WEBGL` for an
`ImageBitmap`, so the flip happens at decode and the texture's `flipY` is false. A probe in Electron
44.7.0 (2026-10-22, a 4 × 4 image with one red corner) drew the decoded-flipped bitmap the same way
up as `TextureLoader`'s image, with the texture's `flipY` false or true; without the flip at decode it
drew upside down. Each call gives a new
`Texture` (as v0.3's loader did), and each URL is fetched and decoded once per loader. The sky (an
EXR) loads through three's `EXRLoader`, which fetches and decodes in JavaScript. Whether the
`ImageBitmap` path draws the same pixels as v0.3's `TextureLoader` path is ADR-0003 test 3 (REN-19).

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

## Tests

- `test/frontend/render/renderHost.test.ts`: settings, policy, camera, frames, inputs, loop and
  dispose, on a stand-in renderer (`fakeRenderer.ts`), since Node has no WebGL.
- `test/frontend/render/presentation.test.ts`: the presentation on a 60 Hz frame clock with jittered
  arrivals: no frame between epochs across a teleport (both modes; 20, 100 and 250 Hz), the smooth
  mode never steps back, blank, freeze and cues at the frame of their sample, the order and the
  late count of changes, and the device time and bracketing seqs of each frame drawn.
- `test/frontend/render/v0Content.test.ts`: the six shipped mazes as v0.3 builds them, without its
  camera rig; colours and lights kept; the policy applied; the host's view equal to v0.3's for the
  same player body.
- `test/frontend/render/loaders.test.ts`: the `ImageBitmapLoader` options and the EXR sky.
- `test/frontend/render/domScan.test.ts`: above.
- `test/render/` (`npm run test:render`): the six shipped mazes drawn through the host in Electron,
  and the development page that shows a maze through the host (`test/render/README.md`).

## Built on this host later

Warm-up before ready, load timeouts and the post-ready compile monitor (REN-8); the frame log
(REN-11); the frame-clock check (REN-4); the scene window as a shell around the host
(REN-5); the same host in a worker on an `OffscreenCanvas` (REN-19).
