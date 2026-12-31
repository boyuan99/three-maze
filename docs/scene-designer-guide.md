# Scene designer: a guide

The scene designer is where you build the places of an experiment and the task the animal does in them. You can start from a ready-made design, from a maze made of your own numbers, or from nothing. You see the maze as a model and as the animal sees it, you can walk through it, and an automatic walker can run a hundred trials in a few seconds. None of this needs the rig.

What you make is one file, the *experiment*, with a folder of images beside it. The designer runs all of it, and so does the program at the rig: [Running it at the rig](#running-it-at-the-rig).

Words in **bold** stand on the screen. Keys and mouse are [at the end](#keys-and-mouse).

## The window

Press **Scene designer** at the top of the window of three-maze. The first page shows the **Ready-made designs** and, below them, **Build your own**. On the left are **Empty world**, **Open a file** and the experiments you used last.

An open experiment has three workspaces, named at the top:

| | What you do there |
|---|---|
| **World** | build the maze: walls, floors, cues, lights, sky, zones |
| **Task** | say what is rewarded, when a trial begins and ends, when the world changes |
| **File** | read the experiment as text, or change it there |

On the left is a list of what there is, in the middle the drawing, on the right the *data sheet* of the thing you have selected. With nothing selected, the sheet is about the world as a whole.

Three things help from the first minute:

- Ctrl+Z takes back any step, up to 300 of them. Try things out.
- Ctrl+K finds everything the program can do. Type *mirror*, *sky* or *repeat*.
- A number field also takes a sum (`120/3`), another unit (`1.2 m`), a change (`+=5`), or a drag to the side.

**Light**, **Dark** or **As the system** at the lower left of the first page holds for all windows of the program. In an open experiment it is under **Appearance** in the file menu, which opens with a press on the name of the experiment, at the upper left. While a session runs at the same time, the designer draws its picture less often, about 20 times a second, because the picture of the animal comes first.

## Change a ready-made design

1. Press a design on the first page, for example **T-maze, delayed alternation**. The panel on the right says what it is for and shows its plan; **What the animal sees** shows it from inside.
2. Press **Open this design**. A double press on the design does the same at once.
3. Press a wall. Its data sheet shows its **Length**, **Height** and **Thickness**, and under **Surface** its material and pattern. Type another height.
4. Press **Walk** at the top. Hold W to run; press in the picture and move the mouse to turn; Esc leaves.
5. Press **Save** and choose a new folder. The ready-made design itself stays as it was.

The designs come in families. Their names stand in a row above them, or in a list where the window has no room for the row. Two families are special:

- **From v0.3** has the four experiments that are written in Python, each in its own maze and with its task: **hallway01**, **hallway02**, **hallway04** and **l_corridor**. They do the same as before, sample by sample, and offer the operator the same settings; [this page](v0-migration.md#the-experiments) names the few differences.
- **For the rig** has **Valve calibration**, which is not for an animal: 100 pulses of the valve into a cup, to be weighed. [Rig file v1](rig-file-v1.md#the-valve) says what to do with the result.

## Build a T-maze from your own numbers

1. Under **Build your own**, press the T-maze. Its numbers are on the right, with its plan drawn to scale.
2. Type your lengths, for example **Stem length** 120, **Arm length** 45, **Corridor width** 8. The plan follows at once. A number that does not fit is corrected, and a line says so.
3. Under **Look**, choose the patterns. **Left arm** and **Right arm** have their own, so that the animal can tell the sides apart.
4. Leave **Task** on. You get an alternation task with a goal zone in each arm, a reward of 70 ms, 2 s of black between the trials, 10 trials of shaping and 100 of alternation. All of these are fields too.
5. Press **Create the T-maze**.

The **S-shaped track** folds a long way into lanes with round bends, or lets it wind ahead like a slalom. The line under its name says how long the way is. In the bends level stripes run on without a seam; for a pattern with upright edges a note says if it is cut, and how long a piece of wall is. All lanes look alike. Where the animal should tell them apart, press a wall of one lane, choose **Only here** and give it another pattern.

To come back to these numbers, right-click an empty place and choose **Change the maze parameters**. This works only while nothing in that world has been changed by hand, so settle the lengths first.

## Walls, floors and things

Every drawing tool has a letter. For walls press W, click the first corner, then the next ones; type a number for an exact length; Enter ends. The length runs along the middle of the wall: at a corner one wall is half a thickness longer in the list, and the other shorter. A maze needs a floor (F, drag a rectangle).

- Drag a thing to move it; pull its handles to change its length or height. It snaps to the grid and to its neighbours. Hold Alt if it should not. When you pull the end of a wall, the walls that meet there go with it; hold Ctrl and they stay.
- Right-click a thing for everything else, such as **Mirror a copy to the other side** and **Repeat in a row or a ring**.
- The plus beside the search field has **Insert a maze part**: a corridor, a wall with a doorway, pillars, steps or a row of cue panels.
- The cube at the upper right shows from where you look. Press a face, an edge or a corner of it to look from there, or drag it as if you had the maze in your hand. What you look at stays in the middle, and what is selected stays in the view. With the mouse at the cube a small house appears beside it: it goes back to the first look, with everything in view.
- In the view from above, two curved arrows appear there, too. They turn the picture by a quarter, so that a long track lies across the screen.
- If the view jumps to another side instead of turning there, Windows is set to show no animations. **Always turn the view smoothly**, under **Appearance** in the file menu, makes it turn all the same.
- The words above the drawing say from where you look, too: **Perspective** or, without it, **Top**, **Front** and **Right**, where lengths are exact. Pressed again, **Front** is **Back** and **Right** is **Left**.
- Beside them you choose the look: **Studio** is easy to build in, **Stimulus** has the colours, the patterns and the light of the display. What the animal sees of it you find with **Walk**.

Lengths are in centimetres; **Lengths** in the file menu changes the unit. The eye of the animal is 3.7 cm above the floor.

## Cues and patterns

A pattern has a true size in centimetres, and the size decides whether the animal can see it. A mouse resolves about 0.5 cycles per degree, a Long-Evans rat about 1 (Prusky, West & Douglas 2000), an albino rat about half as much (Prusky et al. 2002). A grating that is plain to you may be even grey to a mouse.

1. Press a wall. Under **Surface** choose a kind in the row **Pattern**, then its **Period** (the length of one repeat) and its colours.
2. Read the line under the small curve. For a 4 cm grating it says: "A mouse resolves the bars on a side wall up to 23 cm ahead". For a 10 cm checkerboard it is 37 cm. Press the underlined words to ask about a rat, or about a wall straight ahead.
3. If two patterns should differ in nothing but the pattern, give both the same **Mean light**. On a display a mouse tells cues apart by how light they are, not by their colour, and red gives it next to no light. Where a pattern is another one to the animal than to you, **To a mouse** under **Contrast** and **Mean light** says how much is left of it.
4. To see it as the animal does, open **Materials** at the bottom and double-click the material. The window shows it on the walls of a corridor, **Sharp** and **As a mouse resolves it**.
5. The floor is a cue, too. Dots, clouds and stones lie in a fixed order and show which way is which, right at the animal's feet. Where only far landmarks may tell the arms of a maze apart, take squares or a plain floor. And put no landmark right behind the arm with the reward: to run to it takes no knowledge of the place.

Several walls can share one material; then a change changes them all. The sheet says so ("also on stemRight"), and **Only here** gives this wall a copy of its own.

A cue panel (P) is a flat picture on a wall. For a picture of your own, press **Image from a file** under **Materials** and drag the new material onto the panel or the wall.

A new material looks the same everywhere, whatever lamps there are. If a surface should be shaded, choose **Matt, needs lights** on the sheet of its material and place a light (L).

## Skies

In an open maze the sky gives the far landmarks. Click an empty place, then **Choose a sky** on the data sheet.

- **Photographs**: open skies, landscapes, cities and rooms, by day, at dusk and at night. A line says what each gives an animal, for example "one strong direction cue".
- **Drawn**: an even grey as the control, one cue card, four landmarks, a skyline, stars. You can move and change every landmark.
- **From a file**: your own panorama, as an EXR image.

Walls hide much of it; the window says how much of the sky is seen from the start. **Sky turned** on the data sheet rotates all landmarks together, for a cue rotation.

## Zones and spawn points

A *zone* is a box in which the task notices the animal. Press Z and click into a corridor: the zone fills it from wall to wall. Make it at least 7.05 cm deep. The rig looks 20 times a second, so an animal at full speed can cross a thinner one unnoticed. **Crossing it** on its data sheet tells you how it stands. Below that are **Give a reward here** and **Switch the world here**, the shortest ways to put the zone to work.

A *spawn point* is a place where the animal can be put. Press N, then press on the floor and drag to where the animal should look. The one called `start` is always there: every session begins at it.

## The task as a picture

In the Task workspace the task is a drawing. Each block is a *state*: what is going on now, such as choosing or waiting. Each line leads to the next state. On it stands what has to happen (the animal enters `goalLeft`, a timer runs out), sometimes under a condition, and what is done then (a reward, the end of the trial).

- A world without a task offers some to begin with: **A reward at the end**, **Alternation**, **One side is right**, **Free running**. Most of them need a zone or two first.
- Press a state or a line to change it on its data sheet: the reward in ms, the length of a timer, the outcome of the trial.
- Point at a state and drag one of the small grips at its edge to another state: a new line. Double-click the paper for a new state.

With nothing selected the data sheet is about the whole task. **A session ends** says when it is over: when the blocks are done, after a number of trials, or after a time. **Rehearsed** says how long a session takes if the animal runs at the speed you set there, and in which state the task gets stuck, if it does. **Recorded with every trial** says what goes into the table of trials.

## Trials and blocks

The strip below the drawing shows the trials.

- A *block* is a number of trials with the same settings. The T-maze has two: `shaping`, 10 trials in which both sides are rewarded, and `alternation`, 100 trials in which the animal has to alternate. Change the numbers in the strip.
- A *parameter* is a value that a block gives to its trials, such as `rule` in the T-maze. It can also have a value of its own in every world, such as the side that is right there. Give it these values on its data sheet, and take the value of the block away with the cross beside it, because the value of a block goes first.
- A *factor* is drawn anew for every trial: from a range, by chance, or every value equally often. For the last of these, **At most in a row** keeps one value from coming six or eight times one after another. Many labs allow three. It has a price. With two values the next trial is then more often a change than not, about 57 times in 100 if three in a row are allowed and 54 times if four are, and an animal that always changes sides gains by that.

The order of the trials is chosen on the data sheet of the task, which opens with a press on **Trials**, at the left end of the strip. If anything is drawn for the trials, **Every session** stands there and has:

- **A new order**: every session draws its own, so an animal cannot learn the order instead of the task. A new experiment has this. What the designer shows and rehearses is one example, drawn from the **Seed** in the file. The control window says after a session which seed that session had, and `session.json` in its folder has it under `compiled`.
- **This order**: every session has the order of the seed in the file, on every day and for every animal. Choose it to compare animals trial by trial. To give one animal the sequence that another one had, type the seed from the record of that session. The die draws another seed.

A file from before this choice existed goes on with **This order** until you change it.

## What the operator can change and press

Whoever runs your experiment does not open the designer. What they can change or press during a session is a part of the experiment:

- A *setting* is a number that the operator can change, such as the size of the reward or the longest trial. Press the small arrow beside the number on its data sheet and choose **A new setting**, then press its name in the list, under **Variables**. Or press a variable that is there and choose **Yes** beside **Can change it**. Say what it is **Called**, its **Unit**, and the **Lowest** and the **Highest** value. The operator cannot go beyond these; the task can. **A change counts** *At once*, or from the *Next trial* on, as in v0.3: then no trial has two values of it.
- A *button* does what you give it to do: five trials without water, a reward by hand, back to the start. Press the plus beside **Buttons** in the list, choose the first thing it does, and write what it **Says**. It can do all that a state can do, whatever state the task is in. What cannot be done just then, such as ending a trial between two trials, is left out.

Where a ready-made design gives an animal rewards of one size only, that size is the setting **Reward**, from 20 to 300 ms.

In the four designs *From v0.3* the operator can also move the line at which a trial ends (**Trial ends at**), as in their Python files, and all changes count from the next trial on. There the side of a zone stands where the setting says: the data sheet of the zone tells it under **Moved by a setting**, that of the setting under **Moves**. Such a zone stays on its line when it is moved or stretched, and follows if the setting starts at another number. To give a zone of one's own such a side, write it in the **File** workspace, for example `"edges": {"+z": {"var": "trialEndCm", "times": -1}}`.

In **Walk**, the button with the two sliders has the settings and the buttons, so that you can try them; an experiment without any has no such button. At the rig the control window asks for the settings before the start, below the animal, and has them under **Task** while a session runs. The buttons stand there among the steps, in the order of the file: the first two or three where there is room, all of them by Ctrl Shift 1 to 9 and in the menu. What the variable **Starts as** is what every session begins with if nobody types another value.

## Several worlds

One experiment can have several worlds: the same track with other walls, a new room, day and night. They share one task. The ready-made designs under **Several worlds** are finished examples, and so are **S-shaped track and its mirror image** and **Rule reversal**.

For your own, click an empty place and press **Switch worlds** on the data sheet. As long as there is only one world, it first asks for the second: **Duplicate**, for a copy to change, which leads on to the rule, or **Generate another maze**. After the second you are in the new world: press the one you came from in the list, then **Add a rule**. The list on the left shows the worlds. Press one to work on it, and double-click its name to change it (only the letters a to z, digits and `_`).

The task knows a zone by its name, in every world. A copy has the same names; another kind of maze has others, such as `rewardFar` in a linear track where the T-maze has `goalLeft`. Then there is no reward in that world, and the task stops there. The last line of the window for the rule says it, "Then the task gets stuck", and so does the list of problems. Double-click the name of the zone in the list and give it the name that the task uses.

A rule says when the animal is taken from one world into another. **Add a rule** makes the next one, for example for the way back.

| When the world should change | Choose |
|---|---|
| after 20 trials there | **When something happens**, **After a number of trials there** |
| when the animal comes to a place | **When something happens**, **When the animal enters or leaves a zone** |
| when the animal has learned it: 8 of its last 10 trials ended well | **When something happens**, **When enough of the last trials ended well** |
| after 5 good trials in a row | **When something happens**, **After trials in a row that end well** |
| after so much reward | **When something happens**, **After a number of rewards there** |
| after 10 minutes | **When something happens**, **After a time there**, then **Once the trial is over** or **At once** |
| 20 trials in A, 20 in B, 20 in A | **For every trial**, **In blocks** |
| at random, trial by trial | **For every trial**, **By chance**, then **Each equally often**, with **At most in a row** if you like, or **With shares** |

Below these choices the window has:

- **Arrives at** says on which spawn point the animal stands afterwards. With **Where it is** it stays at its place, and the world changes around it.
- **The change** is a cut (**At once**), a **Fade**, or a time of one colour (**Blank**).
- The last line tries the rule out. So you see at once whether it does what you meant.

If the task has a black interval between two trials, a rule that waits for the end of a trial changes the world in it, and a fade is not seen. With **For every trial** the world changes when that interval ends. Then only the second half of a fade is seen, out of black, and the black lasts half the fade longer.

### 8 of the last 10: when has the animal learned it?

The usual sign is a share of right choices among the last trials. **When enough of the last trials ended well** asks for it: say how many of how many, and which outcomes are good ones. It holds as soon as so many are good, which for 8 of 10 can be the eighth trial. The count begins anew in every world. It also takes in a trial that the record marks as not valid, because the picture stood still in it: the task does not know of that. The control window names every such trial.

The last line of the window tries the rule with an animal that makes no mistakes, so it says when the world changes at the earliest. The bars under the trials in the Task workspace come from an animal that guesses: there the change may come much later, or never.

Trials that every animal gets right count as well. The T-maze from **Build your own** begins with 10 of them, `shaping`, in which both sides are rewarded: there 8 of 10 is reached with the eighth trial, whatever the animal has learned. Make it with **Shaping trials** 0 for such a rule.

Mere guessing gets there, too. With two choices it comes to 8 of the last 10 once in 70 trials on average, to 17 of the last 20 once in 2,600, and to 26 of the last 30 once in 100,000. A mouse that is right in nine trials of ten gets there after 9, 20 and 31 trials.

You can use such a count without a change of worlds, for a rule that turns round or for the next step of a training:

- In the Task workspace press **+** beside **Variables** and choose **A count over the last trials**. Its data sheet says which outcomes it counts and how many trials it looks back on. With **Trials that count** on **Only some**, a trial in which the animal gave no answer, or one that you ended by hand, can be left out.
- In a condition it is a number like any other. How many good trials are enough can be a setting: let the condition ask for a variable in the place of the number.
- The count goes by itself. The one thing that an action or a button can do with it is that it **begins anew**. Do that whenever the task asks for something else from then on, or the good trials so far count for that as well.

The ready-made design **Rule reversal** shows how it is done.

### Example: a familiar track and a novel one

20 runs on a track the mouse knows, 20 on one with other walls and another sky, then back again.

1. On the first page, under **Build your own**, press the linear track and create it with its usual values.
2. Click an empty place. Press the three dots on the data sheet and choose **Duplicate**.
3. In the list, double-click `maze2` and call it `novel`; double-click `maze` and call it `familiar`.
4. Press `novel`. Press one of its long walls and choose **Dots** in the row **Pattern**. Both long walls change, because they share a material. The other world keeps its look.
5. Click an empty place. Press **Choose a sky**, **Clouds at noon**, **Use this sky**.
6. Press `familiar`, then **Add a rule**. The window already asks for 20 trials in familiar, then novel. Its last line says "Rehearsed: 20 trials in familiar and 80 trials in novel." Press **Add the rule**.
7. Press `novel` and add a rule in the same way: after 20 trials back to familiar.
8. Press **Save**, then **Walk**, then G. The walker runs the task; `]` makes the time go faster. After the 20th trial it stands in the other world.

### Example: a door that opens when the mouse comes near

With **Where it is** a wall can vanish, a sign can appear or the light can go while the mouse runs on. A door takes two worlds, one in which it is shut and one in which it is open, and a zone round it that takes the mouse from the one into the other.

1. On the first page press the linear track, choose **At the far end** under **Reward zones**, and create it. In the list, double-click `maze` and call it `shut`.
2. Press Z and click into the middle of the corridor: `zone`. Make it 20 cm deep: the second number under **Size** on its data sheet.
3. Click an empty place. Press the three dots on the data sheet and choose **Duplicate**. Call the copy `open`.
4. Press `shut`. Press W and draw the door across the middle of the zone: click one long wall, then the other, and press Enter. (Esc instead of Enter drops the wall.) Then press Esc, or the next click begins another wall.
5. Click an empty place and press **Add a rule**. Choose **When the animal enters or leaves a zone**: it enters `zone`, not `rewardFar`, which stands there first. In the row **Arrives at** choose **Where it is**, and press **Add the rule**.
6. Press `open` and add the rule for the way back in the same way: when the mouse **leaves** `zone`, to `shut`, **Where it is**.
7. Press **Walk**, then G. The door is gone when the walker comes near, and there again behind it. The warnings that came while you were building are gone once both rules are there.

The two worlds have to lie in the same place, as a copy does. If something of the other world stands where the mouse is, or there is no floor, it goes to a spawn point after all. The checks say beforehand at how much of the floor that is so.

## Walking through, and the walker

**Walk** makes you the animal: the same movement, walls and task as in a session at the rig, and the picture the display would show. The strip below shows the state of the task, the trial, the rewards, the last events and your way on the plan.

G hands over to the *walker*, which knows the task and runs it by itself. The button with the robot sets its speed and how often it makes a mistake. In a trial without a reward, such as a probe or a no-go trial, it goes by the name of the outcome: one with `err`, `wrong`, `incorrect`, `fail`, `false`, `miss`, `omi` or `abort` in it is a mistake. The colours of the trials go by the same words. Point at the mark of a trial to see what a session would record of it.

**Run many trials at once**, in the same menu, opens a window whose button **Run 100 trials** runs them without the picture. It lists how they ended, how long they took, how many were in each world, and every place where the walker could not get on. Beside **Mistakes** it has 10 %, so ten wrong trials are no fault of the maze. Do this before every new experiment: a door that is too narrow or a task that never ends shows up here and not at the rig.

The walker knows the solution. It tells you that the task can be done, not how an animal will do.

The same goes without the window, for a file that you have changed by hand or by a script. In the folder of three-maze, this says what the checks find and what comes of 100 trials:

```sh
npm.cmd run dry-run -- "D:\mazes\my-maze.experiment.json"
```

Without a file it lists its options. With `--expect "at least 90 % correct"` it also says whether that holds, and fails if it does not, so that a check on GitHub can hold an experiment to it. With `--habit chance` the walker is an animal that has learned nothing: it goes to any of the zones, and stays in none.

## What the checks mean

The bar at the top says **No problems**, or how many there are. Press it for the list; press an entry to go to the thing it is about.

| | |
|---|---|
| **Errors** (red) | Something cannot work: the experiment does not run, or the animal is stuck somewhere. Where it does not run, **Walk** stays off until that is repaired. |
| **Warnings** (yellow) | It runs, but probably not as you mean it. |
| **Notes** | Worth knowing. |

Many entries have a button that repairs them; Ctrl+Z takes a repair back. These you will meet most:

| The check says | At the rig this means |
|---|---|
| a zone is only 2 cm deep | A fast mouse runs through it unnoticed. Make it deeper. |
| it cannot get to a zone | A wall is closed, a gap is narrower than 1.04 cm or lower than 4.17 cm, or a step is higher than 0.28 cm. |
| a spawn point is inside a wall, or above the floor | The animal is stuck at the start, or falls. |
| at 4 % of the places something is in its way | The world changes around the animal, and at these places something of the other world stands. From there it is put on a spawn point, in the middle of its run. |
| faces in the same plane, the picture flickers | Two walls, or a wall and a panel, overlap exactly. Move one by a millimetre. |
| a state is never left, or no transition leads to it | The task has a dead end. |
| a material is drawn black | It needs lights, and the world has none. |
| the sizes look like another unit | The numbers were probably meant in mm or m. |

[The reference](scene-designer.md#diagnostics) has the whole list.

## Saving, folders and images

Give every experiment a folder of its own. Saving puts these things there:

| | |
|---|---|
| `my-maze.experiment.json` | the experiment |
| `assets` | its images. Without them walls and sky are missing, so copy or send the whole folder |
| `my-maze.designer.json` | what only the designer remembers: hidden things, your view, the numbers of the maze. You can delete it |

If the computer stops, only the last seconds are lost: the first page shows the work under **Not saved yet**, with **Bring it back**.

**Open a file** also opens the mazes of v0.3, and lists what it had to change. **Export the plan as a drawing** in the file menu makes a plan with its lengths for a methods figure, as SVG or PNG.

## Running it at the rig

1. Choose **Use it in the program** in the file menu of the designer. It saves the experiment and puts it on the list of the control window, the first window of three-maze. **Add** and then **Add experiments of the designer** does the same there, and so does dropping the file on it.
2. Press the experiment in that list. Beside **Ball** choose the rig file, which says what your rig is; once for all experiments. `rigs/sim.json` is a rig without hardware, to try things at a desk.
3. Type which animal it is, or press **Without an animal**.
4. Press **Run**, which is called **Try it** when there is no animal. The first trial begins some seconds later.

**Rehearse**, beside it, does the same without the rig and before the first animal: a walker or your keys move it, water is only counted, and neither step 2 nor step 3 is needed ([how](running-v1-experiments.md#rehearsing)).

The experiment runs as it is saved: the task, which also gives the water, and all worlds with the switching between them. The session ends when the task says so, when you press **End session**, or by itself when the picture of the animal has failed: its window is closed or hidden, its screen is gone, or the picture stands still. [Running an experiment of v1](running-v1-experiments.md) has all of it, also what the rig file needs and where the data are.

When you save a file that is not on the list, the control window offers to put it there.

## Using only the maze, with a Python experiment

**Use it with a Python experiment (v0.3)** in the file menu of the designer saves the experiment and puts its worlds into the list of the control window, at its end under **Mazes without an experiment**. A file that somebody has sent you comes there with **Import a maze**. **Look** shows the maze. For a session it needs a Python experiment, which decides about trials and rewards as for every maze: **Pair with an experiment** in the menu beside its name. From then on **Rehearse** and **Run** start it.

- Each world becomes a maze of its own, because a session with a Python experiment has one world. They do not switch. The maze is called by the **Title** of the experiment, not by the name of its file.
- The task in the file is not run: the Python experiment has its own.
- The animal begins at x 0, z 0 and looks straight ahead, toward smaller z, wherever `start` is. The linear track starts there. If a maze starts somewhere else, as the T-maze does at z 100, the list says so, and the Python experiment has to put the animal there with `START = (0, 100)`, and with `START_HEADING` if it looks another way. The numbers are those on the data sheets.
- In a session such a maze has no shadows and no fog. A pattern on something round, or near a lamp, may have one brightness all over. What matters stands with the maze in the list.
- The list keeps the maze as it was when you put it there. After a change in the designer put it there again.
- For a computer whose program does not know experiments yet, **Export for an older program** writes one world as a maze file with its images. It is made for the page **Serial Control** of such a program; on its other two pages it is too bright. Save it in a folder under `public/mazes` of that program: only there it finds the images. Walls at an angle are a trap in such a program: the animal collides with them as if they stood straight.

## Keys and mouse

The program lists all of them under **Keyboard shortcuts** (`?`).

| Mouse in the drawing | |
|---|---|
| click; Shift+click; Ctrl+click | select; add to the selection; select what is behind |
| double click | select the whole group |
| drag | move; with Ctrl a copy, with Shift in one direction, with Alt without snapping |
| drag from an empty place | select everything in the frame |
| right button and drag | turn the view. A flat one moves, and turns with Shift |
| middle button and drag, or Space and drag | move the view. With Shift the middle button turns it |
| wheel; pressed twice | nearer, farther; show everything |
| the cube: click; drag | look from that side; turn the view |
| right click | what can be done here |

| Keys: building | |
|---|---|
| W, F, B, C, O | wall, floor, box, cylinder, ball |
| P, Z, N, L, M | cue panel, zone, spawn point, light, measure |
| V; Esc | select; give up what was begun |
| Ctrl+Z; Ctrl+Shift+Z | undo; redo |
| Ctrl+C, Ctrl+V, Ctrl+D, Delete | copy, paste, duplicate, delete |
| R; End | turn by 90 degrees; put on the floor |
| arrow keys; with Shift | move by one step of the grid; by ten |
| Ctrl+G; F2 | group; rename |
| H; Shift+H; Ctrl+L | hide or show; show everything hidden; lock or unlock |
| 4, 1, 2, 3 | perspective, from above, from the front, from the right |
| Shift+2, Shift+3 | from the back, from the left |
| Shift+1 | from above: turn the plan by a quarter |
| . ; Home | show the selection; show everything |
| S; [ and ] | snapping on or off; finer and coarser grid |

| Keys: everywhere | |
|---|---|
| Ctrl+K | find a command |
| Ctrl+S, Ctrl+O, Ctrl+N | save, open, new |
| Alt+1, Alt+2, Alt+3 | World, Task, File |
| Ctrl+PageUp, Ctrl+PageDown | the world before, the next one |
| Ctrl+3; Ctrl+4 | the list of problems; the materials |
| F5; Ctrl+Shift+Enter | walk from the start; walk from where you are looking |

| Keys: walking | |
|---|---|
| W A S D; with Shift | go; run |
| Q and E, or the mouse with a button pressed | turn |
| Space; . | pause; one sample further |
| [ and ] | slower and faster time |
| G | the walker takes over, or gives the animal back to you |
| Z | show the zones |
| Backspace; Home | this trial again; from the very beginning |
| Enter; Esc | look at this place in the drawing; leave |
