# The control window

The window in front of the operator, with which the program begins (address `/`): the list of experiments, the running session with the operator's steps, the serial monitor and the test of the valve. It is made for one person alone at a rig, often in a dark room and in a hurry: what one has to see from across the room is large, what is wrong comes first and says what to do, and no slip of a hand gives water twice.

`ControlWindow.vue` holds what is there on every page: the bar, which is also the title bar, the theme, the title of the window, the keys, the alarms, short messages, and the link to the backend. It shows one of three pages.

## Who draws what

| Place | At rest | From the press on Run to the end |
|---|---|---|
| above that | `rest/EndedLine.vue`: which session has just ended, and the way to its results | |
| the line at the top: how it stands, and what to do next | `rest/RestHead.vue`, with what is wrong with the maze in `rest/ProblemPanel.vue` | `session/SessionHead.vue` |
| the picture and four cells | `rest/RestPlate.vue` | `session/SessionPlate.vue` |
| one ruled line | `rest/AnimalLine.vue`, which animal the next session is with; below it `rest/StartLine.vue`, with which settings one of v1 starts. Both are there whatever is chosen | `session/StepsLine.vue` |
| the lower part | `rest/ExperimentList.vue` and `rest/SessionList.vue`, whose titles are the switch between them | `session/Modules.vue`; the list of the experiments takes its place as long as somebody chooses there what comes next |

`ExperimentsPage.vue` and `LowerPart.vue` put these together, so that everything stays at its place from the start of a session to its end. One that is over is not on this page: its results have [a window of their own](#the-window-of-the-results). What went wrong in it stays here as large as it was, with what to do, until somebody closes it or the next one starts. Besides them stand `rest/EmptyPage.vue`, `serial/SerialPage.vue`, in whose place `serial/TakenPort.vue` stands while a session has the port, `valve/ValveTest.vue`, [the test of the valve](#the-test-of-the-valve), which stands among the experiments in the list and has the upper part of the page while it is chosen, and `serial/Band.vue`, the session above the pages that are not about it. `rest/StillPicture.vue`, a maze as it looks from the start, is also the picture of a session that starts or that could not start; `rest/MazePicture.vue` in it draws that also for the results of one of which only the record is left. A component that says PLACEHOLDER at its top shows only how the parts are used.

What the window has to know of a page that is not shown stands beside it: `rest/rest.ts` what is chosen, what a look at the rig says, how long the lists are, what a start needs, and the records of past sessions; `serial/port.ts` which port is open; `valve/test.ts` how a test of the valve stands. The pages stay alive while another one is shown, so a component that draws by itself stops in `onDeactivated`. One that comes meanwhile, such as the still picture when a session ends under the serial monitor, is not told that its page is hidden: it can only ask whether its element is in the document (`isConnected`).

## Before a session

What stands on the page at rest is to be true, and to say before the press on Run what would else be found out after it. In `rest/`:

| File | For |
|---|---|
| `rest.ts` | what is chosen, and what speaks against a start: a maze that is not there, a sky without its image, a mistake in the experiment's file. What has stood on the page stays there. If its file goes, nothing takes its place, because the key of Run would start that |
| `descriptions.ts` | what the backend says of the experiment that is chosen (`describe` in [docs/operator-console.md](../../docs/operator-console.md)). It is asked with another choice, with an edit of the file, when the window gets the focus and after a session, for the ports alone every few seconds, and never while a session is on |
| `cells.ts` | all that in the words of the four cells. What nobody knows is a dash. The settings with which the last session ended are offered there and are never taken by themselves. They hold for one session, and for a start that has failed and is tried again: the next animal is asked for on this page, and gets them only if somebody takes them once more |
| `choice.ts`, `PcChoice.vue` | the port of the ball, the output of the valve and the folder of the data, which a person can choose for this PC in the place of what the files say: one choice for all experiments, of v0.3 and v1. The main process checks and keeps it (`electron/rigChoice.cjs`), and a start takes it from there. What is chosen stands on the page at once, and what of it nobody has looked at yet is not known. What somebody is still typing is taken before a session, a rehearsal or a flush starts, and as long as it cannot be taken nothing starts. Where it does not count, as in an experiment that opens its port with code of its own, the cell shows what holds and says so |
| `rig.ts`, `onRig.ts` | of an experiment of v1, which knows of no ball, valve or folder: the rig file that is chosen for all of them, and the four cells by what it says. What a reward comes to on this rig works `src/console/rewards.ts` out as the rig runtime does |
| `animal.ts`, `subjectFields.ts` | which animal it is, and the fields that ask for it, which are those of `schema/subject-v1.schema.json`. What somebody has said is taken at the press on Run, and is let go once the session runs |
| `startSettings.ts` | with what a session of v1 starts, where its experiment lets one choose. It holds for one session, as in v0.3. A value that cannot be keeps Run from starting, and the form never shows one that a start would not take |
| `flush.ts` | water through the line of the valve while no session is on |
| `list.ts` | the lines of the lists, what is wrong with each, and their order; which experiment of v1 is the new version of one of v0.3 |
| `Rows.vue` | the lines on the page. What stands above a list can become higher or lower, by a press on a line, too. The lines stay where they are in the window then: the list, or a page that is scrolled, scrolls by as much before anything is drawn. Only what is chosen elsewhere is brought into sight |
| `shelf.ts` | what a person does with the list: importing, pairing, taking off, taking the last change back; the menus, the folders and the scene designer |
| `sessions.ts` | what a person does with the records of past sessions: archiving, a note, the right name of an animal, deleting rehearsals. `SessionList.vue` draws only the lines in view, `SessionRow.vue` is one of them, and `SessionFoot.vue` below them asks before something is deleted and says what was done |
| `plans.ts` | the small plans of the experiments of v1 in the list. Each is made once, one after the other, until its file changes, and none while a session is on |
| `pictures.ts` | the still pictures. Each is drawn once and kept, and none while the window of a scene is open, whose process would draw it |

What a press on Run cannot do without, such as a rig file or the name of the animal, `startOf()` says as `trouble`, and `control.ts` brings the keyboard to it. What the runtime alone finds out is told in the place of the start, with what helps (`src/console/failures.ts`, `rest/StartHelp.vue`).

While a session runs the list is there to choose what comes next. Nothing in it starts, looks or loads anything then, and the pair that runs stays as it is.

## The test of the valve

`valve/ValveTest.vue` opens the valve by hand while no session is on. `electron/valveTest.cjs` has the pulses given by a program of its own, which holds to the limits and closes the valve however it ends; the page has to see to the hand of the person. In `valve/`:

| File | For |
|---|---|
| `test.ts` | which valve, which pulses, how the test goes and what came of it. It is made once for the window, since nothing starts meanwhile. That no animal is at the spout is said at every visit (`isClear`), and is kept nowhere; what was typed and weighed is kept on this PC |
| `limits.ts` | what may be given, said at the fields while somebody types. The program judges by the same, in the same words: `test/frontend/control/valveCases.json` holds the two together |
| `said.ts` | how it stands, in words and figures, and what the words of NI-DAQmx mean for whoever stands at the rig |
| `points.ts`, `WeighedPoints.vue` | the water that was weighed, as points of a calibration, checked against a straight line, and as a rig file has them |
| `ValveField.vue` | a field. No key in it opens the valve |

A press that comes twice gives one pulse (`click()` of `keyboard.ts`), and Stop stays at its place from the first press on. Escape stops a test before anything else hears it, also from a field and over a menu: `useKeys({ halt })`.

## The window of Look

A look round a maze, or round a world of an experiment of v1, has a window of its own (address `/look`), so that whoever wants to leave it presses an X that closes nothing else. `look/openLook.ts` is the press on Look: it hands over what is chosen, as it is at that moment. `look/LookWindow.vue` is the page of the window, with the picture of `src/console/look.ts`; it knows no session and no list. The main process (`electron/lookWindow.cjs`) keeps the window. There is one, in which every press on Look shows what is chosen, with its images as they are by then. It is never beside a stimulus, and it goes with the control window.

Colours, sizes and parts are those of the control window, and it is light or dark with that.

## The window of the results

What came of a session or a rehearsal has a window of its own as well (address `/results`), which one closes without losing the page on which the next animal is asked for. It comes by itself when one has ended while this window was open, and by a press on a line of the list of sessions or on **Open the results**. There is one, in which another session takes the place of the last.

| File | For |
|---|---|
| `results/openResults.ts` | in the control window: gives the main process all that is known of a session, as text, tells it of what changes meanwhile, such as the name of the animal, and writes the note that somebody has typed there into the record. Of the last 20 that ended here it has their trials and events (`course.ts`), of the others the record |
| `src/console/results.ts` | packs a session as `watch.ts` gives it, and unpacks it there |
| `electron/resultsWindow.cjs` | keeps the window. It comes once the stimulus has gone, and without the keyboard if nobody has asked for it, since somebody may be typing. It goes when a session or a rehearsal begins: to paint its paths would cost the process that paints the stimulus frames, and on one screen it would lie over that |
| `results/ResultsWindow.vue`, `ResultsPage.vue` | the page of the window. It has no link to the backend and changes no record by itself |
| `results/SumPicture.vue`, `FileLine.vue`, `NoteLine.vue`, `TrialSheet.vue`, `EventLog.vue` | all paths beside how long each trial took, where the data are, the note, each trial, each event. `session/OutcomeTable.vue` comes before them in v1 |

What both windows draw, such as the map, the trials and the cells, is there once, in `session/`. It asks `useShown()` (`session/shown.ts`) for the session, its scene and what a person has picked of it, which each of the two provides, and never `useControl()`.

## What they share

`const { session, voice, view, steps, now } = useControl()` in the setup of any component; the header of `control.ts` has the list. The session has the fields of the store (`src/stores/session.js`) with what `src/console/watch.ts` adds, from the press on Run on. What a person has chosen or written lives in `view` (`view.ts`), with the page that draws it, and stays when one goes from page to page.

| For | Use |
|---|---|
| something to press | `parts/PressButton.vue`, and for a way of stepping in `parts/Step.vue`. Both take no press that was meant for what stood in their place before (`press.ts`) |
| a step, by its button or its key | `steps.water()`, `steps.back()` ... (`steps.ts`). What came of it is in `view.outcomes` |
| starting and ending | `run()` what is chosen, `again()` what could not start or has just ended, `cancel()`, `askEnd()`, `end()`, `close()` of `useControl()`, and nothing else. A rehearsal (`run(true)`) begins with the walker. `last` is the one that has just ended, until `closeLast()` or the next start |
| the list | `choose({ kind, id })`, `results.open(sessionId)`. `entry` is the id of what is on the page, `next` what was chosen for the next animal |
| what a key does | `useKeys({ view: () => ... })` (`keyboard.ts`). A list or a field hears its own keys first and says `preventDefault()`. An `escape` or `arrow` of a page is asked once the window has no use for it: to answer its question, or to cancel a start |
| the keyboard | `focus('name')` brings it to what has this `data-key`. Tests find things by the same name. The window's own keys go to `note`, to `find`, the search of a list, to `field WATER_DURATION_MS`, the field of a setting, and to `start rewardMs`, that of one for the next session |
| a button that must not take the keyboard | `data-keeps-focus` on it; the parts of this folder have it. Else the next space bar would press it again |
| a word on what was done elsewhere | `tell('The folder opens.')` |
| something that has to happen in time also while nobody sees the window | `wakeIn()` (`src/console/wake.ts`), not `setTimeout()`: after some minutes Chromium wakes the timers of a hidden page once a minute only, and an alarm would come so much later |

## What a session draws

The stimulus is painted by the same process as this window, and it must not lose a frame. So what moves here is small or lies on a layer of its own, and nothing is drawn while nobody sees the window (`session/drawing.ts`).

| What | When it is drawn |
|---|---|
| the live view, `session/LivePicture.vue` with `src/console/liveView.ts` | up to 20 times a second, 640 x 360 points at most, and only when the animal has moved |
| the map, `session/MapDrawing.vue`: three drawings that lie over each other | the ways of earlier trials when one ends; that of this trial four times a second; the animal once, and then it is only moved |
| the speed, `session/SpeedChart.vue` | four times a second |
| the trials and the events | when one ends, or when something happens. Of a thousand small plans only those in view are on the page, and that of the running trial is drawn four times a second |
| words and figures | once a second |

For a minute after a late frame of the stimulus the map, the speed and that small plan do with a quarter of that (`session/sparing.ts`), and if more frames are late the live view switches itself off until somebody wants it back. The live view and the map are built while the session starts, and draw the maze once from the start: to compile them when the animal runs would make frames late.

In which maze a session runs `session/scene.ts` knows from the main process, which has given it to the stimulus window. The status names the maze of the experiment, which can be another one.

What such a page costs a stimulus of v1 `node --experimental-strip-types test/perf/view/run.mjs --control v1-thousand` measures: the frames that come late with the window and without it, in turns.

## A session of v1

It is on the same page, as the store gives it in the same fields. `status.isV1` says which of the two it is, and only what v1 knows more is drawn besides, where it is known:

| What | Where |
|---|---|
| the worlds of the experiment | `session/plans.ts` has a plan for each: for the map, which goes with the animal from world to world, for the sheet and the results. `usePlans()` gives those of a maze of v0.3 in the same way |
| where the task is, its settings and its other values | `session/TaskModule.vue`, in the place of the settings of v0.3. What the file offers the operator (`setting` of a variable) has the label, the unit and the limits of the file, and a change counts at once or, if the file says so, from the next trial on, with what is said of it in v0.3. The others can only be read, by their names in the file |
| how the trials have ended | `session/outcomes.ts`: `useOutcomes()` has the outcomes in the order in which all parts tell them, each with its shape. `OutcomeTable.vue` has their shares block by block or world by world: this decides whether a session was a good one, and so its results open with it. Where all trials can only end alike nothing of this is shown |
| water | in microlitres where the valve is calibrated (`amount()`, `volume()` of `words.ts`). `WaterAmount.vue` is where an operator chooses how much a press gives, and `waterLeft.ts` in `src/console/` says when little is left of what the rig allows |
| its end | `results/FileLine.vue`: the folder, the seed of its trials where each session draws its own, and the command that runs the session again |

An outcome is told by a shape, and full is one with water. It is never red: red is for what is wrong with the rig, and an animal that errs is no alarm.

## The parts

| Part | For |
|---|---|
| `Voice`, `Headline`, `Fact` | the line at the top, with its name, its buttons and the facts below it |
| `EndButtons`, `ActButton` | the end of a session and its question; what one can do about an alarm |
| `Plate`, `Picture`, `Cells`, `Cell` | the place of a picture beside four cells, whose figures can be read from across the room |
| `RuledLine`, `Step` | the line of the steps, of the data file, of the port. `stepWidth.ts` says how wide a step will be |
| `Tabs`, `TabTools` | the titles of the lower part, and what belongs to the open list at their right end |
| `Columns`, `Module` | the places of the modules, and a module with its title |
| `Middle`, `FilePath` | a name that gives way in its middle, a path that may break after a folder |

Everything else comes from [src/ui](../ui/README.md): colours, letters, icons, and every part that is not only for this window. `window.css` holds the sizes that are larger here than there; what a part looks like is in the part.

The words are made without Vue in `src/console/`: `voice.ts` how it stands, `failures.ts` why a start failed, `keys.ts` which key does what, `words.ts` numbers and times. A page puts them where they belong and writes no sentence of its own about a state.

[test/control](../../test/control/README.md) shows the window in every state, takes pictures, and works it with real keys.
