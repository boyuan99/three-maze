# Running an experiment of v1

How an experiment of the [scene designer](scene-designer-guide.md) runs at a rig, from the choice of the rig file to the data. What v1 cannot do yet is in [Architecture](architecture.md#what-v1-can-do-today). The Python experiments of v0.3 are started as before.

All of it is done on the first page of the control window, with a press on the experiment in the list. `node test/e2e/designer/start.mjs --v1` goes through it by itself, on a desktop that nobody sees, and says how it went.

## Once for each rig: the rig file

The rig file says what the rig is: its devices with their ports, their calibration, the folder for the data, the limits of the valve, and how the picture is shown. [Rig file v1](rig-file-v1.md) has every field, and [a file to begin with](rig-file-v1.md#a-rig-with-hardware).

Choose it beside **Ball**, once for all experiments of the scene designer. The files that were chosen before are offered there again. The program keeps the choice, also for the next start, and tells which rig it is, whether it is a simulated one, and what is wrong with the file: each mistake with its place, such as `/devices/ball/port: missing (required)`. It judges nothing by itself: the rig runtime's own checker reads the file, and says what a session would say. The file stays where it is, and an edit holds from the next session on.

What the rig means for the experiment stands on the page before the start: which ball it is and whether its port is there; what one reward is, in ms and with a [calibration](rig-file-v1.md#the-valve) in microlitres, too; whether the valve gives it, or the animal would get nothing, and why; where the data go, and how much room is there. A calibration is measured with the [Valve test](#testing-the-valve).

`rigs/sim.json` is a rig without hardware, to try things at a desk: its ball runs straight ahead.

## Once for each computer: the port, the output and the folder

Windows can give the ball another port than the rig file has, and a computer can lack the drive of its `dataRoot`. Neither needs an edit of the file:

- **Ball** has a menu with the ports of Windows and what is on each. **Another port** takes one that is typed, such as `COM12` or `/dev/ttyUSB0`.
- **Data** has one that asks for another folder. Where nothing can be written the page offers that at once.
- The output beside **Water**, such as `Dev1/ao0`, has one for a valve on an NI-DAQ card. Another one is typed as the names of the card and of the channel in NI MAX.

What is chosen holds on this computer for all experiments, those of v0.3 as well, with every rig file and for a flush of the line. It is marked as *chosen here*, and **As in the file** takes it back. It cannot be changed while a session, a rehearsal, a flush or a test of the valve is on. A rig without a port or a card, such as the simulated one, has only the folder to choose. If the ball gets the port of another device of the rig, the page says so before a start. `session.json` has what held in the session and what the file has in its place ([Rig file v1](rig-file-v1.md#chosen-for-one-computer)).

## The experiment

The list of the control window has the experiments that ship with the program and those that somebody has added. An experiment is added by its file, `<name>.experiment.json`, which stays where it is, with its images beside it: there is no copy, and a session runs the file as it is at the start. One with a mistake stays on the list and says what is wrong, in the words of the designer's checks. **Add** asks for the files, and they can be dropped into the window. **Edit in the designer**, in the menu beside its name, opens it there; what is saved is on the page at once. The experiments that ship with the program stay as they are: the designer asks where to save a changed one.

An experiment can offer settings, such as how long a reward opens the valve, each with its limits. They stand below the animal, as the file has them. Another value is typed there before the start: it holds from the first sample on, `session.json` has it under `settings`, and what one reward comes to on this rig changes with it. It is for one session: the next one begins as the file says, and **As last time** takes what the last one ended with. While the session runs the settings stand under **Task**. An experiment can offer buttons, too, which stand among the steps then.

## Rehearsing

**Rehearse** runs the experiment as a session does, before an animal is on the ball: the same worlds and task, the same picture, the same page in the control window with all its steps, and a folder with the same files. On a PC with one screen the stimulus gets a window beside the control window; else it fills the screen of the animal.

Nothing of the rig is opened. Whatever the rig file names, a stand-in takes the place of each device: no port is opened, the valve stays shut, and a reward is counted and not given. So neither a rig file nor an animal has to be chosen, and what was typed for the next animal stays as it is. The settings hold for a rehearsal as they do for a session.

- **A walker moves the animal** from the first sample on, at 30 cm/s. It knows the task and goes for the reward, and now and then past it, so that a wrong trial is seen, too. Where it cannot get on, the events say to which zone it was going; if nothing that it tries helps, the headline says that it has given up. Then there may be no way to the reward.
- **You take over with an arrow key**, in either window: up and down run ahead and back, left and right turn, Shift is faster. The other keys and the mouse are those of [a rehearsal of v0.3](adding-scenes-and-experiments.md#a-rehearsal): in the stimulus window the picture looks at once where the mouse has turned to, and the ball, which gives its samples as often as that of the rig file, has it with the next one. **Moved by**, among the steps, gives the animal back to the walker.
- **What the rig file says besides its devices holds**: how high the eyes are, how the picture follows the ball, and what the valve may give, so that a reward that is too long is refused in a rehearsal already. Without a rig file, or with one that cannot be used, `rigs/sim.json` is taken; in the second case the events say so.
- **It runs also if the frames keep no time.** The check is the same, and the page says that it has failed: a session would not start on this screen.
- **Its data** lie in the folder `rehearsals` below `dataRoot`, and `session.json` says `"rehearsal": true`. A PC that has no such drive keeps them in the folder `data/rehearsals` of three-maze, and the events say where.
- **What it cannot show**: that the port, the calibration of the ball or the valve are wrong, for the animal runs equally fast whatever the calibration is; and a task that waits for a lick, because nobody licks.

The list of the experiments says when each was rehearsed last, and whether its file has changed since. A session and a rehearsal are never on at the same time, and nobody can flush the line during one.

There are two other ways to try an experiment, and neither leaves data. **Walk through it in the designer**, in the menu beside its name, is for looking closely: at any speed, from any place, one sample at a time. `npm run dry-run -- <file>` needs no window: in seconds it says what is wrong with the file and what comes of 100 trials.

## The animal

Above the list stands which animal the next session is with. Type its name, or press one of those that have run here before: sex and date of birth are filled in then, and the weight is asked for again each day, with the last one beside it. What cannot be right is said at the field, and Run waits until it is mended. A name that nobody has had here says **new here**: look at it twice, for a slip of the hand makes a new animal of an old one.

**Without an animal** is for trying something out, and Run is called **Try it** then. The record then says that nobody has said which one it was.

It is taken as it stands at the press on Run, and all of it goes into `session.json` as `subject`. What was typed stays there until a session with it has begun, also if a start fails or the window is closed. The names are kept on this computer only, in the folder of the program's settings; the rig runtime is told in a file that is removed as soon as it has been read. The fields are those of [`schema/subject-v1.schema.json`](../schema/subject-v1.schema.json): one that is added there is asked for from the next start of the program on. Before a session of v0.3 the same line asks for the same animals, and what is said goes into the [record beside its data file](operator-console.md#which-animal-it-is).

## Before the first animal of the day

The tube from the valve to the spout is empty in the morning, and the first rewards would be air. **Flush the line**, beside the water, opens the valve once for as long as you say. It is there if the rig file says with [`safety.prime`](rig-file-v1.md#the-valve) how long that may be. No animal may be at the spout. The valve closes by itself, or at once when the panel is closed, and no session starts meanwhile.

## Testing the valve

**Valve test**, which stands among the experiments in the list, opens the valve by hand while no session is on: to see whether it opens and closes at all, after its wires or its tube were changed, and to measure how much water a pulse gives.

1. **Which valve.** That of the chosen rig file, whatever drives it; or one on an output of an NI-DAQ card, by the names of the card and the output in NI MAX and the voltage that opens it, which needs no rig file; or a simulated one, to look at it: it gives no water, and the page says so everywhere. The output that stands there first is that of the experiments on this computer. If you have tested another one, **Use this output for all experiments** takes it as [beside Water](#once-for-each-computer-the-port-the-output-and-the-folder).
2. **No animal is at the spout.** Say it once each time you choose the test. Before that nothing opens.
3. **One pulse** opens the valve once for the time that you have typed, **Series** as often as you have typed, one pulse every so many ms. What the [limits](rig-file-v1.md#the-valve) do not allow is said at its field.
4. **Stop** closes the valve at once, in the middle of a pulse too. So do Escape, choosing something else in the list and leaving the page, the end of the program, and a computer that is locked or goes to sleep.

In large figures stands whether the valve is open, how many pulses it has given, how long it was open in all, how much time is left, and how long the pulses really were, if its device or this computer has measured them. If the valve was not opened, the page says why and what helps: the card is not there, NI-DAQmx is missing, another program has the output, or the card does not give that voltage. If the program that opens the valve dies or stands still, another one closes it; if that fails, too, the page says that the valve may be open, as after a session, and nothing starts before somebody has shut off the water by hand. If the window has gone by then, a message says it, and three-maze ends only when somebody has read that.

After a series **Calibration**, at the left, asks what the water weighs, and makes a point of it: [Rewards in microlitres](rig-file-v1.md#the-valve) has the steps. What was typed and weighed stays on this computer. A test counts as no water of an animal, and is in no record. While it is on, no session, rehearsal or flush starts.

## From the press on Run to the first sample

About 7 s with a simulated ball and small worlds; a real device may need some seconds more to answer, and large images some to load.

The page shows each step as it comes, and what it waits for. **Cancel** gives the start up at any of them.

1. The rig file and the experiment are read and checked again. If somebody has saved the experiment since the page has read it, nothing starts, because its water could be another: the page has the new version then. If the experiment wants a new order of trials for every session, its seed is drawn now; `session.json` has it, under `compiled`.
2. A rig runtime starts for this session alone, opens the devices of the rig and makes the folder for the data.
3. The stimulus window opens on its screen, loads every world of the experiment and draws each one once, so that no change of worlds has to wait for its images.
4. The frame clock is measured for 5 s: does the window draw one frame for each picture of the screen?
5. The ball counts from now on, and the first trial begins.

What goes wrong up to here is said in a sentence, with what helps beside it, and nothing is left behind: no window, no open port. One session runs at a time, of v0.3 or of v1.

### When the frames do not keep time

The session then ends before its first sample, and the page says so.

- With an animal, do not run it so. Wake up the screen of the stimulus, make it the main one in the settings of Windows, close what else draws on it, and start again.
- **Run all the same** is for trying an experiment out, on a PC in the office for example. A new session begins, and an alarm in its record says that the check had failed and that somebody has allowed that.

## While it runs

The page says in large words how it stands: what is wrong comes first, with what to do about it. Below that are the time; the trials, with how often they end as they should in the block that runs; the rewards, with how much water they were; and how long ago the last one was. The map goes with the animal from world to world, and beside it stands where the task is.

| To step in | Key | What it does |
|---|---|---|
| Pause | P | holds the animal. S makes the stimulus black besides, until you go on |
| Give water | Ctrl G | opens the valve once, for one reward: as long as its setting says or, if there is none, as the task has given last. The arrow beside it takes another amount, in ms or, if the valve is calibrated, in µl. It is recorded as given by hand, and is no reward of a trial |
| Back to start | Ctrl B | puts the animal back to where it was put last in this world. The trial goes on |
| World | | sends the animal to the start of another world of the experiment, at once |
| End this trial, in the menu | | ends it with the outcome `by_hand` and without water |
| A setting of the experiment | Ctrl , | changes it at once, within its limits. Which there are, and what they are called, says the experiment. Its other values stand below, to be read only |
| A button of the experiment | Ctrl Shift 1 to 9 | does what the experiment says for it. Those for which there is no room are in the menu beside the last one. Water that comes of it is recorded as given by hand |
| Note, Mark | N, M | are written into the record, with their time |

The page has this session alone. **What comes next**, at the right end below the picture, shows the list of the experiments for a while, to choose already what the next animal gets; **Back to the session** leads back.

What cannot be done says why, and nothing is sent twice. The rig file says how long the valve may open in one session. When there is water for fewer than ten more rewards the page counts them; when it is used up, the rewards of the task are refused, and it is time to end the session.

A window that is opened in the middle of a session shows it as if it had been there from the start, but for the ways and the speed of the animal, which nobody has kept for it.

## How a session ends

Whoever or whatever ends it, the rig runtime closes the valve, stops the devices and completes the files; then the stimulus window closes. `session.json` in the session's folder has the result as `status`, and in `states` the reason:

| What happens | `status` | The reason, for example |
|---|---|---|
| The task comes to its end | `complete` | `the task has ended (maxTrials)` |
| The operator ends the session | `complete` | `the operator ended the session` |
| The control window or the program is closed, or Windows is shut down | `complete` | `the control window was closed` |
| The stimulus window is minimised, hidden or closed, its screen goes, its page dies, or its picture stands still | `aborted` | `the screen of the stimulus has gone` |
| The computer is locked, or goes to sleep | `aborted` | `the computer was locked` |
| The ball sends nothing for 3 s, or for 60 sample periods if these are longer | `aborted` | `the motion device has sent no sample for 3 s` |
| three-maze crashes, or is ended in the Task Manager | `aborted` | `the launcher is gone: its pipe to the runtime broke` |
| The rig runtime does not answer for 5 s | `aborted` | `the rig runtime did not answer for 5 s` |
| The rig runtime itself dies or has to be killed | `crashed` | none: the next session with the same data folder notes it. The page says that the valve may be open, because nobody has said that it is closed, and starts nothing before somebody has shut off the water by hand |

The page is back at once at the question which animal is next. A line at its top says what has ended, with its trials and rewards. If it was not you who has ended it, or if something went wrong, that stands there in large words, with what to do before the next session. It stays until you close it or the next session begins.

**The results** come by themselves, in a window of their own: how the trials ended, block by block, the way of the animal in each, what happened, and where the files are. It opens without taking the keyboard, so nothing goes astray of what you are typing for the next animal. Its X or Escape closes it and nothing else, and it can stay open while the next session is prepared. When that begins it goes, because its drawing could cost the stimulus a frame. **Open the results** in the line at the top brings it back, and so does a press on the session in [the list of sessions](#the-list-of-sessions).

The screen of the animal stays black after that, if it is another one than that of the control window: the animal does not see Windows. It goes with the next stimulus, or by **Show Windows there** beside **Stimulus**.

`complete` means that the animal had its picture to the end, not that the experiment came to its end: the reason tells the two apart. In the last case only the device itself can still close the valve.

Nobody can see for you that another program or a question of Windows lies over the stimulus, or that a projector is off: the frames go on, and the record has them as shown. A window of three-maze that covers it, as the control window does on a PC with one screen, is told to the operator and written into the record as a note, and the session goes on. And if Windows locks the computer by itself after some time without a key, switch that off on a rig, because it ends the session.

## The data

Each session has a folder of its own under `dataRoot`, or in the folder that is [chosen for the computer](#once-for-each-computer-the-port-the-output-and-the-folder), such as `ses-20261225T110142_rig-my-rig`. Begin with `session.json` and `trials.tsv`; [Data format v1](data-format-v1.md) describes every file. A start that came to nothing can have left a folder as well: its `session.json` says `aborted` and why, and it has no samples.

Whoever wants to check what is in a folder runs the session again from its samples: `npm run replay -- <session folder>` says whether every pose, event and trial comes out as it was recorded ([Running a session again](data-format-v1.md#12-running-a-session-again)). The window of the results has the line for it, ready to be copied, and the seed of its trials, where every session draws its own.

## The list of sessions

**Sessions**, below the picture, has everything that ran on this PC, those of v0.3 and rehearsals as well, however many they are. A press on a line opens its results in their window. Those of the last 20 that ended since three-maze was started have all their trials, with the ways, and their events; of an earlier one there are its figures and how its trials ended, and the rest is in its files. A right click on a line, or the three dots at its end, has what else can be done:

| | Rehearsal | Session |
|---|---|---|
| Archive | away from the list, until somebody brings it back: **Archived** above the list shows them | the same |
| Delete | the record goes for good, and its files go to the recycle bin of Windows | no |
| Note | some words, which stand in the line and in the results, where they can be written, too, and which **Find** finds | the same |
| Name of the animal | | can be corrected. The first one stays beside it |

Several lines are chosen as in the Explorer, with Ctrl and Shift, or by the boxes that come in the margin; the list of the keys (`?`) has the others. What is archived is still the last run of its experiment, with its settings. No figure can be changed, and nothing of this changes a file of a session: `session.json` has the name of the animal as it was said at the start.

A rehearsal is deleted only if its files lie in a folder called `rehearsals` and belong to no other record. If the recycle bin does not take one of them, because another program has it open or its drive has none, the record stays, too, and the page says why.

## When it does not run

| It says | What to do |
|---|---|
| No rig file is chosen | Choose one, or `rigs/sim.json` to try things out. |
| The rig file cannot be used | Mend what it names, in the file. `/motion/displayMode: missing` asks for a decision: `latest` shows the newest place of the animal, `smooth` moves evenly from sample to sample and comes a little later. |
| The experiment cannot run | Open it in the scene designer: its checks show the place. |
| No data can be written | Is the drive there, and is it writable? **Choose another folder**, beside **Data** on the page of the experiment, takes another one for this computer. |
| Two devices on one port | The ball has got the port of the valve, or of the lick sensor. Choose another one beside **Ball**. |
| The disk is nearly full | A session begins only with room for an hour of its data. |
| Dev1/ao0 cannot be used | The line below the headline says which cards this computer has. Another output is chosen beside **Water**. Whether it opens the valve shows the [Valve test](#testing-the-valve). |
| COM5 is not there, or is in use; the ball does not answer; it is another ball; the rig is not ready | A device does not answer, or is not what the rig file says. Is it connected, is its port right (another one is chosen beside **Ball**), does another program use it? The line below the headline has the runtime's own words. |
| It did not start, and below that: the rig runtime did not start | The Python environment: `node setup/setup-python.js` repairs it. |
| The experiment cannot run, and below that: the stimulus window cannot show the experiment | An image beside the experiment, or a place where the animal cannot stand, such as a start in a wall. The checks of the scene designer show where. |

## For whoever builds on it

A rehearsal is a session of the rig runtime whose devices are stand-ins (`threemaze/runtime/rehearsal.py`): the runtime makes them for every device of the rig before it opens any, so that no path leads from a rehearsal to a port, a card or a valve. Somebody rolls its ball with the commands `drive` and `walker` of the link ([SPEC.md, Rehearsal](../protocol/v1/SPEC.md#rehearsal)). The walker runs beside the motion worker, in the stimulus window (`src/rehearsal/`), and only a rehearsal loads it, as it does what draws the turn of the mouse ahead of the ball (`mouseLook.ts`). `frames.tsv` marks the frames in which that was so ([`flags`, bit 7](data-format-v1.md#8-framestsv)), and `samples.tsv` has parts of counts: the sensors of a stand-in are 128 times as fine as those of the rig, or the picture would settle at the next whole count of the turn, which can be 3 degrees.

`electron/rig.cjs` keeps the choice of the rig file, `electron/designs.cjs` reads the experiments, `electron/animals.cjs` keeps the animals, `electron/v1Session.cjs` leads a session from its start to its end, and `electron/runtime.cjs` is the program's end of the rig runtime. `electron/blackScreen.cjs` keeps the screen of the animal black, and `electron/valve.cjs` has the valve while no session is on: for `electron/flush.cjs`, which flushes its line, and for `electron/valveTest.cjs`, which tests it. What a page can ask of them is in `electron/preload.cjs`; `src/stores/library.ts` has the list and starts from it. The page itself is in [src/control/rest/](../src/control/README.md#before-a-session), and that of the test of the valve in [src/control/valve/](../src/control/README.md#the-test-of-the-valve).
