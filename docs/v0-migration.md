# From v0 mazes to experiment files

The mazes of v0.3 ("v0": `public/mazes/*.json`) have no schema, no unit and no task. An experiment file ([ADR-0005](adr/0005-experiment-file-format.md)) has all three. This page says what the migrator makes of a v0 maze, what changes on the way, what to know about each of the six shipped mazes, and how the Python experiments that run in them are said in v1.

```bash
npm.cmd run migrate:v0 -- public/mazes/Hallway04/Hallway04.json --units cm
```

writes `Hallway04.experiment.json` next to the maze, where its image paths stay valid, and prints the notes. `--out <file>` writes elsewhere; `--force` replaces a file that says something else. The scene designer opens a v0 maze through the same code (`src/compat/v0/migrate.ts`).

`--units` is required, because a v0 file does not state its unit. The shipped mazes are in cm: the encoder calibration of v0.3's experiments converts counts to cm.

## What is written

The migrator writes what v0.3's *experiment scene* drew and collided, which is not always what the v0 file says ([quirks](../src/compat/v0/README.md#quirks-reproduced)).

| v0 | Experiment file |
|---|---|
| `name`, `description` | `meta.title`, `meta.description`; the id of the world (`Hallway Scene V4` becomes `hallwaySceneV4`) |
| `{x, y, z}`, radians | `[x, y, z]`; degrees, as `yaw` for a turn about the vertical axis alone, else as `rotation`; an angle typed to a few digits, such as 1.5708, is the whole degrees it stands for |
| an object's `name` | its `id`; a name that is no valid id, or is used twice, gives an id made from it and stays as the `label` |
| `box`, `sphere`, `cylinder` | the same; a size of 0 or none is 1, as v0.3 drew it; a cone keeps its top radius, which v0.3 collided with |
| `material`, one per object | one material per look, `shading: "standard"`, named after the objects that share it, their image or their colour |
| colours as integers | `"#rrggbb"`; 0 is `"#ffffff"`, because v0.3 drew it white |
| `map` and `repeat` | a texture with `period`, the length one image covers on the largest faces; without `repeat` the image covers every face once |
| `physics.enabled` | a collider, the default; otherwise `collider: "none"` |
| `lights` | each light once; point lights with the range 50 and the decay 2 that v0.3 gave them all; the two lights v0.3 added where a maze has none |
| `skybox`, `fog` | `environment`; the sky goes on lighting the objects |
| the start | spawn `start` at the origin, or beside it if something is in the animal's way there; heading 0; `fall: "gravity"` |

## What changes

Each of these gives a note where it happens.

- **Shadows are off.** v0.3 always drew them. A directional light keeps its `castShadow`, which takes effect with `renderer.shadows: true`; point lights cast none any more.
- **The colours of images are decoded as sRGB.** v0.3 used them undecoded, which made every shade between black and white too light. A pattern of pure black and white looks the same. An image that is to look as before has to be encoded once more; [the experiments](#what-the-animal-sees) that come with the program have such a one.
- **An image has one scale on all faces of an object.** v0.3 stretched it to fit each face, so the thin sides of a wall looked different from its front. In the shipped mazes this changes only faces that cannot be seen from inside: the tops and bottoms of the walls and the outer sides of the floors (seen in Hallway02 and Hallway_fog, which have no walls, by an animal that falls off).
- **Colliders stand where their objects are drawn.** v0.3's ignored rotation. No shipped maze turns an object.
- **Nothing moves.** A dynamic body becomes a fixed one where it is drawn.
- **The start may stand beside the origin.** v0.3's animal was a ball 1 cm high, and what fell on it was pushed aside. The animal now reaches 4.15 cm above its feet ([limits](movement-and-collision-limits.md)), nothing gives way to it, and with an object in its body it could not move at all. If one stands at the origin, the start is the nearest place where the animal can stand, straight ahead if that is free. Example01 is the only shipped maze for which it is: its ball hangs over the origin.
- **Fog is seen.** v0.3 drew it in its gallery but not in the experiment scene.

## Notes

A note has a severity, a place in the v0 file (a JSON Pointer) and a sentence. A *warning* means that the result looks or behaves differently from v0.3 or from what the v0 file says, or that something that counts is left out. An *info* is an assumption, or a key that changed nothing in v0.3's experiment scene. An *error* means that the maze could not be converted: it is no v0 maze, or a value in it could not have worked in v0.3. The tool then writes nothing and ends with exit code 1.

Every key that is left out has a note, whether v0.3 knew the key or not.

## The shipped mazes

Their experiment files are next to them (`Hallway04/Hallway04.experiment.json`, `Example01.experiment.json`, ...). `LCorridor`, the example for [new mazes](adding-scenes-and-experiments.md), came after these six and has none. `test/frontend/compat` checks on every run that each of them is what the migrator writes now, is valid and compiles without an error; that its shapes, places, colours, images and lights are those v0.3 drew; that it collides at 120,000 random points as v0.3 did; and that, written back as a v0 maze, it gives v0.3's own loader the scene it had. The tables below are checked too. Drawn once side by side by the render host (Electron 44.7, 2026-12-24, seven views from floor level in each maze, without Hallway_fog's fog), the v0 mazes and their experiment files gave the same pictures, pixel by pixel.

Warnings (`*` stands for the numbers of the objects or lights concerned):

| Place in the v0 file | Note | Mazes |
|---|---|---|
| `/lights/*/castShadow` | v0.3 drew this light's shadows. They are off now: Shadows, on the sheet of the world, switches them on. | Example01, Hallway02, Hallway_fog |
| `/objects/*/physics/type` | v0.3's collider for this object fell and could be pushed, while the drawn object stayed. It is fixed now, where the object is drawn. | Example01 |
| `/objects/*` | The object is where the animal stood in v0.3, at the origin. Its body is taller now (4.15 cm), and nothing gives way to it, so that it could not move there. It starts at the nearest free place, (0, 0, -1.1). | Example01 |
| `/lights/*/castShadow` | v0.3 drew this point light's shadows. Point lights cast none now. | Hallway01, Hallway04, HallwaySerialMigrated |
| `/objects/*/material/map` | The colours of images are decoded as sRGB now. v0.3 did not decode them, so it drew every shade between black and white too light. | Hallway01, Hallway02, Hallway04, HallwaySerialMigrated, Hallway_fog |
| `/objects/*/material/repeat` | One image covers 100 × 100 cm on every face now, as v0.3 drew it on the largest faces (+Y and -Y). v0.3 stretched it on the others: 700 × 0.714 on +X and -X. | Hallway01 |
| `/objects/*/material/repeat` | One image covers 100 × 100 cm on every face now, as v0.3 drew it on the largest faces (+X and -X). v0.3 stretched it on the others: 0.714 × 1400 on +Y and -Y. | Hallway01, Hallway04 |
| `/objects/*/material/repeat` | One image covers 100 × 100 cm on every face now, as v0.3 drew it on the largest faces (+Y and -Y). v0.3 stretched it on the others: 350 × 0.714 on +X and -X. | Hallway02, Hallway04, Hallway_fog |
| `/lights/*/distance` | The file says distance 60, but v0.3's experiment scene gave every point light 50, which is written. | HallwaySerialMigrated |
| `/objects/*/material/repeat` | One image covers 100 × 100 cm on every face now, as v0.3 drew it on the largest faces (+Y and -Y). v0.3 stretched it on the others: 1000 × 0.5 on +X and -X. | HallwaySerialMigrated |
| `/objects/*/material/repeat` | One image covers 100 × 100 cm on every face now, as v0.3 drew it on the largest faces (+X and -X). v0.3 stretched it on the others: 0.5 × 2000 on +Y and -Y. | HallwaySerialMigrated |
| `/fog` | v0.3's experiment scene did not draw this fog, only its gallery did. It is kept, so it is seen now: set Fog to Off on the sheet of the world for what the animal saw. | Hallway_fog |

Infos:

| Place in the v0 file | Note | Mazes |
|---|---|---|
| the maze | Lengths are read as cm: a v0 file does not state its unit. | all six |
| the maze | The animal falls off open edges, as in v0.3, but at -981 cm/s² instead of -500. | all six |
| the maze | A v0 maze has no task: a Python experiment ran it. Zones and a task are still to be added. | all six |
| `/camera/position` | Left out: the camera position (5, 5, 5). v0.3's experiment scene ignored it and put the eye 3.7 above the floor; the eye height now comes from the rig file. | Example01 |
| `/camera/fov` | Left out: the projection belongs to the display now, not to the experiment. It is 75 degrees, as in v0.3. | all six |
| `/renderer` | Left out: v0.3's experiment scene ignored it. An experiment has settings of its own for the picture. | all six |
| `/lights` | Each light is written once, as v0.3's experiment scene drew it. The gallery and the physics tab added every light twice, so they looked brighter. | all six |
| `/objects/*/receiveShadow`, `/objects/*/castShadow` | Left out: an object no longer says whether it casts or receives shadows. | all six |
| `/objects/*/physics/shape` | Left out: a collider always has its object's own shape and size, as in v0.3's experiment scene. | Example01, HallwaySerialMigrated |
| `/objects/*/physics/friction`, `/objects/*/physics/restitution` | Left out: the animal is moved by measured displacements, not by forces, so it has no effect. | Example01 |
| `/objects/*/geometry/segments` | Left out: how finely a ball is drawn is up to the renderer. | Example01 |
| `/camera/position` | Left out: the camera position (0, 2, 0). v0.3's experiment scene ignored it and put the eye 3.7 above the floor; the eye height now comes from the rig file. | Hallway01, Hallway04 |
| `/camera/near`, `/camera/far` | Left out: v0.3's experiment scene ignored it. It drew from 0.1 to 1000, as is drawn now. | Hallway01, Hallway02, Hallway04, HallwaySerialMigrated, Hallway_fog |
| `/player`, `/controls` | Left out: only v0.3's physics tab read it, not its experiment scene. | Hallway01, Hallway02, Hallway04, HallwaySerialMigrated, Hallway_fog |
| the maze | The animal starts at the origin facing -Z, as in v0.3's experiment scene. | Hallway01, Hallway02, Hallway04, HallwaySerialMigrated, Hallway_fog |
| `/camera/position` | Left out: the camera position (0, 5, 0). v0.3's experiment scene ignored it and put the eye 3.7 above the floor; the eye height now comes from the rig file. | Hallway02, Hallway_fog |
| `/skybox` | The sky also lights the objects, as in v0.3. | Hallway02, Hallway_fog |
| `/camera/position` | Left out: the camera position (0, 4, 0). v0.3's experiment scene ignored it and put the eye 3.7 above the floor; the eye height now comes from the rig file. | HallwaySerialMigrated |

One thing that no note says: the blue end sections of **HallwaySerialMigrated** lie behind its end walls, so the animal never saw them.

## The experiments

The maze is half of an experiment of v0.3; the other half is a Python class. The four that the lab runs are there as experiments of v1, ready-made designs in the family *From v0.3* of the scene designer:

| Python file in `experiments/` | Ready-made design | Experiment file |
|---|---|---|
| `hallway01_experiment.py` | hallway01 | `public/experiments/hallway01/hallway01.experiment.json` |
| `hallway02_experiment.py` | hallway02 | `public/experiments/hallway02/hallway02.experiment.json` |
| `hallway04_experiment.py` | hallway04 | `public/experiments/hallway04/hallway04.experiment.json` |
| `l_corridor_experiment.py` | l_corridor | `public/experiments/l-corridor/l-corridor.experiment.json` |

The world of each is what the migrator makes of its maze, as described above, and it is put right where the animal would see something else ([below](#what-the-animal-sees)). hallway02 has the `gravity` of v0.3 besides, -500 cm/s², because an animal falls there. This is what the classes do (`backend/src/hallway_base.py`), and how the file says it:

| In the Python class | In the experiment file |
|---|---|
| `START`, `START_HEADING`: every trial begins at x 0, z 0, looking along -z | the spawn point `start` |
| `trial_ended()`: 70 cm ahead of the start or behind it (`TRIAL_END_Y`) | the events `enter:rewardAhead` and `enter:rewardBehind`: these zones lie over the blue floors, which begin there |
| the same in the L corridor: x is 55 or more (`TRIAL_END_X`) | the event `enter:reward`: this zone reaches from x 55 to the wall at the end |
| the valve opens for 70 ms (`WATER_DURATION_MS`), and the trial counts | in the state `water`: `{"reward": {"durationMs": {"var": "rewardMs"}}}`, `{"trial": {"end": "rewarded"}}` |
| the operator can change the pulse and the line, from the next trial on, and choose both before a session (`OPERATOR_SETTINGS`) | the variables `rewardMs` and `trialEndCm` have a `setting` with the same words and limits and `"applies": "nextTrial"`; the zones have `edges` that stand where `trialEndCm` says |
| the animal is back at the start once the valve has closed, and the next trial begins at once. What it runs until then is lost | the timer `pulse`, as long as the reward (`durationMs`), then `{"teleport": "start"}`; whoever enters the state `run` starts a trial (in hallway02 `begin`) |
| `trial_aborted()` in `FallingHallwayExperiment`: who has sunk by 0.3 cm falls | the event `enter:below`: the zone `below` is all that is under the floor and begins as far down, because the animal still stands, 0.27 cm lower, when its middle is half a cm beyond an edge. Like the two ends it reaches 10 cm beyond the floor on every side |
| who falls no longer moves by running | `{"freeze": true}` as the state `falling` is entered |
| back at the start after 5 s (`FALL_RESET_TIME`), without water, and the same trial goes on | the timer `fall`, then `{"teleport": "start"}` and `{"freeze": false}`, back to the state `run`, which starts no trial |
| how often the animal fell, in the log and for the operator | the variable `falls`, which begins at 0 with every trial. It is in `trials.tsv` for each (`record.perTrial`), and the operator sees it, as well as each fall and their number |
| an operator who puts a falling animal back to the start ends the fall | the event `exit:below`: the zone is 80 m deep, and nobody falls through it in 5 s |
| the step that leads over an edge can lead over the line as well: then there is water | in hallway02 `rewardAhead` and `rewardBehind` reach down below the floor, and the state `falling` listens to them, too |
| a session goes on until somebody ends it | the task has no `end` |

`test/frontend/designer/gallery/v03.test.ts` lets both have the same ways of the animal and the same steps of an operator, and they do the same at the same samples: trials, pulses and how long they are, falls, when the animal is held and when it is back, and from when on a setting counts. `test/frontend/control/withRuntime.test.ts` has an operator work all four in the rig runtime. What is different, on purpose or because it is so small:

- **The animal gets as far as the ball has turned,** at every speed and every frame rate. In v0.3 that is so [at 60 frames a second only](architecture.md#v03-from-the-ball-to-the-screen), and it cuts what is faster than 100 cm/s ahead or to the side. This is what v1 is for.
- **What is due happens with a sample.** The valve closes between two samples. v0.3 puts the animal back then, so the next sample moves it from the start; v1 puts it back with this sample, whose step is lost as well: 4 ms at 250 samples a second, 50 ms with the Teensy of v0.3.
- **5 s are 5 s.** With a sample every 50 ms the animal is back with the 100th after the fall. v0.3 waits for more than 5 s, by the clock of the PC, so there it is the 101st, or now and then the 100th.
- **Back to start while the valve is open** is done at once in v1, and once more at the end of the pulse. In v0.3 it is one with the way back after the pulse. In neither is there water or a trial for it.
- **The rig file has a say about water.** v0.3 gives water by hand at most twice a second, and not while the valve is open. In v1 the rig file says how far two pulses are apart (`safety.reward.minIntervalMs`), how long one may be and how much a session may give. A reward that comes too soon after water by hand is given in both, after the pulse before it. v0.3 puts the animal back after that; v1 does not wait, so the valve can open when the animal is at the start again.

### What the animal sees

The new experiments look the same as the old ones. `test/render/sameLook.mjs` draws both through the code of their own windows, at 1920 × 1080, from 19 to 24 places in each maze, and compares every pixel ([more](../test/render/README.md#the-experiments-of-v03-and-their-new-versions)). These are the worst places, on an NVIDIA RTX 5070 (2026-12-30), beside those of the files as the migrator writes them:

| | The largest difference, of 255 | Pixels off by more than 2 | by more than 8 | As migrated |
|---|---|---|---|---|
| Hallway01 | 3 | 0.001 % | none | 35; 63 %; 3.5 % |
| Hallway02, on the floor | 4 | 0.03 % | none | 81; 23 %; 22 % |
| Hallway02, past the edge and in the fall | 195 | 3.4 % | 2.5 % | 208; 28 %; 28 % |
| Hallway04 | 25, one pixel | 0.0001 % | one pixel | 35; 60 %; 3.6 % |
| L corridor | 1 | none | none | 1; none; none |

At 400 places more in each maze, drawn by chance on the floor, at most 0.04 % of the pixels were off by more than 2, and 0.001 % by more than 8; at 250 more past the edge of Hallway02 at most 4.7 % and 3.7 %. Nearly all of them lie on the edges of the squares, where the graphics card mixes smaller copies of the image, which are rounded to 8 bits in both programs, but not to the same steps. The generator (`tools/gallery/designs/_v03.ts`) puts two things right that the migrator leaves as v1 has them:

- **The shades of the images.** `Chess_Pattern.jpg` has no black: its dark squares are 3 of 255, which v0.3 took for light, so that they are seen as a dark grey. The designs have `Chess_Pattern.png` in its place, the same pixels with their values encoded once, so that decoding them gives the light of v0.3. `checks.png` of the L corridor is pure black and white and stays as it is.
- **The sides of the floor of Hallway02.** An animal at the edge or in the fall sees them, and v0.3 had stretched the squares to stripes there. Two panels, 0.012 mm before the sides, have these stripes. The gap moves them by up to a pixel or two, which is all that differs past the edge.

Nothing had to be done about the shadows. The lamps of Hallway01 and Hallway04 cast them in v0.3, but from within the walls nobody can see one: at 2000 places drawn by chance, with and without them, at most 51 of the 2 million pixels differed, by 1 of 255. In Hallway02 nothing casts a shadow, and in the L corridor no light does.

What is not the same:

- **The height of the eye.** In v1 it is what the rig file says, 3.7 cm, and does not move. In v0.3 the ball that is the animal sinks into the floor a little: the eye is at 3.685 cm at rest, and between 3.63 and 3.67 cm while it runs at 20 cm/s. So the pattern of the floor lies lower in v1, at the lower edge of 1080 rows by 2 pixels at rest and by 4 to 10 while it runs, 20 cm ahead by a quarter of that, and the horizon stays where it is. The comparison puts both eyes at the same height.
- **A display that Windows scales** (125 % and the like). v1 draws every pixel of it, v0.3 a smaller picture that is enlarged and so a little blurred. At 100 % there is no difference.

## Back to a v0 maze

`exportV0()` (`src/compat/v0/exportV0.ts`) writes a compiled experiment as a maze that the scenes of v0.3 load, with notes of the same kind. The program does not use it as it is: `src/services/mazeText.ts` fits the result to the stimulus window, which lets the sky light everything and takes the numbers of an image for light. *Import a maze* in the list of the control window goes that way, and so do *Use it with a Python experiment (v0.3)* and *Export for an older program (v0 maze)* of the scene designer (`src/designer/ui/shell/program.ts`). A v0 maze is one world, so of an experiment with several it writes one, the one a session starts in or the one it is asked for (`exportV0(ir, { world })`), and a note says which are left out. Lengths are in cm. A box that stands across, like half the walls of a T-maze, is written unrotated with its sizes swapped, because v0.3's colliders ignore rotation; an object at any other angle is drawn right and collided wrong, and a warning says so. Black is written as 1, since v0.3 draws colour 0 white. If nothing in the experiment is lit, one ambient light of intensity pi makes v0.3 show every colour as it is. The task, zones, further spawns, the starting position and heading, and `fall: "none"` have no place in a v0 maze: a Python experiment has to do their work. Nor has the `yaw` of a sky: v0.3 shows the sky as its image has it.
