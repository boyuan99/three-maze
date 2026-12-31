# Adding scenes and experiments

A session needs two files, and nothing else has to be edited or listed:

- a **maze**, `public/mazes/<Name>/<Name>.json`: what the animal sees, and what stands in its way;
- an **experiment**, `experiments/<name>_experiment.py`: when a trial ends, and when water comes.

Copy the two examples below, change them, and run `npm run check:maze -- <Name>`, which names every mistake of the maze at once. The list of experiments in three-maze then has a line for yours: *Look* shows its maze, [*Rehearse*](#a-rehearsal) tries it without an animal, *Run* starts a session, and *End session* ends it. An edit of either file counts at the next start. This is v0.3, which runs the experiments today; [the last section](#the-same-task-in-v1) is about v1.

## Space

- Lengths are centimetres, angles radians (90° is 1.5708).
- x points to the right, y up and z backwards. The animal looks along −z, so what lies ahead has a negative z. Every trial begins at x 0, z 0, looking ahead, unless [the experiment](#the-experiment-file) names another place with `START`. `npm run check:maze` looks around x 0, z 0 in any case.
- The top of the floor is at y = 0. The eye is 3.7 above it, whatever the file says, and a wall must be higher to hide what is behind it; 10 is usual.
- The animal's body is a ball of 1 cm. Running, it squeezes through gaps of 0.6 cm and gets over steps of up to 0.5 cm, and when it is fast over anything lower than 1.5 cm.

## The maze file

`public/mazes/LCorridor/LCorridor.json`, an L-shaped corridor with a pillar:

```json
{
  "name": "L corridor",
  "description": "Two arms at a right angle, 20 cm wide: a pillar in the first, the reward at the end of the second",
  "camera": { "fov": 75, "position": { "x": 0, "y": 1.6, "z": 0 } },
  "lights": [{ "type": "ambient", "color": "#ffffff", "intensity": 2 },
    { "type": "directional", "color": "#ffffff", "intensity": 2, "position": { "x": 30, "y": 60, "z": 20 } }],
  "objects": [
    { "name": "firstFloor", "geometry": { "type": "box", "width": 26, "height": 1, "depth": 96 }, "position": { "x": 0, "y": -0.5, "z": -35 },
      "material": { "map": "assets/checks.png", "repeat": { "x": 2.6, "y": 9.6 } }, "physics": { "enabled": true, "type": "static" } },
    { "name": "secondFloor", "geometry": { "type": "box", "width": 60, "height": 1, "depth": 26 }, "position": { "x": 43, "y": -0.5, "z": -70 },
      "material": { "color": "#3060c0" }, "physics": { "enabled": true, "type": "static" } },
    { "name": "wallBehindStart", "geometry": { "type": "box", "width": 26, "height": 11, "depth": 3 }, "position": { "x": 0, "y": 4.5, "z": 11.5 },
      "material": { "color": "#c0c0c0" }, "physics": { "enabled": true, "type": "static" } },
    { "name": "leftWall", "geometry": { "type": "box", "width": 3, "height": 11, "depth": 90 }, "position": { "x": -11.5, "y": 4.5, "z": -35 },
      "material": { "color": "#c0c0c0" }, "physics": { "enabled": true, "type": "static" } },
    { "name": "rightWall", "geometry": { "type": "box", "width": 3, "height": 11, "depth": 70 }, "position": { "x": 11.5, "y": 4.5, "z": -25 },
      "material": { "color": "#c0c0c0" }, "physics": { "enabled": true, "type": "static" } },
    { "name": "farWall", "geometry": { "type": "box", "width": 86, "height": 11, "depth": 3 }, "position": { "x": 30, "y": 4.5, "z": -81.5 },
      "material": { "color": "#c0c0c0" }, "physics": { "enabled": true, "type": "static" } },
    { "name": "innerWall", "geometry": { "type": "box", "width": 60, "height": 11, "depth": 3 }, "position": { "x": 43, "y": 4.5, "z": -58.5 },
      "material": { "color": "#c0c0c0" }, "physics": { "enabled": true, "type": "static" } },
    { "name": "endWall", "geometry": { "type": "box", "width": 3, "height": 11, "depth": 20 }, "position": { "x": 71.5, "y": 4.5, "z": -70 },
      "material": { "color": "#3060c0" }, "physics": { "enabled": true, "type": "static" } },
    { "name": "pillar", "geometry": { "type": "cylinder", "radiusTop": 2, "radiusBottom": 2, "height": 11 }, "position": { "x": 4, "y": 4.5, "z": -30 },
      "material": { "color": "#c03030" }, "physics": { "enabled": true, "type": "static" } }
  ]
}
```

| Block | What counts in a session |
|---|---|
| the file | `name` and `objects` (both needed), `description`, `lights`, `skybox` (an EXR image all around, which also lights the maze), `camera` with `fov` (the vertical angle of view in degrees, 75) |
| an object | `geometry` (needed), `position` of its **middle**, `material`, `physics`, `name`, `rotation`, `castShadow`, `receiveShadow` |
| `geometry` | its `type` and every size of it: `box` with `width` (along x), `height`, `depth` (along z); upright `cylinder` with `radiusTop`, `radiusBottom`, `height`; `sphere` with `radius` (and `segments`, 32, for how smooth it looks). There is no other shape |
| `material` | `color`, `"#rrggbb"`; or `map`, a JPG, PNG or WebP image, with `repeat`: how many times it fits across and up each side; `roughness` and `metalness`, 0 to 1 |
| `physics` | `"enabled": true, "type": "static"` for an object that stands in the way; `friction` and `restitution` make hardly a difference |
| a light | `type`, `color`, `intensity`, `position`, `castShadow`. `ambient` comes from everywhere: alone, with 3.14, it shows each colour as written, but no edge between two walls of one colour. `directional` shines from its position towards 0, 0, 0, and its shadows fall only within 5 cm of that point. `point` fades with the square of the distance and ends at 50 cm: it needs an intensity of some hundreds |

- **What stands in the way needs `physics`.** Without it an object is a picture: the animal walks through it, and falls through a floor. With it, it stands in the way as it is drawn, turned or not. `npm run check:maze` cannot look for gaps in a maze with walls at odd angles: rehearse such a maze.
- **A wall holds the animal however thin it is and however fast the animal runs, if it is at least 1.5 cm high.** Let floor and walls meet, for the animal falls into a slot between them.
- **What the table does not name does nothing in a session, without a word**: `fog`, `renderer`, `player`, `controls`, the other keys of `camera`, a light's `distance` and `decay`, and keys of other formats such as `opacity`, `emissive` or `mass`. A key that begins with `_` is a note of yours.
- Floors have to touch but not overlap: two surfaces at the same height flicker, and in a slot of 0.6 cm a slow animal gets stuck.
- Paths of images start in the maze's folder. `/assets/Chess_Pattern.jpg` (28 by 18 checks) is there for every maze. Upper and lower case count.

## The experiment file

`experiments/l_corridor_experiment.py`:

```python
"""An L-shaped corridor with a pillar (public/mazes/LCorridor), and water at the end of the second arm."""

from backend.src.hallway_base import HallwayExperiment


class Experiment(HallwayExperiment):
    MAZE = 'LCorridor'
    SCENE_NAME = 'l_corridor'
    TRIAL_END_X = 55.0  # 15 before the wall at the end

    # What the operator can change while a session runs: name, unit, lowest and highest value. A pulse can end
    # 31 ms early, so 30 ms may not open the valve; 300 ms is the longest pulse in rigs/. The second arm
    # reaches from x = 10 to 70
    OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300),
                         'TRIAL_END_X': ('Trial ends at x', 'cm', 20, 65)}

    def trial_ended(self):
        return self.position[0] >= self.TRIAL_END_X
```

`MAZE` is the name of the maze's folder and file, not the `name` inside it, in quotes; several experiments can name the same one. `HallwayExperiment` does the rest: it reads the treadmill, moves the animal, writes the data, opens the valve and takes the animal back to the start. A file changes this with three methods and with settings, whose names are in capitals. The first two methods are asked for every sample, 20 times a second, `reward_ms` once at the end of a trial:

| Name | Without it | Meaning |
|---|---|---|
| `trial_ended(self)` | `TRIAL_END_Y` ahead of z 0 or behind it | returns `True`: the trial is over, water comes, and the animal goes back to the start |
| `trial_aborted(self)` | `False` | returns `True`: back to the start without water, and the trial does not count |
| `reward_ms(self)` | `WATER_DURATION_MS` | returns how long the valve opens; `return 0 if self.trial_number % 5 == 0 else 70` makes every fifth trial a probe without water |
| `TRIAL_END_Y`, `WATER_DURATION_MS` | `70.0`, `70` | cm and ms, for the two methods |
| `START`, `START_HEADING` | `(0.0, 0.0)`, `0.0` | where every trial begins, the first one too: x and z in cm, and radians to the left. With `self.START = (0, -30)` a method moves the next one |
| `SCENE_NAME` | the file's name | the last column of the data |
| `DATA_DIR` | three-maze-data in the folder of the user | the folder of the data. For a PC with a drive of its own for them [choose it in the control window](#on-another-pc) |
| `PORT`, `DAQ_DEVICE`, `DAQ_CHANNEL` | `'COM3'`, `'Dev1'`, `'ao0'` | the treadmill's Teensy; the output of the NI card that opens the valve. So with these |
| `ENCODER_TO_CM`, `YAW_PER_COUNT` | `0.0349`, `0.05` | cm and radians for one count of the treadmill |

- `self.position` is `[x, z, height, heading]`. The heading is 0 straight ahead and grows to the left. `self.trial_number` counts the trials that have ended: it is 0 during the first one, and 1 when `reward_ms` is asked for its water. What a task has to remember goes into attributes of its own: `last_side = None` in the class, `self.last_side = 'left'` in a method.
- A time limit is a `trial_aborted` that also starts the time anew, or it would abort at every sample from then on: `if (datetime.now() - self.trial_start_time).total_seconds() < 60: return False`, then `self.trial_start_time = datetime.now()`, then `return True`, with `from datetime import datetime` at the top of the file.
- A trial can end anywhere, also beside the start. At the start itself the next trial would end as it begins: a track that leads back there has to remember that the animal was away.
- For a maze with open edges inherit from `FallingHallwayExperiment` instead: it takes an animal that fell back to the start after 5 s. It does this in `trial_aborted`, so there `return super().trial_aborted()` has to stand where one of your own, such as a time limit, says `return False`.
- The next trial begins as soon as the water has been given. An experiment of v0.3 cannot pause, blank the screen or change an object during a session.
- Every start runs the file anew, with the files of `experiments/` that it imports (`from experiments import my_helpers`). An edit of any of them counts, and nothing that they hold is left of the last session: what the next one has to know goes into a file on the disk. What stands outside of the methods also runs when the control window describes the experiment, before any start.
- Settings such as `PORT`, `DATA_DIR` and `WATER_DURATION_MS` belong in your own class. What `__init__` or another method sets nobody knows before a start. `HallwayExperiment.WATER_DURATION_MS = 700` changes a class that all experiments share: the operator is warned of it, and it is put back before the next experiment.

### On another PC

Another PC gives the Teensy another port, has the card under another name, or keeps its data on a drive of their own. No file has to be changed for that. On the page of any experiment **Ball** has a menu with the ports of Windows, in which another one can be typed; **Data** one that asks for a folder; and the output beside **Water** one in which another is typed. What is chosen there holds on this PC for all experiments, also those of v1, until somebody chooses **As in the file**. It is marked as *chosen here*, and cannot be changed while a session runs. The data of rehearsals go into `rehearsals` below the chosen folder.

It counts for whatever an experiment opens by these four names, also if the file or its code sets them otherwise. One that opens a port, a file or an output with a line of its own, such as `serial.Serial('COM5')`, or that has a second valve on an output of its own, goes on as its file says, and the page tells so before the start ([Chosen for this PC](operator-console.md#chosen-for-this-pc)).

## What the operator can do meanwhile

While a session runs, the control window shows how it goes, and whoever watches can give water, put the animal back to the start, hold it, black out the picture and leave notes. This works with every experiment on `HallwayExperiment`. A file can offer two things more, both by name:

- **Settings**, numbers that the operator may change: `OPERATOR_SETTINGS`, as in the example above. A change counts from the next trial on, and a session can begin with other values than those of the file. Choose limits between which the task works at every value, and read a setting in the method that uses it: `BIG = 2 * WATER_DURATION_MS` in the class would stay as it was.
- **Actions**, methods that the operator may start: `OPERATOR_ACTIONS = {'start_probes': 'Five trials without water'}`, with `def start_probes(self):` in the class. Whatever the method changes counts at once.

Every step is kept with its time beside the data file, in `<the same name>.operator.jsonl`, and so is what was said of the animal before the start; the experiment knows nothing of it. [The operator's console](operator-console.md) has the rules and a whole example. One rule concerns every task: a reward longer than `MAX_REWARD_MS`, 1,000 ms, is taken for a slip. The valve stays closed, and the log and the operator are told why.

## Trying it without the rig

- `npm run check:maze -- <Name>` names every mistake of the maze, with its place in the file and what to do. `npm test` asks the same of every maze in the folder, and builds it.
- `.venv/Scripts/python -m pytest test/backend/test_valve_pulses.py` runs every experiment file for 11 s in a simulated session, after which the valve must be closed. To see trials end, copy `test/backend/test_l_corridor.py`, which walks an animal through the example.
- *Look* in the control window opens a window that shows the maze as a session draws it, from outside and from the start, and *Problems* lists what `npm run check:maze` finds.
- `npm run dev`, then `http://localhost:5173/test/render/host.html?maze=<Name>&mode=still`: the view from the start, as v1 draws it.

## A rehearsal

A rehearsal runs the experiment as a session does, before an animal is on the ball. Walls, falls, trial ends, rewards and the way back to the start all happen, and you move the animal. Water is only counted: a rehearsal cannot open the valve or the serial port, whatever is connected. *Rehearse* in the control window starts it; on a PC with one screen it gets a window beside the control window. A session and a rehearsal are never open together. An experiment of the scene designer is rehearsed with the same button and the same keys, but [the walker, the rig file and the data are others](running-v1-experiments.md#rehearsing).

`W` and `S` or the arrows up and down run ahead and back, the arrows left and right turn, `A` and `D` go sideways. The animal runs at 30 cm/s, with Shift at 50 and with `C` at 10, if the display runs at 60 Hz. After a click into the stimulus window the mouse turns it as well, until Escape gives the mouse back.

There it is as in a game: the next picture looks where the mouse has turned to, 8 pixels a degree, however fast the hand is, and W goes there. The ball follows. As in a session it gives a sample every 50 ms, on which the zones, the times and the rows of the data depend, and all that the mouse has turned is in the next one: so in the picture the mouse is ahead of the data for a moment, and once it rests both have the same heading. While the operator holds the animal, the mouse turns nothing. The control window has the keys only: a click on its picture of the rehearsal brings the animal's own window to the front, where another click takes the mouse.

The control window can also let a walker run, which knows nothing of the maze: it runs on, and turns away when it does not get on. It ends a trial within 3 s in the straight hallways and within 10 s in the L corridor.

- **The next session runs what you rehearsed**, unless a file has been edited since.
- **What a rehearsal cannot show**: that `PORT`, the DAQ settings or the calibration of the treadmill are wrong; and a task that waits for a lick, because nobody licks: that column of the data is always 0.
- The data file has the format of a session and lies in the folder `rehearsals` below `DATA_DIR`, or below the folder that is [chosen for this PC](#on-another-pc); so do files that the experiment itself puts into `self.DATA_DIR`. A file with a path of its own is written as in a session, and the log warns of it. A PC without the drive of `DATA_DIR` keeps them in the folder `data/rehearsals` of three-maze.
- In the log the experiment's name begins with `rehearsal_`, and so do the names of its data files. For each reward the log says how long the valve would have been open.
- An experiment that could open a device by itself is refused, with the reason: one that does not build on `hallway_base.py`, or that imports more than numpy and what Python has for computing, time and files. If a module that is refused opens no device, add it to `HARMLESS` in `backend/src/rehearsal.py`. The check reads the files: a device whose code hides from it, such as a port opened like a file with `open('COM4')`, it does not find.

## The data

`DATA_DIR`, or the folder that is [chosen for this PC](#on-another-pc), gets `<name>_experiment-<date>-<time>.txt`, with one row for each sample that got a frame before the next one came, separated by tabs, without a header: x; −z, the cm ahead of z 0; heading; two counts of the treadmill, to the left and forward; lick, 0 or 1; the treadmill's clock in µs; `SCENE_NAME`. A trial ends with a row at its last place, and the next begins with a row at the start; an aborted trial writes the same two. Which trials got water is not in the file but in the log, in the terminal that three-maze was started from. How much they got is in neither: if `reward_ms` varies, let it write that with `self.log(...)`. `<the same name>.renderer.jsonl` holds the frame rate, every 5 s, and when the picture was lost and came back.

## What goes wrong most often

| What you see | Why |
|---|---|
| the experiment is not on the list | its file is not in `experiments/`, or the name of the file begins with `_` |
| the list says that it cannot run | `MAZE` is missing, or it names no maze of `public/mazes` |
| the window says that the image of the sky cannot be loaded | the image of the `skybox` is not there, or is no EXR image |
| the window stays black | the operator has blacked out the picture |
| the maze from below | the animal falls: the floor has no `physics`, its top is not at y = 0, or there is none at `START` |
| the animal is outside | a wall without `physics`, a gap, or a wall lower than 1.5 cm |
| no trial ends | the place cannot be reached, for example because `TRIAL_END_Y` lies behind a wall |
| trials, but no water | the NI card was not found: the control window says that there is no valve, and the log `DAQ not available` |
| `Failed to load experiment` in the stimulus window | the control window says why, and what to do. With `could not open port`: the Teensy is not at this port, or another program holds it; with `cannot find the path`: there is no drive for the folder of the data. [Both are chosen in the control window](#on-another-pc); with `builds on ExperimentBase`: that class is gone, build yours on `HallwayExperiment`, as above; with the name of a Python file and a line: the mistake is there |
| the animal is too fast or too slow | the display does not run at 60 Hz, which v0.3 needs; a warning in the control window says so |

## The same task in v1

In v1 one file holds the maze and its task, and is checked before a session starts ([ADR-0005](adr/0005-experiment-file-format.md)). The L corridor is there as such a file, `public/experiments/l-corridor/l-corridor.experiment.json`: open **l_corridor** among the ready-made designs of the [scene designer](scene-designer-guide.md), in the family **From v0.3**, to walk through it and to change it. This is the file with one of its nine objects, and without lights and colours:

```json
{ "format": "three-maze-experiment", "version": "1.1", "units": { "length": "cm" }, "initialWorld": "corridor",
  "worlds": { "corridor": { "fall": "gravity", "spawns": { "start": { "position": [0, 0, 0], "heading": 0 } },
    "objects": [{ "type": "box", "id": "firstFloor", "size": [26, 1, 96], "position": [0, -0.5, -35] }],
    "zones": { "reward": { "position": [62.5, 5, -70], "size": [15, 10, 20], "edges": { "-x": { "var": "trialEndCm" } } } } } },
  "task": {
    "variables": {
      "rewardMs": { "initial": 70, "setting": { "label": "Reward", "unit": "ms", "min": 40, "max": 300, "applies": "nextTrial" } },
      "trialEndCm": { "initial": 55, "setting": { "label": "Trial ends at x", "unit": "cm", "min": 20, "max": 65, "applies": "nextTrial" } } },
    "stateMachine": { "initial": "run", "states": {
      "run": { "entry": [{ "trial": "start" }], "on": { "enter:reward": [{ "goto": "water" }] } },
      "water": {
        "entry": [{ "reward": { "durationMs": { "var": "rewardMs" } } }, { "trial": { "end": "rewarded" } },
          { "timer": { "start": "pulse", "durationMs": { "var": "rewardMs" } } }],
        "on": { "timer:pulse": [{ "do": [{ "teleport": "start" }], "goto": "run" }] } } } },
    "record": { "perTrial": ["rewardMs", "trialEndCm"] } } }
```

The world is what the [migrator](v0-migration.md) makes of the maze above. The task says what the class above says. The zone `reward` is where x is 55 or more, or as much as the operator has set: its side toward -x stands where the variable `trialEndCm` says. Whoever comes in gets 70 ms of water, or as much as the operator has set, and the trial ends. As soon as the valve has closed the animal is back at the start, where the state `run` begins the next trial, from which on a changed setting counts. [The page on the migrator](v0-migration.md#the-experiments) has the other three experiments, and what is not the same in v1.

`npm run dry-run -- <file>` says what is wrong with such a file, and lets a model animal run 100 trials of it without a window. v1 runs the file with its task, gives the water, and records every trial, so far with an animal on a simulated treadmill only: [how an experiment runs](running-v1-experiments.md), and [what is still missing](architecture.md#what-v1-can-do-today). The limits for its scenes are in [movement and collision limits](movement-and-collision-limits.md); a rig is described in a [rig file](rig-file-v1.md).
