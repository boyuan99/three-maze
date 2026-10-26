# Motion worker

The motion worker is the scene window's dedicated Web Worker that owns the sample socket and runs
the motion core (ADR-0002, Motion worker; ADR-0003 Decision 1a; plan item MOT-12). Every device
sample reaches it from the rig runtime over the link protocol ([protocol/v1/SPEC.md](../../protocol/v1/SPEC.md),
role `motion`), is applied here in seq order, and gives exactly one pose record, which goes back to
the runtime and over a `MessagePort` to the render host. The stimulus window's main thread receives
only these stamped poses and render-state changes and returns only its reports: no device sample,
zone event or task decision crosses it, and it runs no physics.

```text
 rig runtime ◀──WebSocket (link protocol v1)──▶ motion worker ◀──render port (MessagePort)──▶ render host
                                                    ▲
                                init, stop, status  │  Worker.postMessage
                                                    ▼
                                           scene window (main thread)
```

| File | What it is |
|---|---|
| `worker.ts` | the worker entry, bundled by Vite: builds the world from the collider manifest (`instantiate.ts`, `zones.ts`, `mover.ts`) and starts the link |
| `link.ts` | the client end of the link protocol: hello, samples to the motion core, poses, events, heartbeats, render reports, failure; DOM-free and clock-free, so the tests run it on a mock socket and a mock clock |
| `agent.ts` | the agent's dimensions and the sub-step, without Rapier, for code that needs them on the main thread (the scene compiler) |
| `port.ts` | the message types of the render port and of the worker itself (types only) |
| `core.ts`, `mover.ts`, `zones.ts`, `instantiate.ts`, `manifest.ts`, `rapierCompat.ts` | the motion core, the hover mover, zones, the query world and its manifest (ADR-0001) |
| `poseHistory.ts` | the pose history the render host draws from (plan items MOT-13, REN-10) |

## The render port

The scene window creates a `MessageChannel`, keeps one end for the render host and passes the other
to the worker in its `init` message. If the render host moves into a worker of its own (ADR-0003
Decision 3), that worker takes the host's end; nothing on the motion worker's side changes.

From the motion worker to the render host (`ToRenderHost`):

| Message | When | Content |
|---|---|---|
| `{type: 'pose', pose}` | once for every sample applied, in seq order, as soon as it is applied | `pose`: `seq`, `epoch`, `t_dev_us` (the sample's stamp, ADR-0002 Stamps), `x`, `feetY`, `z`, `yaw` (the feet and heading after the sample; the camera stands at `feetY` + eye height, `core.ts` `eyePose`) |
| `{type: 'render_state', change}` | when a render-state change is made, between the poses it falls between | `change`: the stamp (ADR-0003 1a) `seq` and `t_dev_us` of the last sample whose pose was posted (both absent before the first sample) and `epoch`, and any of `display` (`'blank'` or `'on'`), `freeze` (boolean), `cues` (object id to visible) |

- Every sample gives exactly one `pose` message, so the render host's pose history holds every
  record (plan item MOT-13). Poses are not batched: at 1,000 samples per second that is 1,000
  messages a second to the main thread, each a structured clone of seven numbers.
- A new epoch (a teleport or reset) starts with the first pose that carries it; the history never
  interpolates across it (`poseHistory.ts`). A teleport moves the agent between samples, so the
  render host shows the new place from the next sample's pose on.
- A render-state change applies from the first frame that shows a pose of its `seq` or later (plan
  item REN-10). `freeze` only marks the frames: the motion core stops the agent. The worker sets
  `freeze: true` itself when the link fails or the session ends.
- These are the shapes of the render host's own messages (`src/render/RenderHost.ts`,
  `HostMessage`), so the host's end can pass them straight to `host.handleMessage()`.

From the render host to the motion worker (`FromRenderHost`):

| Message | Content |
|---|---|
| `{type: 'render_report', report}` | one report of the render host: `report` is the `data` of a `render.report` message (`ready`, `frames`, `long_tasks` or `clock`; SPEC.md section 11), with its times on the host's clock, named by `time_origin_us` |

The worker forwards each report unchanged as a `render.report` message. Reports posted before the
welcome (a `ready` report, say) wait for it, up to 256; reports posted after the link ended are
dropped and counted.

## The worker itself

The scene window starts the worker with
`new Worker(new URL('../../motion/worker.ts', import.meta.url), { type: 'module' })` and posts:

| Message | Content |
|---|---|
| `init` (`WorkerInit`) | `manifest` (the world's collider manifest, MOT-08), `motion` (`{eyeHeight}` from the rig file), `start` (the start spawn: `x`, `feetY`, `z`, `yaw`), `url` (the link server, from the main thread: a worker has no preload), `session`, `world` (optional; the welcome must name it), `versions` (what the worker cannot know, such as `three`), `port` (the worker's end of the render port, transferred) |
| `stop` | closes the link with code 1000 after sending the poses and events not yet sent |

The worker answers with `status` messages (`WorkerStatus`): `loading` (Rapier, colliders and the
mover at the start pose), `connecting` (hello sent), `running` (welcomed; with the session's `world`,
the motion `device` and its sample period, and the `versions` the hello reported), `ended` (the
session ended: final state, close code 4004), `fault` (with a `reason` and the close `code`), and
`stopped`.

## The link

`link.ts` implements the motion client's rules of SPEC.md:

- **Handshake (C1, C4, C5).** The hello is the first message: protocol, version 1.0, role `motion`,
  the session, the client and the versions (`electron` and `chromium` from the user agent,
  `rapier3d-compat` from `RAPIER.version()`, `three` from the scene window). The motion core starts
  in the welcome's epoch; a welcome for another session or world fails the link.
- **Samples and poses (S1, S3, P1, P2).** The samples of each `sample.batch` are applied in order.
  Each gives one pose, which goes into the next `pose.batch` and at once to the render host. A
  sample with `gap` > 0 gives a `seq_gap` event stamped with it, also for host-numbered samples
  (legacy-v0.3), whose gaps show only there. Poses go out about every 20 ms with the heartbeat, at
  most 1,000 per batch, and always before an event stamped with their sample. When the runtime
  sends `stopping`, `complete` or `aborted`, the poses not yet sent go out at once: the runtime
  closes the connection after the final state.
- **Events (V1, V2, V3).** The motion core's zone, fall, land, teleport and guard events are sent in
  the order the core dispatched them, with the world. Those of a sample go out right after its pose;
  those dispatched between samples (a teleport and its zone events) go out with the next heartbeat,
  or before the next sample if that comes first. Not sent: the core's own `seq_gap` (the
  sample's `gap` gives it), `seq_regression` (answered with `error` `bad_message`; the sample gets
  no pose, and the runtime's rule S1 rules it out), `params` (commands are plan item DPR-05b), and
  any event before the first sample, which has no sample to be stamped with.
- **Heartbeat (B1, B2).** From the welcome, a heartbeat every `heartbeat_ms` (20 ms) with `n`,
  `last_seq` and `epoch`, from a timer, and also between samples while a long batch keeps the worker
  busy, so a gap stays near 20 ms whatever the batch size. No runtime heartbeat for longer than
  `watchdog_ms` (100 ms): the link fails with close code 4008. Time the worker spent on one long
  message does not count, because the runtime's heartbeats wait behind it in the socket's queue.
- **Tolerance (E5, Q2).** Unknown message types are counted and ignored, a request of an unknown
  type gets `error` `unknown_type`, a frame that is not JSON gets `error` `bad_json`.

**Failure.** When the hello is refused, the socket closes or never opens, the runtime falls silent,
or a sample cannot be applied (close code 4000 for a malformed one), the worker sends the poses it
still holds if the socket is open, posts `freeze: true` to the render host, closes the socket, and
reports `fault`; the scene window shows its error screen. Nothing resumes on its own: a mid-trial resume is phase 2
(decision D20), and the runtime refuses a second motion client for the session.

## Not here yet

- **Commands from the runtime** (teleport, setGain, freeze, display with `apply_seq` and epoch) are
  not in the protocol's core subset; plan item DPR-05b adds them. The motion core already applies
  them (`core.ts` `teleport`, `setParams`).
- **A teleport to the start spawn before the first sample** (decision log, default 47) would make a
  start inside a zone a `teleport` entry rather than a `move` one, but its events would have no
  sample to be stamped with, and every event of the link protocol needs one. Until the protocol has
  a place for them, the agent starts at the spawn and a zone it starts in is entered, with cause
  `move`, at the first sample.
- **The session entry**: the v1 experiment scene (`src/scenes/v1/`) is reachable from tests only,
  until plan item TS-19a opens it from the command line on a rig.
- **No evidence session** runs on this path before ADR-0001 Validation 1-6 pass on the TypeScript
  mover (owner decision D28 i; plan items MOT-04, MOT-05b).

## Tests

- `test/frontend/motion/worker.test.ts`: the link on a mock socket and a mock clock (10^4 samples,
  each exactly one pose to the runtime and one over a `MessageChannel` to the render host; heartbeat
  gaps under 100 ms, also while one batch keeps the worker busy; freeze and the fault state on a
  lost or silent link; every message validated against the schemas), and the Vite bundle of
  `worker.ts` in a worker thread on a real WebSocket: the same poses and events as in Node.
- `test/frontend/motion/runtime.test.ts`: the worker bundle against the rig runtime
  (`threemaze/link`, `test/backend/runtime/link_runtime_child.py`) and the simulated v1 device at
  20 and 250 samples per second: one pose per sample in the runtime's link log, the same as in
  Node; no missing heartbeat. Skipped without the Python environment (`.venv`).
- `test/frontend/scenes/v1Scene.test.ts`: every module the v1 scene's main thread loads (its value
  imports, followed from `src/scenes/v1/ExperimentScene.vue`) imports no Rapier and contains no
  `.step()` call, `setLinvel`, `serialData` or `position_update`; the worker is started, not
  imported. The scene on a stand-in renderer and worker.
- `node test/scenes/smoke.mjs`: the v1 scene in Electron, from the production build served over
  HTTP (as rig mode serves it) and from the Vite dev server, against the rig runtime and the
  simulated device, until the runtime ends the session; and what reached the session folder over
  the render port and the link: a pose row per sample row, the frame log, a long task injected
  into the page, the one ready report and the frame-clock self-test.
