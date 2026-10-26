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
import { createFrameLog, createLongTaskObserver, createRenderHost, hostV0Loaders, loadV0Content } from './index.ts'

const frameLog = createFrameLog({ send: report => link.report(report), world: 'hallway' })
const host = createRenderHost({
  canvas, width, height, pixelRatio,                                       // eyeHeight, settings optional
  presentation: { mode: 'smooth', samplePeriodUs: 50_000 },                // required: no default mode (D17)
  frameLog                                                                 // optional
})
const longTasks = createLongTaskObserver({ sink: entry => frameLog.addTask(entry) })
const { link } = connectRenderPort(port, host, {                           // src/scenes/v1/renderWiring.ts
  wrap: handler => longTasks.timed('render_port', handler)
})
host.setContent(await loadV0Content(config, hostV0Loaders()))
host.start({ request: cb => requestAnimationFrame(cb), cancel: h => cancelAnimationFrame(h) })
host.startFrameLog()                                                       // at renderer ready (REN-8)
longTasks.start()
host.handleMessage({ type: 'poses', poses })                               // or 'pose', or host.setPose(pose)
host.handleMessage({ type: 'render_state', change: { seq, epoch, display: 'blank' } })
host.handleMessage({ type: 'resize', width, height, pixelRatio })
```

| Part | File | What it does |
|---|---|---|
| `createRenderHost(options)` | `RenderHost.ts` | the host: renderer, camera, content, inputs, frames, loop |
| `createPresentation`, `checkRenderStateChange` | `presentation.ts` | which pose a frame shows and which render-state changes it applies (REN-10, below) |
| `createFrameLog`, `sessionHeader`, `FRAME_FLAGS` | `frameLog.ts` | the frame log and its batches to the rig runtime (REN-11, below) |
| `createLongTaskObserver`, `toLongTaskEntry` | `longTasks.ts` | long-task and long-animation-frame entries, and timed handlers (REN-12, below) |
| `createHostLink` | `portLink.ts` | the host's end of the render port: the worker's messages in, the host's reports out |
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

## Frame log (REN-11)

`frameLog.ts` records every frame from renderer ready on and sends the records to the rig runtime as
`render.report` `frames` batches (link protocol v1, section 11), through the render port and the
motion worker, which forwards each report unchanged. The runtime writes them to `frames.tsv`
(`threemaze/record/recorder.py`), the input of the gate analysis (`docs/timing/gate-analysis.md`,
section 2), which reads it without conversion. For v1 sessions this replaces the step-0
`.renderer.jsonl` sidecar of v0.3 (`backend/src/main.py:743-775`), which v0.3 keeps.

- **Start.** `host.startFrameLog()` at renderer ready (REN-8): the next frame is frame 0, and the
  renderer's shader programs and textures are the baseline from which a rise is flagged. Frames
  before it are drawn but not recorded.
- **Per frame**, after it is drawn, into preallocated typed arrays (nothing allocated on the frame
  path): the frame index, the rAF timestamp, `performance.now()` at the frame's start and end, the
  epoch, the pose presented (`seq`, `seq_next` when interpolating, `t_dev_us` rounded to whole µs;
  on a blanked frame the pose it would have drawn; left out only before the first pose, as the link
  protocol's frame record and `frames.tsv` in `docs/data-format-v1.md` define them) and the flags:
  bit 0 blanked, bit 1 frozen, bit 2 document hidden, bit 3 WebGL context lost, bit 4 programs or
  textures rose after ready. Hidden and context lost are set when they happened at any time since
  the previous frame (`noteHidden`, `noteContextLost`; the host also asks the context itself each
  frame), so the session record does not wait for the render-fault events of REN-24.
- **Batches.** The waiting records go out at the start of a frame, so the cost of a batch falls
  inside a measured callback: at the last frame before the oldest of them would have waited the
  interval (default and at most 1 s), taking the next frame to come one frame interval (the one that
  just ended) later. So while frames come at a steady rate a batch holds less than the interval of
  frames and batches go out at most the interval apart (link protocol, section 11: frames at least
  every second). At most 1,000 frames per batch, never across a world switch (rule R3), and
  `flush()` sends the rest (the host's `stop()`, a page turning hidden, the session's end). Records
  stay in the ring until they are sent: a stall loses none, and a crash loses at most the records of
  one interval. A `send` that throws keeps its records and is tried again an interval later; only a
  full ring (default 8,192 records) drops the oldest, counted and visible as a jump in the frame
  index.
- **Clock domain.** Every report carries `time_origin_us`, `performance.timeOrigin` of the host's
  realm in whole µs, and every time is `Math.round(performance.now() * 1000)` on that clock (rule R1).
- **Session header.** `sessionHeader(host.info(), 'main' | 'worker', { refreshHz })` gives the ready
  report's host kind, drawing-buffer size, pixel ratio, refresh rate and effective renderer settings;
  REN-8 adds its warm-up fields and sends it. The GPU string and the software versions have no field
  in the frozen v1 core subset: the session record takes the GPU from `rig:info` (REN-1) and the
  versions from the motion worker's `hello` (rule C5).
- **Size.** A 30-minute session at 60 Hz has 108,000 records; the bytes per record have not been
  measured.

## Long tasks (REN-12)

`longTasks.ts` gives the frame log (`addTask`) the main thread's long tasks, which go out with the
frames as `render.report` `long_tasks` and which the rig runtime writes to `longtasks.jsonl`, the
gate analysis's second input (`docs/timing/gate-analysis.md`, sections 2 and 5: G2 is any
main-thread task of 50 ms or more).

- **Observed:** a `PerformanceObserver` for `longtask` and `long-animation-frame` entries, buffered,
  from `start()` at renderer ready to `stop()`. `start()` returns the types it observes and those
  the realm lacks: a worker's `PerformanceObserver` has neither (probe on Electron 44.7.0), so the
  main thread observes even after a render-worker promotion. Entries keep their type, name, start
  and duration, and for long animation frames the blocking duration, render start and style and
  layout start; script attribution is left out because it holds file URLs (rule E3).
- **Timed:** `timed(name, handler)` wraps a main-thread handler of one argument (the render port's
  message handler, an IPC handler); a call of `HANDLER_THRESHOLD_MS` (3 ms, the gate analysis's
  proposed threshold) or longer becomes a `handler` entry. The rAF callback is not wrapped: the frame
  log records the entry and exit of every callback, which the gate analysis counts as a task of its
  own, so a second entry would list it twice.
- **Checked in Electron** (`npm run test:render`, after the six mazes): busy-waits of 60 and 120 ms
  injected as tasks each appear as one `longtask` entry of matching duration and a 40 ms one as
  none, and a 10 ms handler as one `handler` entry and a 1 ms one as none (`test/render/README.md`).

## The render port

The motion worker and the host talk over a `MessagePort` (ADR-0003 Decision 1a and 3; plan item
MOT-12). The worker posts `{ type: 'pose', pose }` for every sample and `{ type: 'render_state',
change }` for every change (the host's own message shapes, passed to `handleMessage`); the host
posts `{ type: 'render_report', report }`, which the worker forwards as `render.report`. These are
the shapes of the motion worker's branch at the time of writing; `portLink.ts` is the one place to
change if the integration aligns them differently. A message the host refuses is counted and does
not stop the frame loop. The port itself, the document's `visibilitychange` and the canvas's
`webglcontextlost` and `webglcontextrestored` belong to the scene window (`src/scenes/v1/renderWiring.ts`:
`connectRenderPort`, `watchStimulusPage`), since the host never touches the DOM or a port.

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
- `test/frontend/render/frameLog.test.ts`: every frame sent once and in order in batches at most
  1 s apart with their clock domain, valid under the link protocol; every record kept across a 2 s
  stall; a killed port loses at most one interval; at most 1,000 frames per batch, one world per
  batch; hidden, context-lost and post-ready-rise flags, also from synthetic page events; the loop's
  frames through the host and a `MessageChannel`; the session header in a valid ready report.
- `test/frontend/render/longTasks.test.ts`: entries from a stand-in `PerformanceObserver` (Node has
  no long tasks), without script attribution; types the realm lacks; the timed handlers' threshold;
  the entries in valid `long_tasks` reports with the frames, on their own after an interval and at
  stop; the Electron check's rules on synthetic results.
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

Warm-up before ready, load timeouts and the post-ready compile monitor (REN-8; the frame log flags
a rise already, REN-8 reports it); the frame-clock check (REN-4); the scene window as a shell around the host
(REN-5); the same host in a worker on an `OffscreenCanvas` (REN-19).
