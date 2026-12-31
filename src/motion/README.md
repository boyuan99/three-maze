# Motion worker

The motion worker is the scene window's dedicated Web Worker that owns the sample socket and runs
the motion core and the experiment's task (ADR-0002, Motion worker; ADR-0003 Decision 1a; plan items
MOT-12, TS-14). Every device sample reaches it from the rig runtime over the link protocol
([protocol/v1/SPEC.md](../../protocol/v1/SPEC.md), role `motion`), is applied here in seq order, and
gives exactly one pose record, which goes back to the runtime and over a `MessagePort` to the render
host. The task runs on the same samples, as part of applying them: it blanks the screen, stops the
agent, moves it and sends it from one world of the experiment to another (plan item TS-09), and what
it does is recorded by the runtime. The stimulus window's main thread receives only the stamped poses
and render-state changes and returns only its reports: no device sample, zone event or task decision
crosses it, and it runs no physics.

```text
 rig runtime ◀──WebSocket (link protocol v1)──▶ motion worker ◀──render port (MessagePort)──▶ render host
                                                    ▲
                                init, stop, status  │  Worker.postMessage
                                                    ▼
                                           scene window (main thread)
```

| File | What it is |
|---|---|
| `worker.ts` | the worker entry, bundled by Vite: has the worlds built and starts the link |
| `experiment.ts` | what is built from the init message before the link opens: for every world a query world, its zones and a mover (`instantiate.ts`, `zones.ts`, `mover.ts`), and the core on them, with the task ([src/task/coreTask.ts](../task/coreTask.ts)) or without one; and the checks that must not wait for a session |
| `link.ts` | the client end of the link protocol: hello, samples and an operator's actions to the core, poses, the events of the motion core and of the task, heartbeats, render reports, failure; DOM-free and clock-free, so the tests run it on a mock socket and a mock clock |
| `standing.ts` | whether the agent can stand at a place: asked of every spawn before a session, and of the agent's own place when a world is to change around it |
| `agent.ts` | the agent's dimensions and the sub-step, without Rapier, for code that needs them on the main thread (the scene compiler) |
| `workerExperiment.ts` | a compiled experiment as the worker is given it: for the scene, and for whoever runs a session again from its folder |
| `provenance.ts` | what the worker says of itself in its hello, for the session record: the number of the motion core, its settings, and the hashes of the colliders and trials it was given |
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
| `{type: 'pose', pose, turned?}` | once for every sample applied, in seq order, as soon as it is applied | `pose`: `seq`, `epoch`, `t_dev_us` (the sample's stamp, ADR-0002 Stamps), `x`, `feetY`, `z`, `yaw` (the feet and heading after the sample; the camera stands at `feetY` + eye height, `core.ts` `eyePose`). `turned` is only in [a rehearsal](#a-rehearsal), and for the scene, not for the host |
| `{type: 'render_state', change}` | when a render-state change is made, in the order done, but `display: 'on'` last: what a task does at a sample right before that sample's pose; what an operator has done between two samples at once | `change`: the stamp (ADR-0003 1a) `seq` and `t_dev_us` of the sample after which it was made (both absent before the first sample) and `epoch` (of a blank between two samples that of the last pose, so that it is seen at once), and any of `display` (`'blank'` or `'on'`), `freeze` (boolean), `cues` (object id to visible), `world` (the world of every pose from `epoch` on), `kept` with it (true: the agent has kept its place) and `transition` (what hides the change of world: a cut, a blank or a fade with its colour and duration; null when it is over) |
| `{type: 'flush'}` | once, when the session is `stopping` | the render host reports the frames that it still holds, for which the runtime waits a moment (SPEC.md, R4) |

- Every sample gives exactly one `pose` message, so the render host's pose history holds every
  record (plan item MOT-13). Poses are not batched: at 1,000 samples per second that is 1,000
  messages a second to the main thread, each a structured clone of seven numbers.
- A new epoch (a teleport or reset) starts with the first pose that carries it; the history never
  interpolates across it (`poseHistory.ts`), unless the agent has kept its place while the world changed. A
  teleport moves the agent between samples, so the render host shows the new place from the next sample's
  pose on.
- A change of world is such a new epoch. The pose of the sample at which the task switches is the last
  one of the old world, whatever the transition; the first pose of the change's `epoch` is the first in
  `world`, and comes after the change. So the epoch of a pose says which world it is in, and no frame
  shows one world with a pose of the other, whenever it is drawn. With `kept` both worlds have the same
  coordinates, and the way between these two poses belongs to the new one.
- A render-state change applies from the first frame that shows a pose of its `seq` and `epoch`, or a later
  one (plan item REN-10). What the task does at a sample is there before the pose of that sample, so a
  frame that shows the sample shows that too. The exception: what the task shows, blanks or freezes after
  it has moved the agent at the same sample has the new epoch, and is seen from the next sample's pose on.
  Blanked and then teleported, the old place is black with the sample itself; teleported and then blanked,
  it stays lit for one sample more, 50 ms at 20 samples per second. The new place is black in both cases,
  and the event of the task has the sample's `seq`; `frames.tsv` says what was seen. `freeze` only marks the
  frames: the motion core stops the agent. The worker sets `freeze: true` itself when the link fails or the
  session ends, with the stamp and the epoch of the last pose, after which none comes.
- The light never goes on where the agent is no longer. `display: 'on'` comes last of all that happens at a
  sample, with the epoch the agent is in by then. So if a black interval ends at the sample at which the
  task sends the agent on, as with the scene designer's rules that settle the world of every trial, the
  screen stays black until the first pose at the new place, in whatever order the task has the two. And as
  the screen is black before the first pose, it stays so if the task moves the agent at the first sample:
  the worker blanks the display for that one sample.
- These are the shapes of the render host's own messages (`src/render/RenderHost.ts`,
  `HostMessage`), so the host's end can pass them straight to `host.handleMessage()`.

From the render host to the motion worker (`FromRenderHost`):

| Message | Content |
|---|---|
| `{type: 'render_report', report}` | one report of the render host: `report` is the `data` of a `render.report` message (`ready`, `frames`, `long_tasks` or `clock`; SPEC.md section 11), with its times on the host's clock, named by `time_origin_us` |
| `{type: 'stop', reason}` | the scene's last word, behind the last report, when it closes or cannot go on: the worker sends on what came before it, then closes the link with that reason. It comes on this port because nothing keeps the order between the port and the worker itself |

The worker forwards each report unchanged as a `render.report` message. Reports posted before the
welcome (a `ready` report, say) wait for it, up to 256; reports posted after the link ended are
dropped and counted.

## The worker itself

The scene window starts the worker with
`new Worker(new URL('../../motion/worker.ts', import.meta.url), { type: 'module' })` and posts:

| Message | Content |
|---|---|
| `init` (`WorkerInit`), for one world without a task | `manifest` (the world's collider manifest, MOT-08), `motion` (`{eyeHeight}`, from the rig file), `start` (the start spawn: `x`, `feetY`, `z`, `yaw`), `url` (the link server, from the main thread: a worker has no preload), `session`, `world` (optional; the welcome must name it), `versions` (what the worker cannot know, such as `three`), `port` (the worker's end of the render port, transferred) |
| `init` (`WorkerExperimentInit`), for an experiment | the same, with `experiment` in the place of `manifest`, `start` and `world`: `id` (the name of its file without `.experiment.json`; the session must be of this experiment), `task` (the compiled task, or null), `worlds` (by id, the `manifest` and the `spawns` of every world a session can come to), `initialWorld`, in which the session begins, at the spawn `start`, and which the welcome must name, and `compiled`, what the compiler says of it for the session record. `workerExperiment()` makes it of a compiled file |
| `stop` | closes the link with code 1000 and the `reason` that it has, by default `the scene closed`, after sending the poses and events not yet sent. The reason stands in the session's `link.jsonl` (`close_reason`). Once the render host is there, the scene posts it on the render port instead, behind the last reports: between the two ways there is no order, and a report that comes after it is lost |

The worker answers with `status` messages (`WorkerStatus`): `loading` (Rapier, the colliders of every
world and the mover at the start pose), `connecting` (hello sent), `running` (welcomed; with the
`world` the session starts in, the motion `device` and its sample period, and the `versions` the hello
reported), `ended` (the session ended: final state, close code 4004), `fault` (with a `reason` and
the close `code`), and `stopped`.

What would stop a session later is a `fault` before the socket opens, with the reason in words: a
world that cannot be built; a place that the agent could not leave, because it overlaps a solid there and
the overlap guard would undo its moves, or because it has no floor there and the world's `"fall"` is
`"none"`; a task that names a world, spawn or state that is not there. The places are the start and every
spawn that the task can put the agent on. A spawn that a teleport names counts in every world that has one
of that name, and so does that of a switch whose world is read from a parameter, a factor or a variable;
and one to which a switch goes only if the agent has no room where it is.
The reason names the world, the spawn and the object.

## The link

`link.ts` implements the motion client's rules of SPEC.md:

- **Handshake (C1, C4, C5).** The hello is the first message: protocol, version 1.0, role `motion`,
  the session, the client and the versions (`electron` and `chromium` from the user agent,
  `rapier3d-compat` from `RAPIER.version()`, `three` from the scene window), and what moves the agent
  (`provenance.ts`). The motion core starts
  in the welcome's epoch; a welcome for another session, or for another world than the one the agent
  starts in, fails the link. So does a `session.state` that names another experiment than the scene has
  opened: the record of the session would name one that did not run. The first one comes right behind the
  welcome, and so before the render host is ready and the session can begin. Nothing is compared for a v0
  maze, nor if the runtime names no experiment.
- **Samples and poses (S1, S3, P1, P2).** The samples of each `sample.batch` are applied in order.
  Each gives one pose, which goes into the next `pose.batch` and at once to the render host. A
  sample with `gap` > 0 gives a `seq_gap` event stamped with it, also for host-numbered samples
  (legacy-v0.3), whose gaps show only there. Poses go out about every 20 ms with the heartbeat, at
  most 1,000 per batch, and always before an event stamped with their sample. When the runtime
  sends `stopping`, `complete` or `aborted`, the poses not yet sent go out at once: the runtime
  closes the connection after the final state.
- **Worlds (P3, V1).** A `pose.batch` holds the poses of one world, and an event names the world it
  happened in: that of its epoch or, for a zone that a teleport or a switch made the agent leave, the
  one before.
- **Events (V1, V2, V3).** The motion core's zone, fall, land, teleport and guard events and the task's
  log ([src/task/engine.ts](../task/engine.ts), `TaskRecord`; `linkTaskEvent()` here) are sent in the
  one order in which the two dispatched them. Those of a sample go out right after its pose, those
  of an operator's action before the answer to it. Not sent: the core's own `seq_gap` (the
  sample's `gap` gives it), `seq_regression` (answered with `error` `bad_message`; the sample gets
  no pose, and the runtime's rule S1 rules it out), `params` (the task's log tells of a freeze), and
  any event before the first sample, which has no sample to be stamped with. A teleport of the task
  has no event of its own: `teleport_applied` names its spawn. After a switch that has kept the agent's
  place it names none, as the `world_switch` before it.
- **An operator (O2, V5).** A `command` brings an action of theirs, which the core does (below). The
  events that it caused have `source` `operator`. Behind them goes the one answer to it: `ack` with
  `applied_seq`, or `error` `refused` with the reason.
- **Rewards.** A `reward` event asks the runtime for one. The worker neither gives it nor learns what
  became of it (SPEC.md section 13).
- **The end of the task (V4).** `task_end` is its last event. The runtime then ends the session; until
  it does, samples are applied and the agent moves, without the task. The worker never ends a task by
  itself, also not when the runtime stops the session, so that the task has seen every sample that has
  a pose.
- **Heartbeat (B1, B2).** From the welcome, a heartbeat every `heartbeat_ms` (20 ms) with `n`,
  `last_seq` and `epoch`, from a timer, and also between samples while a long batch keeps the worker
  busy, so a gap stays near 20 ms whatever the batch size. No runtime heartbeat for longer than
  2 s (`RUNNING_WAIT_MS`): the link fails with close code 4008. A shorter silence, as of a runtime
  that gets no processor for a moment, only makes the picture stand still: the samples come afterwards.
  Time that the worker spends on
  messages, or in which its thread stands still (a garbage collection, another program on its core),
  does not count, because the runtime's heartbeats wait in the socket's queue meanwhile. Once the
  worker goes on, a runtime that has fallen silent is found within about 2 s. Until the session runs
  the limit is 5 s (`ARMING_WAIT_MS`): arming it can hold up the runtime for a few hundred ms on a small or
  busy computer, which loads the scene at the same time, and a worker that gave up then could not come back.
  After the session's final state the runtime sends no more heartbeats, and the worker waits for it to close
  the link.
- **Tolerance (E5, Q2).** Unknown message types are counted and ignored, a request of an unknown
  type gets `error` `unknown_type`, a frame that is not JSON gets `error` `bad_json`.

**Failure.** When the hello is refused, the socket closes or never opens, the runtime falls silent,
the session is of another world or experiment than the scene, a sample cannot be applied (close code 4000
for a malformed one), or a mistake in the experiment stops the task (after its `task_fault` and
`task_end`), the worker sends the poses it still holds if the socket is open, posts `freeze: true` to the
render host, closes the socket, and reports `fault`; the scene window shows its error screen. Nothing
resumes on its own: a mid-trial resume is phase 2 (decision D20), and the runtime refuses a second motion
client for the session.

**When the scene goes first** (`src/scenes/v1/`), its `stop` brings the reason, which the runtime gets with
close code 1000: a frame could not be drawn; the graphics context was lost (nothing is seen then, although no
frame fails); the render host could not start; nothing caught an error in the worker; or the window was
closed. Of a window whose process has crashed the runtime gets no more than the end of the connection (1001
or 1006), and up to a second of frames is lost. Each time the session has lost its picture and its task with
its scene, and no other scene can take over: the runtime ends it as aborted (SPEC.md, R5).

## An operator's actions

Somebody who watches a session can step in. Their monitor sends the runtime a `command` (SPEC.md section
13). The runtime sees to a note, a mark, a reward and the end of the session itself, and hands every other
action on to the motion worker, where the core with a task does it as it does the task's own.
`prepareCore()` (`experiment.ts`) makes such a core for every experiment with a task.

```ts
const answer = await core.perform({ teleport: 'start' }, { source: 'operator' })
// { seq: 2031 }: it took effect after sample 2031
// { refused: 'The world "a" has no spawn "roof".' }: nothing has happened, and the task goes on
```

- **What.** Whatever can stand in a `do` list of format 1.1, in the same form: `reward`, `teleport`,
  `freeze`, `display`, `set`, `switchWorld`, `timer`, `trial` and `endSession`, with values that are read
  from a variable, a parameter or a factor where the file can have them. The functions that carry out the
  actions of the task carry these out (`src/task/engine.ts`).
- **A setting** of the experiment (`setting` of a variable) can be set within its limits only. What an
  operator has set it to outlives a trial that is lost and started again; other variables do not. One that
  applies from the next trial on keeps its value until that starts, and the event of the action has `waits`:
  the `trial_start` then has the new value. Until it comes the operator can change it again or take it back.
- **A side of a zone** that follows a setting (`edges` in the file) moves when the variable changes, in every
  world: `Zones.follow()` gives the collider of the zone another place and size and refreshes the queries.
  No world is stepped, and the agent does not notice: its poses are those of a run in which nothing moved
  (`test/motion/fast/zones.test.ts`). Whether it is in the zone now is asked at the next sample or teleport,
  so a line that has come over it is entered there like any other.
- **A button** of the experiment is pressed with `{ press: 'probes' }`. Its actions were written with the
  task, so they are done as the task's own, like those of the entry of a state: what cannot be done then is
  passed over and logged, a `freeze` is the task's, the task is not told of the zones that a teleport makes
  the agent leave, and a value that will not do stops the task. Only `source` says who has brought it
  about, and `button`, on the events of its actions, with which button.
- **When.** Between two samples: after the last one applied or, with `applySeq`, as soon as the sample of
  that number has been. Never at one that is past, which means now. If the sample is lost, after the first
  that comes in its place; several for one sample in the order in which they were asked for. The answer
  comes when it is done, and says after which sample that was.
- **What comes of it** is what comes of an event of the task. `always` transitions whose guards hold by
  then are taken; the zones that the agent leaves and enters by it are recorded, and the task is told of
  those that it leaves, in case it waits in one; `world:switched` comes at the end of a switch. The task
  stays in its state: an operator who ends a trial does not take it to where its own end of the trial would
  have led, and one who starts the next has its values read, but not what the task does with them at a start,
  such as going to a start place. And what the task does in answer is its own doing, a fault included: an
  operator can bring it where it never comes by itself, such as into a world without a parameter that its
  state reads.
- **Refused,** with a sentence and before anything has happened: a world, a spawn, a variable, a timer or a
  button that the experiment does not have; a spawn from which the agent could not move away; a value that a
  variable cannot have, or beyond the limits of a setting, and any but 0 for one that counts over the last
  trials; a size or a duration that is none; the end of a trial when none is open, the start of one when the
  open one is the last, and the end of a timer that does not run; an action that is not written as in the
  file; `setGain`, `setCue` and `emit`, whose names the format keeps for later (ADR-0005 F10). The outcome of
  a trial may be any name: who ends one by hand will want a word of their own for it.
- **Before the first sample** everything is refused that does not name its sample. An event before it
  could not be recorded, and who presses a button means now, not the moment at which the session begins,
  perhaps much later. With `applySeq`, 0 for the first sample, it waits. **After the end of the task**
  everything is refused, with whatever still waits: `task_end` is the last event of a task (V4), and the
  runtime ends the session with it.
- **`freeze` and `display`** of an operator are kept apart from those of the task: the agent is held, and
  the screen black, as long as one of the two asks for it. The task would otherwise let the agent run, or
  light the screen, at its next step, while the operator sees to something; and an operator's `on`, which
  is to end their own blank, would show the animal what the task hides from it between two trials.
- **The record** is that of the task's own actions, trials included, with `source` `operator` (V5). So a
  session can be run again from what was recorded: its samples, and the operator's actions, each with the
  sample after which it was done as `applySeq`. Both are in the rows that the runtime writes of the commands
  ([docs/data-format-v1.md](../../docs/data-format-v1.md#5-eventsjsonl)), and can be read from the events as
  well; `npm run replay` (`tools/replay`) does it, and compares.

**A command on the link** (`onCommand()` in `link.ts`). `perform()` gets the action as it came, and looks at
all of it. What the action changes in the picture is posted to the render host at once, and so before the
first pose that it concerns. The runtime gets the poses that it does not have yet, the events that the action
caused, and then the answer:

```json
{"type": "command", "t": 512399000, "id": "op-7", "data": {"action": {"teleport": "start"}}}
{"type": "ack", "t": 9310500, "re": "op-7", "data": {"applied_seq": 2031}}
{"type": "error", "t": 9310500, "re": "op-7", "data": {"code": "refused", "message": "The world \"a\" has no spawn \"roof\"."}}
```

- There is one answer to every command, or the link has ended: an action whose sample has not come by then
  is not answered, and neither is one in the middle of which the core has failed. The runtime waits for a
  second; an answer that comes later is only recorded (O5).
- A session without a task, whose core has no `perform`, refuses all of them.
- If a mistake in the experiment stops the task, at an action or at a sample, the link fails after the
  events that say so and the answers to all commands: that end refuses those that still wait for a sample.

## A rehearsal

In a rehearsal the walker or a person rolls the ball ([SPEC.md](../../protocol/v1/SPEC.md#rehearsal), section 13), and the
motion worker does what it does in a session. Two things come to it, both in [`src/rehearsal/`](../rehearsal), and neither
touches a pose:

- `witness.ts` wraps the core and tells the walker after every sample how the animal and the task stand. The walker is
  that of the scene designer ([walker.ts](../designer/walk/walker.ts)). It runs in a worker of its own (`walkerWorker.ts`),
  because the map of a large world takes it some tenths of a second, and the poses must not wait for that. The scene
  starts it only for a rehearsal, so no session loads any of its code.
- `atTheBall.ts` has ready what the walker, or a person at the window of the stimulus, wants last, and the link sends it
  with the next heartbeat. The runtime has the ball, and says with `session.state` who rolls it: only then does the walker
  walk. What keeps it from getting on becomes an event of kind `walker`. Once `session.state` has said that this is a
  rehearsal, it adds to the message of every pose what the ball and the animal have turned by then, and whether the animal is
  held. `mouseLook.ts`, on the page, draws the turn of a person's mouse ahead of the ball with it: without such a word it
  draws the poses.

`test/frontend/rehearsal/` holds the poses with and without the witness against each other, bit for bit, and lets the walker
run every design that ships.

## Not here yet

- **The commands of a code task** (ADR-0002; phase 2, decision D20), each of which brings in an epoch of its
  own; and `setGain`, which only the motion core has (`core.ts` `setParams`): the format keeps the name for
  later (ADR-0005 F10).
- **Going on after a restart.** The task engine can go on from a snapshot at a trial boundary
  (`src/task/engine.ts`, `resume`); nothing keeps one or hands it to a new worker (phase 2, decision
  D20).
- **A teleport to the start spawn before the first sample** (decision log, default 47) would make a
  start inside a zone a `teleport` entry rather than a `move` one, but its events would have no
  sample to be stamped with, and every event of the link protocol needs one. Until the protocol has
  a place for them, the agent starts at the spawn and a zone it starts in is entered, with cause
  `move`, at the first sample.
- **No evidence session** runs on this path before ADR-0001 Validation 1-6 pass on the TypeScript
  mover (owner decision D28 i; plan items MOT-04, MOT-05b).

## Tests

- `test/frontend/motion/worker.test.ts`: the link on a mock socket and a mock clock (10^4 samples,
  each exactly one pose to the runtime and one over a `MessageChannel` to the render host; heartbeat
  gaps under 100 ms, also while one batch keeps the worker busy; freeze and the fault state on a
  lost or silent link, which may be silent for longer while the session is armed; a session of another
  experiment; every message validated against the schemas), and the Vite bundle of
  `worker.ts` in a worker thread on a real WebSocket: the same poses and events as in Node.
- `test/frontend/motion/linkTask.test.ts`: the records of a task as events of the protocol; and the
  link with the real task engine, in worlds of shipped experiments with their walls. Thousands of
  random samples, given one by one, in batches of 1,000 and in random ones, give the runtime and the
  render host the same, byte for byte, and what the core with its task gives alone
  (`experimentHarness.ts`). A switch at the first sample, at the end of a batch, twice at one sample,
  during a blank, with a freeze or a teleport; lost and refused samples; the end of a task for every
  reason; a fault. An operator's commands, for samples to come and between two: what comes of each, before
  its one answer; those that are refused, and those that a link leaves unanswered as it ends; and the same
  session again from its samples and its events.
- `test/frontend/motion/experiment.test.ts`: every shipped experiment starts; what is refused before
  the link opens; the bundle of `worker.ts` through two worlds in a worker thread; the time and the
  allocations of a sample.
- `test/frontend/motion/provenance.test.ts`: what the worker says of itself; and one session through all that
  the mover, the core and the task do, held against its hash: whoever changes what samples give has to raise
  the number of the motion core.
- `test/frontend/motion/runtime.test.ts`: the worker bundle against the rig runtime
  (`threemaze/link`, `test/backend/runtime/link_runtime_child.py`) and the simulated v1 device at
  20 and 250 samples per second: one pose per sample in the session's `pose.tsv`, the same as in
  Node; no missing heartbeat. And two sessions of an experiment with two worlds on the runtime as its
  launcher starts it (`threemaze/runtime/process.py`): the end of the task ends the first, whose folder
  holds what the core with its task gives alone in Node; a fault of the task aborts the second. In a
  third an operator sends every kind of command, in a fourth two of them send hundreds, and either session
  is run again from its folder, also by the second interpreter of tasks (`test/frontend/task/reference.ts`).
  A fifth never begins, because the scene has opened another experiment.
  Skipped without the Python environment (`.venv`).
- `test/frontend/scenes/v1Scene.test.ts`: every module the v1 scene's main thread loads (its value
  imports, followed from `src/scenes/v1/ExperimentScene.vue`) imports no Rapier and contains no
  `.step()` call, `setLinvel`, `serialData` or `position_update`; the worker is started, not
  imported. The scene on a stand-in renderer and worker: what it says to the worker when it fails or is
  closed, among others, and in what order. `workerStop.test.ts` beside it has the worker's side of that,
  `v1SceneWindow.test.ts` the window's.
- `node test/scenes/smoke.mjs`: the v1 scene in Electron, from the production build served over
  HTTP (as rig mode serves it) and from the Vite dev server, against the rig runtime and the
  simulated device, until the runtime ends the session; and what reached the session folder over
  the render port and the link: a pose row per sample row, the frame log, a long task injected
  into the page, the one ready report with the hash of the experiment file, and the frame-clock self-test.
  In one of the sessions an operator holds the agent, puts it elsewhere and blanks the screen, which its
  pictures have to show. In another one drawing fails right after a change of worlds: the last frames, the
  reason and the screen have to be there.
