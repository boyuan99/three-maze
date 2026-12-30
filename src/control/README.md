# The control window

The window in front of the operator, with which the program begins (address `/`): the list of experiments, the running session with the operator's steps, and the serial monitor. It is made for one person alone at a rig, often in a dark room and in a hurry: what one has to see from across the room is large, what is wrong comes first and says what to do, and no slip of a hand gives water twice.

`ControlWindow.vue` holds what is there on every page: the bar, which is also the title bar, the theme, the title of the window, the keys, the alarms, short messages, and the link to the backend. It shows one of two pages, and a look at a maze over both.

## Who draws what

| Place | At rest | From the press on Run to the summary |
|---|---|---|
| the line at the top: how it stands, and what to do next | `rest/RestHead.vue` | `session/SessionHead.vue` |
| the picture and four cells | `rest/RestPlate.vue` | `session/SessionPlate.vue` |
| one ruled line | `rest/AnimalLine.vue`, which animal the next session of v1 is with; below it `rest/StartLine.vue`, with which settings | `session/StepsLine.vue`, after the end `session/FileLine.vue` |
| the lower part, whose titles are the switch between its lists | `rest/ExperimentList.vue`, also during a session; `rest/SessionList.vue`, `rest/ProblemList.vue` | `session/Modules.vue`; after the end `session/TrialSheet.vue` and `session/EventLog.vue`, and for v1 `session/OutcomeTable.vue` before them |

`ExperimentsPage.vue` and `LowerPart.vue` put these together, so that everything stays at its place from the start of a session to its end. Besides them stand `rest/EmptyPage.vue`, `rest/LookPage.vue`, `serial/SerialPage.vue`, in whose place `serial/TakenPort.vue` stands while a session has the port, and `serial/Band.vue`, the session above the serial monitor. `rest/StillPicture.vue`, a maze as it looks from the start, is also the picture of a session that starts, that could not start, or of which only the record is left. A component that says PLACEHOLDER at its top shows only how the parts are used.

What the window has to know of a page that is not shown stands beside it: `rest/rest.ts` what is chosen, what a look at the rig says, how long the lists are, what a start needs, and the records of past sessions; `serial/port.ts` which port is open. Both pages stay alive while the other one is shown, so a component that draws by itself stops in `onDeactivated`. One that comes meanwhile, such as the summary of a session that ends under the serial monitor, is not told that its page is hidden: it can only ask whether its element is in the document (`isConnected`).

## Before a session

What stands on the page at rest is to be true, and to say before the press on Run what would else be found out after it. In `rest/`:

| File | For |
|---|---|
| `rest.ts` | what is chosen, and what speaks against a start: a maze that is not there, a sky without its image, a mistake in the experiment's file. What has stood on the page stays there. If its file goes, nothing takes its place, because the key of Run would start that |
| `descriptions.ts` | what the backend says of the experiment that is chosen (`describe` in [docs/operator-console.md](../../docs/operator-console.md)). It is asked with another choice, with an edit of the file, when the window gets the focus and after a session, for the ports alone every few seconds, and never while a session is on |
| `cells.ts` | all that in the words of the four cells. What nobody knows is a dash. The settings with which the last session ended are offered there and are never taken by themselves. They hold for one session, and for the same run again from its summary |
| `rig.ts`, `onRig.ts` | of an experiment of v1, which knows of no ball, valve or folder: the rig file that is chosen for all of them, and the four cells by what it says. What a reward comes to on this rig works `src/console/rewards.ts` out as the rig runtime does |
| `animal.ts`, `subjectFields.ts` | which animal it is, and the fields that ask for it, which are those of `schema/subject-v1.schema.json`. What somebody has said is taken at the press on Run, and is let go once the session runs |
| `startSettings.ts` | with what a session of v1 starts, where its experiment lets one choose. It holds for one session, as in v0.3. A value that cannot be keeps Run from starting, and the form never shows one that a start would not take |
| `flush.ts` | water through the line of the valve while no session is on |
| `list.ts` | the lines of the lists, what is wrong with each, and their order |
| `shelf.ts` | what a person does with the list: importing, pairing, taking off, taking the last change back; the menus, the folders and the scene designer |
| `plans.ts` | the small plans of the experiments of v1 in the list. Each is made once, one after the other, until its file changes, and none while a session is on |
| `pictures.ts` | the still pictures. Each is drawn once and kept, and none while the window of a scene is open, whose process would draw it |

What a press on Run cannot do without, such as a rig file or the name of the animal, `startOf()` says as `trouble`, and `control.ts` brings the keyboard to it. What the runtime alone finds out is told in the place of the start, with what helps (`src/console/failures.ts`, `rest/StartHelp.vue`).

While a session runs the list is there to choose what comes next. Nothing in it starts, looks or loads anything then, and the pair that runs stays as it is.

## What they share

`const { session, voice, view, steps, now } = useControl()` in the setup of any component; the header of `control.ts` has the list. The session has the fields of the store (`src/stores/session.js`) with what `src/console/watch.ts` adds, from the press on Run on. What a person has chosen or written lives in `view` (`view.ts`), with the page that draws it, and stays when one goes from page to page.

| For | Use |
|---|---|
| something to press | `parts/PressButton.vue`, and for a way of stepping in `parts/Step.vue`. Both take no press that was meant for what stood in their place before (`press.ts`) |
| a step, by its button or its key | `steps.water()`, `steps.back()` ... (`steps.ts`). What came of it is in `view.outcomes` |
| starting and ending | `run()` what is chosen, `again()` what is on the page, `cancel()`, `askEnd()`, `end()`, `close()` of `useControl()`, and nothing else. A rehearsal (`run(true)`) begins with the walker |
| the list | `choose({ kind, id })`, `openPast(record)`. `entry` is the id of what is on the page, `next` what was chosen for the next animal |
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
| the worlds of the experiment | `session/plans.ts` has a plan for each: for the map, which goes with the animal from world to world, for the sheet and the summary. `usePlans()` gives those of a maze of v0.3 in the same way |
| where the task is, its settings and its other values | `session/TaskModule.vue`, in the place of the settings of v0.3. What the file offers the operator (`setting` of a variable) has the label, the unit and the limits of the file, and a change counts at once. The others can only be read, by their names in the file |
| how the trials have ended | `session/outcomes.ts`: `useOutcomes()` has the outcomes in the order in which all parts tell them, each with its shape. `OutcomeTable.vue` has their shares block by block or world by world: this decides whether a session was a good one, and so its summary opens with it. Where all trials can only end alike nothing of this is shown |
| water | in microlitres where the valve is calibrated (`amount()`, `volume()` of `words.ts`). `WaterAmount.vue` is where an operator chooses how much a press gives, and `waterLeft.ts` in `src/console/` says when little is left of what the rig allows |
| its end | `session/FileLine.vue`: the folder, the seed of its trials where each session draws its own, and the command that runs the session again |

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
