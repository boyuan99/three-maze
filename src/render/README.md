# Render host

The render host draws the experiment scene into a canvas it is given: an `HTMLCanvasElement` in the
scene window, or an `OffscreenCanvas` in a worker. It takes the canvas, its size, the pixel ratio,
poses and render-state changes as calls or messages, and owns the renderer, the scene graph and the
camera. It never touches the window, the document, DOM events or Vue, so the same code can move into
a render worker if the week-6 gate promotes one (ADR-0003 Decision 1c and Decision 3; plan item
REN-9).

It draws the worlds of an experiment file (`sceneContent.ts`, plan item TS-07), one or several, or a v0
maze built by the v0 reference loader (`v0Content.ts`, plan item TS-28). The v1 experiment scene
(`src/scenes/v1/`) is a shell around it, and the scene designer's walk mode shows its pictures. The v0.3
scene (`src/scenes/serial/PythonCustomScene.vue`) keeps its own renderer until it is retired.

## API

```ts
import {
  createAssetLoaders, createFrameLog, createLongTaskObserver, createRenderHost, loadV0Content
} from './index.ts'

const t0 = performance.now()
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
host.setContent(await loadV0Content(config, createAssetLoaders()))         // or setWorlds(), see below
link.report(await host.warmUp({ refreshHz, loadStartedMs: t0 }))         // render.report ready, once
host.startFrameLog()                                                       // at renderer ready (REN-8)
longTasks.start()
host.checkClock(displayInfo, report => link.report(report))              // render.report clock data
host.start({ request: cb => requestAnimationFrame(cb), cancel: h => cancelAnimationFrame(h) }, onFrameError)
host.handleMessage({ type: 'poses', poses })                               // or 'pose', or host.setPose(pose)
host.handleMessage({ type: 'render_state', change: { seq, epoch, display: 'blank' } })
host.handleMessage({ type: 'resize', width, height, pixelRatio })
```

| Part | File | What it does |
|---|---|---|
| `createRenderHost(options)` | `RenderHost.ts` | the host: renderer, camera, content, inputs, frames, loop |
| `createPresentation`, `checkRenderStateChange` | `presentation.ts` | which pose a frame shows and which render-state changes it applies (REN-10, below) |
| `createWorldChanges`, `createCover` | `worldChanges.ts`, `cover.ts` | inside the host: which of several worlds a frame shows and how much of a colour lies over it (below); that colour on the canvas |
| `createFrameLog`, `sessionHeader`, `FRAME_FLAGS` | `frameLog.ts` | the frame log and its batches to the rig runtime (REN-11, below) |
| `createLongTaskObserver`, `toLongTaskEntry` | `longTasks.ts` | long-task and long-animation-frame entries, and timed handlers (REN-12, below) |
| `createHostLink` | `portLink.ts` | the host's end of the render port: the worker's messages in, the host's reports out |
| `createStimulusRenderer`, `applyStimulusPolicy`, `describeRenderer` | `renderer.ts` | the renderer settings and the stimulus policy (below); the effective settings by name |
| `RenderContent`, `checkCues`, `checkSettings`, `sceneTextures`, `disposeContent`, `assetHashes`, `AssetLoadError` | `content.ts` | what the host draws: a scene graph without a camera, its projection, start, assets with their load status and hash, cue objects, and the renderer settings it was made for |
| `createAssetLoaders`, `withTimeout` | `loaders.ts` | asset loaders without the DOM, with a timeout and a load report (`hostV0Loaders` is another name for the first) |
| `warmUpScenes`, `rendererCounts` | `warmup.ts` | the warm-up before ready, for a list of scenes |
| `createClockCheck`, `analyzeClock` | `clockCheck.ts` | the display-based frame-clock check |
| `loadV0Content(config, loaders)` | `v0Content.ts` | content from a v0 maze JSON |
| `loadPublicMaze(name)`, `isMazeName` | `publicMaze.ts` | the JSON of any maze in `public/mazes`, by its name |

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
  not have is refused. `world` and `transition` lead to another world (Several worlds, below).
- **Frames.** `renderFrame()` draws one frame and returns its record: index, rAF timestamp, start and
  end times (`performance.now()`), what was drawn (`outcome`: the scene, the colour of a transition
  alone, or black and why), the world and what of a transition's colour lies over it (`world`, `color`,
  `colorShare`), the pose presented, drawn or blanked (`pose`; `seq`, the newest record at or before the
  device time shown; `seqNext`, the later record when the frame interpolated; `tDevUs`, the device time
  shown; `epoch`), the blank and freeze flags, how many changes it applied, and whether a program or
  texture count rose after ready (below). Until the content is warmed up and a pose has arrived, and
  while the display is blanked, the frame is cleared to black (the colour before ready and while blanked,
  D14 a) and still counted.
- **Frame loop.** `start(scheduler, onError)` draws a frame on every callback of the scheduler it is
  given: the `requestAnimationFrame` of the realm the host runs in, passed in by whoever runs it. A
  frame that throws ends the loop, and the error goes to `onError` (without one, on to the scheduler):
  the v1 scene then ends the session with it as the reason, because nothing else would show that the
  picture stands still. `stop()` cancels the next callback.
- **Messages.** `handleMessage` takes `{ type: 'pose' | 'poses' | 'render_state' | 'resize', ... }`, so a
  worker can pass its `MessagePort` messages straight through. Content is not a message (three.js
  objects do not cross a `postMessage`): a worker builds it from the description itself.
- **The end.** `dispose()` frees every world and the renderer, and gives the graphics context back, of
  which a browser allows only a few: once the warm-up under way, if any, has ended. Nothing can be drawn
  on that canvas any more.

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
  epoch's poses, then the new epoch's first record exactly (MOT-13). The one exception is a change of worlds
  that keeps the agent's place (below), over which it goes on as anywhere. The pose shown never moves back
  along the device time and is never extrapolated past the newest record.
- **Render-state changes** apply at the first frame that shows their sample or a later one: a
  frame showing epoch E and sample S has reached a stamp (e, s) when E > e, or E = e and S >= s.
  So a blank, a freeze flag or a cue appears with the pose of the sample whose event caused it (or, if
  the task had moved the agent at that sample before, with the next one: `src/motion/README.md`, The render
  port), in either mode, when the change arrives in time (late changes, below); in the blank inter-trial
  interval of ADR-0005 (blank, freeze, teleport at one sample) the frame that would first show the
  teleport is already black. An unstamped change applies at the next frame. Changes apply in the order they arrived, so one whose sample is not
  shown yet holds those behind it; but a change of worlds holds only cues, so that an operator's blank does
  not wait for the first pose in the new world.
- **While blanked** the presentation goes on, so later changes still apply at their sample and
  every frame is counted; a blanked frame draws nothing and keeps the stamp (epoch, seq, device
  time) of the pose presented, so the frame log shows at which sample a blank began and ended.
- **Late changes.** A stamped change that arrives after a frame already showed its sample applies at
  the next frame and is counted (`info().presentation.late`). The motion worker posts what the task does
  at a sample right before the pose of that sample (`src/motion/port.ts`), so none of it is late, wherever
  a frame falls between the two messages. What an operator does between two samples is stamped with one
  that frames have often shown already: it applies at the next frame and counts as late, which is no fault.

## Several worlds

An experiment file can hold several worlds, between which its task switches (ADR-0005, Amendment
2026-12-24). The host takes the content of each, and the change of worlds comes as a render-state change,
as the task side makes it (`src/task/coreTask.ts`, `TaskRenderChange`):

```ts
const loaders = createAssetLoaders()                                       // one set: images in common load once
const worlds: Record<string, RenderContent> = {}
for (const id of Object.keys(ir.worlds)) worlds[id] = await loadSceneContent(sceneOf(ir, id), loaders, resolve)
host.setWorlds(worlds, ir.initialWorld)                                    // the poses are in this one
link.report(await host.warmUp())                                           // every world, before ready
host.setRenderState({                                                      // or a message of the render port
  seq, epoch, t_dev_us, world: 'dusk', transition: { type: 'fade', duration: 2, color: '#000000', motion: 'freeze' }
})
```

- **All are warmed up before ready**, from their own starts and through their own projections, and the
  ready report has the assets, programs and textures of all. So nothing is compiled or uploaded at a
  change, which the post-ready monitor would flag. What worlds have in common, an image or a sky, is on
  the GPU once if they come from one set of loaders. All are drawn with the host's renderer settings; an
  experiment has one set (ADR-0005 F7), and content that names others (`RenderContent.settings`) is
  refused.
- **The epoch says the world.** A change of worlds is made at a sample `seq`; the pose of that sample is
  the last one in the old world, and `epoch` begins with the next one. The host shows the new world in the
  first frame that shows a pose of that epoch, not before and not after, in either mode: its scene,
  background, fog and projection, and from then on `cues` are its cues. No frame shows one world with the
  pose of the other.
- **Transitions.** A `cut` hides nothing. A `blank` shows one colour from the first frame that shows the
  change's sample until the one that shows the sample at which its time is over. In the first half of a
  `fade` the old world stands as it was seen last and goes under the colour; in the second half the new
  one, where the agent is already, comes out of it, or later if no sample has come from there yet. The
  share of the colour follows the device time that a frame shows, not the clock on the wall, so a replay
  shows the same. The colour is an sRGB display value and is mixed with the picture as display values
  (`cover.ts`).
- **A change that keeps the agent's place** (`kept: true`) is meant for one that runs. Both worlds have the
  same coordinates, so the picture goes on over the change without a stop or a jump, in either mode: the new
  world is seen from the change's own sample on, in the `smooth` mode between that pose and the next. In the
  first half of a `fade` the old world is seen from where the agent is, which runs on in it unless it is held,
  until the colour has covered it. What stands in its way there is already that of the new world. If it is
  put somewhere before that, the old world stands as it was seen last.
- **A change before a transition has ended,** or at the sample at which it ends: the old colour stays as
  it is until the first frame that shows a pose of the new epoch. Only a fade begins before that, and
  covers what is seen, the old colour with it. Otherwise the world in between, which the task has left
  again, would light up for a sample.
- **What ends a transition** is its own time. `transition: null` ends it at its sample; the task sends it
  with `world:switched`, and none when the session ends first. `t_dev_us` is needed for a transition that
  lasts. A change without `seq` was made before the first sample; it is a cut and begins with its epoch.
  What an operator has done between two samples has the stamp of the last one, like what the task did at
  it, and may have a transition.
- **Black stays black:** while the display is blanked, a frame shows no colour either. And once it has been
  black, nothing more is seen of a world that the agent has left: a fade that is made while the display is
  black, or during which it goes black, comes out of black instead of the old world when the display goes on.
- **The flags** `blank` and `frozen` are what the changes `display` and `freeze` say: the task, an operator
  or, for `freeze`, a transition that holds the agent. The colour of a transition does not count as blank.
  They hold from their own sample on, also while a fade holds the old pose.
- **In a frame's record** `world`, `color` and `colorShare` say what is seen. While a fade covers the old
  world, `epoch`, `seq` and `pose` are those of the last sample there, which is what was drawn, or, if the
  place was kept, those of where the agent is, with the new epoch. `tDevUs`
  goes on with the fade, also where the pose stands still: with the task's record of the switch it gives
  the share of the colour. The frame log has the world of every frame, one per batch, and two flags in the
  place of the colour: `veiled` if any of it was in the picture, `covered` if there was nothing else.
- **Again with more worlds:** a second `setWorlds()` keeps on the GPU what is in both. Walk mode shows the
  first world while the others load.

`worldChanges.ts` has these rules, free of three.js, and `test/frontend/render/worlds.test.ts` checks each
of them; `npm run test:render` compares the pixels with those of a host that has one world.

The v1 experiment scene gives the host every world of its file (`src/scenes/v1/sceneInput.ts`), and the
motion worker posts what the task does to them (`src/motion/README.md`, The render port).
`node test/scenes/smoke.mjs --only worlds,design,around,slowly` runs four such sessions with the rig runtime,
two of them with worlds that change around the agent, and holds the frame log against the poses, the events
and pictures of the canvas.

## Frame log (REN-11)

`frameLog.ts` records every frame from renderer ready on and sends the records to the rig runtime as
`render.report` `frames` batches (link protocol v1, section 11), through the render port and the
motion worker, which forwards each report unchanged. The runtime writes them to `frames.tsv`
(`threemaze/record/recorder.py`), the input of the gate analysis (`docs/timing/gate-analysis.md`,
section 2), which reads it without conversion. For v1 sessions this replaces the step-0
`.renderer.jsonl` sidecar of v0.3 (`backend/src/main.py:743-775`), which v0.3 keeps.

- **Start.** `host.startFrameLog()` at renderer ready, once `warmUp()` has resolved (REN-8): the
  next frame is frame 0, and the renderer's shader programs and textures are the baseline from
  which a rise is flagged. Frames before it are drawn but not recorded.
- **Per frame**, after it is drawn, into preallocated typed arrays (nothing allocated on the frame
  path): the frame index, the rAF timestamp, `performance.now()` at the frame's start and end, the
  epoch, the pose presented (`seq`, `seq_next` when interpolating, `t_dev_us` rounded to whole µs;
  on a blanked frame the pose it would have drawn; left out only before the first pose, as the link
  protocol's frame record and `frames.tsv` in `docs/data-format-v1.md` define them) and the flags:
  bit 0 blanked, bit 1 frozen, bit 2 document hidden, bit 3 WebGL context lost, bit 4 programs or
  textures rose after ready, bit 5 veiled and bit 6 covered (Several worlds, above), and bit 7
  looked: the heading drawn is not the pose's but what `heading` of the host's options made of it, which
  only a rehearsal has, for a person's mouse (`src/rehearsal/mouseLook.ts`). Hidden is
  set when the page was hidden at any time since the previous frame (`noteHidden`); whether the context is
  lost the host asks at every frame.
- **Batches.** The waiting records go out at the start of a frame, so the cost of a batch falls
  inside a measured callback: at the last frame before the oldest of them would have waited the
  interval (default and at most 1 s), taking the next frame to come one frame interval (the one that
  just ended) later. So while frames come at a steady rate a batch holds less than the interval of
  frames and batches go out at most the interval apart (link protocol, section 11: frames at least
  every second). At most 1,000 frames per batch, all of one world (rule R3): a change of worlds ends the
  batch and begins the next, and both go out when they are due. After a
  gap of more than 250 ms between two frames the first ten go out at once: the runtime ends a session whose
  picture stands still (rule R5), and is to know in time that it moves again. `flush()` sends the rest (the host's
  `stop()`, a page turning hidden, a `flush` message of the motion worker when the session is stopping:
  the rig runtime waits a moment for it before it closes the link). Records stay in the ring until they
  are sent: a stall loses none, and a crash or an aborted session loses at most the records of one
  interval. A `send` that throws keeps its records and is tried again an interval later; only a full ring
  (default 8,192 records) drops the oldest, counted and visible as a jump in the frame index.
- **Clock domain.** Every report carries `time_origin_us`, `performance.timeOrigin` of the host's
  realm in whole µs, and every time is `Math.round(performance.now() * 1000)` on that clock (rule R1).
- **Session header.** `sessionHeader(host.info(), 'main' | 'worker', { refreshHz })` gives the ready
  report's host kind, drawing-buffer size, pixel ratio, refresh rate and effective renderer settings;
  `host.warmUp()` builds the ready report from it and its own warm-up fields (below), and the scene
  window sends that report once. The GPU string and the software versions have no field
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
- **Checked in Electron** (`npm run test:render`, after the mazes): busy-waits of 60 and 120 ms
  injected as tasks each appear as one `longtask` entry of matching duration and a 40 ms one as
  none, and a 10 ms handler as one `handler` entry and a 1 ms one as none (`test/render/README.md`).

## The render port

The motion worker and the host talk over a `MessagePort` (ADR-0003 Decision 1a and 3; plan item
MOT-12). The worker posts `{ type: 'pose', pose }` for every sample and `{ type: 'render_state',
change }` for every change (the host's own message shapes, passed to `handleMessage`); the host
posts `{ type: 'render_report', report }`, which the worker forwards as `render.report`. These are
the motion worker's shapes (`src/motion/port.ts`); `portLink.ts` is the one place to change if they
change. A message the host refuses is counted and does
not stop the frame loop. The scene window posts one message of its own there, behind the last report, when it
closes or cannot go on: `{ type: 'stop', reason }`. The port itself, the document's `visibilitychange` and the
canvas's `webglcontextlost` belong to the scene window (`src/scenes/v1/renderWiring.ts`: `connectRenderPort`,
`watchStimulusPage`), since the host never touches the DOM or a port. A lost context ends the scene and with
it the session: nothing is seen without one, and no frame fails.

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

`describeRenderer(renderer, settings)` reads the effective settings back from the renderer and its
WebGL context, in the form of the render report's `settings` (`protocol/v1/render.report.schema.json`),
for the ready report and session provenance (REN-3, REN-8). The host adds `eyeHeight`, `displayMode`,
`samplePeriodUs` and, in the smooth mode, `displayDelayUs` (`host.info().settings`): the scene is
told them when it opens and by the welcome, so only this report says which of them a session was
drawn with; and `fov`, `near` and `far`, the camera's projection, which no file has yet.
Which values the gate and v1.0-rc use, and the scene schema's renderer
block, are plan item REN-3; force_high_performance_gpu for a hybrid-GPU rig is decided there too.

## Experiment content (TS-07)

`sceneContent.ts` builds the scene of an experiment file from its compiled form
(`compileExperiment()`, `src/compiler`): the only builder of stimulus scenes from experiment files, for
the render host, the scene designer's viewport and thumbnails.

```ts
const { ir } = compileExperiment(file, { rapierVersion })                  // cm, quaternions, defaults
const host = createRenderHost({ canvas, width, height, pixelRatio, presentation, settings: ir.renderer })
host.setContent(await loadSceneContent(ir, createAssetLoaders(), path => baseUrl + path))
```

| Part | What it does |
|---|---|
| `loadSceneContent(ir, loaders, resolve)` | loads the images, builds the scene and returns the host's `RenderContent`: source `experiment`, the start from the spawn `start`, v0.3's projection until the rig file has a display section (ADR-0005 F2: 75°, 0.1, 1000), and every image with its JSON pointer in the experiment file (`/worlds/main/textures/stripes/image`), status and hash. `resolve` turns an asset path into a URL |
| `buildScene(ir, textures, sky)` | the scene graph from textures already loaded, with its meshes by object id, its materials by id and its lights |
| `createPrimitiveGeometry(shape, period)` | one shape about its centre, with texture coordinates in world units |
| `createSceneMaterial(material, texture)` | one material: `unlit` is `MeshBasicMaterial`, `lambert` and `standard` are three's; no material is white and unlit |
| `setUpTexture(texture, settings, anisotropy)` | sRGB, filter and wrapping of a loaded image; asks for a new upload only if something changed |

- **Textures have a size in the world.** A texture's `period` is what one tile covers in cm, and the
  geometry counts tiles: u across and v up from each face's lower left corner as seen from outside. So
  one texture is shared by objects of any size and looks the same size on all of them, where v0.3
  repeated an image by a count per object. "Up" is +Y on upright faces, -Z on a top and +Z on a bottom.
  A cylinder's side is unrolled from its own +Z toward +X; unless its circumference is a whole number of
  tiles, the pattern has a seam at +Z, which `yaw` can turn away. A ball is at scale on its equator and
  from pole to pole. Without a period the image covers each face once and is clamped at its edges.
- **Round shapes** have as many sides as it takes to stay within 0.02 cm of the true circle (32 to 128),
  the skin the agent keeps from the collider, which is exactly round.
- **Lights** are made once, as listed. A directional light's target is part of the scene graph, since
  three reads its world matrix. Shadows need `renderer.shadows`; then every object casts and receives
  them, and the shadow map of a directional light covers the whole world. Point lights never cast any.
  A sky with `lighting` lights `standard` materials only: three r169 applies `scene.environment` to no
  other material (`node_modules/three/src/renderers/WebGLRenderer.js:1653`).
- **An image that does not load** leaves the colour behind it, for an editor to show; the host refuses
  to warm such content up (below).

`test/frontend/render/sceneContent.test.ts` checks the texture coordinates of every face against its
corners, the scale on every shape, the material classes, the scene graph against the compiled form, the
light's target and the shadow's extent, the images' pointers and hashes, the host's warm-up and 300
frames on the stand-in renderer without a post-ready rise, and Hallway04 written as an experiment file
against the v0 loader's (boxes, materials, lights, and the pattern on floor and walls).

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
false or true; without the flip at decode it drew upside down. Each call gives a new `Texture`, since
each object sets its own repeat, but all textures of a file share one image source: three keeps one
GPU texture per source and way of sampling it, so an image on many walls, in however many worlds, is
uploaded once.

The sky (an EXR) is decoded by three's `EXRLoader.parse`, in JavaScript, and set up as `EXRLoader.load`
sets it up (`exrTexture`; `test/frontend/render/loaders.test.ts` compares the two). Each call gives the
same `Texture`, since nothing of a sky belongs to a scene, and three makes its cube map and its light once
per `Texture`. Decoding holds the main thread, so the shipped sky is stored in the form that decodes
fastest, uncompressed half floats (`tools/assets/exr-to-half.mjs`). Whether the `ImageBitmap` path draws
the same pixels as v0.3's `TextureLoader` path is ADR-0003 test 3 (REN-19).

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
   `WebGLRenderer.js:936-1000`, `:1032`). three polls the materials' programs until all are ready, so
   content replaced, or a host disposed of, meanwhile is freed only when the warm-up ends, and
   another warm-up starts only then;
4. one frame into a 1 × 1 scissored viewport of the real canvas, with every cue
   (`RenderContent.cues`, objects a session shows or hides) visible and frustum culling off, so
   geometry buffers are uploaded and the background's cube map is built; not into a 1 × 1 render
   target, which compiles other program variants in r169. Every world with a sky is drawn once more after
   one with another sky, because three makes the program of a sky for the lights and the fog of the scene,
   but only when the sky changes (`WebGLBackground.js`): a second world with the same sky, but other
   lights, would compile it when the agent gets there. The canvas is cleared to black after it;
5. returns the ready report's data (`render.report`, kind `ready`): host, warm-up time (from
   `loadStartedMs`, so loading included), `renderer.info.programs.length`, `memory.textures` and
   `memory.geometries`, the drawing buffer, the pixel ratio, the refresh rate given, the effective
   settings, and each asset once with its SHA-256 (`assetHashes`: the file name as an id that fits
   the protocol's id grammar), the experiment file first if it is given (`file`).

`warmUpScenes(renderer, targets)` takes a list: every world of the host and, after `setWorlds()`, the
colour of a transition, which has a program of its own. Lights are never cues: `compile` takes lights only
from visible objects (`traverseVisible`), so a light toggled after ready changes the program keys and
recompiles; the scene and task builders keep lights fixed during a session.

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
  fallback about 1.1 ms, as the design review measured (M4).

A stimulus display that is not the primary display and refreshes at a rate 2 Hz or more from the
primary's warns (`not_primary_display`; Chromium paces frames by the primary display), as the step-0
monitor did. There is no gain field: with the motion core advancing per sample, the gain no longer
depends on frames (the protocol refuses one). What a failed self-test does is owner decision D8 a: the
rig runtime ends the session before its first sample, unless whoever started it has allowed that
(`--allow-failed-clock`), and then an alarm says so (`protocol/v1/SPEC.md`, R2). An offscreen window, as
the benches open, paints at a fixed 60 Hz whatever the display's rate (`test/e2e/harness/main.cjs`,
`setFrameRate(60)`), so there a failed check is information. The v0.3 scene keeps the step-0 monitor
(`src/utils/frameClock.js`) until it is retired (DPR-19).

## Tests

- `test/frontend/render/renderHost.test.ts`: settings, policy, camera, warm-up (its order, the 1 × 1
  frame with the cues visible, the ready report validated against the protocol, a refused asset, a
  compile that never ends), the post-ready monitor, frames, inputs, loop and dispose, on a stand-in
  renderer (`fakeRenderer.ts`, which counts programs and textures as three does), since Node has no
  WebGL.
- `test/frontend/render/worlds.test.ts`: the rules of several worlds (above) at 20 to 250 samples and 30 to
  144 frames per second in both modes; every combination of a transition and one that replaces it; the
  same frames in a replay; walks at random; the warm-up and the end of all worlds; an experiment's worlds
  with their images in common; the changes that the real task engine makes; and in the frame log the world
  of every frame, and whether anything of it was seen.
- `test/frontend/task/light.test.ts`: what is seen of a task, frame by frame: the light never goes on where
  the agent is no longer. In every order of the actions, in random tasks, and in each task and rule that the
  scene designer writes.
- `test/frontend/render/frameLog.test.ts`: every frame sent once and in order in batches at most
  1 s apart with their clock domain, valid under the link protocol; every record kept across a 2 s
  stall; a killed port loses at most one interval; at most 1,000 frames per batch, one world per
  batch; hidden, context-lost and post-ready-rise flags, the first also from synthetic page events; the loop's
  frames through the host and a `MessageChannel`; the session header in a valid ready report.
- `test/frontend/render/longTasks.test.ts`: entries from a stand-in `PerformanceObserver` (Node has
  no long tasks), without script attribution; types the realm lacks; the timed handlers' threshold;
  the entries in valid `long_tasks` reports with the frames, on their own after an interval and at
  stop; the Electron check's rules on synthetic results.
- `test/frontend/render/presentation.test.ts`: the presentation on a 60 Hz frame clock with jittered
  arrivals: no frame between epochs across a teleport (both modes; 20, 100 and 250 Hz), the smooth
  mode never steps back, blank, freeze and cues at the frame of their sample, the order and the
  late count of changes, and the device time and bracketing seqs of each frame drawn.
- `test/frontend/render/v0Content.test.ts`: every maze of `public/mazes` as v0.3 builds it, without
  its camera rig; with the host's loaders, each asset's hash and a valid ready report, and 600 frames
  without a post-ready rise; for the shipped mazes, colours and lights kept and the policy applied;
  the host's view equal to v0.3's for the same player body; a missing texture and sky refused by
  their pointers.
- `test/frontend/render/loaders.test.ts`: the timeout wrapper, the decode options, the load report,
  an error status, an undecodable texture, a request that never ends, and the EXR sky set up as
  `EXRLoader.load` sets it up.
- `test/frontend/clockCheck.test.ts`: the clock check on synthetic rAF timestamps (Frame-clock check,
  above: the rates that pass and fail, missed frames, a stimulus display at another rate than the
  primary, valid render reports without a gain, the check on the host's frame loop after ready).
- `test/frontend/render/domScan.test.ts`: above.
- `test/frontend/render/v1SceneExperiment.test.ts`: the v1 scene opened with an experiment file: its task
  and worlds for the motion worker, its pictures and renderer settings for the host, a change of worlds on
  the render port, every file that comes with the app, and what is refused.
- `test/render/` (`npm run test:render`): every maze of `public/mazes` warmed up and drawn through the
  host in Electron, 600 frames of a walk that toggles every mesh as a cue without a post-ready rise,
  three mazes with an asset that cannot load, the long-task check, three experiments whose worlds follow
  each other by a cut, a fade and a blank, with their pictures, and the development page that shows
  a maze through the host (`test/render/README.md`).

## Built on this host later

The same host in a worker on an `OffscreenCanvas` (REN-19).
