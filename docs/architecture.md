# Architecture

three-maze shows an animal a maze on a screen and moves it through the maze as it runs on a ball. This page says which programs do that, how one sample gets from the ball to the screen and into the files, where a session's data go, and what each folder holds. Read it first; the [index](README.md) lists the other pages.

Two generations of the program stand side by side in this repository:

- **v0.3** runs today's experiments: `electron/`, `backend/`, `experiments/` and the older folders of `src/`.
- **v1** is being built beside it and runs the experiments of the scene designer, [though not with everything that they need](#what-v1-can-do-today): `threemaze/`, `protocol/`, `schema/`, `rigs/` and the newer folders of `src/`. The [list of folders](#folders) tells them apart.

Beside both stands the **scene designer** (`src/designer/`, `electron/designer.cjs`), the editor in which experiments are made: the maze, its looks, the task and the worlds between which it switches. It runs what it makes with the parts of v1, the mover, the task engine and the render host, without a rig. A session of v1 runs its files as they are; for a Python experiment of v0.3 each world becomes a maze ([reference](scene-designer.md), [guide](scene-designer-guide.md)).

Comments and documents cite files of v0.3 by line number. The numbers hold at commit 4310070 unless another commit is named, since some of these files have changed or are gone: `git show 4310070:electron/main.js` prints one as it was. Those for the scene store and `main.js` in `src/compat/v0/` and its tests hold at b96ad72. Short ids such as `MOT-12` or `D17` are explained in [plan-items.md](plan-items.md).

## v0.3, from the ball to the screen

```mermaid
flowchart LR
  teensy["Teensy"] -->|"a line per sample"| backend["Backend (Python)"]
  backend -->|"serial_data: velocity and turn"| window["Scene window: physics and picture"]
  window -->|"position_update"| backend
  backend --> file[("data file")]
  backend --> valve["water valve"]
```

| Process | What it does |
|---|---|
| Electron's main process, `electron/main.js` | opens the windows, starts and stops the backend, keeps the imported mazes and a record of every session |
| Control window, `src/control/ControlWindow.vue` | the list of experiments, the running session with what the operator can do to it, the serial monitor and the test of the valve. It gets its news of a session from the backend |
| Scene window, `src/scenes/serial/PythonCustomScene.vue` | what the animal sees: physics and picture, both in the one thread of its page |
| Backend, `backend/src/main.py` | reads the Teensy, runs the experiment, writes the data and opens the valve, all on one asyncio event loop |

In both generations Electron adds a GPU process, which does the drawing for every window. The [README](../README.md) says how v0.3 is started, on a rig and for development. The path of one sample:

1. The Teensy sends a line of 13 numbers for each sample. `_serial_read_loop` in `backend/src/hallway_base.py` reads it and makes a turn and a velocity of its counts, assuming that a sample lasts 50 ms.
2. The backend sends both to the scene window as `serial_data`, over a WebSocket on port 8765. The window keeps only the newest (`handleSerialData`).
3. The window's next frame (`animate`) gives them to the player, moves the physics on by one step of 1/60 s, sends the player's position back as `position_update`, and draws.
4. The experiment (`process_position_update`) writes the data row. At the end of a trial it opens the valve and answers that the player must go back to the start.

This design has three weaknesses, which v1 is built to avoid. The distance that a sample moves the player depends on the frame rate and is right at 60 Hz only, which `src/utils/frameClock.js` watches. A sample that the next one overtakes before a frame is drawn moves nobody. And a sample has a data row only if a frame answered it.

## v1, from the ball to the screen

```mermaid
flowchart LR
  device["Device"] -->|"numbered lines"| reader
  subgraph runtime["Rig runtime (Python)"]
    reader["reader thread"] --> loop["event loop"] --> writer["writer thread"]
  end
  writer --> folder[("session folder")]
  loop <-->|"samples out, poses and reports back"| worker
  subgraph window["Scene window"]
    worker["motion worker"] <-->|"poses out, reports back"| page["page"]
  end
```

| Process | Thread | What it does |
|---|---|---|
| Electron's main process, `electron/v1Session.cjs` | | starts a runtime and a scene window for each session, and ends both |
| Rig runtime, `threemaze/runtime/process.py` | main thread | an asyncio event loop with the session, the recorder and the link server |
| | `reader-<device>` | one for each device: waits for its lines and stamps them as they arrive |
| | `valve` | gives the water, one pulse at a time, and waits for the end of each |
| | `guard` | closes the valve while nothing is heard of the motion worker, or of the ball, also when the event loop is held up |
| | `session-writer`, `session-record` | the first writes the tables and logs, the second `session.json` |
| Scene window, `src/scenes/v1/` | motion worker, `src/motion/worker.ts` | owns the WebSocket and turns every sample into a pose |
| | page, `experimentScene.ts` | loads the maze, draws it, and measures its own frames |

The runtime has a few small threads besides: for a simulated device, for the heartbeat to a device that wants one, for the pipe from the program that started it, and for arming, starting and ending the session, which wait for the devices. The path of one sample:

1. The device sends a line with a sample number and its own time ([device protocol v1](protocol/device-v1.md)). The reader thread stamps it with the computer's clock, logs it as it came, checks it and applies the calibration of the rig file (`threemaze/devices/serial_lines.py`, `threemaze/devices/profiles/v1.py`).
2. On the event loop the session gives the sample first to the recorder, which makes its row in `samples.tsv`, and then to the link server, which sends it to the motion worker in a `sample.batch`, over a WebSocket ([link protocol v1](../protocol/v1/SPEC.md)).
3. The motion worker applies every sample, in order: `core.ts` turns it into a movement, `mover.ts` moves the animal and lets it slide along walls, `zones.ts` finds the zones it entered or left, and the task of an experiment file (`src/task/`) does what it has to do at that sample. Each sample gives one pose, which goes to the page at once and to the runtime about every 20 ms (`pose.tsv`). What the task changes in the picture, another world for example, reaches the page right before that pose.
4. Each frame of the page draws from the newest pose, or from a point between two poses that lies a fixed delay back (`src/render/presentation.ts`).
5. Which pose each frame showed, and when, goes back through the motion worker to the runtime (`frames.tsv`).

So the path of the animal does not depend on the frame rate, and every sample has its row even while the window stands still.

## Where a session's data go

| | v0.3 | v1 |
|---|---|---|
| Folder | the one that is chosen in the control window, beside **Data** on the page of any experiment; without a choice `three-maze-data` in the folder of the user, `DATA_DIR` in `backend/src/hallway_base.py` | the same one; without a choice `dataRoot` of the rig file, for `rigs/sim.json` the folder `data` of this repository, which git ignores |
| Content | `<experiment file>-<date>-<time>.txt`: rows without a header, whose columns the text at the top of `backend/src/hallway_base.py` names. Beside it `<the same>.renderer.jsonl`: the window's reports on its frame rate, and on a picture that it has lost; and after a session with an animal that somebody has named, in which the operator stepped in, or for which the settings were chosen, `<the same>.operator.jsonl` ([operator-console.md](operator-console.md)). The files of a rehearsal lie in its folder `rehearsals` | a folder for each session, `ses-<time>_rig-<rig>`, with tables, logs, `session.json` and copies of the rig file and the experiment file ([data-format-v1.md](data-format-v1.md)). `npm run replay` runs the session again from there |

The imported mazes, the pictures of the list, the chosen screen, what is chosen for this computer in the place of the files' port, folder and output, what was typed and weighed in a test of the valve, and the short record that the control window keeps of every session are not session data. Nor is what somebody adds to that record later, a note or the right name of the animal: no file of a session is ever changed. Electron keeps them in the app's own folder, on Windows `%APPDATA%\three-maze`.

## What v1 can do today

On 2026-12-25, v1 runs a session with a device that speaks device protocol v1, or with the stream of a v0.3 rig's Teensy: it moves the animal through a maze of `public/mazes/` or through an experiment file with any number of worlds, shows it and records it, with every lick. The task of the file runs with it: it counts the trials, asks for the rewards, takes the animal from world to world and ends the session. The runtime gives the water within the limits of the rig file, and records what came of every pulse ([The valve](rig-file-v1.md#the-valve)). It also watches over the session: it keeps the valve closed while the motion worker or the ball is silent, says of every trial in which that took too long that it does not count, and ends a session that has lost its picture or its ball ([link protocol, B2, S4 and R5](../protocol/v1/SPEC.md#16-rules-reasons-and-tests)). The program starts all of this for one session at a time, on the rig with the animal and the settings that a person has chosen, and [running-v1-experiments.md](running-v1-experiments.md) says how that goes. The control window has the pages for it: they ask for the rig file and the animal before a start, show a session as they show one of v0.3, with its worlds, its blocks, its outcomes and its water in microlitres besides, let an operator step in, and sum it up at its end ([operator-console.md](operator-console.md#a-session-of-v1)). A rehearsal runs the same without the rig and without an animal ([Rehearsing](running-v1-experiments.md#rehearsing)). `node test/e2e/designer/start.mjs --v1` does it with the real program and a simulated rig, `node test/scenes/smoke.mjs` with the scene in a hidden window. The driver for a serial port is tested on simulated ports only and the one for a valve on an NI-DAQ card on a stand-in for its package, and nothing in this repository records a run with a real device; [what the first one has to show](rig-file-v1.md#the-first-session-on-the-rig) is a list to work through at the rig. [rig-file-v1.md](rig-file-v1.md#running-a-session) says how to start the runtime by hand. Before v1 can take the place of v0.3, it still needs:

- **Another gain.** How far a turn of the ball moves the animal follows from the calibration in the rig file, and neither the operator nor a task can change it (`setGain` in [ADR-0005](adr/0005-experiment-file-format.md)).
- **A check of who connects.** Web pages from elsewhere are kept out, and nobody can operate a session without the token. But any program on the computer that connects before the motion worker can still take its place.

## Folders

v0.3:

| Folder | What it holds |
|---|---|
| `electron/` | `main.js`, which starts and stops everything, and what it uses: `preload.cjs`, all that a page may ask of it, typed in `src/electron.d.ts`; `controlWindow.cjs`, the control window, its theme, and its X while a session runs; `sceneWindows.cjs`, the windows of the scenes, above all that of the stimulus; `screens.cjs`, the screens and the one on which a stimulus opens; `experiments.cjs`, the experiments and mazes as their files are, with a hash of each; `rig.cjs`, the choice of the rig file for v1; `rigChoice.cjs`, the folder of the data, the port of the ball and the output of the valve that a person has chosen for this computer, in v0.3 and v1; `designs.cjs`, the experiments of v1 in the list; `animals.cjs`, the animals that have run; `v1Session.cjs` and `runtime.cjs`, a session of v1 from its start to its end, and the rig runtime that runs it; `handover.cjs` and `rigInfo.cjs`, with `rigInfoFormat.mjs`, what that is told of the animal and of this computer; `blackScreen.cjs`, the screen of the animal after a session; `valve.cjs`, the program that opens the valve while no session is on, and the one that closes it if the first is gone, for `flush.cjs`, water through its line, and `valveTest.cjs`, a test of whether it works; `stores.cjs`, the files that the app keeps for itself; `records.cjs`, those with the records of past sessions; `discard.cjs`, which deletes rehearsals; `mazeFiles.cjs`, the images of the mazes; `rigRenderer.cjs`, which serves the built pages in rig mode; `gateMode.cjs`, which records how the frames of a session reached the screen; `three-maze.ico` and `three-maze.png`, the icon of the program, which `tools/assets/icon.cjs` draws from `src/ui/three-maze.svg` |
| `src/scenes/` | `index.js`, the address of every page; `serial/PythonCustomScene.vue`, the scene of the experiments; `mazeCheck.ts`, which finds the mistakes of a maze, for the control window and for `npm run check:maze`; the other pages are demos for mouse and keyboard, and `kinds.js` is the table of them |
| `src/worlds/` | the three-dimensional scenes of the demos, which draw their pictures for the list too |
| `src/stores/`, `src/storage.js`, `src/thumbnails.ts` | `session.js`, the running session as the control window shows it; `library.ts`, the experiments and mazes of its list, with what has run of them; the imported mazes on the disk; the pictures of the list |
| `src/console/` | plain modules behind the pages of the control window, without Vue; the list below names them |
| `src/control/` | the control window, with which the program begins: the list of experiments, the running session with the operator's steps, the serial monitor, the test of the valve ([README](../src/control/README.md)) |
| `src/control/look/`, `electron/lookWindow.cjs` | Look: a look round a maze or a world, in a window of its own beside the control window, which goes when a session begins. `electron/windowPlace.cjs` finds the place where each window was last |
| `src/control/results/`, `electron/resultsWindow.cjs` | the results of a session or a rehearsal, in a window of their own, which comes by itself after its end, and from the list of sessions, and goes when the next one begins. `electron/sideWindow.cjs` is what this window and that of Look have in common |
| `src/services/`, `src/utils/` | the pages' end of the WebSocket to the backend; `mazeText.ts`, which makes a maze of v0.3 of every world of an experiment file; camera, keyboard, frame-rate check and image paths |
| `backend/src/` | `main.py`, the server; `experiment_loader.py`, which finds an experiment by the name of its file; `hallway_base.py`, the closed loop that the experiments share; `operator_console.py`, what the control window is told of a session, and the operator's steps; `description.py`, what a start of an experiment would open and give; `rehearsal.py`, what stands in for ball and valve when an experiment is rehearsed; `rig_choice.py`, which lets an experiment open the port, the folder and the output that are chosen for this computer; `monitor_port.py`, the port of the serial monitor |
| `experiments/` | the experiments, one Python file each, which holds only what differs from `hallway_base.py` |

`src/console/`, by what it is for:

- a maze of v0.3: `mazeScene.ts` loads it for the stimulus window and for whatever shows it beside that: `liveView.ts`, what the animal sees, drawn a second time; `look.ts`, a look round a maze; `preview.ts`, its picture in the lists. `body.ts` is the animal's body, which no wall lets through, `solids.ts` what stands in its way, and `plan.ts` the map from above; `sky.ts` reads the image of a sky, in a thread of its own (`skyReader.ts`).
- an experiment file, which the live view, the look round and the picture in the lists take as `design` where they take a maze as `maze`: `design.ts` reads and compiles it once for all of them; `designPicture.ts` draws it with v1's render host, as `mazePicture.ts` draws a maze of v0.3, and `mazeView.ts` is the element with the picture that both have; `designScene.ts` builds its worlds, and reads the images of one when somebody is to see it, that of a sky with `sky.ts` in another thread; `designMap.ts` is the map of a world, made of the plan that the scene designer draws, with the zones of the task, and `water.ts` finds those in which the task gives water.
- the running session: `sessionLink.js`, the control window's link to the backend, which brings the news and sends the operator's steps; `drive.js`, keys and mouse in the place of the ball, for a rehearsal; `watch.ts`, what the window notices of a session by itself, over time; `wake.ts`, a timer that comes in time also while nobody sees the window (`wakeWorker.ts` is its thread); `voice.ts`, how things stand, in words; `failures.ts`, why a start failed; `events.ts`, the list of what happened; `keys.ts`, which key does what and when a press counts; `map.ts`, `charts.ts` and `trialFrames.ts`, where everything in a picture stands; `past.ts`, a session of which only the record is left; `results.ts`, one that is over, on its way into the window of its results; `sums.ts`, `words.ts` and `modules.ts`, the figures, how they are written, and what is shown.
- the list of experiments: `entries.ts`, what it consists of, also as older versions have stored it; `mazes.ts`, one maze as the list needs it; `records.ts`, the short record of every session.
- a session of v1, which all of these take as one of v0.3: `runtimeLink.ts`, the link to its rig runtime; `runtimeNews.ts`, what that tells, in the fields and words of v0.3; `alarmWords.ts`, its alarms, its refusals and its end for a person; `eitherLink.ts`, one link to whichever of the two runs a session; `designStart.ts`, what a start would open; `offers.ts`, what its experiment offers: outcomes, blocks and values; `outcomes.ts`, how its trials have ended, counted by block and by world; `amounts.ts` and `waterLeft.ts`, how much water somebody asks for and how much there may still be; `rewards.ts`, what comes of its rewards on a rig, before anybody presses Run.

v1:

| Folder | What it holds |
|---|---|
| `src/scenes/v1/` | the experiment scene, which joins the motion worker and the render host |
| `src/motion/` | the motion worker ([README](../src/motion/README.md)) |
| `src/rehearsal/` | what a rehearsal of v1 has besides, loaded for no session of it: the walker, which is that of the scene designer, in a worker of its own, and what the motion worker tells it; and `mouseLook.ts`, by which the stimulus window turns with a person's mouse before the ball does, in v0.3 as well |
| `src/render/` | the render host, which draws with three.js and logs its frames ([README](../src/render/README.md)) |
| `src/experiment/` | the experiment file: its types, the strict parser, the checks and the one way of writing it ([ADR-0005](adr/0005-experiment-file-format.md)) |
| `src/compiler/` | turns an experiment file into what runs: lengths in cm, defaults, the table of trials, and the colliders that the mover meets |
| `src/compat/v0/` | builds a v0.3 maze as v0.3 does, makes an experiment file of it, and the way back ([README](../src/compat/v0/README.md)) |
| `src/protocol/`, `src/task/` | the types of the link protocol and a validator for it; the engine that runs a task, as part of the motion core |
| `src/designer/`, `electron/designer.cjs` | the scene designer: its parts are listed in the [reference](scene-designer.md); what its window may do on the disk |
| `threemaze/runtime/` | `process.py`, how the runtime starts and ends; `session.py`, the states of a session; `water.py`, the way of a reward to the valve; `guard.py`, what closes the valve when the motion worker or the ball falls silent; `rehearsal.py`, the stand-ins for the devices of a rig, and the ball that somebody rolls; `by_hand.py`, a valve that a person opens while no session is on, for `flush.py`, water through its line, and `valve_test.py`, a test of whether it works; `close_valve.py`, which only closes one |
| `threemaze/devices/`, `threemaze/api/` | the drivers for a serial port, for a valve on an NI-DAQ card and for a simulated device; the classes that a new driver builds on |
| `threemaze/link/` | the runtime's end of the WebSocket |
| `threemaze/record/` | the recorder, and the functions that read a session folder back |
| `threemaze/config/`, `threemaze/core/` | the rig file; the clock, the states, the records and the priorities that the others share |
| `protocol/v1/`, `schema/`, `rigs/` | the link protocol with its schemas and examples; the schemas of `session.json` and of the experiment file, and the vocabulary of tasks; the rig files |

Both:

| Folder | What it holds |
|---|---|
| `src/ui/` | the look of the program and its basic parts, for every window: colours, letters, icons, buttons, fields, lists, menus and dialogs ([README](../src/ui/README.md)). The scene designer is made of them |
| `public/` | `mazes/`, the shipped mazes ([README](../public/mazes/README.md)); `experiments/`, the ready-made designs of the scene designer; `skies/`, its photographed skies ([README](../public/skies/README.md)); `assets/`, images of the demos |
| `test/` | `frontend/`, `backend/` and `motion/`, tests of the code; `e2e/`, the whole of v0.3 with a simulated rig, and the real program with its windows on a desktop that nobody sees; `render/` and `scenes/`, the picture and the scene of v1 in a hidden window of Electron, and the console's live view beside the scene windows of v0.3 and v1; `designer/`, the scene designer in hidden windows, with pictures ([README](../test/designer/README.md)); `ui/`, a page with every basic part of `src/ui/`; `control/`, the control window in every state, with pictures ([README](../test/control/README.md)); `perf/`, measurements of timing that are started by hand |
| `tools/`, `scripts/`, `setup/` | `replay/` (runs a session of v1 again from its folder, and compares; makes an example of one), `dry-run/` (runs an experiment file without a window or a rig, an hour in seconds, and holds it to what its author expects), analysis of timing and of data files, the check of mazes, generators of code, `migrate-v0/` (mazes into experiment files), `gallery/` (builds the ready-made designs), tools for a visit to the rig, the Python environment |
| `.github/` | the checks that GitHub runs on pushed commits, and the monthly search for newer dependencies |
| `docs/` | the documents; [adr/](adr/README.md) says why v1 is built as it is |
