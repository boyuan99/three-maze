# Documentation

| If you | read |
|---|---|
| are new here, or review the program for a paper | [Architecture](architecture.md), then the [decision records](adr/README.md) |
| meet an id such as `MOT-12` or `D17` in a comment | [What the ids mean](plan-items.md) |
| want to add a maze or an experiment | [Adding scenes and experiments](adding-scenes-and-experiments.md) for v0.3; [the guide to the scene designer](scene-designer-guide.md), and for v1 the [movement and collision limits](movement-and-collision-limits.md) |
| want to add a design, a maze generator, a command or a sky to the scene designer | [How to add something](scene-designer.md#how-to-add-something); for an action of the task the [task engine](../src/task/README.md#another-action) |
| run a rig | [Rig mode](../README.md#rig-mode) and [rig tools](rig-tools.md); for v1 [how an experiment runs](running-v1-experiments.md) and the [rig file](rig-file-v1.md) |
| run the program on another PC, which has another port, another card or no drive `D:` | [what is chosen for one computer](running-v1-experiments.md#once-for-each-computer-the-port-the-output-and-the-folder), in v0.3 and v1 |
| run a session of v1 without a rig | [Running a session](rig-file-v1.md#running-a-session) |
| ask why a session of v1 ended | [`session.json`](data-format-v1.md#10-sessionjson) of its folder |
| build a page that shows a running session, or analyse one of v0.3 in which the operator stepped in | [The operator's console](operator-console.md) |
| analyse the data of a session | [Data format](data-format-v1.md); for v0.3, [where its files are](architecture.md#where-a-sessions-data-go) |
| build a motion or output device | [Device protocol](protocol/device-v1.md) |
| write a program that talks to the rig runtime | [Link protocol](../protocol/v1/SPEC.md) |
| judge whether the picture keeps its time | [Gate mode](gate-mode.md), [gate analysis](timing/gate-analysis.md), [stall suite](../test/perf/stall/README.md) |
| change the code | the README beside it: [control window](../src/control/README.md), [interface of the scene designer](../src/designer/ui/README.md), [look and basic parts](../src/ui/README.md), [motion worker](../src/motion/README.md), [task engine](../src/task/README.md), [render host](../src/render/README.md), [v0 mazes](../src/compat/v0/README.md); of the tests [control window](../test/control/README.md), [scene designer](../test/designer/README.md), [motion](../test/motion/README.md), [end to end](../test/e2e/README.md), [render](../test/render/README.md) |

The pages of this folder:

- [Architecture](architecture.md): the processes and threads of v0.3 and of v1, the way of one sample from the ball to the screen and into the files, what v1 can do today, and what each folder holds.
- [What the ids in the comments mean](plan-items.md): the plan items and decisions that comments and documents name, one line for each.
- [Adding scenes and experiments](adding-scenes-and-experiments.md): how a new maze and a new experiment file are made, checked and started.
- [The operator's console](operator-console.md): what the control window is told of a running session of v0.3 or v1, and the steps that its operator can take; for v0.3 also their record beside the data file, and what an experiment can offer.
- [Device protocol v1](protocol/device-v1.md): what a motion or output device must send to the rig runtime and why, the guarantee levels a session records, and the profile that reads the v0.3 device stream.
- [Movement and collision limits](movement-and-collision-limits.md): how the avatar moves through a scene, the limits scene authors must respect, and why they exist.
- [Running an experiment of v1](running-v1-experiments.md): from the choice of the rig file to the data: how a session starts, how it can end and what its record says then, and what to do when it does not run.
- [Rig file v1](rig-file-v1.md): the file that describes a rig (devices, roles, calibration, data folder, safety limits, eye height) to the v1 rig runtime.
- [Data format v1](data-format-v1.md): what a v1 session folder holds, table by table and column by column (samples, poses, events, commands, trials, frames, long tasks), the session record `session.json` with its crash detection, how to read them back, and how a session is run again from them.
- [Scene designer: a guide](scene-designer-guide.md): for the scientist at the rig: from a ready-made design or your own numbers to an experiment with cues, a task and several worlds, and what today's program runs of it.
- [Scene designer](scene-designer.md): the reference: how the graphical editor for experiment files is built, formats 1.0 and 1.1 in one page each, everything its checks can say, and how to add to it.
- [From v0 mazes to experiment files](v0-migration.md): what the migrator makes of a v0.3 maze, what changes on the way, and the notes for each of the six shipped mazes.
- [Architecture decision records](adr/README.md): the design decisions that three-maze v1.0 is built on, with their evidence.
- [Week-6 gate: analysis pre-specification](timing/gate-analysis.md): how missed frames are counted and how the render-worker promotion gate (ADR-0003) is decided, fixed before the gate data exist.
- [Gate mode](gate-mode.md): what a session records besides its data, so that each late frame can be given a cause, and what this costs.
- [Rig tools](rig-tools.md): the commands for a visit to the rig: update, displays and versions, audit of the data files of v0.3, capture of the Teensy's stream.
