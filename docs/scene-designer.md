# Scene designer

The scene designer is the graphical editor for experiment files ([ADR-0005](adr/0005-experiment-file-format.md)). In it one builds the worlds of an experiment (floors, walls, cues, lights, skies, zones, spawn points) and the task that runs in them, reads what the checks have to say, and walks through the result with the physics, the task engine and the renderer of the v1 runtime.

It writes one thing: an experiment file, `<name>.experiment.json` in format 1.0 or 1.1, with its images in the folder `assets` beside it. Mazes made from numbers, patterns, drawn skies and rules that switch worlds all end up as plain objects, image files, states and transitions of that format. So a file made here needs no designer to run, and a file written by hand or by a program opens here.

This page says how the designer is built. How one works with it is in the [guide](scene-designer-guide.md).

**Scene designer** in the bar of the control window opens it in a window of its own. In a browser it is the page `#/designer` of the development server, without access to folders (see [Files](#files-sidecar-and-backups)). The address takes `?open=<path>` (a file; Electron only; with `&walk=1` to walk through it at once), `?example=<url>` (a file the server has) or `?maze=<generator>` (a generated maze), and `&workspace=world`, `task` or `file`.

## Rules

1. **The file is the document.** Every edit changes the experiment file, and the File workspace shows the change at once. Nothing that only the designer needs is in it: hidden and locked things, the camera, the numbers a maze was generated from and the places of the states in their drawing are in a sidecar, `<name>.designer.json`, which can be deleted without losing any part of the experiment.
2. **One compiler.** What is drawn, checked, walked and exported is what `compileExperiment()` returns: centimetres, quaternions, every default written out. Lengths, angles and defaults are read from the file itself only to show them in a field and to change them.
3. **What you walk is what the animal walks.** Walk mode runs the motion core with the hover mover on the compiled colliders, the zone sensor, the task engine and the render host of the v1 runtime. Only the samples come from elsewhere: from the keys, the mouse or the automatic walker instead of the ball.
4. **Limits are shown where they are broken.** The rules of [movement and collision limits](movement-and-collision-limits.md) are diagnostics at the thing that breaks them, with a repair where there is one right answer.
5. **Only the interface knows the page.** The format, the compiler, the task engine, the document, the generators, the checks and the model are plain TypeScript that runs in Node. The 3D view and the picture of walk mode own a canvas. Only the Vue components touch the rest of the page.

## Modules

```text
schema/experiment-v1.schema.json   the format as a JSON Schema
src/experiment/     the file format: types, strict parser, schema and reference checks, repairs, the one way of writing it
src/compiler/       experiment file -> compiled experiment: cm, quaternions, defaults, trial table, collider manifests
src/task/           the task engine, the task on the motion core, the change from world to world
src/render/         the render host; sceneContent.ts makes a three.js scene of a compiled world
src/compat/v0/      v0 maze -> experiment file (migrate.ts), compiled world -> v0 maze (exportV0.ts)
src/services/mazeText.ts   an experiment file in a session of v0.3: each world as a maze, fitted to the stimulus window;
                           ui/shell/program.ts brings it into the list of the control window
src/designer/
  core/             the document and its history, selection, commands, names, worlds, snapping, clipboard, sidecar
  generators/       mazes and parts from numbers, the tasks that come with them, patterns and their PNG files
  skies/            the library of photographed skies; skies drawn from landmarks, and their EXR files
  analysis/         the checks of a world, the walkable map, the plan drawing
  task/             changes of a task, its words and its drawing, the rules that switch worlds, the rehearsal
  files/            opening and saving (Electron or browser), the images of the experiment
  app/              the model, the workbench, the table of commands, the backups
  gallery/          the list of the ready-made designs
  viewport/         the 3D view (the stage) and its tools
  walk/             walk mode without its interface
  ui/               Vue components (README.md there); the basic parts and the look are src/ui, for every window
  DesignerApp.vue   the page
electron/designer.cjs   its window and its file handlers
tools/gallery/          builds and photographs the ready-made designs
tools/dry-run/          runs an experiment with the walker from the command line, and holds it to what is expected
tools/skies/convert.py  makes the photographed skies
test/designer/          photographs the page with real mouse and keyboard events (README.md there)
```

The arrows go one way. `src/experiment` uses nobody, `src/compiler` uses `src/experiment` and the limits of `src/motion`, and `src/task` and `src/render` use what the compiler makes; `test/frontend/experiment/arrows.test.ts` reads the imports of the first three. Inside the designer this table holds, and no file imports itself round a circle; `test/frontend/designer/arrows.test.ts` checks both:

| Folder | Uses, besides `src/experiment` |
|---|---|
| `generators`, `files`, `gallery` | nothing |
| `skies` | the seeded random numbers and the light of colours of `generators` |
| `core` | the units of the compiler |
| `analysis` | the compiler, `src/motion` |
| `app` | `core`, `analysis`, `files`, the compiler, `src/compat/v0`; of `task` the checks of the switches that keep the animal's place and of the zones a world does not have, and the rules for the worlds, for the world a session begins in |
| `viewport` | `app`, `core`, `analysis`, `files`, the compiler, `src/motion`, `src/render`, three.js |
| `walk` | `core`, `analysis`, the compiler, `src/motion`, `src/task`, `src/render`, three.js |
| `task` | `core`, `analysis`, `generators`, the ways of `walk`, the compiler, `src/motion`, `src/task` |
| `ui` | all of them, `src/ui` and Vue |

Of the rest of the program, only the route to its page needs the designer, and the map of an experiment in the control window (`src/console/designMap.ts`), which takes its drawing from `analysis` and the ways through a task from `task`. A rehearsal of an experiment (`src/rehearsal/`) lets the walker of `walk` go in the place of the animal, with the map of `analysis`; no session loads any of it.

How numbers are typed and written (`src/ui/numbers.ts`) is the same everywhere, so every folder may use that file.

## Core contracts

### Refs, scopes and commands

A **ref** names a thing (`core/refs.ts`): `object:stemLeft`, `zone:goalLeft`, `spawn:start`, `material:walls`, `texture:bars` and `light:0` (lights have no ids) in the world being edited, `state:choose` and `world:novel` in the file. `refAtPointer()` and `pointerOf()` lead from a JSON Pointer to a ref and back.

A **scope** (`core/tree.ts`) is what a change works on. `world` is `file.worlds[worldId]`.

```ts
interface Scope { file: ExperimentFile, worldId: Id, world: World, unit: LengthUnit }
```

A **command** is a function on a draft of a scope that changes it in place and returns the refs to select. Distances are world centimetres and angles degrees; the file keeps its own unit and its groups. Commands do not judge: that is what the checks are for.

| Module | Changes |
|---|---|
| `core/commands.ts` | things of a world: move, rotate, resize, align, mirror, repeat, group, rename, add, remove |
| `core/worlds.ts` | adds, duplicates, removes and reorders worlds |
| `core/clip.ts` | copy and paste as JSON (`three-maze-clip`; pasting also takes objects, worlds and whole files, in any unit), and the unit of the file |
| `core/edges.ts` | the sides of zones that stand where a setting says, after any of these: the setting has the last word |
| `task/edit.ts`, `task/rules.ts` | the task; the rules that switch worlds |

A **name** is a letter followed by letters, digits or `_`, at most 64 characters in all, and differs from the others of its kind in more than letter case. `core/tree.ts` says why a text is none (`idProblem()`) and finds one that is free (`freeId()`); `app/names.ts` makes one of what a person types: 'left arm wall' becomes `leftArmWall`.

What names a thing gets its new name in the same step (`rename()`). A zone or a spawn point that the task names is renamed in every world that has one of that name, since the task means them together. The name of a world stands in the switches that lead there, in the values these read, and in the parameter in which every world has its own name, by which the rules tell the worlds apart: `core/mentions.ts` finds all of these. A world that is added or duplicated gets its own name there, too.

### The document (`core/document.ts`)

The document holds the file, the world being edited, the selection and the history. Every change goes through it:

```ts
doc.edit('Move wall', draft => move(draft, ['object:stemLeft'], [1, 0, 0]))
doc.edit('Duplicate the world', ({ file, worldId }) => duplicateWorld(file, worldId), { whole: true })
```

| Call | What it does |
|---|---|
| `edit(label, change, { coalesce, whole })` | One undo step. Steps with the same `coalesce` key that follow each other within 1.2 s become one. `whole`: the change reaches into other worlds; without it a change of one throws. |
| `begin(label)` | A gesture, such as a drag. Every `update(change)` starts from where the gesture began, `commit()` makes one undo step, `cancel()` none. |
| `replace(label, file, { coalesce })` | Another file in its place, as one undo step. |
| `enter(world)` | Goes on with another world. No undo step. |
| `select(refs, 'set' \| 'add' \| 'toggle')` | The selection. |
| `undo()`, `redo()` | Up to 300 steps back, and to the world in which the change was made. |
| `open(file)`, `markSaved()`, `dirty` | Another experiment without a history; what is on the disk. |
| `subscribe(({ file, selection, world, live }) => ...)` | What has changed; `live` in the middle of a gesture. |

Versions are frozen and never change. What an edit leaves alone stays the same object, so whatever was worked out about a world stays valid until that world changes. The document also keeps `version` at what the content needs.

### The model (`app/model.ts`)

The model is one experiment being edited and everything that follows from it. It compiles every version at once, also in the middle of a drag. The slower checks and the walkable map follow when nothing has changed for 0.14 s, one world at a time, the one being edited first.

| Part | What it is |
|---|---|
| `doc` | the document |
| `result`, `scene` | the compiled form of all worlds, and of the world being edited |
| `problems` | every diagnostic, with its world and its ref |
| `walkable` | where the animal can walk, once `wantWalkable(true)` was called |
| `assets` | the images, as URLs and as bytes |
| `rig` | eye height, top speed and sample period, and what follows from them |
| `origin`, `name` | where the experiment is saved, and its name |
| `brokenText` | the text of a file that cannot be read as an experiment yet. Until it can, `doc` holds an empty one |
| `typed`, `keepTyped()` | what stands in the File workspace over the text of the experiment and cannot be read as one yet: `doc` does not have it |
| `changed`, `unsaved` | whether a save would write something new: the experiment, its text or the places of its states; and whether closing would lose something, which `typed` is, too |
| `since` | the version that was opened or saved last, and which of the two it is: what the File workspace compares with |
| `sidecar`, `isHidden()`, `setLocked()`, `rememberView()`, `placeState()`, `regenerable` | what is kept beside the file |
| `open()`, `create()`, `applyText()`, `save()`, `saveAs()`, `recover()` | files. `open()` tells `experiment`, `migrated` (a v0 maze, with the migrator's notes) or `broken` |

`subscribe(({ topic, live }) => ...)` tells what changed:

| Topic | What changed |
|---|---|
| `file` | the file and with it `result` |
| `world` | which world is being edited |
| `selection` | what is selected |
| `problems` | the diagnostics |
| `sidecar` | hidden and locked things, the places of states |
| `origin` | where it is saved, whether it is, its name |
| `assets` | an image arrived, failed or was added |
| `opened` | another experiment |

### The bridge to the interface

`ui/context.ts` mirrors the model and the workbench (`app/workbench.ts`: the active workspace, tool, panels, dialog) for Vue. A component gets them with `useDesigner()`, opens and saves with `useFiles()` and changes the experiment from a field with `useEdit()`; [the interface's README](../src/designer/ui/README.md) shows how. The mirrors are shallow references to frozen objects.

Everything a person can tell the designer to do is one table, `COMMANDS` in `app/commands.ts`: name, group, keys, icon, when it applies, and what it does with a `CommandContext`. Menus, the keyboard, the command list (Ctrl+K) and the list of shortcuts read it.

### The 3D view

`createViewport({ canvas, labels, cube, model, state, events })` returns the few calls the interface needs (`viewport/types.ts`). Behind it are two halves (`viewport/stage.ts`):

- The **stage** draws the compiled world, moves the camera, finds what is under the pointer and shows names, lengths and guides. It never changes the document.
- A **tool**, one of `TOOL_FACTORIES` in `viewport/tools/index.ts`, decides what a press, a drag or a key means. It gets the `Stage` and returns a `ToolHandler` (`move`, `away`, `down`, `up`, `doubleClick`, `key`, `cancel`, `refresh`, `enter`, `leave`), and changes the document with commands and gestures. It never touches the renderer or the page.

The view draws only when something has changed. **Studio** is a drawing for building: matte, evenly lit, with edges. **Stimulus** shows the materials and lights of the experiment: seen from where an animal can be, it is the picture of the render host, pixel for pixel (scenario `view-stimulus`). From outside one would see little of a maze, so in both looks the walls between the camera and the floors are cut away, unless that is switched off, and in the stimulus look the fog lifts on the way out.

Beside a scene window the view and walk mode draw at most some 20 pictures a second (`viewport/frames.ts`): one process draws for all windows of the program, and the animal's picture comes first. Measured beside sessions of v0.3 with a simulated rig, on a computer that others kept busy (2026-12-25): on a weak graphics card (Intel UHD 770), 45 s of turning and dragging two large mazes with every frame cost the stimulus 5 to 22 of 1000 pictures, and with the limit 0.3 to 2 in most runs; on an NVIDIA RTX 5070 mostly none either way. In one run with the limit the stimulus stood still for half a second while the designer drew nothing, for a reason that was not found. What is left are single pictures: when a design is opened on a weak card, and on every card the first time that something is drawn after an update of the program or of the graphics driver, because its shaders are compiled then; so open the designer once and turn a maze in both looks before the first animal runs.

There is one perspective, and there are five flat views, without perspective, for exact lengths: `VIEWS` in `app/workbench.ts`. They have the same names everywhere: Top, Front, Back, Left, Right. From above north (-Z) is up, unless the plan was turned by quarters; what is right and up in the picture is asked of the camera and never taken for granted, so that every tool works in every view (`test/frontend/designer/viewport/tools/views.test.ts`). A turn from one to another takes a third of a second, or no time where the system asks for less motion and `smooth` of the workbench is off (`viewport/travel.ts`); on the way to a flat view the lens of the perspective gets narrower and narrower, so that nothing jumps at the end.

The **view cube** stands at the upper right of the plate and turns with the camera, in the same frame. `viewport/cube.ts` has its numbers (where it stands, which part of it lies under a point, from where each part looks), `cubeDrawing.ts` draws it, `viewCube.ts` is what the mouse and the keys do with it. Names, figures and handles keep off its place, and what is framed stays clear of it and of the legend at the lower right, whose size `legendOn()` in `viewport/framing.ts` knows. It says which way x, y and z run; without it a sign at the lower left does. On a plate under 560 x 420 pixels it is smaller, and under 290 x 230 there is none. It belongs to the page, and walk mode has none.

### The checks, the map and the plan

`analysis/` looks at one compiled world with the numbers of the rig (`rig.ts`). `lintScene()` gives its [diagnostics](#diagnostics), `walkableMap()` the places where the animal's feet can be and where it falls off. `roomIn()` says whether an animal that stood in another world has room at the same place of this one, by the rules of the mover (`src/motion/standing.ts`): `lintStays()` in `task/stays.ts` and the rehearsal ask it.

`planDrawing()` is the plan of a world: cut open at the height of the animal's eye and seen from above. The cut goes with the ground: whatever level floor the animal gets to is drawn as a floor, also the path that winds up a hill, and what rises past the eye beside it as a wall. A corridor has a width only where two solids face each other for about as long as they are apart. Scenery belongs to the plan if it stands at the maze; the meadow round a track does not, nor does it count for the size that the designer gives for a world (`app/describe.ts`). `planSvg()` draws the plan as a small picture, as a preview or as a figure for a paper.

### Files, sidecar and backups

`files/service.ts` has one interface, `FileService`, and two services behind it:

| | In Electron (`electron/designer.cjs`) | In a browser |
|---|---|---|
| Opening | dialog, dropped file, the 12 last ones | file chooser, dropped file |
| Images beside the file | read and written in its folder, by relative paths only | shown as missing |
| Saving | to a temporary name, then renamed. A file that has changed on the disk since it was read (SHA-256) is replaced only after a question | downloads the file and its images, without a sidecar |
| Backups | in the user data folder, `designerDrafts/` | the last 5 in `localStorage` |

PNG, JPEG, WebP and EXR images of up to 128 MB are taken; an experiment file can have 32 MB. Saving writes the images that the file names, and no others. An experiment that ships with the program, in `public/experiments`, stays as it is: the first save asks where to. The control window hears of every experiment that was saved, so that its list has the new version.

Saving never puts a picture in the place of another one. Where the folder has a different picture of the same name, as another experiment may have brought it, nothing is written yet: the images get free names (`assets/wall-2.png`), the experiment names them so, as one step that can be undone, and is saved then. An image that went from the folder while the experiment was open is written there again by the next save if it was read before, and missed aloud if not. After opening, every image of every world is read once and checked (`files/imageFault.ts`): one that is missing, cut off or no image is a problem (TM601), also in a world that nobody has looked at. Where another program has changed a picture in the folder since it was read, the save says so: the window shows the old one until the experiment is opened again.

A file in UTF-8 or UTF-16 is opened, and saved in UTF-8 (`files/text.ts`). One in another encoding is not, because the next save would change its signs for good. Text in the File workspace that cannot be read as an experiment yet (`typed`) is unsaved work: in a file that never was readable it is saved as it stands; in an experiment the last readable version is saved, which is said, and leaving asks first.

The **sidecar** (`core/sidecar.ts`) has the format `three-maze-designer`, version 1. For every world it holds `hidden`, `locked`, `view` (the camera, and how the plan is turned) and `generated` (the generator, its values and the SHA-256 of the world it made), and for the task `states`, the places of the states in the drawing. A sidecar of another version, or one that cannot be read, is ignored, and so is a view that is not known: programs before the views from the back and from the left show such a world as at first. The view from the right is called `side` in the file, as it was when it was the only one from a side. While a world still has the hash in `generated`, its numbers can be changed and the maze made again; after any other change it is a maze like one drawn by hand. Where a sidecar cannot be written, the experiment is saved without it, which is said.

A **backup** is written 5 s after a change that is not saved (`app/backup.ts`), together with the images that are nowhere else. The start page offers it until the work is saved or discarded. It knows the SHA-256 of the file it belongs to, so that saving asks if that was changed meanwhile. It goes with the save that holds all of the work; what a save cannot take is backed up again at once; and work that is brought back is compared with its file, so that only what differs is unsaved. If a backup cannot be written, that is said. A page that hangs can be closed all the same; its backup stays.

`test/frontend/designer/files/nothingLost.test.ts` lets two people work on one folder by chance, with crashes and a third program. `SEEDS=500` looks at more cases, `SEED=17` at one, with all that was done in it.

### Functions of the format and the runtime

```ts
// src/experiment/index.ts
readExperiment(text): { file: ExperimentFile | null, diagnostics: Diagnostic[], positions: TextPositions }
validateExperiment(value: unknown): Diagnostic[]                 // schema, reserved names, references, task
warmValidator(): void                                           // what the first check would wait for; the page calls it when idle
breaksTheForm(value, diagnostic): boolean                       // whether it keeps the value from being an experiment
neededVersion(file): '1.0' | '1.1', isKnownVersion(value)        // worked out from the content
formatExperiment(file): string                                  // the one text form
applyPatch(file, patch: PatchOperation[]): ExperimentFile         // the repair of a diagnostic (RFC 6902)

// src/compiler
compileExperiment(file, { rapierVersion, cache?, seed?, variables? }): CompileResult   // ok, diagnostics, worlds, ir, manifest, hashes
sceneOf(ir, world?): CompiledExperiment                          // the compiled experiment seen from one world
expandTrials(trials, seed?): TrialTable | null                   // at most 100,000 trials
needsOwnSeed(trials?): boolean                                   // whether whoever starts a session draws its seed
createSplitMix64(seed): SplitMix64                               // the random numbers of the trials
toCm(value, unit), fromCm(value, unit)

// src/task/index.ts, src/render/sceneContent.ts, src/compat/v0/index.ts
createTaskEngine(task: CompiledTask, host: TaskHost, resume?, startWorld?): TaskEngine
createCoreTask(options): CoreTask                                // the task on a motion core, in one world or several
loadSceneContent(ir, loaders, resolve): Promise<RenderContent>
migrateV0(config, { units }): { file: ExperimentFile | null, notes: MigrationNote[] }
exportV0(ir, { world? }): { config: V0Maze, notes: MigrationNote[] }

// src/designer
generateExperiment(generatorId, values?): ExperimentFile         // generators/index.ts
patternFile(pattern), patternOfFile(bytes)                       // a pattern as a PNG file, and back
lintScene({ ir, sources }, rig, options?): Diagnostic[]          // analysis/index.ts
lintStays(file, worlds, rig): Diagnostic[]                       // task/stays.ts: what is between two worlds
walkableMap(ir, rig, options?): WalkableMap
planSvg(planDrawing(ir, options?), style?): string
```

`seed` and `variables` are those of one session: another seed for its trials, and what the operator has chosen for its settings, by the ids of the variables. The compiler refuses a variable that is no setting, and a value beyond its limits.

The `cache` is for a caller that never changes a file in place, such as the document. A world that is the same object as before is then taken as compiled, and nothing is written out for the hashes until somebody reads one, so that a drag in one of ten large worlds stays fast.

`Diagnostic` is one form for all of them (`src/experiment/diagnostics.ts`): `severity`, `code`, `pointer` (a JSON Pointer into the file), `message`, and where they help `didYouMean`, `fix` (a label and a patch) and `related` pointers.

## Format 1.0 in one page

`src/experiment/types.ts` and `schema/experiment-v1.schema.json` say the same; ADR-0005 gives the reasons. Lengths are in `units.length`, angles in degrees, times in seconds. +Y is up; heading and yaw 0 look down -Z, positive turns to the left. A name is a letter followed by letters, digits or `_`, 64 characters at most. A key that is not required may be left out; its default is in brackets.

| Key | Holds |
|---|---|
| `format`, `version` | `"three-maze-experiment"`, `"1.0"` |
| `meta` | `title`, `description` |
| `units` | `length`: `cm`, `mm` or `m` |
| `renderer` | `shadows` (false), `anisotropy` 1 to 16 (1), `antialias` (true) |
| `worlds`, `initialWorld` | the world by its id, and that id |
| `task` | without it the world is only shown |

**A world** has `fall` (`gravity` or `none`: what happens at an open edge), `gravity` (-981 cm/s²) and:

| Key | Holds |
|---|---|
| `objects` | `box` {size}, `wall` {from, to, height, thickness (1 cm), base (0)}, `cylinder` {radius, height}, `sphere` {radius}, `plane` {size: a flat panel that faces its own +Z and never collides}, `group` {children}. Each has an `id` and may have a `label`; shapes have `material` and `collider` (`auto`, or `none`); all but walls have `position` (the middle) and `yaw` or `rotation` |
| `spawns` | `position` of the feet and `heading` (0). One is called `start` |
| `zones` | boxes: `position`, `size`, `yaw`. The animal is in one while the point 1.15 cm above its feet is |
| `materials` | `shading` (`unlit`, or `lambert`, `standard`), `color` (white), `texture`, `opacity` (1), `side` (`front`, or `back`, `double`), `emissive` (black), `roughness` (1), `metalness` (0) |
| `textures` | `image`, `period` (the size of one tile, [across, up]; without it the image covers each face once), `filter` (`trilinear`, or `linear`, `nearest`) |
| `lights` | `ambient`; `directional` {position, target, castShadow}; `point` {position, distance (0: no end), decay (2)}; each with `color` and `intensity` (1). They light `lambert` and `standard` materials only |
| `environment` | `background` (black), `fog` (`linear` {color, near, far} or `exp2` {color, density}), `skybox` {image (EXR), yaw (0), lighting (false)} |

**A task** is a state machine with trials:

| Key | Holds |
|---|---|
| `variables` | `initial`, `enum` (the values it may have), `resetEachTrial` (false) |
| `trials` | `seed`, `factors` (`uniform` [low, high], `choice` with `weights`, `balancedShuffle`), `blocks` ([{id, trials, params}]) |
| `guards` | named conditions: `{"var": "side", "eq": "left"}` with `eq ne lt le gt ge`, and `all`, `any`, `not` |
| `stateMachine` | `initial` and `states`, each with `entry`, `exit`, `on` (transitions by event) and `always` (transitions that wait for nothing) |
| `end` | `maxTrials`, `maxDuration`, `whenBlocksDone` (true if there are blocks) |
| `record` | `perTrial`: what goes into the table of trials (`trials.tsv`, column `values`) beside `trial`, `block`, `outcome` and `world` |

A transition is `{"if": <condition>, "do": [actions], "goto": "<state>"}`; without `goto` the state stays. Events are `enter:<zone>`, `exit:<zone>` and `timer:<name>`. A value can be written out or read: `{"var": "side"}`, `{"param": "rule"}` (of the trial's block), `{"factor": "delay"}`.

Actions: `reward` {durationMs or volumeUl}, `teleport` "spawn", `freeze` true or false, `display` "blank" or "on", `timer` {start, duration} or {cancel}, `trial` "start" or {end: outcome}, `set` {variable: value}, `endSession` {}.

Reserved for later versions, and refused as TM106: tasks written in code, `meta.generator`, `cues`, `onEnter`, `extraColliders`, zone `tags`, worlds in files of their own (`$ref`), objects of the types `template`, `repeat`, `mesh` and `floor`, the actions `setCue`, `setGain` and `emit`, the events `input:` and `message:`, `enter:@tag`, and names with a dot.

## Format 1.1 in one page

A file says `"1.1"` if it uses one of the following, and `"1.0"` otherwise; the designer writes what the content needs.

| New | What it is |
|---|---|
| Several entries in `worlds` | Each is complete: its own objects, look, spawn points and zones. Only the task and `renderer` are shared. `initialWorld` is where a session begins |
| Action `switchWorld` | `"novel"`: to that world's `start`, with a cut. Or `{"world": ..., "spawn": "start", "transition": {...}}`, where `world` may be read from a variable, parameter or factor |
| Its `keep` | `"pose"`: the world changes around the animal, which stays where it is and looks where it looked, on the floor that is there in the other world. Without room there it goes to `spawn`, as it always does with `"none"`, the default |
| Its `transition` | `{"type": "cut"}`; `blank` (one colour for `duration` s) or `fade` (into the colour and out of it, half of `duration` each), with `color` (black) and `motion`: `freeze` (running does not move the animal meanwhile) or `continue` |
| Event `world:switched` | The transition has ended; for a cut, as soon as what caused it is done |
| `taskParams` in a world | Values that `{"param": ...}` reads in that world, where the trial's block has none of that name |
| `{"set": {"laps": {"add": 1}}}` | Counting |
| A reward's amount may be read | `{"reward": {"durationMs": {"param": "pulse"}}}` |
| `{"countOf": "correct", "inLast": 10}` as a variable | It counts by itself how many of the last 10 trials ended with this outcome, or with one of a list. `among`, a list of outcomes: only trials that ended with one of these count as trials. It begins at 0, and has a trial as soon as that is ended. `{"set": {"right": 0}}` forgets all trials so far; nothing else can be set. It cannot be a `setting`; a button can begin it anew |
| `seedPerSession` in `trials` | `true`: every session draws a seed of its own, and has its trials in another order. The seed in the file is then for rehearsals, and for whoever starts a session without giving one |
| `maxRun` of a `balancedShuffle` | `{"balancedShuffle": ["left", "right"], "maxRun": 3}`: never more than three of one value in a row, also from one block to the next, and still each equally often in every block |
| `setting` in a variable that is a number | `{"label": "Reward", "unit": "ms", "min": 20, "max": 300}`: the operator can change it within these limits, before a session and while it runs. `unit` may be left out. Not together with `resetEachTrial`. With `"applies": "nextTrial"` a change that is made while a session runs counts from the next trial on, so that no trial has two values of it; without it (`"atOnce"`) from the next sample on |
| `edges` in a zone | `{"+z": {"var": "trialEndCm", "times": -1}}`: this side stands where a setting says, here at z = −`trialEndCm`, and moves with it. The keys are the sides: `-x`, `+x`, `-y`, `+y`, `-z`, `+z`. `times` may be left out for 1. The opposite side stays. `position` and `size` say where the zone stands at first, with the setting at its `initial`. Only the operator moves it: nothing in the task may set the variable |
| `durationMs` of a timer | `{"timer": {"start": "pulse", "durationMs": {"var": "rewardMs"}}}`: milliseconds in the place of the seconds of `duration`, for a timer as long as a reward |
| `buttons` in the task | `{"probes": {"label": "Five trials without water", "do": [actions]}}`: when the operator presses it, the actions are done at once, whatever the state, as those of the entry of a state are |

A switch happens at one sample; the transition is only what is seen of it. The animal stands on the spawn point of the other world at once, or where it was if its place is kept. It has left the zones it was in and entered those at its new place, without the task's `exit:` and `enter:` transitions being taken, and no picture shows one world with the other's position. If the place is kept the picture goes on without a stop, and under a fade the animal runs on in the old world until the colour covers it, unless it is held. A second switch before the first is over takes its place. Names of zones and spawn points in the task mean those of the world the animal is in, so worlds that name their goal alike share one transition. The table of trials says in which `world` each trial was.

The order of the actions counts for what is seen: `{"display": "on"}` after a cut or a `teleport` lights the picture at the new place, before it for one sample at the old one. A task whose very first action switches shows the initial world for up to two samples, unless it blanks the display first.

```json
{
  "format": "three-maze-experiment",
  "version": "1.1",
  "units": { "length": "cm" },
  "worlds": { "familiar": { "...": "..." }, "novel": { "...": "..." } },
  "initialWorld": "familiar",
  "task": {
    "variables": { "laps": { "initial": 0 } },
    "stateMachine": {
      "initial": "run",
      "states": {
        "run": {
          "entry": [{ "trial": "start" }],
          "on": { "enter:goal": [{ "do": [{ "reward": { "durationMs": 60 } }, { "trial": { "end": "done" } }], "goto": "between" }] }
        },
        "between": {
          "entry": [{ "set": { "laps": { "add": 1 } } }, { "teleport": "start" }],
          "always": [
            { "if": { "var": "laps", "eq": 20 }, "do": [{ "switchWorld": "novel" }], "goto": "run" },
            { "goto": "run" }
          ]
        }
      }
    }
  }
}
```

**What runs it.** Walk mode and a session of the v1 runtime run files with any number of worlds, task included. A session runs the file as it is on the disk when it begins ([how](running-v1-experiments.md)). A scene of v0.3 shows one world and no task.

## Walk mode

`walk/walk.ts` gets an experiment ready (images, colliders, every world drawn once so that a switch costs no frame) and goes on frame by frame:

| Module | Part |
|---|---|
| `clock.ts` | asks for a sample whenever the rig's sample period has passed, at 0.25 to 4 times the real speed; stands still in a pause |
| `hands.ts` | keys and mouse as a displacement per sample, at 5 to 141 cm/s |
| `walker.ts` | the automatic walker: goes to a zone, or runs the task. It asks a copy of the task engine which zones of this world lead to a reward, and whether one comes of staying, for which it stands still (`prospects.ts`); where no reward can be had, as in a probe or a no-go trial, it stands if that ends the trial soon, unless the word for that outcome says that something went wrong (`events.ts`). It takes the shortest way (`ways.ts`) over the places one can stand on (`net.ts`); it has a speed, a share of mistakes and a seed |
| `session.ts` | the animal: the body of `body.ts` in every world, the task on it (`createCoreTask`), the trials, rewards and the log. An author can also do what an operator can: change the settings and press the buttons (`perform()`). The same samples give the same walk, so a recording is the samples and what the author did in between (`stepAgain()`) |
| `stage.ts` | the picture: the render host with its own presentation of the poses and its own changes of worlds. The stage gives it what the link of a session would |
| `trialRun.ts` | many trials without a picture, in slices, with a summary; for the window and for `npm run dry-run` |

It begins at the start of the first world, of the world being edited, or where the 3D view looks. The rig's values are the defaults of `analysis/rig.ts` (eye 3.7 cm, 141 cm/s, 20 samples/s).

## The task workspace

The interface (`ui/task/`) lists, draws and edits the task; what it knows is in `src/designer/task/`, which runs in Node:

| Module | Part |
|---|---|
| `parts.ts` | every state, event, timer, variable, button, condition, block, parameter and factor by name, and where it is used |
| `edit.ts`, `gone.ts` | every change. Removing something takes along what cannot stand without it, and says what went |
| `catalogue.ts` | the actions there are, for the menu that adds one |
| `settings.ts` | the name, unit and limits with which a setting begins, from what reads the variable |
| `guards.ts` | conditions as rows of comparisons, and back in the shortest form |
| `words.ts` | the task in words: events, actions, conditions, whole transitions |
| `drawing.ts`, `place.ts`, `route.ts`, `detour.ts`, `rects.ts`, `paths.ts`, `camera.ts` | the drawing: where states stand, how lines run, how it lies on its plate. The same task always gives the same drawing; a state that a person moved keeps its place (sidecar) |
| `situation.ts`, `grounds.ts` | in which world and where the animal is in each state, for the small pictures of what it sees; how far it is from place to place |
| `rehearse.ts` | a rehearsal: the task engine with a model animal that runs at a constant speed by the shortest way. It gives the length of a session, the world of every trial and the state in which a task gets stuck. The animal chooses at random; where a rule waits for good trials, the one that is being made or another, the dialog takes one that knows where the reward is (`knows`) |
| `rules.ts` | the rules that switch worlds |
| `stays.ts` | the check of switches that keep the animal's place: where it can be when the task comes to one, and at how much of that the other world has no room for it; and which zones it gets to only by such a switch |
| `starters.ts` | tasks to begin with, made of the zones that are there |
| `session.ts` | the trials of a session as a strip, the worlds that a rehearsed one is in, and when it ends |

**A rule** ('in A, after 20 trials, go to B') is not in the file. It is written into the task in the plainest form that does it, and read back from what stands there, whoever wrote it:

| Rule | Is written as |
|---|---|
| After trials, rewards, or trials in a row that end well | a counter (`trialsHere`, `rewardsHere`, `inARow`) and an `always` transition in the state that follows a trial |
| When enough of the last trials ended well | a variable that counts them by itself (`ofTheLast`), and the same `always` transition, which begins the count anew |
| In or out of a zone | a transition for the zone in every state in which the animal can run there |
| After a time | the timer `timeHere`, started with every arrival for the world's parameter `stay`; during a trial `timeUp` remembers it until the trial is over |
| By chance, in blocks | the factor or block parameter `context` names the world of the trial, and the state that starts trials switches where that is not the current one |

Every world then has a parameter `world` with its own name (`nameWorlds()`), so that a condition can ask where the animal is. The counts begin anew with every switch.

## Generators, patterns and skies

**Generators** (`generators/index.ts`, `GENERATORS`) make a whole maze or a part from a few numbers. A generator declares its parameters, from which the form is built, and a function that returns plain objects, zones, spawn points, materials, textures and a task. Mazes: linear track, T, Y, plus and radial maze, open field, figure of eight, serpentine, S-shaped track, grid maze, room. Parts: corridor, wall with doorway, pillars, steps, cue panels. The same values always give the same file. `scene.ts` has the building blocks that close corners without two faces in one plane; `bends.ts` has a corridor along a way of straight stretches and bends (`corridorAlong()`), the places on that way, and the zones over it.

**Patterns** (`generators/patterns.ts`) are images of a true size: plain, grating, stripes, checker, dots, noise, rings and triangles, each with its period in cm, its colours and its mean light. The PNG holds the pattern's own numbers as a text, so the designer can change it later. The dialog judges a pattern by what an animal resolves from where it runs: 0.5 cycles per degree for a mouse, 1.0 for a rat (`ui/look/seen.ts`; Prusky, West & Douglas 2000).

**Skies** are equirectangular EXR images. The photographed ones come from Poly Haven (CC0), brought to the brightness of a display by `tools/skies/convert.py`, which writes `public/skies/` and its list. The drawn ones (`skies/cueSky.ts`) are made of a gradient, landmarks, a skyline and stars, and hold their own recipe as a pattern does (`skies/note.ts`). The experiment gets a copy of the image.

## Ready-made designs

`tools/gallery/designs/<id>.ts` holds one design each. `npm run gallery` (`tools/gallery/build.ts`) builds them into `public/experiments/<id>/`: the experiment, its images and a plan, and the list `public/experiments/index.json`, which the start page reads (`gallery/index.ts`). `npm run gallery:pictures` adds two photographs, the maze as a model and what the animal sees. The tests of `test/frontend/designer/gallery` build every design again, compare it with what ships, want it free of errors and warnings, and have an automatic walker run it.

A design whose rewards all have one size offers it to the operator: `defineDesign()` (`tools/gallery/helpers.ts`) lets the rewards read the variable `rewardMs`, with the setting Reward from 20 to 300 ms. One that gives rewards of several sizes, or reads them from somewhere, stays as it is written; those of the family *From v0.3* have the settings and limits of the Python files.

A design must ask the animal for what it says it asks for. `habits.test.ts` lets animals with simple habits, such as always going left, live through whole sessions and holds in a table what each of them earns, on average and in the luckiest session: a design that draws anything has its trials in another order every time (`designs.test.ts` wants that), and some orders suit a habit. Worlds that a design compares are equally light to a mouse, with the same green and the same blue on average and only the red different (`tools/gallery/light.ts`): `light.test.ts` holds that, and how clearly the landmarks stand out to one. Where a design says that only the horizon tells the arms or the starts apart, nothing below it may: the same test compares the views without the sky, and `specksAllRound()` (`tools/gallery/worlds.ts`) makes a floor that looks the same from four or eight sides. `references.test.ts` wants the source of every paper that a design names.

## Diagnostics

One list shows them all, errors first. A code never changes its meaning. An **error** means that the experiment cannot run; a **warning** that it runs, but probably not as meant; **info** is worth knowing. The checks TM410 to TM503 and TM701 are the designer's own (`analysis/lints.ts`, TM420 `task/stays.ts`), TM400 and TM601 come from the model (`app/checks.ts`, `app/model.ts`), the others from the format and the compiler. The last column says what the repair button does; without one the message says what to change. The button over the list repairs many at once, but for those that are a decision (`DECISIONS` in `ui/problems/repairs.ts`).

### The text and the form of the file

| Code | Severity | Meaning | Repair |
|---|---|---|---|
| TM101 | error | Not JSON, with the line and the column | |
| TM102 | error | A key is written twice in one object | |
| TM103 | error | An unknown key, event or action, with the name probably meant | writes that name, or removes the key |
| TM104 | error | A required key is missing | adds it, where only one value fits |
| TM105 | error | A value of the wrong type, form or range; a name that is none | writes the value or name that was probably meant |
| TM106 | error | A name reserved for a later version of the format | |
| TM107 | error | Another format or version, a maze of v0.3, or a `version` lower than what the file uses | writes the right version |

### Names and references

| Code | Severity | Meaning | Repair |
|---|---|---|---|
| TM201 | error | A reference to something that does not exist, or not in the world where it is needed; a value chosen for a setting that the experiment does not offer; a side of a zone that follows a variable where there is none, or no task | writes the name probably meant; lets the side stand still |
| TM201 | warning | The variable that says which world to go to can hold a value that is no world | |
| TM202 | error | An id used twice, or two that differ only in letter case | renames the second |
| TM202 | warning | A name in `perTrial` that two things have, such as a variable and a factor, or that is a column anyway: only one of them is recorded | |
| TM203 | error | A world has no spawn point `start`, or `initialWorld` names no world | adds `start`, or writes the right name |
| TM204 | error | A name of more than 64 characters, which a session could not record | shortens it wherever it stands |

### The task

| Code | Severity | Meaning | Repair |
|---|---|---|---|
| TM301 | warning | A state that no transition leads to | |
| TM302 | warning | A state that is never left and does not end the session | |
| TM303 | warning | A timer that is awaited or stopped but never started, or started but never awaited; waiting for `world:switched` where nothing switches; a state that waits for nothing while the world is switched; a transition that is never taken, because one before it has no condition | writes the name of the timer probably meant |
| TM304 | error | A comparison, an assignment or a sum with a value that the variable, parameter or factor never has; a count over the last trials that is set to anything but 0; a value chosen for a setting beyond its limits | writes the value probably meant, or adds it to the list of values; takes away what adds to a count |
| TM304 | warning | A comparison that always comes out the same, because the parameter or factor never has the value, or a count over the last trials never the number. A count of trials with an outcome that `among` leaves out. A variable with a list of values that only ever grows or shrinks: in the end its value is not in the list, and the session stops | adds the outcome to `among` |
| TM305 | error | Transitions that need no event and would go round for ever | |
| TM306 | error | An action or a value that cannot work here: a factor without a block to draw it for, or without `seed`; a parameter that a block or a world lacks; a time or an amount that is no number or too small; a comparison by size with what is no number; a factor that is read before a trial has started; the end of a trial that never started; a condition that refers to itself, or is too long to decide; a button that does nothing | adds the seed, or renames the parameter |
| TM306 | warning | The session would stop if it comes to what is read here before there is a value that will do: before the first trial has started, before the variable has been set, or after the last planned trial. A setting whose change counts from the next trial on, in a task that starts none | ends the session with the blocks; lets the change count at once |
| TM307 | warning | A world that no action switches to | |

### Shapes that cannot be built or walked on

| Code | Severity | Meaning | Repair |
|---|---|---|---|
| TM400 | error | The checks of a world failed; other problems in it may be missing here | |
| TM401 | error | A box or cylinder tilted by up to 30°: a slope the animal could walk up | keeps it visible, without a collider |
| TM402 | error | A cylinder with a collider of more than 40 cm across or high | keeps it visible, without a collider |
| TM403 | error | A ball with a collider of more than 60 cm radius | keeps it visible, without a collider |
| TM404 | error | A wall without a length, or a shape too large for a collider (over 10,000 pieces of 40 cm in the world) | deletes the wall, or as above |
| TM405 | error | Values that do not fit each other: a fog complete before it begins, `uniform` from high to low, weights that are not as many as the values or all 0; a `maxRun` below what the values allow, since one of them comes too often; a setting with its limits the wrong way round or a start value outside them, of a variable that is no number, or of one that every trial sets back. A side of a zone that follows what is no setting, or what the task itself sets; one that `position` and `size` put elsewhere than the setting has it at first; a zone that would be no box with some value that the operator can choose, or that is turned | swaps the two distances, or the two numbers; writes the least `maxRun`; puts the zone where its setting starts, turns it back, or lets it stand still |

### The world as the animal meets it

| Code | Severity | Meaning | Repair |
|---|---|---|---|
| TM410 | error | A spawn point inside a solid or too close to one, or without a floor under it | puts it on top, or beside |
| TM410 | warning | A spawn point above its floor: the animal falls each time | puts it on the floor |
| TM411 | warning | A zone at a height where the animal never is | lowers or raises it |
| TM412 | warning | A zone thinner than a fast run between two samples (7.05 cm): it can be missed | makes it deeper |
| TM413 | warning | A zone the animal cannot get to from any spawn point, and why. Not said of one that it gets to because the world changes around it, such as the goal behind a door that opens | |
| TM414 | warning | An open edge over nothing, where `fall` is `gravity` | |
| TM415 | info | A step of more than 0.28 cm beside its floor: a wall to the animal | |
| TM416 | info | A passage lower than the eye height + 0.47 cm (4.17) or narrower than 1.04 cm | |
| TM417 | warning | A wall 0.52 to 1.04 cm beyond an edge: the animal hangs in the gap | |
| TM418 | warning | Two visible faces in one plane: the picture flickers between them | moves one, if it is a panel on a wall |
| TM419 | warning | The same shape twice in one place | removes one |
| TM420 | info | A switch that keeps the animal's place, from where the other world has no room for it: at how many of the places where it can be then, what is in its way, and to which spawn point it goes. A warning if that is at least half of them | |
| TM421 | warning | A world in which the task waits only for zones of other worlds: it knows a zone by its name, and gets stuck there | |

### What is seen, and what is left over

| Code | Severity | Meaning | Repair |
|---|---|---|---|
| TM501 | warning | A lit material in a world without a light: it is black | |
| TM502 | info | Lights, but every material in use is unlit | |
| TM503 | info | A material or texture that nothing uses | removes it |
| TM504 | info | A variable, condition, factor or spawn point that nothing uses; said only when there are no errors | removes it |
| TM601 | error | An image that is not in the folder, is cut off or is no image, in any of the worlds | |
| TM701 | warning | The sizes look like those of another unit | reads the numbers in that unit |

## Interaction

A key goes first to the tool that is in the middle of something (digits for an exact length, Enter, Backspace, Escape), then to the command that has it; while a field has the focus only commands marked `global` count. The [guide](scene-designer-guide.md#keys-and-mouse) lists the keys; `?` shows them in the program.

| Mouse in the 3D view | What it does |
|---|---|
| Click; Shift-click; Ctrl-click | selects; adds or takes away; goes through to what is behind |
| Double-click | selects the group |
| Drag a thing | moves it; Shift keeps to one direction, Ctrl leaves a copy, Alt does not snap, digits set the way exactly |
| Drag from an empty place | a frame: to the right it takes what is wholly inside, to the left also what it touches |
| Right-drag | turns the view. A flat one it moves; with Shift it turns that too, and makes a perspective of it |
| Middle-drag | moves the view; with Shift it turns it, as in Fusion 360 |
| Wheel; wheel pressed twice | zooms to the pointer; shows everything |
| Right-click | a menu for the thing under the pointer, or for the world |

| View cube | What it does |
|---|---|
| Press a face | goes to its flat view |
| Press an edge; a corner | looks from between its two faces; its three, in perspective. A lower edge belongs to its face: there is no view from below |
| Drag | turns the view, also a flat one: what one has taken hold of goes with the pointer |
| Triangles, beside a face seen face on | go to the face beside it |
| Curved arrows, over Top | turn the plan by a quarter, as Shift+1 does |
| House | goes back to the first look, from the front right and above, with everything in view |
| Keys, once Tab has come to it | arrows 15 degrees, with Shift a quarter; Enter the nearest flat view; Home the first look; Escape back to the drawing |

A press keeps what is in the middle of the view in the middle, as large as it was. If the whole world was in the view, it is afterwards, and so is what is selected. A flat view does not show how far back things are: what one has moved to there is as far back as the surface one sees in the middle, or as what is nearest to it. The second half of a double-click on the cube means nothing. While the pointer is at the cube between two clicks of a drawing tool, only what stands of the drawing is shown.

The tools and their keys: Select V, Box B, Floor F, Walls W, Cylinder C, Ball O, Cue panel P, Zone Z, Spawn point N, Light L, Measure M.

## How to add something

**A generator.** Write it with `defineGenerator()` in `generators/mazes/`, or in `parts.ts` for a part (one group around the origin), with the fields of `parameters.ts` (`length`, `angle`, `integer`, `toggle`, `choice`, `segments`, `cells`, `look`). Correct values that do not fit each other in `constrain`, not in `build`. Add it to `GENERATORS`; the start page, the dialogs, the form and the plate of its plan follow. Add its id to `test/frontend/designer/generators/parameters.test.ts`; the other tests of that folder take it along by themselves, with its defaults, its limits and random values: valid, no diagnostic, walls closed, every zone reached. Look at it with `npm run test:designer -- view-mazes start-build`.

**A ready-made design.** Write `tools/gallery/designs/<id>.ts` with `defineDesign()` (`tools/gallery/types.ts` says what it can hold, `helpers.ts` has the greys, looks and pieces of tasks that the others use). Then, from the repository's folder:

```sh
npm run gallery -- <id>             # the experiment, its images, the plan, the list
npm run gallery:pictures -- <id>    # the two photographs
npx vitest run test/frontend/designer/gallery
```

Look at both photographs in `public/experiments/<id>/`, open the design in the designer and walk through it. Say in `tasks.test.ts` or `worlds.test.ts` there what its task should do and how its worlds should change. If it asks for a choice, a place or a memory, add it to `habits.test.ts` with every trick an animal might find (with `SESSIONS=300` the test prints the figures for its table); if there is nothing to know, put it on the list there. A design that compares worlds goes into `COMPARED` in `light.test.ts`, one that relies on landmarks into the tests below it.

**A command.** Write the change as a function on a `Scope` in `core/` or `task/`, with a test in Node. Add an entry to `COMMANDS` in `app/commands.ts`; it is then in the command list and, with `keys`, on the keyboard and in the list of shortcuts. For a menu add its id to the list that is given to `commandMenu()` (`ui/shell/TopBar.vue`, `ui/world/menus.ts`); a button calls `ui.run(id)`. A new icon comes into `src/ui/icons.ts` through `tools/ui/icons.mjs`.

**A data sheet.** In the World workspace a sheet is a component with the props `target` and `width`, chosen in `SHEETS` of `ui/world/WorldSheet.vue` by the kind that `ui/world/things.ts` gives a thing. `useSheet(() => [props.target])` gives it the figures and the listeners of its fields. The sheet of a shape gives its drawing and its rows to `ShapeSheet`, which has everything else (`RoundSheet.vue` is a short example); any other sheet is made of `SheetHead`, `Remarks`, `Section`, `MeasureRow` and `PlaceRow` (`SpawnSheet.vue` is one). In the Task workspace a sheet is one of `ui/task/sheets/`, chosen in `ui/task/TaskSheet.vue` by what is picked. Look at it in both themes and at the widths 260 and 520.

**An action of the task.** [The task engine](../src/task/README.md#another-action) names the places; `test/frontend/task/everyAction.test.ts` notices one that a session would not record or that the Task workspace has no words for.

**A sky.** For a photograph add a line to `SKIES` in `tools/skies/convert.py`, put the original into the folder of originals as the head of that file says, and run it ([public/skies](../public/skies/README.md) says what the skies are like). The lines that are there stay as they are: experiments carry copies of these files, and the designer knows a sky of the library by its SHA-256. For a drawn sky add an entry to `CUE_SKIES` in `skies/cueSky.ts`. `test/frontend/designer/skies` checks both.

## Testing

```sh
npx vitest run test/frontend/designer test/frontend/experiment test/frontend/compiler test/frontend/task
npm run typecheck                               # TypeScript, and the Vue components of the designer
npm run test:designer                           # every scenario, into out/designer/
npm run test:designer -- task-worlds walk-task  # some of them
node test/e2e/designer/start.mjs                # the real program, unseen, about 20 s and a build
```

The unit tests run in Node. The scenarios of [test/designer](../test/designer/README.md) use the real page with real mouse and keyboard events in hidden windows and photograph it. Look at the pictures: a check finds what somebody thought of, a picture shows the rest. What only the program itself has, the harness cannot show: the window with the system's buttons, its dialogs, a page that crashes, quitting with unsaved work. For these the scenario `designer` of [test/e2e](../test/e2e/README.md) runs `electron/main.js` as it is.
