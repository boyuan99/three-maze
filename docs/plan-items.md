# What the ids in the comments mean

Comments, documents and tests name the work and the decisions behind v1 by short ids such as `MOT-12` or `D17`. They come from the project's plan and decision log, which are kept in another repository (three-maze-notes). This page gives the meaning of every such id that occurs here, so that nobody needs the other repository to read this one. It is for looking things up; the page to read first is [architecture.md](architecture.md).

In new comments, write the reason itself instead of an id. `test/frontend/planItems.test.ts` fails when a file uses an id without a row here, or when a message that a person can see carries one.

## Words of the plan

| Word | Meaning |
|---|---|
| step 0 | the first repairs of v0.3, in October 2026: the valve closes however a session ends, a session that cannot start says so, the frame clock is checked. The "step-0 backend" is `backend/src/main.py` |
| phase 0 | the decision records, the test suites and the exact versions of the dependencies |
| phase 1 | v1 as far as the first experiments need it, up to v1.0-rc |
| phase 2 | what comes after v1.0-rc: tasks written in Python, ramps, devices with a format of their own |
| phase 3 | the long measurements on the rig |
| v1.0-rc | the first build that may collect data for the paper; the file formats and the versions that change behaviour are frozen with it |
| the gate, the week-6 gate | a measurement on the rig computer that decides whether drawing moves into a worker of its own before v1.0-rc ([ADR-0003](adr/0003-render-worker-priority.md), Decision 2) |
| B1, B2 | the two experiments planned for the paper: a straight track with probe trials, and changes of the gain with pauses of the visual flow |
| the owner | the person who runs the project and takes its decisions |

## Plan items

"Where" is the place in this repository. *Open*: not done when this table was last changed (2026-12-25). *Phase 2*: planned for after v1.0-rc.

| Id | What it is | Where |
|---|---|---|
| DPR-01 | What a device must send and take: device protocol v1 | [protocol/device-v1.md](protocol/device-v1.md) |
| DPR-02 | A simulated ball and valve that speak device protocol v1, so that a session needs no hardware | `threemaze/devices/sim/` |
| DPR-03 | The thread that reads a device's serial port line by line | `threemaze/devices/serial_lines.py` |
| DPR-04 | Reading today's Teensy stream, which has no checksum and no confirmed sample numbers (profile `legacy-v0.3`) | `threemaze/devices/profiles/legacy_v03.py` |
| DPR-05a | The core of the link protocol between the rig runtime, the motion worker and the control window | `protocol/v1/` |
| DPR-05b | The rest of the link protocol: commands to the motion worker, reward requests and their outcomes, comparison of the clocks | the commands and what came of a reward: `protocol/v1/SPEC.md`, section 13; the rest is open |
| DPR-06a | The rig file, and the session with its states | `threemaze/config/`, `threemaze/runtime/session.py` |
| DPR-06b | The runtime's end of the link: every sample to the motion worker in order, its poses and events back | `threemaze/link/` |
| DPR-06c | The runtime as a process: how it reports its port, shuts down, and ends a session when Electron is gone | `threemaze/runtime/process.py` |
| DPR-07 | The recorder: the tables and logs of a session, written as the data arrive | `threemaze/record/` |
| DPR-08a | The session record `session.json`: status, clocks, versions, devices, rig file | `threemaze/record/session.py` |
| DPR-08b | The rest of the session record: hashes of the scene and the task, the seed, the subject, counters | `threemaze/record/session.py` |
| DPR-09 | Rewards: requests from the task, the limits of the rig file, one outcome for each pulse | `threemaze/runtime/water.py` |
| DPR-10 | The driver of the NI-DAQ card that opens the valve | `threemaze/devices/nidaq_ao.py` |
| DPR-11 | The watchdog: what the runtime does when the motion worker or a device falls silent | the valve: `threemaze/runtime/guard.py`; the trials: `threemaze/link/server.py`; the end of the session: `threemaze/runtime/process.py` |
| DPR-13 | Going on with a session after its motion worker was restarted | phase 2 |
| DPR-14 | Mapping the clocks of the device, the worker and the page onto the session clock | open |
| DPR-15a | Two repairs of the start of the backend: notice a port that is in use on Windows, write the log in UTF-8 | the log: `electron/main.js`; the port is open in v0.3; in v1 both: `threemaze/runtime/process.py` |
| DPR-15b | Electron starts the runtime as the rig file says, and takes the handshake as the sign that it is ready | `electron/runtime.cjs`; `backend` of the rig file is open |
| DPR-16a | Who may connect to the runtime: a token, known origins, what each role may do | the operator and web pages: `threemaze/link/server.py`; a token of the motion worker is open |
| DPR-17 | The frame log on disk: `frames.tsv` and `longtasks.jsonl`; its counts in `session.json` are open | `threemaze/record/recorder.py` |
| DPR-18a | The end-to-end test that data and stimulus survive a page that stands still (ADR-0003, Validation 1) | open |
| DPR-19 | Removing the backend, the experiments and the scenes of v0.3 once v1 runs on the rig | open |
| DPR-20 | The numbers of a running session for the control window, ten times a second | `threemaze/link/telemetry.py` |
| DPR-25 | Licks: a column in `samples.tsv`, the table `licks.tsv` and the role `lick` in the rig file | `threemaze/record/recorder.py`, [data-format-v1.md](data-format-v1.md#lickstsv) |
| DPR-26 | The proof that a session can be run again from its files; then the data format is frozen | `tools/replay/`; the freeze is open |
| DPR-27 | The lock that lets only one timing measurement run on the computer at a time | `test/e2e/lib/benchLock.mjs` |
| DPR-28 | Devices with a text format of their own, and drivers written by the builder of a rig | phase 2 |
| MOT-01 | The suite for the avatar's motion, with the reference mover it compares against | `test/motion/` |
| MOT-02 | The motion core: turns device samples into poses | `src/motion/core.ts` |
| MOT-03 | The mover: walls, steps, falls and the overlap guard of ADR-0001 | `src/motion/mover.ts` |
| MOT-04 | Zones, and gates that are switched during a session | `src/motion/zones.ts` |
| MOT-05a | The cases of ADR-0001, Validation 1 to 5, run on the reference mover | `test/motion/validation/` |
| MOT-05b | The same cases, run on the mover that ships | `test/motion/full/` |
| MOT-06 | The proof that poses do not depend on when or in what batches the samples arrive (ADR-0001, Validation 7) | open |
| MOT-07 | The only code that turns a collider manifest into Rapier's colliders | `src/motion/instantiate.ts` |
| MOT-08 | The scene compiler's part for colliders: splits long walls, joins floors, writes the manifest and its hash | `src/compiler/physics/` |
| MOT-09 | The same for floors of any shape, convex hulls and cones | phase 2 |
| MOT-10 | The scene check: rejects or warns about scenes that break the limits of ADR-0001 (thin zones, ledges, a start inside an object) | in the scene designer: `src/designer/analysis/lints.ts`; before a session only the places where the task puts the animal: `src/motion/experiment.ts` |
| MOT-11 | Walkable ramps and their side rails | phase 2 |
| MOT-12 | The motion worker, which owns the connection to the runtime, and the v1 scene around it | `src/motion/worker.ts`, `src/scenes/v1/` |
| MOT-13 | Which pose a frame shows: the newest, or one interpolated with a fixed delay | `src/motion/poseHistory.ts` |
| MOT-14 | What a session records about its motion: settings, versions, the manifest's hash, counts | `src/motion/provenance.ts`; the counts: `threemaze/record/statistics.py` |
| MOT-16 | The upgrade of Rapier to a newer version, checked by the motion suite | open |
| OA-04 | Settings on GitHub that only the owner can change, such as which checks a merge requires | on GitHub |
| OA-17 | Results of the checks on GitHub that the owner passes on | on GitHub |
| REL-02 | The tools for a visit to the rig: update, audit of old data files, capture of a device's stream | `scripts/rig-update.ps1`, `tools/retro_gain_check.py`, `tools/capture_raw.py` |
| REN-1 | A report of the computer's displays and graphics cards, `npm run rig:info` | `scripts/rig-info.cjs` |
| REN-3 | The settings of the renderer that draws the stimulus; which ones the gate uses is open | `src/render/renderer.ts` |
| REN-4 | The check of the frame clock against the display's refresh rate | `src/render/clockCheck.ts` |
| REN-5 | A stimulus window with nothing over the stimulus: no text, no cursor, no Vue work per frame | `src/scenes/v1/ExperimentScene.vue` |
| REN-6 | The panel of the control window that shows the numbers of DPR-20 | open |
| REN-7 | Thumbnails that are kept, and none drawn while a scene is open | `src/thumbnails.ts` |
| REN-8 | Every texture and shader ready before the first frame, an error for an asset that does not load | `src/render/warmup.ts`, `src/render/loaders.ts` |
| REN-9 | The render host: draws the scene without touching the page, so that it could move into a worker | `src/render/RenderHost.ts` |
| REN-10 | Which pose and which blanking, freeze or cue a frame shows | `src/render/presentation.ts` |
| REN-11 | One log record per frame, sent to the runtime | `src/render/frameLog.ts` |
| REN-12 | A record of every task that holds up the page for long | `src/render/longTasks.ts` |
| REN-13 | How missed frames are counted, and the statistics of the gate | `tools/timing/gateCounting.ts`, [timing/gate-analysis.md](timing/gate-analysis.md) |
| REN-14 | Gate mode: a session that also records a Chromium trace | `electron/gateMode.cjs` |
| REN-15 | Finding the cause of each late frame in the trace | open |
| REN-16 | The measurement of what a page that stands still costs, with and without a render worker | `test/perf/stall/` |
| REN-19 | The test that the render host draws the same in the page and in a worker (ADR-0003, Validation 3) | open |
| REN-20 | The rehearsal of the gate on the development computer | open |
| REN-21 | The instructions and the checklist for the gate | open |
| REN-22 | The gate itself, with its result in ADR-0003 | open |
| REN-22b | A second, shorter measurement with a compiled scene and a task | open |
| REN-24 | Reports of a lost graphics context or a crashed process during a session | either ends the session, with the reason: `src/scenes/v1/`, `threemaze/runtime/process.py` |
| REN-25 | The last check of the drawing on the rig before v1.0-rc | open |
| REN-26 | Rig mode, `npm run rig`: the built pages, served by Electron itself | `electron/rigRenderer.cjs` |
| TS-02 | One list of the names a task may use | `schema/vocabulary.json`, `tools/vocabulary/` |
| TS-03 | The schema of the experiment file ([ADR-0005](adr/0005-experiment-file-format.md)) and its error messages | `schema/experiment-v1.schema.json`, `src/experiment/` |
| TS-04 | The scene compiler: from an experiment file to what the worker and the render host read | `src/compiler/compileExperiment.ts` |
| TS-07 | Building the three.js scene from a compiled experiment file | `src/render/sceneContent.ts` |
| TS-09 | Room for more than one world: poses, events and frames name theirs, and a task goes from one to another | `protocol/v1/`, `src/task/worlds.ts`, `src/render/worldChanges.ts` |
| TS-10 | The conversion of v0.3's maze files into experiment files | `src/compat/v0/migrate.ts` |
| TS-12 | The table of trials, drawn from a seed | `src/compiler/trials.ts` |
| TS-13 | The task as a state machine read from the experiment file | `src/task/engine.ts` |
| TS-14 | The same state machine inside the motion worker, applied at every sample | `src/task/coreTask.ts` |
| TS-15 | The dry run: an experiment run from the command line, without a window or a rig, and held to what its author expects of it | `tools/dry-run/` |
| TS-16 | The experiments of v0.3 as experiments of v1: hallway01, 02 and 04 and the L corridor, held against their Python classes | `tools/gallery/designs/`, the family *From v0.3*; [v0-migration.md](v0-migration.md#the-experiments) |
| TS-19a | The way to start a v1 session: names an experiment and a rig file, starts the runtime, opens the v1 scene | `electron/v1Session.cjs` |
| TS-28 | v0.3's way of building a maze, without the page: the reference for v1, and its first scenes | `src/compat/v0/` |
| TS-29 | The form for the subject's data, and water by hand | the form: `src/control/rest/animal.ts`; water by hand: `protocol/v1/SPEC.md`, section 13 |
| TS-30 | A fixed schedule of teleports and blank screens for the gate, in place of a task | open |

## Decisions

`D` numbers are the plan's questions to the owner. The letter after one names the option taken, as in "D7 a". In the code of devices (`threemaze/devices`, `threemaze/core`, `test/e2e/sim`) and its tests, `D1` to `D11` are rules of device protocol v1 instead ([below](#ids-that-other-documents-define)).

| Id | Question | Answer |
|---|---|---|
| D3 | Which packages may check JSON files and messages? | Ajv and jsonschema, in exact versions ([ADR-0004](adr/0004-dependency-versions.md)) |
| D4 | How does Node run the TypeScript files outside the app? | it strips the types itself, with a flag before Node 22.18 |
| D5 | One experiment file, or one for the scene and one for the task? | one file ([ADR-0005](adr/0005-experiment-file-format.md)) |
| D6 | Which device feeds the gate? | the simulated one, on the rig computer |
| D7 | Is the stimulus drawn as v0.3 drew it? | no: shadows off unless a scene asks for them, colour images read as sRGB, every setting written out |
| D8 | What if the frame clock fails its check? | no session starts, unless whoever starts the runtime has allowed that (`--allow-failed-clock`), which an alarm in `session.json` records |
| D9 | When is the thumbnail of a scene in code drawn again? | with every new version of the app |
| D10 | Is the running speed limited, as in v0.3? | no; a session records its highest speed (`threemaze/record/statistics.py`) |
| D11 | Five points that ADR-0001 left open, (i) to (v); (v): do objects move? | as its amendment of 2026-10-09 says; no object moves in v1.0 |
| D12 | Which shapes may a scene have in v1.0-rc? | boxes; no walkable ramps, convex hulls, cones or triangle meshes (DEC-052 added balls and cylinders) |
| D13 | Does experiment B2, which changes the gain, run on v1.0-rc? | open |
| D14 | What does the screen show before the first picture and while it is blanked? | black |
| D16 | Where does a rig keep its data, and what is recorded about the subject? | open |
| D17 | Which device stream and which display mode, `latest` or `smooth`, are used for paper data? | open |
| D18 | Which statistics decide the gate? | proposed in [timing/gate-analysis.md](timing/gate-analysis.md); open |
| D20 | Are tasks in Python, and going on after a restart of the worker, part of phase 1? | no, phase 2 |
| D21 | What if a render worker is needed but cannot be ready for v1.0-rc? | to be decided if it happens |
| D25 | Are rewards given in milliseconds or in microlitres? | open |
| D28 | (i) May motion code be merged before it is validated? (ii) When is the valve's delay measured on the rig? (iii) When are tasks in Python tested? | (i) yes, but no session counts as evidence before MOT-04 and MOT-05b pass; (ii) in phase 3; (iii) in phase 2, with D20 |
| D29 | Can a task react to licks? | open; until then licks are to be recorded only |

`DEC` numbers are entries of the decision log. A default is a choice made without asking the owner, who may overturn it; some documents call default 31 "item 31".

| Id | Decision |
|---|---|
| DEC-008 | Users can connect devices with formats of their own; planned as DPR-28 |
| DEC-026 | The firmware of a device belongs to whoever builds the rig; tests with real devices wait until the system is built |
| DEC-034 | The answer to D28 (i) |
| DEC-035 | The answer to D10 |
| DEC-036 | The answer to D20 |
| DEC-039 | Phase 1 reads two device streams: device protocol v1 and today's v0.3 stream |
| DEC-042 | The answer to D7 |
| DEC-044 | The answer to D12 |
| DEC-052 | v1.0-rc also has balls up to a radius of 60 and cylinders up to 40 units across and high |
| DEC-068 | A session ends by itself when the picture of the stimulus is lost |
| default 25 | The answer to D3 |
| default 31 | The answer to D11 |
| default 33 | The answer to D28 (ii) |
| default 36 | The versions of the packages of D3 |
| default 47 | A session is to begin with a teleport to the start, so that a zone the subject starts in is not entered by a move; not done |
| default 54 | A session takes one motion worker; a second one is refused |

A reconciliation settles a point on which two designs of the plan disagreed.

| Id | Settled |
|---|---|
| reconciliation R2 | The poses kept and their interpolation are MOT-13's; REN-10 only uses them |
| reconciliation R6 | The gate's numbers are counted in one place, `tools/timing/gateCounting.ts` |
| reconciliation R15 | A heartbeat every 20 ms, not every second, so that a watchdog of 100 ms can work |
| reconciliation R16 | At most 12 types of message in the link protocol, not 42 |
| reconciliation R23 | No action of a task switches a light, because three.js would compile shaders during the session |
| reconciliation R29 | `@types/three` in an exact version, that of `three` |

## Ids that other documents define

The same letter can mean different things; the name beside it tells which.

| Id | Defined in |
|---|---|
| F1 to F4, D1 to D11, H1 to H9, L1 to L7 | [protocol/device-v1.md](protocol/device-v1.md): rules of framing, for the device, for the host, for v0.3's stream |
| E, C, B, T, S, P, V, R, Q with a number, called rules | [protocol/v1/SPEC.md](../protocol/v1/SPEC.md), section 16 |
| R1 to R8, R5.1 to R5.5, Validation 1 to 8 (V1 to V5 in the motion suite) | [ADR-0001](adr/0001-player-mover.md): its rules for the avatar's motion, and their tests |
| 1a to 1d, G1, G2, P0 to P2 | [ADR-0003](adr/0003-render-worker-priority.md): parts of Decision 1, the two criteria of the gate, priorities |
| F1 to F10, C3 to C13 | [ADR-0005](adr/0005-experiment-file-format.md): parts of the experiment file, conflicts it resolved |
| quirk 1 to 15 | [src/compat/v0/README.md](../src/compat/v0/README.md): what v0.3 does that a reader of its maze files would not expect |
| S1, S2 of the bench | [test/e2e/README.md](../test/e2e/README.md): scenarios of the end-to-end test |
| t1 to t7, S1 to S3g, X1 to X16, U+RS | [test/motion/README.md](../test/motion/README.md): scripts, cases and the mover of the study behind ADR-0001 |
