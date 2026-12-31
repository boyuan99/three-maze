# The operator's console

While a session runs, the control window shows how it goes, and its operator can step in: give water, put the animal back to the start, hold it, black out the picture, change a setting, end the session. A session of v0.3 runs in the backend and one of v1 in a rig runtime of its own, and the two are talked to in different ways. A page of the window has to do with neither: `src/stores/session.js` shows it the one session that there is, in the same fields, and [what it can count on](#what-a-page-can-count-on) holds for both.

This page is for whoever writes such a page, an experiment of v0.3 that offers its operator more, a program that talks to the backend, or an analysis of data from a session in which somebody stepped in. The next section is about both versions, the last one about [a session of v1](#a-session-of-v1), and all between them about v0.3. The code of v0.3 is `backend/src/operator_console.py`; what a step does to the animal and the valve is in `backend/src/hallway_base.py`, and how the control window learns before a start what an experiment will give in `backend/src/description.py`.

Times are ms since 1970, lengths cm, angles radians. Trials are counted from 1; a trial goes on through every return to the start that is not its end.

## What a page can count on

- **One session at a time**, of either version. When it is over it stays in the store until another one begins. One that goes on never makes way for one that does not.
- **What is not known is not made up.** A number that nobody has told is null or missing, and a page shows none.
- **Old news is not taken for new.** If nothing is heard for 2.5 s, because the connection broke or because whatever runs the session hangs, `state` is `lost` until something comes. `heardAt` says how old all is that stands on the page.
- **A status comes once a second**, and within 0.1 s of whatever a person would notice.
- **Every event comes once and in order**, also if the connection broke meanwhile. A window that is opened in the middle of a session gets those from before: in v0.3 the last 500; in v1 every alarm, every step, the end of every trial and what became of its water, and of the rest the last 4,000. `src/console/watch.ts` says with `knowsAll` whether trials, water and steps are there from the start on.
- **A step is sent once**, and never again by itself. It is `done`, or `refused` with the reason, or `unknown`, and then nobody may believe that it was not done. The answer corrects that if it comes after all, and so does the event of the step. One that arrives more than 3 s late is not done any more.
- **That the valve may be open** is told for as long as it is so, after the end of the session too (`valve.mayBeOpen`).
- **Positions** come up to 20 times a second.

## Who may do what

Every client of the backend's WebSocket server counts as a stimulus window until it sends `observe`. Then it is an **observer**: it gets what is listed below instead of the samples of the treadmill, and it alone may send steps.

- `observe` needs the token that Electron's main process makes at every start and gives to the backend (`THREEMAZE_OPERATOR_TOKEN`) and to the control window. Any web page on the computer can open a WebSocket to the backend, and a step can open the valve. A backend that was started without a token has no observers.
- A session ends when the stimulus window that asked for it leaves, also while it is still starting, and whoever else is there. Observers may come, leave or hang as they like. They can send nothing but steps, `describe`, `ping`, `connect` and `disconnect`, and in a [rehearsal](adding-scenes-and-experiments.md#a-rehearsal) `drive` and `walker`.
- An observer that does not read what it is sent gets no more positions once 50 messages wait for it. With 500 its connection is closed.

## Messages

All have the form `{type, data, requestId?, timestamp}`. `timestamp` is when a message was sent, and the answer to a request carries its `requestId`.

| From the control window | Answer |
|---|---|
| `observe {token}` | `observing {session, events}`, the first message that an observer gets: the status, or null before the first session, and the last 500 events; or `observe_error {error}` |
| `operator {action, ...}`, a [step](#the-steps) | `operator_done {action, result}` once it is done, or `operator_error {action, error, code?}`, where `error` says in words why it was not |
| `describe {filename, rig?}`: what would a start of this experiment do? `rig` is what is [chosen for this PC](#chosen-for-this-pc) | [`description {...}`](#description) or `describe_error {error}`, in the words with which a start would fail. As long as a session or a rehearsal is running it is refused, because that comes first |
| `describe {}`: which ports are there? | `description {experiment, ports, warnings}`, where `experiment` is null. It is refused like the other one |
| `drive {forward, left, turn, look?}`, in a rehearsal: how the ball rolls for the next 0.5 s, in parts of its full speed from -1 to 1. `look`, which only the stimulus window sends, is what mouse and arrows have turned the animal by there in all, rad to the left: the next sample has all of it that none has had | none, or `drive_error {error}` |
| `walker {on}`, in a rehearsal: whether the ball runs by itself | `walker_done {on}` or `walker_error {error}` |

| To every observer | When |
|---|---|
| `session_status` | when the state changes and after every step that was done, within 0.1 s of every event and of a `walker`, every 0.1 s while a session starts, and at least once a second, until the next session begins |
| `session_event` | at once |
| `session_positions {rows}` | every 0.1 s, with the positions of the stimulus window since the last one, at most 20 a second. A row is `[t, x, z, y, heading, trial]`; y is the height |

How far a start has got its status says: `window.connected`, then a first sample in `samples.count`, the `valve`, the `dataFile`. The first status comes when the file of the experiment has been loaded, before the port is opened, which can hold up the backend for seconds.

The stimulus window gets one message for a step, `display {blank}`, which also comes at the start of a session that follows a black one. The answer to its `connect` has `blank` as well, for a window that opens later. A `teleport` reaches it as every other return to the start does, and a `freeze` as samples without speed or turn. In a rehearsal a sample (`serial_data`) also has the `heading` that it leads to, how much of the turn of the mouse is in it (`look`), and whether the animal is `held`: the window draws the turn of the mouse before the ball has it (`src/rehearsal/mouseLook.ts`). The window itself says that it has lost its picture with `renderer_status {picture: 'lost'}`, and `{picture: 'shown'}` when it has drawn one again, also before it asks for an experiment. Both are lines in the log and in `<data file without .txt>.renderer.jsonl`.

### session_status

A field with a question mark is left out when there is nothing to say.

| Field | Meaning |
|---|---|
| `state` | `starting` from the request of the stimulus window on, then `running`; `ended`, or `failed` if it could not start |
| `sessionId`, `experiment`, `maze` | another id for every session; the file in `experiments/`; the maze that it names, or null |
| `animal`? | the name of the animal, as somebody has said it [before the start](#which-animal-it-is) |
| `start` | where the trial that runs has begun, `{x, z, heading}`: the `START` and `START_HEADING` of the experiment, which a task can move for the next trial. Null for one that does not build on `hallway_base.py` |
| `startedAt`, `endedAt`?, `error`?, `summary`? | why it failed, in words, and if a file in `experiments/` is to blame with the place: `NameError in x.py, line 24: ...`; what the experiment counted, once the session has ended |
| `endedBy`? | what ended it: `operator`; or `window`, because its stimulus window has left, closed by hand or crashed. An operator who comes back should see at once that it ended by itself. A session that has `ended` without it: the backend was shut down |
| `trials`, `rewards`, `lastTrialAt`?, `lastRewardAt`?, `falls`? | what the task has counted, and when it last did. Trials are those that have ended. These numbers and `waterMs` are null if an experiment that does not build on `hallway_base.py` does not say them |
| `manualRewards`, `waterMs` | the operator's rewards, which are not in `rewards`; the [lengths](#the-steps) of all pulses added up, the task's and the operator's, without one that the end cut short |
| `samples` | `{count, perSecond, ageMs}` of the treadmill, the rate over the last 2 s. An age is null until there is something |
| `port`, `valve` | the treadmill's serial port; `{available, reason?, mayBeOpen?}`. Without a reason one that is not available has not answered yet, or the experiment does not say whether there is one. `mayBeOpen` is true as long as [the valve may still be open](#when-the-valve-does-not-close) |
| `dataFile`?, `dataBytes`?, `operatorFile`? | the data file, how much of it is on the disk, and the [record of the steps](#the-record), once there is one |
| `window` | the stimulus window: `{connected, ageMs, fps?, picture, warnings, lateFrames}`, the age of its last position, its frame rate, what its frame clock warns of, and how many frames have come late since the start, also if half of them or more do. `picture` is `shown`, or `lost` as long as the window has no graphics context: the animal sees black then, while positions, trials and water go on |
| `position` | `{x, z, y, heading, speed}`, the speed over the last second |
| `frozen`, `blank` | what the operator holds |
| `steps` | the names of the steps that are possible now |
| `settings` | what `set` can change: `{name, label, unit, min, max, value, waiting?}`, where `waiting` is the value from the next trial on |
| `actions` | what `run` can start: `{name, label}` |
| `rehearsal`?, `driver`? | true in a rehearsal, where water is only counted; what moves its ball: `keys`, `walker`, or null for nothing |

### session_event

`{t, kind, trial, ...}`, where `trial` is the trial that was running.

| `kind` | More |
|---|---|
| `start`, `end` | `end` has the `summary` and `endedBy`? |
| `failed` | `error` |
| `trial_end` | `durationS`, `rewarded` |
| `reward` | `n`, `ms`, `manual`; it is told when the valve has closed. The operator's rewards are numbered by themselves |
| `reset` | the animal is put back to the start; `cause` is `trial`, `fall`, `operator`, or `abort` if the task has aborted the trial |
| `fall` | |
| `operator` | a step that was done: its `action`, its arguments and its `result`, and `sentAt`, the `timestamp` of its message. A window whose connection broke before the answer came sees here that its step was done. A step that was refused is no event |
| `note`, `mark` | these two steps have events of their own; `text`. Their `t` is when they were sent, and `trial` the one that ran when they came |
| `warning` | `text`: what the experiment logs as a warning or an error, and what goes wrong in the backend or the stimulus window. While it goes on, it is told once. `code`?, if somebody has to lend a hand: `VALVE_MAY_BE_OPEN`, or `PICTURE_LOST`, each time that the stimulus window has lost its picture |

### description

What a start of the experiment would open and give, so that a page can say it before somebody presses Run. Nothing is opened for it, but for an empty file in the folder of the data, which Windows removes at once, and the next session does not notice it.

| Field | Meaning |
|---|---|
| `experiment`, `maze`, `start`, `settings`, `actions` | as in a [status](#session_status), with the values of the file; `start` is that of the first trial. `port`, `output` and `folder` are those of the file, or what is [chosen for this PC](#chosen-for-this-pc) in their place |
| `port`, `ports` | the treadmill's serial port, `COM3`; those that Windows has now, `{name, description}`. If the first is not among them, its cable is out |
| `output` | the output of the card that opens the valve, `Dev1/ao0`. Whether there is one shows at a start |
| `reward` | `{ms, variable}`: `WATER_DURATION_MS`; true if the experiment has a rule of its own, such as a `reward_ms()`, and can give another length in every trial, or none |
| `folder` | that of the data: `{path, isThere, canWrite, freeBytes}`. A start makes one that is not there yet; whether it can, nobody knows before, and `canWrite` is null. It is false where a start fails: Windows lets nobody write there, the disk is full, or there is no such disk, and then `freeBytes`, the room on it, is null |
| `canChoose` | whether what is chosen for this PC counts for this experiment: `{ballPort, waterOutput, dataFolder}`, each true or false, or null if nobody can say it before a start |
| `inFile` | what the file has where something else is chosen, by the same names: `{ballPort: 'COM3'}`, or null for what it decides in its code. Empty if all is as in the file |
| `rehearsal` | `{available, reason?}`: whether the experiment can be [rehearsed](adding-scenes-and-experiments.md#a-rehearsal), or why not |
| `warnings` | sentences for whoever starts it: what is not known and why, a setting that cannot be offered, a `WATER_DURATION_MS` with which the valve stays closed |

- **null means that it is not known**, and `warnings` say why. So it is with what the code of an experiment sets by itself, such as `self.PORT = 'COM5'` in `__init__`, and with what it opens by a method of its own, such as an `_open_data_file()` that does not call that of `hallway_base.py`. What is written into the class is known. What `trial_ended`, `trial_aborted`, `reward_ms` and the actions set counts in a trial only, and does not matter here.
- The file of an experiment that can be rehearsed is loaded for this as for a start, so what stands outside of its methods runs each time, and the backend waits for it. It can open no port and no valve and write or remove no file then, and a task that it begins does not go on: with `open('D:/sides.csv', 'w')` at its top, the data of the last session would be gone as soon as somebody chooses the experiment. Of a file that tries, also if it goes on after that, and of one that could open a device as it runs, only the text is read: a number, a word or a dictionary of them that its class names, and the rest from `hallway_base.py` if it builds on a class from there.
- Ask again before every start, and when the window gets the focus: a cable may have been plugged in, or the file edited.

### Chosen for this PC

A person can choose another port for the ball, another folder for the data and another output for the valve than the files name, for this computer and all of its experiments. The control window's main process keeps the choice (`electron/rigChoice.cjs`) and gives it to the stimulus window, which hands it on with `experiment_register {filename, rehearsal, config: {rig: {PORT, DATA_DIR, DAQ_DEVICE, DAQ_CHANNEL}}}`, each only if it was chosen, and the last two together. The control window asks `describe` with the same `rig`.

`backend/src/rig_choice.py` puts the values into the class of the experiment before one is made of it. There they hold for this one session, whatever the file has in its class and whatever its code sets later: `self.PORT` is the port that was chosen. The data file, the reports of the stimulus window and the record of the steps lie in the chosen folder, and those of a rehearsal in `rehearsals` below it. A `rig` that cannot be read lets the start fail in words, before anything is opened.

An experiment can open something with code of its own that does not ask for these names, such as `serial.Serial('COM5')`, or set one in its class from a method, as `Experiment.PORT = 'COM5'` does. Then the choice does not count for it, and it runs as its file says. So it is with the output of the valve if a method or a property of the experiment sets it or names one, such as `self.DAQ_CHANNEL = 'ao1'`, or if the file names another one besides, such as `LEFT = 'ao1'`: it may have several valves, and all of their water would come from the chosen one. A folder that the code makes of `self.DATA_DIR`, for each animal for example, lies in the chosen one. One that the class makes of its own `DATA_DIR`, such as `LOGS = DATA_DIR + r'\logs'`, was there before the choice and stays where the file has it: make it of `self.DATA_DIR` in a method. `canChoose` and `warnings` say so before the start; and if a session has opened another port or another folder than the chosen ones, its operator gets a warning. To let the choice count, open what `self.PORT`, `self.DATA_DIR`, `self.DAQ_DEVICE` and `self.DAQ_CHANNEL` say.

### Which animal it is

The control window asks for it before every session, and never before a rehearsal: Run waits until somebody has said it, or wants to try something out without one. What is said goes with the start. The stimulus window asks for it with `experiment_register {filename, config: {animal: {id: "m12", weight_g: 23.4}}}`, whose fields are those of [`schema/subject-v1.schema.json`](../schema/subject-v1.schema.json), as in v1; a field that is not listed there is kept as it is.

- What the schema does not allow begins nothing: the start fails in words, before the experiment's file is loaded. In a rehearsal none can be named.
- The status has the name, and [the record](#the-record) all that was said, once. The data file, its name and its rows are those of a session without an animal, and the log has nothing of it. Nor does the experiment get it.
- Without `animal` the session runs as ever, and nothing says which one it was.

## The steps

| Step | What it does | The data | Refused |
|---|---|---|---|
| `reward {ms?}` | opens the valve once: as long as `WATER_DURATION_MS`, or for `ms` | not in `rewards`. A trial that ends meanwhile gets its own reward afterwards | while the valve is open; less than 0.5 s after the last one; without a valve; outside the limits that the experiment declares for `WATER_DURATION_MS`, or with `ms` if it declares none |
| `teleport {to: 'start', trial?}` | puts the animal back to the start, as when a task aborts the trial: no water, and the trial goes on with its number and its time | a row at the last place and one at the start | if the stimulus window sends no position for 2 s; if `trial`, the number that the operator saw, is no longer that of the trial that runs |
| `freeze {on}` | holds the animal, or lets it go. What the ball does meanwhile is not caught up on. A fall goes on, and so does the time of the trial | the rows go on, with the counts of the treadmill and one place. In the first 0.3 s they show how the player rolls out, as after every stop: 2 mm at 11 cm/s | |
| `display {blank}` | the stimulus window shows black, and goes on beneath | | |
| `set {name, value}` | changes a setting from the next trial on, so that no trial has two values. Another `set` before that takes its place. The result has `fromTrial` | | outside the limits |
| `run {name}` | starts an action of the experiment | | |
| `note {text}`, `mark {}` | nothing, but the time is kept | | a note of more than 1,000 characters |
| `endSession {}` | ends the session as when its window closes: the valve first, then the port and the data file. The stimulus window stays open. The result has the `summary` | the file is complete | |

- **A session can begin with other settings than those of its file**, such as those with which the last one ended. The stimulus window asks for it with `experiment_register {filename, rehearsal, config: {settings: {name: value}}}`. They count from the first sample on, as if they stood in the class, also if the experiment sets them itself as it begins. If `set` would not take one of them, or if the experiment does not build on `hallway_base.py`, the start fails, in words, before the port and the card are opened.
- Before the session runs, only `display`, `note`, `mark` and `endSession` are possible. So it is always with an experiment that does not build on `hallway_base.py`, apart from its own actions.
- **A step is not done late.** The backend can hang, or a message can wait. If more than 3 s have passed since the `timestamp` of a step when its turn comes, it is refused, in words that say how old it was: by then nobody expects the water any more. So it is with one that has no `timestamp`. One from the future, which means that the clock was set back, counts as sent just now. A `note` and a `mark` are kept all the same, with the time at which they were sent, and `endSession` is always done.
- **Refused is not failed.** If a step fails in the middle, for example because the card does not answer during a pulse, its answer has the `code` `INTERNAL_ERROR`: nobody knows how much of it was done, so look at the events before you repeat it. So it is with a step that the end of the session cuts short: the valve closes at once, and some of the water may have come. An answer without a code is a refusal.
- Steps can come from several control windows. Freezing and blanking end with the session.
- **How long a pulse lasts.** The operator's pulses are timed as those of the task always were. On Windows the backend's timer goes in steps of 15.6 ms and can end a pulse almost two steps early: 70 ms last 47 to 78 ms, 63 on average, and 40 ms last 19 to 44, 33 on average. With 31 ms or less the valve may hardly open: of 200 pulses of 30 ms, 42 were shorter than 10. The backend runs above the normal priority of Windows, so other programs do not hold up a pulse; a slow disk still can.

### When the valve does not close

If the card does not take the voltage that closes the valve, the operator gets the warning `The valve could not be closed: it may still be open!`, with the code `VALVE_MAY_BE_OPEN`. Somebody has to shut off the water by hand, so a page should show this where nobody misses it, for as long as the status has `valve.mayBeOpen`: after the end of the session too, and in the next ones, until this valve has been closed after all. A rehearsal, which does not reach it, and an experiment that uses another output of the card change nothing in this.

## The record

Every step, done or refused, is a line of `<data file without .txt>.operator.jsonl`. The data file itself keeps its format. Without a step, an animal that somebody has named, and settings that the operator has chosen for the start, there is no such file.

```json
{"time": 1767323050000.0, "action": "reward", "arguments": {"ms": 40}, "trial": 2, "position": {"x": 0.0, "z": -24.011, "y": 0.5, "heading": 0.0}, "sampleUs": 3000000, "result": {"ms": 40, "n": 1}}
```

`time` is when the step came, or for a note and a mark when it was sent. `trial`, `position` and `sampleUs`, the clock of the treadmill, are always those of the moment at which it came: the row of the data file with this number in its seventh column is where the step belongs, or the next one if the window has lost that sample. Only a mark that has waited, because the backend hung, was made elsewhere: how `time` and `sampleUs` go together, another line of the record tells. `result` is what there is to say of a step that was done; a refused one has `error` instead, and one that failed in the middle `code` as well. A setting with which the session began has a line like that of a `set`, with `"atStart": true`. So has the animal, as the first line of all:

```json
{"time": 1767323045000.0, "action": "animal", "arguments": {"id": "m12", "sex": "female", "weight_g": 23.4}, "trial": 1, "position": {"x": 0.0, "z": 0.0, "y": 0.5, "heading": 0.0}, "sampleUs": null, "result": {}, "atStart": true}
```

If the disk refuses a line, it is written with the next one or at the end of the session, and the operator gets a warning. The backend's log has every step too, but nothing of the animal. An experiment that does not say which data file it writes has no record: then the operator is warned that what was said of the animal is not beside it. A step that came while there was no session, or to one that never ran, is only in the log, because it has no data file.

## What an experiment can offer

An experiment on `HallwayExperiment` has all steps from the start. With two declarations it offers more:

- `OPERATOR_SETTINGS` names attributes with a number that the operator may change: `{attribute: (label, unit, lowest, highest)}`. Choose limits within which the task works at any value, and say in a comment where they come from. Read a setting in the method that uses it: `BIG = 2 * WATER_DURATION_MS` in the class stays as it was, and a `set` does not change what `__init__` has worked out.
- `OPERATOR_ACTIONS` names methods without arguments: `{method: label}`.

```python
"""Hallway01 with water at both ends, and probe trials without water when the operator wants some."""

from backend.src.hallway_base import HallwayExperiment


class Experiment(HallwayExperiment):
    MAZE = 'Hallway01'

    # A pulse of 30 ms may not open the valve. The walls are at 100 cm, and a trial must not end beside the start
    OPERATOR_SETTINGS = {'WATER_DURATION_MS': ('Reward', 'ms', 40, 300),
                         'TRIAL_END_Y': ('Trial ends at', 'cm', 20, 90)}
    OPERATOR_ACTIONS = {'start_probes': 'Five trials without water'}

    probes = 0  # how many are still to come

    def start_probes(self):
        self.probes = 5

    def reward_ms(self):
        if self.probes > 0:
            self.probes -= 1
            return 0
        return self.WATER_DURATION_MS
```

- An action runs between two samples, in the one event loop that also reads the treadmill and closes the valve. So it must not wait with `time.sleep`; an `async def` may `await asyncio.sleep(...)`. What it returns is the `result` of the step. If it fails, the operator gets the error, and the session goes on.
- What cannot be right in a declaration, such as a name that the class does not have or a reward longer than `MAX_REWARD_MS`, is not offered, and the operator gets a warning. A property that refuses its new value at the start of a trial keeps the old one, and the operator gets a warning as well.
- `reward` without `ms` uses `WATER_DURATION_MS`, also if the task has a `reward_ms()` of its own.
- What an experiment logs with `self.log(text, logging.WARNING)` or as an error is shown to the operator.

## A session of v1

Electron's main process starts a rig runtime for every session of v1, and for every rehearsal, and tells the control window of it (`window.electron.onRuntime`): its address, the operator's token, the folder of the session, the name of the experiment's file and the animal. The store connects by itself, as a monitor of the [link protocol](../protocol/v1/SPEC.md#what-a-monitor-is-told), which is told ten times a second how the session stands, what has happened and where the agent has been. `src/console/runtimeNews.ts` makes of that what a page knows from v0.3, and `src/console/runtimeLink.ts` makes commands of the steps.

Windows that look on cost the session next to nothing, however many there are and whether they read or hang. With a simulated ball of 1,000 samples a second, 99 of 100 samples reached the motion worker at most 1.1 ms later than the quickest one when nobody looked on, 1.3 ms with five windows and 1.6 ms with ten. The runtime took 69 to 72 % of one processor core each time, and its heartbeats, which may lie 100 ms apart, were never 50 ms apart (2026-12-25, four times 20 s each on a PC that had other work to do).

In the status these fields are other ones than in v0.3, or are there besides. As there, one with a question mark is left out when there is nothing to say.

| Field | Meaning in v1 |
|---|---|
| `isV1` | true |
| `offers`? | what the experiment's file says of its task, once the window has read it (`src/console/offers.ts`): the names of the ends of its trials, its blocks, and its values with what they can be. Another program would read the file itself |
| `experiment`, `maze` | the name of the experiment's file, `context-a-b-a.experiment.json`; null, because its worlds are in that file |
| `startedAt` | when the rig was asked for the session, and once it runs when it began to |
| `endedBy`?, `error`?, `endReason`? | `operator`; `window`, because the stimulus has gone or stood still; `task`, which came to its end or has a mistake in it; or `program`, three-maze itself. With an `error` the session was aborted. Else `endReason` says why it ended, if there is more to say than who did it |
| `trials` | null for an experiment without a task, which counts none |
| `falls`? | how often the animal has sunk by 0.3 cm where it has no floor, as in v0.3. In `events.jsonl` a `fall` begins sooner: as its middle leaves the floor, on whose rim it can still rest and come back |
| `waterMs`, `waterUnmeasured`?, `waterUl`?, `reward`? | null without a valve; of so many pulses nobody has measured the length, and they are in `waterMs` as long as they were to be; how much water that was, with a calibration of the valve; what one reward is, `{ms}` or `{ul}`: as much as the task has given last, or before its first one as much as its file says, if all are of one size |
| `waterRefused`?, `waterCut`?, `waterUnsure`? | the water that did not come as it should: how many rewards of the task were refused, without those of a trial that does not count, which gets none, and without one that the end of the session has cut off; how many pulses were cut short, which are in `waterMs` and in neither count of rewards; and of how many, of the task or of a button, nobody knows how much came, which are in no other figure |
| `waterLimits`? | what the rig file allows, `{longestMs, gapMs, mostMs, leftMs, ul?}`: the longest pulse, the time between two, how long the valve may be open in the session and how much of that is left, and with a calibration the least and the most in microlitres |
| `samples`, `ball`? | `lost` besides: so many never came. It is missing for a ball of which nobody can tell; what that is worth says `ball`, the [guarantee level](protocol/device-v1.md) of the device. `unread`: so many of its lines made no sense |
| `simulated`? | what of the rig is only simulated, by its role in the rig file: with `motion` no ball is read, with `reward` no valve opens. All figures are there as if it were real, so a page has to say it. A rehearsal, in which nothing is real, says only `rehearsal` |
| `dataFile`, `dataBytes`, `unwritten`? | the folder of the session; how much of all its files is on the disk; which of them are no longer written and why, a sentence for each |
| `isArmed`, `scene`, `window` | how far a start is: the ball and the valve have answered, and the files are open; and then the stimulus window is `absent`, `loading` or `ready`, and `gone` at its end. Its frames a second are those of its screen, and any number is right, because the ball moves the animal and no frame does |
| `distance`?, `licks`? | the way that the animal has run; contacts with the spout, `{count, level}` |
| `world`, `spawn`?, `block`?, `taskState`?, `variables` | where the animal is, and on which spawn it was put last; and where the task is |
| `frozen`, `blank`, `heldBy`, `blackBy` | the first two are the operator's, as in v0.3. The other two name everybody who holds the animal or keeps the screen black, such as the task between two trials |
| `settings`, `actions` | those of the task's variables that the file means for its operator (`setting`), with the names and limits that it gives them; its buttons. Both are empty until the window has read the file. A setting with `applies: 'nextTrial'` is changed from the next trial on, and has `waiting` until then, as in v0.3 |

Of the events, `trial_start` says that a trial has begun, with its `world` and `block`: between two trials none runs, and what happens then has the number of the last one. `trial_end` has an `outcome`, a name from the experiment or null, and `values`, what the task keeps of the trial. A trial can have several rewards, and the valve can close after its end, so `rewarded` says only what was known then; the trial in the store is corrected. A `reward` has `ul` with a calibrated valve, `isAsked` if its length was not measured, and `isCut` if the valve was closed early, with the reason as `why`. One that was refused is a `warning` with the code `NO_WATER` and the reason; one of which nobody knows how much came is a `warning` with `WATER_UNKNOWN`. `world_switch` says where the animal went. `trial_void` says that a trial does not count, and `why`, because the picture stood still in it, or the ball; it gets no more water, the trial in the store has `void`, and `tally` counts it apart from those that are in a share. What an operator caused has `byHand`. In a rehearsal `walker` says in `text` why the walker cannot get on; once it has given up that is a `warning`.

In a [rehearsal](running-v1-experiments.md#rehearsing) `rehearsal` and `driver` are there as in v0.3, and the store's `walk(on)` and `drive(parts)` do the same. The runtime says at once who moves the animal now, whoever has taken it. What somebody wants of the ball is in no record: what the ball did is, in the samples.

The steps are those of v0.3, with these differences. None is possible before the session runs.

| Step | In v1 |
|---|---|
| `reward {ms?}` or `{ul?}` | is answered once the valve has closed. The result has the `ms`, `ul`, `isAsked`, `isCut` and `why` of the event of this reward, and `n`, the number of those by hand so far. The rig file has the limits |
| `teleport {to: 'start', trial?}` | puts the animal where the task has put it last in this world. It is refused if another trial than `trial` has started meanwhile |
| `set {name, value}` | counts at once, or from the next trial on if the file says so of the setting (`applies`). The event has `fromTrial` then: the trial after the one that runs or ended last. The task can set the same variable again |
| `run {name}` | presses a button of the experiment. It is `done` once it was pressed: what became of its water the events say. One that ends or begins a trial, or moves the animal, is refused if another trial has started meanwhile |
| `run {action}` | does any action of an experiment file, such as `{"trial": {"end": "by_hand"}}` or `{"switchWorld": "contextB"}` |
| `endSession {}` | is `done` when the session is over, and `unknown` if the runtime goes before that. There is no `summary` |
| `note {text}` | takes up to 500 characters |

- **Alarms.** The runtime raises one for everything that puts the data or the animal at risk, once for each trouble, with a code and a reason for the [record](data-format-v1.md#5-eventsjsonl). What the operator reads stands in `src/console/alarmWords.ts`, in words that say what to do. A new alarm needs a line there; a test fails without it.
- **Every step, done or refused, is a row of `events.jsonl`** in the folder of the session, with `src` `operator`.
- **What is kept of a session** besides its folder is one record in the list of the control window (`src/console/records.ts`), as in v0.3. A note, or the right name of its animal, that somebody adds to it later stands in that record alone ([the list of sessions](running-v1-experiments.md#the-list-of-sessions)). For v1 it has under `v1` how the trials ended, block by block, how much water that was in microlitres, how many rewards the rig refused, how many pulses were cut short or could not be confirmed, how many samples never came and how often the animal licked: so the results of an earlier session open with them. Its paths and its events are in its folder alone.
- **Before a start**, `describe()` says of an experiment of v1 what the chosen rig file says: the ports, the valve, the folder of the data; and if none is chosen, or it cannot be used, why the experiment cannot run.
- **The line of the valve can be flushed only between sessions**, by "Flush the line" beside the water (`window.electron.flushLine(ms)`), if the rig file has `safety.prime`. A [process of its own](rig-file-v1.md#the-valve) opens the valve once; while it does, no session starts, and while a session or a rehearsal is on, no flush does. Closing the panel closes the valve. So it is with a test of the valve on the page Valve test (`window.electron.testValve(...)`, [Testing the valve](running-v1-experiments.md#testing-the-valve)). If the process is gone without having said that the valve is closed, another one closes it; if that fails, too, the page says that it may be open, as after a session, and starts nothing until somebody has shut off the water. The link has a command for a flush within a session, `prime`, which no page uses.
