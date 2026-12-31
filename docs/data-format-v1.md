# Data format v1

A session of v1 is a folder of plain text. These lines of Python read one:

```python
from threemaze.record import read_session

session = read_session("D:/three-maze-data/ses-20261225T101500_rig-sim")
print(session)                                      # what it was, and what one has to know about it
x, z = session.pose["x_cm"], session.pose["z_cm"]   # columns of pose.tsv, as numpy arrays
for trial in session.trials.rows:                   # the rows of trials.tsv, as dicts
    print(trial["trial"], trial["block"], trial["world"], trial["outcome"])
```

`npm run session:example` makes such a folder: a minute of a session on the simulated rig, in which a program that knows the task stands in for the mouse. The lines run in the folder of three-maze with its own Python (`.venv/Scripts/python`); any other Python from 3.11 on that has numpy does too, once that folder is on its path (`sys.path.append("C:/three-maze")`). What each column and field means, the rest of this page says; its unit is the end of its name. [Section 11](#11-reading-the-files) goes on from here, and [section 12](#12-running-a-session-again) runs a session again to see whether its folder holds all of it.

- Status: **draft**, `format_version` `1.0.0-draft.9` (2026-12-25). It is frozen as `1.0.0` before v1.0-rc; until then it grows (section 13), and every change raises the draft number, unless whoever reads a folder of either kind reads it rightly: one of before 2026-12-30 has no `rig.replaced` in `session.json`, and `rig.data_root` alone says whether its data lay where the rig file says. A folder of draft.8 (2026-12-25) does not say of which commit the pages were that moved the animal and drew the picture (`build.git_commit`). One of draft.7 (2026-12-25) also does not say what the operator chose for the experiment before the session (`settings` in `session.json`). One of draft.6 (2026-12-25) also does not say which of its trials ran in front of a picture that stood still: its `trials.tsv` has no `void`, and its `events.jsonl` no `trial_void` and no `silence`; one that was aborted while it ran has no state `stopping`, and lacks the last frames. One of draft.5 (2026-12-25) also has no licks, neither `licks.tsv` nor the lick columns of `samples.tsv`, and is of a session without water: every reward in its `commands.jsonl` was refused, and one that an operator asked for counts there for a trial; it may lack `values` in its `trials.tsv` and `veiled` and `covered` in its `frames.tsv`, which came without a new number; it has no copy of its experiment file, and its `session.json` says neither which animal it was (`subject`) nor which code moved the agent (`motion`) and what the experiment was compiled to (`compiled`), nor why something is null (`unknown`), nor how far and how fast the animal ran (`statistics`); and its `recording.files` has no hashes. One of draft.4 (2026-12-24) also holds nothing of the experiment's task but what the motion core reports, and nothing of an operator; its `trials.tsv` has no `block`, no `world`, no `operator` and no `values`, and its `frames.tsv` does not say what a transition between two worlds hid (`veiled`, `covered`); it does not say who or what ended a session that is complete, nor which version of the experiment file it ran (`assets`), and one whose scene had gone counts as complete too; and it has no alarm for a frame clock that failed its check, for a ball that fell silent, for a picture that stood still or for a session without a single pose. One of draft.3 (2026-12-24) also holds every batch of poses and frames whole in `link.jsonl`, besides its rows, and has no device `profile` but `v1` and `legacy-v0.3`. One of draft.2 (2026-10-26) also lists only the recorder's files in `recording.files` of its `session.json`, has no alarm for a file that could not be written, does not say why a motion worker closed its connection (`close_reason`), and leaves a device's diagnostic messages to its raw-line log. One of draft.1 (2026-10-22) also has no `alarms` in `session.json` and no `alarm` events.
- Written by: the rig runtime, [`threemaze/record/`](../threemaze/record/). The tables and logs below are those of `threemaze/record/formats.py`, and `session.json` is that of [`schema/session-v1.schema.json`](../schema/session-v1.schema.json); `test/backend/runtime/test_data_format.py` fails when this page and the code or the schema list different columns or fields.
- Related: [device protocol v1](protocol/device-v1.md) (section 7.2: the device sample, which is one row of `samples.tsv`), [link protocol v1](../protocol/v1/SPEC.md) (the messages that most rows come from), [ADR-0002](adr/0002-task-engine-location.md) (Rig runtime: the runtime owns all persistence; Stamps), [ADR-0003](adr/0003-render-worker-priority.md) (1d: the frame log), [gate analysis](timing/gate-analysis.md) (reads `frames.tsv` and `longtasks.jsonl`).

A v1 session folder holds what happened in a session as plain text: tables (`.tsv`) for records that come in streams and logs (`.jsonl`) for everything else, written while the session runs. Every device sample gets its row in `samples.tsv` the moment the runtime receives it, whatever the motion worker or the renderer does. In v0.3 a data row was written only when the renderer reported a position, which caused the four data-logging defects of the end-to-end bench and the stale first row (`test/e2e/README.md`, Known failures and Known limits); the v1 recorder has no such path.

Why text: the 2026-10 experiment-data design compared formats. TSV and JSONL stayed readable after 20 of 20 random process kills during continuous writing, losing at most the last second, while Parquet was unreadable after 20 of 20 (it has no footer until it is closed), and text can be read with any tool or language. Parquet and NWB are formats to convert to after a session, never live formats.

## Contents

1. [The session folder](#1-the-session-folder)
2. [Conventions](#2-conventions)
3. [samples.tsv](#3-samplestsv)
4. [pose.tsv](#4-posetsv)
5. [events.jsonl](#5-eventsjsonl)
6. [commands.jsonl](#6-commandsjsonl)
7. [trials.tsv](#7-trialstsv)
8. [frames.tsv](#8-framestsv)
9. [longtasks.jsonl](#9-longtasksjsonl)
10. [session.json](#10-sessionjson)
11. [Reading the files](#11-reading-the-files)
12. [Running a session again](#12-running-a-session-again)
13. [What later plan items add](#13-what-later-plan-items-add)
14. [Sources](#14-sources)

## 1. The session folder

```text
<data root>/<session id>/      the rig file's dataRoot, or the folder chosen in its place; the id is ses-<local time>_rig-<rig name>
  session.json                 the session record (section 10)
  rig.json, rig.json.sha256    the rig file as validated, and its SHA-256 (docs/rig-file-v1.md)
  experiment.json, experiment.json.sha256
                               the experiment file as the launcher gave it, and its SHA-256
  samples.tsv                  one row per device sample, written on receipt
  licks.tsv                    one row per lick edge; only of a rig that records licks (section 3)
  pose.tsv                     one row per pose of the motion worker
  events.jsonl                 every non-stream event
  commands.jsonl               commands and acks, output requests and their outcomes
  trials.tsv                   one row per trial
  frames.tsv                   one row per rendered frame
  longtasks.jsonl              long tasks of the stimulus window's main thread
  link.jsonl                   the link log: what went over the link to the motion worker
  raw/<device>.tsv             a device's raw-line log (the format of tools/capture_raw.py)
  sim/<device>.jsonl           a simulated device's own log (docs/rig-file-v1.md)
```

While a session runs, its folder also has `session.lock` and `session.reserve`, room that is kept for the last `session.json` in case the disk is full by then.

The runtime creates the folder, and every table with its header row, when it arms the session (plan item DPR-06a), so a table without rows still says what it would hold. `rig.json` and `experiment.json` are exact copies of the files that the session was set up with: `sha256sum -c experiment.json.sha256` checks one. The runtime reads the experiment file when it is started (`--experiment-file`), the scene reads it again when it opens; if the two have not read the same bytes, the session is aborted before its first sample. Its images are not copied; `render.assets` in `session.json` has the hash of each. Where the data root lies on a rig is the project owner's decision D16, which is open: until then it is the rig file's `dataRoot`, or the folder that somebody has [chosen for the computer](rig-file-v1.md#chosen-for-one-computer) in its place.

Where the rows come from (the recorder's input interface, `threemaze/record/recorder.py`):

| File | Rows come from | Through |
|---|---|---|
| `samples.tsv` | the motion device's reader (plan item DPR-03), once per accepted sample, handed on by the session as the reader hands it over | `sample()` |
| `licks.tsv` | the same reader, as it receives them, if the rig file binds the role `lick` | `lick()` |
| `pose.tsv` | the motion worker's `pose.batch` messages, by the link server (DPR-06b) | `poses()` |
| `events.jsonl` | the motion worker's `event` messages, of the motion core and of the task it runs (TS-14); `render.report` ready and clock; what an operator asks for, by the link server (DPR-05b); the runtime itself | `motion_event()`, `render_report()`, `event()` |
| `commands.jsonl` | the water that the task or an operator asks for and what came of it, by the session (section 6); the commands of code tasks and their acks (phase 2) | `command()` |
| `trials.tsv` | built by the recorder from the trial events and the reward requests and outcomes | |
| `frames.tsv`, `longtasks.jsonl` | the render host's `render.report` frames and long_tasks, forwarded by the motion worker | `render_report()` |

The link server (`threemaze/link/server.py`, plan item DPR-06b) hands the recorder every `pose.batch`, `event` and `render.report` of the motion worker as it receives it, with its receive time, and the motion worker's `hello` to the session record. A message the recorder refuses gets no row; the link server logs it and writes a `warning` event (`link_not_recorded`, for the first 10), and the first one raises an alarm. The motion worker may connect while the session is configured, before it has a recorder: what it sends then waits in the link server (at most 10,000 messages) and is recorded when the session is armed, after the `armed` state event and with the receive times it had; a session that never gets armed records none of it. When the session ends, the link server sends the motion worker the samples it has not sent yet and gives it up to 1 s for the pose of the last one (link protocol, P1) and the render host up to 0.25 s for its last frames (R4), before the final `session.state`, and an alarm says if either did not come; the session waits for this, until 9 s after its end began at the latest, before it closes its files, so that the last poses, events and frames, and the alarms the end raises, are recorded.

The link log, `link.jsonl`, is the protocol's own record, from before the session is armed to its end on the link. Each line is an object with `t_ns` (the session clock), `event` and, for what a client did, its name (`client`). It holds every message a client sent except heartbeats, with its receive time (`hello`, without its tokens; `pose.batch`, `event` with `stale`, `render.report`, `client_error`; `command` with `sent_as`, the `id` under which the motion worker got it, or null; `ack`): whole, but for the poses and frames that have their rows, which it only counts (below); how many messages the recorder could not take (`unrecorded`); the messages the server could not use, and why (`bad_json`, `bad_message`, `ignored`, `not_permitted`); what the server decided (`welcome`, `refused`, `session_state`, `alarm`, `cut`); when each connection closed, with the code and the reason the client gave (in one line, with a space for every slash), and its heartbeats (`closed`); and at the end the poses still missing (`poses_missing`) and the totals of the samples sent (`stream_end`).

A batch of poses that has its rows in `pose.tsv` is one short line, and so is a batch of frames that has them in `frames.tsv` (a `render.report` with `frames`, `first_frame` and `last_frame`):

```json
{"t_ns":41468918382600,"event":"pose.batch","client":"motion-1","t":65400,"poses":3,"first_seq":0,"last_seq":2}
```

`t` is when the motion worker sent the message, in µs on its own clock. The message's rows are those whose `t_host_ns` is the line's `t_ns`, and with them the line says all that the message said. A batch is whole if it came before the session was armed, if the recorder refused it, if it has a property the protocol does not know (SPEC.md, E5), or once its table can no longer be written.

## 2. Conventions

**Text.** Every file of sections 3 to 10 is UTF-8, and every line ends with LF (v0.3's data files ended lines with CRLF); the raw-line log and the simulated device's log of section 1 have formats of their own. A table starts with one header row of column names; cells are separated by one TAB, with no quoting, since no value can hold a TAB or a line end: the recorder refuses a name or id with any character outside its pattern, a line end included, and in a cell that holds JSON both are escaped. A log holds one JSON object per line, compact, with every character outside ASCII escaped. No table or log has comment lines.

**Values.** Integers are written in decimal. A float is written as the shortest decimal that reads back as the same double (Python's `repr`; JavaScript's `JSON.stringify` picks the same digits but writes, for example, `1e16` as `10000000000000000` where Python writes `1e+16`), so every float reads back exactly (`test/backend/runtime/test_recorder.py`, 3,000 random doubles, each written in that shortest form). A float column also takes a whole number, which JavaScript sends as an integer (`0.0` arrives as `0`), and writes it as a float (`0.0`). A table writes a boolean as `1` or `0`, a log as `true` or `false`. A cell of type json (`values` in `trials.tsv`) holds an object, written as in a log; the quotes in it belong to it. An empty cell means the value is absent, and only the columns whose description says so can be empty. NaN and infinity are never written: the recorder refuses them, as the link protocol does (SPEC.md, E2). Integer counts, not the floats derived from them, are the source of truth (plan item DPR-26).

**Units** are the last part of a column or field name:

| Suffix | Unit |
|---|---|
| `_ns` | nanoseconds, an integer |
| `_us` | microseconds, an integer |
| `_cm` | scene units: 1 unit = 1 cm (ADR-0001) |
| `_rad` | radians; a heading or a turn is positive counter-clockwise seen from above, and heading 0 looks down −Z (ADR-0001 R1) |
| `_counts` | raw sensor counts, before calibration |

A name without a suffix is a number without a unit (`seq`, `epoch`, `gap`, `frame`, a count of rewards), a bit field (`flags`), a boolean or an id.

**Clocks.** Each time belongs to one clock and is compared only with times of that clock (link protocol, section 4.2):

| Clock | Fields |
|---|---|
| the session clock: `time.perf_counter_ns()` of the runtime | `t_host_ns` everywhere: when the record reached the runtime (for a sample: the read that completed its line, device protocol v1 rule H1) |
| the device clock, unwrapped to 64 bits (device protocol v1, H6) | `t_dev_us` |
| the render host's `performance.now()`, named by `time_origin_us` | `raf_us`, `entry_us`, `exit_us` in `frames.tsv`; `start_us` and the other `_us` times in `longtasks.jsonl` |

Wall-clock time stamps nothing; `session.json` keeps the wall clock read together with the session clock, so that a session can be placed on the calendar. Mapping one clock onto another is plan item DPR-14.

**Order.** Rows and lines are written in the order the runtime received them; for the motion worker's events that is their dispatch order (link protocol, V2). `seq`, the device's sample number, joins `samples.tsv`, `pose.tsv`, `events.jsonl` and `frames.tsv`; a session has one stream, so a `seq` names one sample.

**Crashes and failing disks.** One writer thread (`threemaze/record/writer.py`) writes every table and log of the folder: it writes, flushes and fsyncs each file about once a second, and fsyncs each header when it creates the file. The lines go to their files in the order in which they came, and what a log gets is with the operating system before the next line goes anywhere: so a runtime that is killed leaves no pose behind without the event, or the action of an operator, that it came of. A crash of the runtime therefore loses at most about the last second, and every file stays readable, except that its last line may be cut off; readers drop a last line that has no line end (section 11). In `test/backend/runtime/test_recorder_crash.py` a process recording at 1,000 samples per second is killed 20 times: every file of every run read back, and the newest sample on disk was 0.16 to 0.94 s older than the kill (development PC, 2026-10-22, measured under the bench lock of `test/e2e/README.md` with the CPU 1.4 % busy at the start). Rows of `trials.tsv` wait in memory until their trial is complete (section 7), and the events and commands they are built from are on disk. Neither the devices' readers nor the event loop that carries the link waits for the disk, so a disk that hangs for a moment delays no sample. A file that can no longer be written, for example because the disk is full, raises one alarm (`source` `recorder`, with its name in `file`), and the session goes on without it: its later lines are lost and counted, and `recording.errors` in `session.json` names it.

**Free disk.** The runtime arms a session only if the data root has room for an hour of its data, which covers the 30-minute sessions of the week-6 gate (ADR-0003, Decision 2) and of plan item REN-25 twice over; a longer run, such as ADR-0003's phase-3 soak of 4 to 8 hours, needs its room checked before it starts, from the hours the free space holds, which `session.json` records (`preflight`). A motion device that states no sample period (neither in its description nor in its hello) cannot be checked: the runtime then logs a warning and `preflight` is null. The volume is estimated from rows of the session's own formats holding the long values of a long session (`estimate_bytes_per_hour` in `threemaze/record/recorder.py`): per sample a `samples.tsv` row, a `pose.tsv` row and a raw-line log line, plus `frames.tsv` rows at 144 frames per second, the rate at which the experiment-data design measured its frame table, and a line of `link.jsonl` per message that poses or frames came in. That is 1.38 GB per hour at 1,000 samples per second with 3 axes, 0.42 GB at 250 and 0.11 GB at 20 (`rigs/sim.json`), with 0.07 GB of frames in each. `test/backend/runtime/test_link_recording.py` compares it with what simulated sessions write: 0.80, 0.26 and 0.07 GB per hour, with the shorter numbers of a session that has just begun.

## 3. samples.tsv

One row per device sample that the runtime accepted (device protocol v1, rules H3 and H4), written when it was received. It is the device sample of device protocol v1, section 7.2, as the link protocol sends it to the motion worker (SPEC.md, section 8), plus its receive time. A sample that the device produced but the runtime never received has no row; the `gap` of the next row counts it. The session hands the recorder each sample of its motion device as the device's reader hands it over (plan item DPR-03), before the motion worker gets it. When it knows who numbered the samples (`seq_source`), the recorder checks that each `seq` follows the previous one and its `gap`, and writes a `warning` event (`sample_seq`) when one does not, which can only mean that a sample was handed to it twice or not at all; the row is written all the same. A sample the recorder refuses, such as one with a displacement that is not a finite number, gets no row: the session logs it and writes a `warning` event (`sample_not_recorded`, for the first 10), and the next row's `sample_seq` warning counts it in `seq_mismatches` (section 10).

| Column | Type | Meaning |
|---|---|---|
| `seq` | int | Sample number, uint32: the device's own (`seq_source` `device`), or numbered by the runtime from 0 (`seq_source` `host`, profile legacy-v0.3); the session record says which. |
| `t_dev_us` | int | End of the sample's window on the device clock, unwrapped to 64 bits (device protocol v1, H6); for a device without a clock (`time_source` `host`), the session clock at receipt in µs. |
| `t_host_ns` | int | Session clock at the read that completed the sample's line (device protocol v1, H1): when the runtime received it. |
| `dt_us` | int | Time the displacement covers: `t_dev_us` minus the previous sample's, so longer than one period after a gap. An estimate if `flags` bit 8 is set, as for a stream's first sample; for a device without a clock (`time_source` `host`) it is always one, the period of the rig file. |
| `gap` | int | Samples lost just before this one: counted from `seq` (`seq_source` `device`) or inferred from the device clock (`host`); 0 when none. |
| `flags` | int | Bits 0-7: the device's flags byte (bit 0 `count_incomplete`, bit 1 `no_tracking`); bit 8 (256): `dt_estimated`; bit 9 (512): `dt_mismatch`. The link protocol's sample flags. |
| `raw_<j>_counts` | number | One column per sensor axis j = 0 … n − 1 (n from the device's hello, at most 16): counts of that axis since the previous sample, before calibration. Integers from a v1 device (the difference of its running totals, device protocol v1, D6); a legacy-v0.3 device's counts are written as they were parsed, a whole number as an integer. Those of a rehearsal can have a fraction: the sensors of a stand-in are 128 times as fine as those of the rig. |
| `d_fwd_cm` | float | Forward displacement: row 0 of C × raw, with C the rig file's calibration matrix, summed over the axes in ascending order in double precision (device protocol v1, section 7.2). |
| `d_left_cm` | float | Leftward displacement, left positive: row 1 of C × raw. |
| `d_yaw_rad` | float | Heading change, counter-clockwise seen from above positive: row 2 of C × raw. |
| `lick_<c>` | int | One column per lick channel c = 0 … n − 1, only if the rig file binds the role `lick`: 1 if the device reported contact at the end of the sample's window, else 0. Of a legacy-v0.3 device the value that it sent with the sample, whatever it was; 0 is no contact (device protocol v1, L6). |

### licks.tsv

One row per lick edge of the motion device, in the order received: contact with the spout began, or it ended. The file is there only if the rig file binds the role `lick` ([rig-file-v1.md](rig-file-v1.md)), and then the device has at least one lick channel, or the session would not have been armed. So a table without rows says that the animal never licked, and a folder without the table says that nobody recorded whether it did.

| Column | Type | Meaning |
|---|---|---|
| `seq` | int, may be empty | The sample the edge belongs to, which joins it to `samples.tsv` and, for the place of the lick, to `pose.tsv`: the first one whose window ends at or after the edge (device protocol v1, D9). Empty if the stream ended before that sample came. |
| `t_dev_us` | int | Device time of the edge, on the clock of `samples.tsv`. |
| `t_host_ns` | int | Session clock at the read that completed the edge's line: when the runtime received it. |
| `channel` | int | The lick channel, from 0. |
| `level` | bool | 1: contact began (onset); 0: it ended (offset). |

How fine `t_dev_us` is, says `lick_timing` of the device in `session.json` ([device protocol v1, section 8.5](protocol/device-v1.md#85-lick-timing)): with `edge` the device measured it for each edge; with `sample`, as with the Teensy of a v0.3 rig, it is the time of the sample whose value has changed, so the edge itself was up to one sample period earlier, 50 ms at 20 samples a second (more if samples were lost just before it: `gap`), and a contact that begins and ends between two samples is not seen at all. Every channel counts as not in contact before the session's first sample, so a session that begins with contact has an onset at that sample or before it. A contact that goes on at the end has no offset. Two rows in a row of one channel with the same `level` say that the line of the edge between them was damaged on the way (`crc_errors` in `session.json`). How often the animal licked is the number of rows with `level` 1.

A lick changes nothing in the session: no task reacts to one yet, and it has no event in `events.jsonl`.

## 4. pose.tsv

One row per pose the motion worker sent (`pose.batch`, link protocol section 9), in the order received: the motion core's pose after it processed sample `seq`. The motion worker sends exactly one pose per sample (rule P1), so `pose.tsv` has a row for every row of `samples.tsv` whose sample the worker processed; `seq` joins the two.

| Column | Type | Meaning |
|---|---|---|
| `seq` | int | The sample this pose follows. |
| `epoch` | int | The epoch of this pose, the teleport and reset counter (ADR-0002). A teleport that the task makes at this sample, or a switch to another world, begins the next one. |
| `t_dev_us` | int | `t_dev_us` of sample `seq`. |
| `x_cm` | float | Agent position x. |
| `feet_y_cm` | float | Height of the agent's feet; the eye is at `feet_y_cm` plus the rig file's eye height (ADR-0001 R3). |
| `z_cm` | float | Agent position z. |
| `yaw_rad` | float | Heading as the motion core integrated it (ADR-0001 R1). |
| `contact` | bool | The mover met a wall during this sample. |
| `airborne` | bool | No floor under the agent after this sample (falling). |
| `world` | token | The world of the pose, whose coordinates these are. An experiment may have several (section 11). |
| `t_host_ns` | int | Session clock when the pose's batch reached the runtime. |

## 5. events.jsonl

Every non-stream event, one JSON object per line, in the order the runtime received them. An event that belongs to a sample carries that sample's stamp (ADR-0002, Stamps); the event log is compared between runs and hosts on `seq`, `epoch`, `t_dev_us`, `kind` and `data`, never on `t_host_ns` (ADR-0002, Validation).

| Field | Present | Meaning |
|---|---|---|
| `t_host_ns` | always | Session clock when the event reached the runtime, or happened in it. |
| `src` | always | Who reported it: `motion`, `task`, `render`, `runtime`, `device`, `operator`. |
| `kind` | always | What happened (table below). |
| `seq` | with a stamp | The sample the event belongs to. |
| `epoch` | with a stamp | The epoch in force at the event: of a `world_switch` the one that it ends, of a `teleport_applied` the one that it begins, of a crossing that came too late (`stale`) its own. |
| `t_dev_us` | with a stamp | `t_dev_us` of sample `seq`. |
| `world` | with a stamp | The world the event happened in. |
| `stale` | sometimes | `true`: the event carries an epoch older than the runtime's, so it was logged and not acted on (plan item DPR-06b). |
| `data` | when it has more | Every other field of the event, as reported. |

| `src` | `kind` | `data` |
|---|---|---|
| `motion` | `zone`, `fall`, `land`, `teleport_applied`, `seq_gap`, `guard` | the event's own fields in the link protocol (SPEC.md, section 10): for example `zone`, `edge`, `cause` |
| `motion` | `walker` | in a rehearsal: its walker cannot get on. `trouble`: `stuck`, `no_way`, `nothing_to_do`, `fell`, or `silent` if the walker itself does not answer any more; `zone`, the one that it was going to, if it was one; `gave_up`: it stands from now on |
| `task` | `trial_start` | `trial`: the task's trial index; `block`, or null for a trial that is not planned; `params`, `factors` and `variables` with their values |
| `task` | `trial_end` | `trial`, `block`; `outcome`: a name from the experiment file, or null if the task started the next trial without ending this one; `values`: what the experiment records of every trial, which is in `trials.tsv` too |
| `task` | `world_switch` | `from`, `to`, `spawn`, `transition` and `due_us`: the task sent the agent to another world, after this sample. Without `spawn` the world has changed around the agent, which has kept its place; with one it was put there, also where it was to keep its place and had no room |
| `task` | `task_state`, `task_event`, `timer`, `variables`, `display`, `freeze`, `reward`, `trial_ignored`, `task_fault`, `task_end` | the event's own fields in the link protocol (SPEC.md, section 10): each state the task entered, what it reacted to, and what it did |
| `render` | `ready`, `clock` (and any render-report kind a later minor version adds) | the report's fields, `time_origin_us` included (SPEC.md, section 11) |
| `runtime` | `state` | `state`: the session state entered (from `armed` on); `reason` for `stopping`: who or what ended the session, or what was seen by then of a picture that is lost, and for `aborted`: why |
| `runtime` | `trial_void` | a trial that does not count from now on (section 7), once each: `trial`; `reason`, as in the column `void`; and, but for a lost picture, `silent_us`, how long the silence had lasted by then. It has the stamp of the last pose |
| `runtime` | `silence` | a silence that is over: `of` the `worker`, when nothing was heard of the motion worker for more than 100 ms, or of the `samples`, when none came from the motion device for 1 s, or for 20 sample periods if these are longer; `lasted_us`; and `trial`, the one that was open. `t_host_ns` is its end. The valve was kept closed meanwhile (section 6) |
| `runtime` | `warning` | `code`, `message` and what the warning is about; `sample_seq`: a sample that does not follow the previous one, `sample_not_recorded`, `lick_not_recorded`: a sample or a lick edge that the recorder refused, by its `seq` (section 3); `link_not_recorded`: a message of the motion worker the recorder refused, by its `input` (`poses`, `motion_event` or `render_report`, section 1); `valve_closed`: a valve of which an alarm said that it may be open has closed, by the `cmd_id` of its last pulse (section 6); `crashed_session` (section 10); `data_elsewhere`: a rehearsal whose data are not where the rig file has them, because this computer has no such place |
| `device` | `warning` | `device` (its name in the rig file), `code` and `message`: a diagnostic message that the device sent (an `E` line, device protocol v1, section 4.6), stamped with its receive time. The first 10 of each `code` of a device; `devices` in `session.json` counts them all (section 10), and the device's raw-line log holds them all |
| `runtime` | `alarm` | `source` (the part of the runtime that raised it, for example `link`), `code` (one word for a program, below), `reason`, and the fields of its source, for example `backlog` and `limit` for samples the motion worker does not take as fast as they come, `first_seq`, `last_seq` and `undelivered` for samples that could not be sent, `last_pose_seq` (if there was a pose) and `up_to_seq` for samples that were sent and whose poses did not come before the session ended, `device` for a motion device that sends no sample any more while the session runs, with `n_samples` and `lost_at_end` for the samples that its stop report counts and that never arrived (`source` `device`), `phase`, `median_hz`, `display_hz`, `spread_us` and `warnings` for the first result of the frame-clock check that failed (`source` `render`), `path` for a message of the motion worker that does not validate and `input` for one that the recorder refused, the first of them all, which are in `link.jsonl` only, `world` for messages that name a world the session has not switched to, `file` for a file that can no longer be written and `free_bytes` for a disk that is nearly full (`source` `recorder`), `seq` for a mistake in the experiment that stopped its task (`source` `task`), `cmd_id` for water that did not come as it should (`source` `reward` and `valve`, section 6); the same alarm is in `session.json` (section 10) |
| `operator` | `command` | an action that an operator asked for (SPEC.md, section 13): `client`, the monitor it came from; `id`, as that monitor chose it; `action`, as it was asked for, `apply_seq` if it was to wait for a sample, and `trial` if it was meant for that trial only; `waited_us` if it had been on its way for 0.1 s or more when it reached the runtime, because one of the two programs stood still: it was meant for the moment before that (of a rehearsal the action `walker` has a row, and `drive` has none: how the ball rolled is in `samples.tsv`); `outcome`: `done`, `refused` or `no_answer`, with the `reason` that the operator was told for the last two; `cmd_id` for water, by which `commands.jsonl` has the rest of it (section 6); `late` for an answer that came after `no_answer`. The `seq` of the event is the sample after which it was done, of water that after which it was asked for; the rest of a stamp it does not have |

**The alarms by their codes.** The `reason` of an alarm is for a person and may be worded otherwise in a later version; whoever counts alarms goes by the `code`. What the operator reads in the control window for each stands in `src/console/alarmWords.ts`:

| `code` | The alarm |
|---|---|
| `samples_silent`, `stream_failed` | the motion device sends no sample any more; its stream has failed, for example because its port has gone |
| `last_samples_lost` | its stop report counts samples that never arrived |
| `samples_wait`, `samples_undelivered` | the motion worker does not take samples as fast as they come; samples could not be sent to it |
| `scene_gone`, `scene_cut_off`, `picture_still` | the scene has left; it took nothing any more when the session ended; it draws hardly any frames |
| `last_poses_missing`, `last_frames_missing` | the poses of the last samples, or the last frames, did not come before the session ended |
| `frame_clock` | the frame-clock check has failed, or has given no result |
| `task_fault` | a mistake in the experiment has stopped its task |
| `worker_late` | nothing was heard of the motion worker for longer than 0.1 s: one of the two programs got no processor, and the picture lagged. Once a session; the events `silence` tell of each |
| `falls_on` | the agent has been falling for 2 s, and the task does not hold it: it has run off an open edge of the maze. Once for each such fall |
| `reward_not_given`, `reward_cut_short`, `water_unknown` | a reward of the task was refused; its device closed the valve too early, or the runtime did, because the motion worker or the ball was silent; nobody knows how much water came |
| `valve_may_be_open`, `valve_open_too_long` | the valve has not said that it has closed; it was open for longer than the rig allows, or much longer than it was to |
| `disk_nearly_full`, `file_lost` | the disk has room for less than 15 min more of the session; a file can no longer be written |
| `not_recorded`, `unknown_world` | a sample, or something that the motion worker said, has no row in the tables; it names a world that the session has not switched to |

The task's events are recorded as the motion worker reports them, all of them, so that with the experiment file its state, variables, timers and trials can be followed from sample to sample. A variable that counts over the last trials (format 1.1) has a `variables` event when it is set back to 0, but none when a trial changes it: that follows from the outcomes. Its number is in the `variables` of every `trial_start` and, if the experiment records it, in the `values` of `trial_end`, where the trial that ends is counted already. A setting that counts from the next trial on has a `variables` event with `waits: true` as the operator sets it, and none when it comes to count: that is the start of the next trial, whose `variables` have it. The side of a zone that a setting moves (`edges` in the experiment file) moves with these values, and has no event of its own. `world` is the one an event happened in; for `trial_end` it is the one the trial took place in, for `world_switch` the one left, and for a zone that a switch made the agent leave the old one, although the epoch is new (SPEC.md, V1). `trial_start`, `trial_end` and `world_switch` must carry the whole stamp, since `trials.tsv` is built from them. A text from the experiment file, such as the value of a variable or the `message` of a `task_fault`, has a space here for every character that the link cannot carry, a slash for example, and is cut after 500 characters (SPEC.md, section 4.3); the experiment file has it whole.

**How the experiment ended.** `task_end` is the last event of a task that came to its end, and its `reason` says which one that was: `endSession` (its own action), `maxTrials`, `maxDuration` or `whenBlocksDone`, or `fault` after a mistake in the experiment. A session without a `task_end` was not ended by its task: an operator, the launcher or a fault cut it short, perhaps in the middle of a trial, and the `reason` of the state `stopping` or `aborted` says who or what it was. A `task_end` that comes after `stopping` changed nothing any more: the last samples brought the task to its end while the session was being ended already.

**An operator** who steps in while the session runs leaves two things in the log. What they asked for has a row of its own, whether it was done or refused; so has what a monitor asked for that may only look on, which is always refused (a request that does not validate is in `link.jsonl` only); `t_host_ns` is when it reached the runtime, and the row comes once its outcome is known, behind the events that the action caused. A note and a mark are nothing but such a row. `no_answer` means that nobody knew whether it was done: the motion worker had not said so within a second, or the valve's device could not say what came of the pulse. If the motion worker says so after all, a second row with `"late": true` has the outcome, and the time of that answer.

```json
{"t_host_ns":43210611802100,"src":"operator","kind":"command","seq":2031,"data":{"client":"monitor-2","id":"c7","action":{"teleport":"start"},"outcome":"done"}}
{"t_host_ns":43214902417700,"src":"operator","kind":"command","data":{"client":"monitor-2","id":"c8","action":{"teleport":"roof"},"outcome":"refused","reason":"The world \"hallway\" has no spawn \"roof\"."}}
{"t_host_ns":43219340021300,"src":"operator","kind":"command","seq":4207,"data":{"client":"monitor-2","id":"c9","action":{"note":{"text":"Cable came loose, fixed."}},"outcome":"done"}}
```

What came of it is told by the events. One that an operator caused has `"source": "operator"` in its `data` (SPEC.md, V5): the events of their action, and those that followed from it alone, such as the zones that a teleport of theirs made the agent leave, or the end of a timer they started. `src` is `task` or `motion` as ever, since the motion worker reported it, and everything else is as if the task had done it. What the task did in answer has no `source`. A `freeze` or a `display` of theirs is counted apart from the task's: the agent is held, and the screen black, as long as one of the two asks for it. If they have pressed a button of the experiment (`{"press": "probes"}` in the row of the command), the events of its actions have its name besides, `"button": "probes"`, and a `freeze` or a `display` among them is the task's.

```json
{"t_host_ns":43210613839700,"src":"motion","kind":"teleport_applied","seq":2031,"epoch":4,"t_dev_us":9124000,"world":"hallway","data":{"source":"operator","spawn":"start","x":0,"feet_y":0,"z":84,"yaw":0}}
```

Each action that was done took effect after the sample `seq` of its row, several at one sample in the order of their rows; the events name the same samples. With the samples and the experiment file this is all that a session is made of, and [it can be run again](#12-running-a-session-again) from there.

## 6. commands.jsonl

Every output request, such as a reward, and its outcome, and every command of a code task (phase 2; none is written yet) and its acknowledgement, one JSON object per line, in the order the runtime received or sent them: with the requests of an operator, which are in `events.jsonl` (section 5), what a replay needs besides the samples. Each is one line with these fields:

| Field | Present | Meaning |
|---|---|---|
| `t_host_ns` | always | Session clock when the record reached the runtime, or was sent by it. |
| `src` | always | Who sent it: `motion` (the motion worker), `runtime`, `device` or `operator`. |
| `kind` | always | `command`: a command of a code task to the motion worker; `ack`: the motion worker's acknowledgement of one; `request`: an output request, such as a reward; `outcome`: the one terminal outcome of a request. |
| `cmd_id` | always | The command's id: unique within a session, shared by a command and its ack, and by a request and its outcome (device protocol v1, H8). |
| `action` | command, request | Of a request `reward`, or `prime`, which flushes the valve's line; of a command `teleport`, `freeze`, `display` or `setGain`. |
| `trial` | request | The trial that a reward of the task belongs to, when the requester names it (section 7). |
| `seq` | command, request | Stamp of the sample that triggered it. |
| `epoch` | command, request, ack | The epoch; for a command, the epoch it brings in. |
| `t_dev_us` | command, request | `t_dev_us` of sample `seq`. |
| `apply_seq` | command | The sample after which it is to be applied (ADR-0002, Code tasks). |
| `applied_seq` | ack | The sample after which it was applied. |
| `width_us` | request, outcome | Request: how long the valve was to be open. A reward in µl also has `volume_ul` in `data`, and this width by the calibration of the valve in the rig file; it has none if that does not tell it. Nor has one of an operator that was to last as long as a value of the task says, but that value's name as `duration_ms` in `data`. Outcome: how long the valve was open, as its device or the runtime has measured it; absent if nobody has, or if it was not opened. |
| `outcome` | outcome | `done`; `truncated`: the valve closed too early, because the session ended, the motion worker or the ball was silent, or its device did not hold it open; `refused`, by the limits of the rig file, by the device, or because its trial does not count (section 7): the valve has not opened; `failed`: the device reports a fault, or could not be told; `unresolved`: it has not said in time what came of the pulse (rule H8). Of the last two nobody knows how much water came. |
| `timing` | outcome | How the width was timed: `hardware`, `software` or `unreported` (device protocol v1, section 8.4). |
| `device` | sometimes | The output device, by its name in the rig file. |
| `data` | when it has more | Any other field. |

A reward request must have `width_us`, `data.volume_ul` or `data.duration_ms`; an outcome must have `outcome`. A field outside this table goes into `data`. The first outcome of a request is its outcome; a later one, such as an acknowledgement that arrives after the request was declared unresolved, is logged and changes nothing (rule H8).

**Water** that the task or an operator asks for has two lines: the request, written before the valve is told anything, and the outcome, once the valve has closed or the runtime has refused it ([link protocol, O8](../protocol/v1/SPEC.md#water)). Nothing is made to fit: a pulse is as long as it was asked for, or refused. What an operator asks for has `src` `operator` and `"source": "operator"` in its `data`, the stamp of the last pose, and no `trial`, since no trial has earned it (section 7). A reward of a button that they have pressed has come through the task: its `src` is `motion`, its `data` has `"source": "operator"` and the name of the `button`, and `trial` says only which one was running. Four pulses: a reward of the task; a second one of the same sample, which had to wait until the rig file allowed the valve to open again; an operator's, asked for in µl; and one that was too long:

```json
{"t_host_ns":43210525769300,"src":"motion","kind":"request","cmd_id":1,"action":"reward","trial":1,"seq":52,"epoch":0,"t_dev_us":2665004,"width_us":70000}
{"t_host_ns":43210525781500,"src":"motion","kind":"request","cmd_id":2,"action":"reward","trial":1,"seq":52,"epoch":0,"t_dev_us":2665004,"width_us":70000}
{"t_host_ns":43210596955200,"src":"device","kind":"outcome","cmd_id":1,"width_us":70000,"outcome":"done","timing":"hardware","device":"valve","data":{"volume_ul":5.575,"t_sent_ns":43210526046500,"t_on_dev_us":2668190,"t_off_dev_us":2738190}}
{"t_host_ns":43210918012900,"src":"device","kind":"outcome","cmd_id":2,"width_us":70000,"outcome":"done","timing":"hardware","device":"valve","data":{"reason":"It has waited 321.4 ms for the valve.","volume_ul":5.575,"t_sent_ns":43210847160100,"t_on_dev_us":2989304,"t_off_dev_us":3059304}}
{"t_host_ns":43214902417700,"src":"operator","kind":"request","cmd_id":3,"action":"reward","seq":148,"epoch":0,"t_dev_us":7465004,"width_us":38750,"data":{"source":"operator","volume_ul":3}}
{"t_host_ns":43214942143400,"src":"device","kind":"outcome","cmd_id":3,"width_us":38750,"outcome":"done","timing":"hardware","device":"valve","data":{"volume_ul":3.0,"t_sent_ns":43214902600600,"t_on_dev_us":7467162,"t_off_dev_us":7505912}}
{"t_host_ns":43219340021300,"src":"operator","kind":"request","cmd_id":4,"action":"reward","seq":236,"epoch":0,"t_dev_us":11865004,"width_us":900000,"data":{"source":"operator"}}
{"t_host_ns":43219340170200,"src":"runtime","kind":"outcome","cmd_id":4,"outcome":"refused","data":{"reason":"A pulse of 900 ms is too long for this rig, whose valve may be open for 300 ms at a time (safety.reward.maxPulseMs)."}}
```

The `data` of an outcome can hold:

| Field | Meaning |
|---|---|
| `reason` | A sentence: why it was not `done` as it was asked for, or that it had to wait for the valve, and for how long. |
| `volume_ul` | How much water came, by the calibration of the valve (`calibration` in `rig.json`): on straight lines between the points that somebody has measured. They were measured with pulses that were asked for, so one that lasted as long as it should, within 1 ms, has the volume of the width asked for. Absent without a calibration, for a width beyond its points, and for a pulse that was cut short somewhere without anybody having measured it. |
| `commanded_us` | How long the valve was to be open, if nobody has measured how long it was (`timing` `unreported`). The outcome then has no `width_us`. |
| `t_sent_ns` | Session clock when the runtime told the valve to open. |
| `t_on_ns`, `t_off_ns` | Session clock when it had opened and closed, of a pulse that the runtime has timed (`timing` `software`); of one that an NI-DAQ card has timed (`hardware`) when it had begun. |
| `t_on_dev_us`, `t_off_dev_us` | The same on the clock of a device that measures its pulses (device protocol v1, section 4.5). |
| `late` | `true`: what the device said of a pulse after its outcome was recorded. |

Water that did not come as it should raises a session alarm, so that nobody takes the session for one in which it did. Its `source` and `code` say what it was: `reward` `reward_not_given`, a reward of the task was refused, once for each kind of reason; `reward` `reward_cut_short`, its device has closed the valve too early or the runtime has, because the motion worker or the ball was silent, once for each of these; `reward` `water_unknown`, nobody knows how much came of a pulse, once; `valve` `valve_may_be_open`, a device has not said that it has closed the valve (its `cmd_id` is that of the last pulse, absent if there was none); `valve` `valve_open_too_long`, it was open for longer than the rig file allows, or, once, for more than a tenth longer than it was to be. A session with none of them gave every reward that its task asked for, unless its end has cut off the last one.

## 7. trials.tsv

One row per trial, built by the recorder from the `trial_start` and `trial_end` events and the reward requests and outcomes (ADR-0002, Rig runtime: "the trial results table built from events plus acks"), so that it states commanded against acknowledged reward.

A reward of the task belongs to the trial its request names (`trial`); without one, to the trial that is open, or, between two trials, to the trial that ended last, so that a reward requested in the sample that ends a trial counts for that trial whichever of the two actions the task dispatched first. A reward requested before the first trial belongs to none and is only in `commands.jsonl`. A trial's row is written once the trial has ended, the next trial has started and every reward of the trial has an outcome; when the session ends, every remaining trial is written, an open one with `ended` 0, and a reward without an outcome counts as unresolved. Rows are therefore in the order their trials became complete, which is the order of the trials unless an outcome is late; `read_session()` puts them in the order of `trial`. An outcome counts for the request recorded before it with the same `cmd_id`, so whoever sends a request records it before sending it; an outcome that arrives before its request was recorded stays in `commands.jsonl` only, and the request counts as unresolved. A `trial_start` with the number of a trial that has started already, and a `trial_end` of one that is not open, are in `events.jsonl` and change nothing here; `trial_warnings` in `session.json` counts them. A trial that an operator started or ended counts like the task's; `operator` says that they had a part in it, and the events what they did (section 5). Water that they gave counts for no trial, since none has earned it: `operator` is 1 for the trial that was open then, unless it was refused, and `commands.jsonl` has the rest. A trial that they start takes its `params` and `factors` from the plan, as any other does, while the task stays where it is: what the task does itself with such a value, for example put the agent on a start place, has not been done.

| Column | Type | Meaning |
|---|---|---|
| `trial` | int | Trial index, as the task numbers its trials. |
| `block` | token, may be empty | The trial's block in the experiment file; empty for a trial that is not planned. |
| `world` | token | The world the trial took place in: the one the agent was in when it started, or the one it was sent to at the sample that started it. |
| `start_seq` | int | Sample at which the trial started (the `trial_start` event's `seq`). |
| `start_epoch` | int | Epoch at the start. |
| `start_t_dev_us` | int | Device time of the start sample. |
| `start_t_host_ns` | int | Session clock when the `trial_start` event reached the runtime. |
| `end_seq` | int, may be empty | Sample at which the trial ended; empty if it had not ended when the session ended. |
| `end_epoch` | int, may be empty | Epoch at the end (before any teleport that the end causes). |
| `end_t_dev_us` | int, may be empty | Device time of the end sample. |
| `end_t_host_ns` | int, may be empty | Session clock when the `trial_end` event reached the runtime. |
| `outcome` | token, may be empty | The outcome that the task gave when it ended the trial, a name from the experiment file, or an operator, any name; empty if the next trial was started without ending this one or the session ended first. |
| `ended` | bool | 1 if the task or an operator ended the trial or started the next one; 0 if the session ended first. |
| `operator` | bool | 1 if an operator had a part in the trial: they started or ended it, did something while it was open, such as give water, or held the agent or the screen black as it began. |
| `void` | token, may be empty | Why the trial does not count, whatever its `outcome` is: `worker_silent`, `samples_silent` or `picture_lost` (below). Empty for a trial that counts. |
| `rewards_requested` | int | Rewards that the task asked for in this trial. |
| `reward_requested_us` | int | How long the valve was to be open for them, summed (one in µl adds nothing if the calibration does not tell its width). |
| `rewards_done` | int | Those of them whose outcome is `done`: given as they were asked for. |
| `rewards_truncated` | int | Those for which the valve closed too early: the session ended, the motion worker or the ball was silent, or its device did not hold it open. |
| `rewards_refused` | int | Those refused, by the limits of the rig file, by the device, or because the trial is void: no water came. |
| `rewards_failed` | int | Those that failed in the device: nobody knows how much water came. |
| `rewards_unresolved` | int | Those of which the device has said nothing: outcome `unresolved`, or no outcome at all when the session ended. |
| `reward_delivered_us` | int | How long the valve was open for those that are `done` or `truncated`, summed as it was measured (one that nobody has measured adds nothing: `commanded_us`, section 6). |
| `values` | json | What the experiment records of every trial (`record.perTrial` in its file: the scene designer's "Recorded"), as an object with each value by its name, for example `{"choice":"left","laps":3}`: the `values` of the `trial_end` event, in the same text. `null` where the trial had no such value; `{}` if the experiment records nothing, or the session ended first. |

**A trial that does not count.** A trial is void if the animal ran in it while the picture stood still, and `void` says why it did:

| `void` | What had happened |
|---|---|
| `worker_silent` | Nothing was heard of the motion worker for more than 100 ms ([link protocol, B2](../protocol/v1/SPEC.md#6-heartbeat)), because one of the two programs got no processor or had too much to do. When it was back, all that the ball had done meanwhile was applied at once. The trial was open then, or began by a sample of that time. |
| `samples_silent` | No sample came from the ball for 1 s, or for 20 sample periods if these are longer (S4). |
| `picture_lost` | The session has lost its picture in this trial, and has ended for it (R5). |

The task hears nothing of it. So such a trial goes on to its end, has its `outcome`, and counts for the task like any other, for example in a rule about the last ten trials; but it gets no water from then on, except what an operator gives by hand or with a button, and no analysis should take it. Whether a trial is open when a silence begins, the runtime knows only by what it has heard until then: one that the animal ends right after the last word is void as well.

Shorter silences make no trial void. Nor does a page that stands still while its motion worker goes on, unless the session ends for that, after 3 s: `frames.tsv` shows it, as a jump in `raf_us`. So if a session was aborted because its picture stood still, look at the frames of the trials right before the void one too.

## 8. frames.tsv

One row per rendered frame, from the render host's frame log (`render.report` frames, link protocol section 11; ADR-0003 1d), in the order received. Its columns `frame`, `raf_us`, `entry_us`, `exit_us`, `hidden`, `context_lost` and `post_ready_rise` are the input of the gate analysis (`docs/timing/gate-analysis.md`, section 2), which reads the file as it is (`test/backend/runtime/test_recorder.py`). The frame record's `t_raf_us`, `t_start_us` and `t_end_us` are written as `raf_us`, `entry_us` and `exit_us`, the names the gate analysis reads. A frame that showed nothing of its world has its row all the same, with the pose that it stood at.

| Column | Type | Meaning |
|---|---|---|
| `frame` | int | Frame index of the render host: 0 for the first requestAnimationFrame callback after ready, then +1 per callback, so a jump means that frame records were lost. |
| `raf_us` | int | The callback's requestAnimationFrame timestamp, on the render host's clock. |
| `entry_us` | int | `performance.now()` when the callback started. |
| `exit_us` | int | `performance.now()` when the callback returned. |
| `epoch` | int | The epoch of the pose drawn; of the later of two when the frame interpolated. |
| `seq` | int, may be empty | The sample whose pose was drawn, or the earlier of two when the frame interpolated; empty before the first pose. |
| `seq_next` | int, may be empty | The later of the two samples when the frame interpolated between poses; empty otherwise. |
| `t_dev_us` | int, may be empty | The device time the frame stands at: that of the pose drawn. A fade between two worlds holds the last pose of the old one, and this time goes on meanwhile, past that of sample `seq` (section 11). Empty before the first pose. |
| `flags` | int | The frame record's flags as sent: bit 0 blank, bit 1 frozen, bit 2 hidden, bit 3 context lost, bit 4 programs or textures rose after ready, bit 5 veiled, bit 6 covered, bit 7 looked. The next seven columns repeat bits 0-6. Bit 7 (128) is only in a rehearsal: a person turned the mouse in the stimulus window, and the picture looked further round than the pose of `seq` says, by what the ball had not turned yet; the place, and all else in the row, is that of the pose. |
| `blank` | bool | `flags` bit 0: the screen was black, because the task or an operator had blanked it (`display`) or, at the first sample, because the task sent the agent elsewhere at once. The colour of a transition between two worlds is not meant; that is `covered`. |
| `frozen` | bool | `flags` bit 1: the animal's running did not move the agent, because the task or an operator held it (`freeze`), or a transition between two worlds did. |
| `hidden` | bool | `flags` bit 2: the document was hidden. |
| `context_lost` | bool | `flags` bit 3: the window had lost its WebGL context. The screen is black without it, whatever the other columns say. The scene gives up then, and the session ends, so only its last frames can have this. |
| `post_ready_rise` | bool | `flags` bit 4: shader programs or textures rose after ready (ADR-0003 1b). |
| `veiled` | bool | `flags` bit 5: the colour of a transition between two worlds was mixed into the picture, or hid it. |
| `covered` | bool | `flags` bit 6: it hid the picture: nothing but the colour was seen. |
| `world` | token | The world that was drawn: that of the pose, but for a fade that keeps the agent's place, which shows the old world from where the agent is in the new one (section 11). Nothing of it was seen if `blank`, `covered` or `context_lost` is 1, nor before the first pose, while `seq` is empty and the screen black. |
| `time_origin_us` | int | `performance.timeOrigin` of the render host's realm in whole µs: names the clock of `raf_us`, `entry_us` and `exit_us`; not itself a time stamp (link protocol, R1). |
| `t_host_ns` | int | Session clock when the frame's batch reached the runtime. |

## 9. longtasks.jsonl

Long tasks of the stimulus window's main thread (`render.report` long_tasks, plan item REN-12), one JSON object per line, in the order received: the second input of the gate analysis. The entry's `entry`, `t_start_us` and `duration_us` are written as `type`, `start_us` and `duration_us`, the names the gate analysis reads.

| Field | Present | Meaning |
|---|---|---|
| `type` | always | `longtask` or `long-animation-frame` (`PerformanceEntry.entryType`), or `handler` (one of the app's own timed handlers). |
| `name` | when reported | `PerformanceEntry.name`, or the handler's name. |
| `start_us` | always | Start, on the render host's clock. |
| `duration_us` | always | Duration. |
| `blocking_us` | long-animation-frame | `blockingDuration`. |
| `render_start_us` | long-animation-frame | `renderStart`. |
| `style_layout_start_us` | long-animation-frame | `styleAndLayoutStart`. |
| `time_origin_us` | always | `performance.timeOrigin` of the render host's realm, in whole µs: the clock of the times above. |
| `t_host_ns` | always | Session clock when the entry's batch reached the runtime. |

## 10. session.json

The session record (plan item DPR-08a): one JSON object, written by `threemaze/record/session.py` and valid against [`schema/session-v1.schema.json`](../schema/session-v1.schema.json) (JSON Schema 2020-12). The runtime writes it whole and atomically, to a temporary file that it fsyncs and then renames over the old one, so a reader never sees half a record: when the session folder exists, at every change of state, when the motion worker says hello, when the renderer reports ready, at every session alarm, and a last time once the session has ended and the recorder has closed its files. The first record, the changes of state and the last record are on disk before the runtime goes on; the hello, the ready report, the alarms and what the launcher passes are written by the record's own thread a moment after they arrive, so that the link server, whose event loop also carries the samples and the heartbeats, never waits for the disk (link protocol, B1 and B2). The last record includes every update that arrived before the session ended; one that arrives later is logged and not recorded.

**Status and crashes.** `status` is `running` from arming until the session has ended, and all that time the runtime holds an operating-system lock on `session.lock` in the session folder; the operating system releases it when the process ends, however it ends. The last record says `complete` or `aborted`, and the lock file goes; `recording.errors` then says whether any rows did not reach their files. `complete` means that the session ran and that its task, an operator or the launcher ended it; the `reason` of `stopping` says which, so whoever needs whole experiments looks there too (section 5, How the experiment ended). `aborted` means that a fault ended it, that it never ran, or that its picture was lost: the scene had gone, or its picture stood still. The runtime ends such a session at once (link protocol, R5), and `abort_reason` says what it was. If nobody could say what was behind it, that is no more than the code with which the connection of the scene ended: `the scene has gone (1001)`, or `(1006)`. A session whose motion device had failed before somebody ended it is `aborted` too, because its samples stop in the middle. What had been recorded until then is there. A runtime that is killed or crashes leaves `running`. When the runtime next arms a session on the same data root, it looks for records that say `running` while nobody holds their lock. For each, it takes the lock and reads the record again; if it still says `running`, the runtime sets its `status` to `crashed`, adds `crash`, removes the stale lock file, lists the session in the new session's `crashed_sessions` and logs a `warning` event (`crashed_session`). Nothing else of the crashed session changes, but that `unknown` gives this as the reason for what is missing; its tables hold what the writer had flushed, which is at most about a second short (section 2). A session still open in another runtime is never taken for a crashed one, because its lock is held (on the same computer, or on a network share that passes the lock on; a folder that a sync tool copies between computers does not), and neither is one that its runtime closed after it was first read, because a runtime writes its last record before it releases the lock. `test/backend/runtime/test_session_record.py` kills a runtime during a session and checks all of this.

| Field | Meaning |
|---|---|
| `format` | `three-maze-session`. |
| `format_version` | The data format version of the folder (this page's). |
| `session` | The session id, which the motion worker's hello names too, and the name of the session folder. A session is not armed under an id that its launcher gave (`--session-id`) if a folder of that name exists. Only an id that the runtime made itself, from the time in seconds, then gets a folder with `-2`, `-3`, ... added. |
| `rehearsal` | `true` for a [rehearsal](running-v1-experiments.md#rehearsing): no animal ran, every device was simulated, whatever `rig.json` names (`devices` has what was opened), and for the rewards no water came. Its folder lies in the folder `rehearsals` of the data root. `false` for a session; a record without the field, of an older version, is of one, too. Whoever counts sessions leaves these out. |
| `status` | `running`, `complete`, `aborted` or `crashed` (above). |
| `state` | The session state last entered: `configured`, `armed`, `running`, `stopping`, `complete` or `aborted` (plan item DPR-06a). |
| `abort_reason` | Why the session aborted; null otherwise. |
| `states` | Every state entered, in order: `state`, `perf_ns` (the session clock), `wall_utc` (the wall clock, read together with it, ISO 8601 in UTC) and `reason`: of `stopping`, who or what ended the session (its task, an operator by the name of their monitor, the launcher), of `aborted` why; else null. |
| `clock` | `session_clock`: `time.perf_counter_ns()` and what Python reports about it (implementation, resolution, monotonic, adjustable); `start` and `stop`: the anchors (`perf_ns`, `wall_utc`) of the states `running` and `complete` or `aborted`, null before. |
| `runtime` | `host` and `pid` of the runtime; `three_maze`: `version` (package.json), `runtime_version` (the `threemaze` package), `git_commit` and `git_dirty` of the checkout (dirty: a tracked file differs from the commit; null when git cannot tell); `python`: `version`, `implementation`; `packages`: every package installed in the runtime's Python environment with its version, so every package of `requirements.txt` (ADR-0004, Decision 1); `os`: `platform`, `system`, `release`, `version`, `machine`. |
| `rig` | `name`, `source` (the rig file the session was configured with), `copy` (`rig.json`), `sha256`, `data_root`, `bindings`, `in_force`: the `motion` and `backend` sections with the schema's defaults applied, the values in force ([rig file v1](rig-file-v1.md)), and `replaced`: what was [chosen for this computer](rig-file-v1.md#chosen-for-one-computer) in the place of what the file says, for each the `pointer` to its place in the file, what the `file` has there and the `value` that held. It is empty for a session in which all was as in the file. The copy, its hash and `session.rig` are always of the file itself; what held in the session have `data_root`, and `devices` with the `port` and the `output` of each. |
| `task` | `kind` and `ref` of the session's task source. `ref` is what the launcher called it (`--experiment`): of an experiment file, the name without `.experiment.json`. A scene that has opened another file leaves the session before it begins (link protocol, C4). |
| `experiment` | The experiment file: `source` (the file that was copied), `copy` (`experiment.json`) and `sha256` of its bytes, which any program for such hashes gives for the file too. Null if the launcher gave none. |
| `subject` | The animal, as the operator described it before the start: `id`, and `sex`, `birth`, `weight_g` and `notes` if they were given, each as [`schema/subject-v1.schema.json`](../schema/subject-v1.schema.json) says, the one list of these fields; any other field that was given is here as it was given. Null if nobody said which animal it was. Which fields every session has to have is the project owner's decision D16, which is open. The control window asks for them before every start, and lets a session begin without an animal, to try something out. |
| `devices` | Every device the session opened, by its name in the rig file: its `roles`, then its driver's description. A device that speaks device protocol v1, an output device included (rule H9 names each device), adds the fields of that protocol's section 8.3: `profile`, `hello`, `guarantees`, `completeness`, `integrity`, `seq_source`, `time_source` and `counters` (rules H2 to H6, D9); an output device adds `output_timing` (section 8.4: `hardware` when its hello declares `ack=1`, `unreported` otherwise). A valve on an NI-DAQ card (driver `nidaq_ao`) gives the `card` and its `output`, and as `output_timing` who ends its pulses: `hardware`, the card by its own clock, or `software`, this computer. A device with lick channels adds `lick_timing` (section 8.5), whether they are recorded or not: its `roles` say that. One whose stream cannot show every loss, or has no checksum, says so in words in `quality`. A device that sent diagnostic messages has `messages`: how many, by their code (section 5). A device read by the serial reader (plan item DPR-03) also gives `stop_report` (the line of the last stream's stop report, null without one), `raw_log` (its raw-line log, null when it is off) and `reader`: the reads, bytes, batches, read timeouts and discarded bytes of its reader thread, the `failure` that ended the thread early (null if none) and the `undelivered_records` that the runtime's event loop could not take. The simulated driver also gives its `device_id`, `period_us`, `axes`, `outputs`, `files` and `sim_log`, the serial_lines driver its `port`, `period_us` and, with the profile v1, `device_id` and `outputs`, with legacy-v0.3 `init_lines`, `init_delay_ms` and `time`, the values in force. Written when the session is armed and again when it ends, when `guarantees.stop_report` and the final counters are known (rule H9). |
| `client` | The motion worker, from its hello (link protocol, C5): `role`, `impl`, `version`, `protocol_version`, `versions` (by component: `electron`, `chromium`, `v8`, `three`, `rapier3d-compat`, `ajv`, the renderer, physics and validator versions of ADR-0004, Decision 1) and `t_host_ns`; null until it connects. The hello's session token is not written. |
| `motion` | What made poses and events of the samples, as the motion worker says in the same hello: `core`, the motion core with the mover and the task engine on it, and its number, which goes up whenever the same samples give something else; `settings`: the eye height, the agent's body and the longest step (ADR-0001 R3); `validated`: whether ADR-0001's validation covers them, which it does at an eye height of 3.7 cm only (R3); `colliders`: the program that made them of the worlds, with its number, and the SHA-256 of all of them. The version of the physics is in `client` (`rapier3d-compat`). |
| `compiled` | What the scene compiler made of the experiment file, from the same hello (ADR-0005 F9): `format_version`, that of the experiment format which the file names; `compiler`, with its number; `source_sha256` of the file's content and `sha256` of the compiled form, both of canonical JSON (RFC 8785), so that they do not depend on how a file is written down; and `trials`, the table of the planned trials: `planned`, how many they are, `seed` and `sha256`. All that an experiment leaves to chance is drawn into that table before the session begins, from this one seed (F8): that of the file or, if the file says `seedPerSession`, the one that was drawn for this session. The sessions of such a file have the same `source_sha256`, but each its own seed and trials, and so its own `sha256`. `trials` is null if none are planned, and `seed` if nothing is drawn. |
| `settings` | What the operator chose for settings of the experiment before the session, from the same hello: the value of each by the id of its variable, for example `{"rewardMs": 50}`; `{}` if everything started as in the file. The task had these values from its first sample on, and `compiled.sha256` is that of the compiled form with them. What was changed while the session ran is in `events.jsonl`, with the source `operator`. |
| `render` | The render host's ready report (`render.report` ready): `host` (`main` or `worker`), `fallback_reason` (null unless the main thread draws although a worker was asked for, ADR-0003 Decision 3), the warm-up figures, canvas size, pixel ratio, refresh rate, renderer settings and `assets` as reported, `time_origin_us` and `t_host_ns`; null until it arrives. Its `settings` also hold what the session was shown with: the eye height (`eyeHeight`), the camera's field of view from the lower to the upper edge of the picture in degrees (`fov`; with the size of the canvas it gives the one from side to side) and the nearest and farthest that it draws in cm (`near`, `far`), which a folder of draft.5 lacks (for an experiment file they were 75, 0.1 and 1000), which display it was (`displayId`, the `id` of one of `rig_info.displays`), the display mode (`displayMode`), the sample period (`samplePeriodUs`) and, in the smooth mode, the delay (`displayDelayUs`). Electron's main process gives the scene those of the rig file; a scene that a test opens may have others than `rig.in_force`. `assets` has the SHA-256 of every image that the scene has loaded, by an id made of the file's name (`shade` for `assets/shade.png`; `shade:2` for a second file of that name), and before them that of the experiment file, which is called `experiment` (of a v0 maze's own file there is none): whether a file is still the one that ran, any program for such hashes says (`Get-FileHash` in Windows PowerShell). |
| `rig_info` | What the launcher knows of this computer (plan item REN-1), in the form that `npm run rig:info` writes: the `displays` with their refresh rates and scale factors, the primary one, the graphics cards (`gpu.devices`, with their drivers), the system and versions, and `warnings`, what of it can spoil the timing of the frames. Electron's main process gives it with every session of the control window (`--rig-info-file`). Only the probe tries WebGL as well, so `gpu.webgl` is empty here; `gpu.aux.glRenderer` is the card with which Chromium draws, unless a page asks for the faster one of two, as the scene does. Null for a runtime that was started without it. |
| `build` | `kind` (how the renderer was built and served: `rig`, `dev-server` or `packaged`) and `dist_sha256` (in rig mode, the hash of the built renderer the windows load; README.md, Rig mode) and `git_commit` (that of the checkout when three-maze was started and read this renderer: `runtime.three_maze` has that of the moment at which the session began, and if the two differ, three-maze was updated in between and not started again), from the launcher (plan item REN-26): Electron starts the backend with `THREEMAZE_BUILD_KIND`, `THREEMAZE_DIST_SHA256` and `THREEMAZE_BUILD_COMMIT` in its environment, and the record takes them when it is created (a value the schema would refuse is logged and left null); null without them. |
| `preflight` | The free-disk check made when arming: `free_bytes`, `estimate_bytes_per_hour`, `hours_required`, `hours_available` (section 2). |
| `crashed_sessions` | The folders of the sessions of the data root that this session found crashed when it was armed. |
| `alarms` | Every session alarm, in the order raised: something that put the session's data at risk and that the operator must see (plan item DPR-06b), each with `t_host_ns` (the session clock when it was raised), `source`, `reason` and `data` (the fields of its source, as in the `alarm` event of section 5). An alarm raised before the session was armed is written when it is. Empty when there was none. |
| `recording` | The summary of the recording once the session's files are closed: `flush_interval_s`, `files` (for every table and log of the folder the `rows` handed over and, of them, the `dropped` ones that the file does not hold because it could no longer be written; and the `sha256` of what it holds, null for such a file: a table with another hash has been changed since the session), `late` (lines that came once the files were closed, which are lost; one that comes after the summary is logged, not counted here), `seq_mismatches` (section 3), `rewards_outside_trials`, `trial_warnings` (section 7) and `errors` (each file that could not be written, and why); null before, and in a session that aborted before its recorder opened. |
| `statistics` | The motion of the whole session in numbers, counted by the recorder as it wrote the rows; the tables give the same to the last digit (`statistics_of` in `threemaze.record`). `samples` that arrived, `gaps` and the `samples_lost` in them; `poses`, fewer than samples if the motion worker had gone. `distance_cm`: how far the animal ran on the ball, whichever way: the sum of √(`d_fwd_cm`² + `d_left_cm`²). `path_cm`: how far the agent came on the floor: the sum of the ways from each pose to the next of the same epoch, so without its teleports, and without the one step in which the world changes around it; less than `distance_cm` where walls stopped it or the task held it. `max_speed_cm_per_s`: that of the fastest sample of the ball, its √ over its `dt_us`, and `max_speed_seq`, which one that was; nothing limits the speed (decision D10), so a value that no animal runs means that the device sent nonsense. `wall_contact_us`: the `dt_us` of all samples whose pose has `contact`. Null before the session has ended, and for one whose runtime was killed. |
| `unknown` | Why whatever is null above and stands for something not known is not known: a sentence for each, by the path of the field, for example `"compiled.trials.seed": "nothing in the experiment is drawn by chance"`. A null without an entry here says that there was none: an `abort_reason`, the `reason` of a state, a `fallback_reason`, or what a device says of itself and an operator of the animal; and why a file has no `sha256`, `recording.errors` says. |
| `crash` | Only in a crashed session's record: `detected_wall_utc`, `detected_by` (the session that found it) and `last_state`. |

The runtime sets most fields itself; `client`, `motion`, `compiled` and `settings` come from the link server when the motion worker connects (plan item DPR-06b, `Session.client_hello`; a hello that comes before the session is armed is written when it is), `render` from the recorder when the link server hands it the ready report, `alarms` from the session as they are raised, and `rig_info` and `build` from the launcher.

## 11. Reading the files

`read_session()` reads the whole folder. Every table and log that the session had is there by the name of its file (`session.samples`, `pose`, `trials`, `frames`, `events`, `commands`, `longtasks`), and `session.record`, `session.rig` and `session.experiment` are the three JSON files. Of a table, `session.pose["x_cm"]` is a column as a numpy array, with nan for an empty cell among numbers and None among names; `session.pose.units["x_cm"]` is its unit, `session.pose.rows` the rows as dicts, and `pandas.DataFrame(dict(session.pose))` makes a data frame of it. A log is a list of dicts: `session.events[0]`, `[e for e in session.events if e["kind"] == "zone"]`. Every value is the one that was written, to the last digit.

`print(session)` ends with what one has to know before one uses the data: that the session was aborted or its runtime was killed, its alarms, samples that were lost or have no pose, trials that do not count (`session.problems` has these sentences). Before that stands how much water the animal got, by the task and by hand; `session.water` has it in numbers, for the sum of a day: `rewards`, `by_hand`, `open_us`, `volume_ul` where the valve is calibrated, and of how many pulses nobody knows what came of them (`unknown`). `read_session()` refuses a folder in which a file is not as the session wrote it, by the hashes in `session.json`, and one of another draft of this format; `read_session(folder, check=False)` reads what is there. `read_table()` and `read_log()` read a single file, also of a session that still runs, and drop a last line that a crash has cut off (`partial` says so).

Three questions, as examples. How well did the animal do, block by block? What the outcomes of a trial are called is up to each experiment (`rewarded` in one, `correct` in another), so this counts whatever names there are. Trials that do not count, those that an operator had a hand in and one that the end of the session cut short are left out:

```python
from collections import Counter

trials = [t for t in session.trials.rows if t["ended"] and not t["void"] and not t["operator"]]
for block in dict.fromkeys(t["block"] for t in trials):
    outcomes = Counter(t["outcome"] for t in trials if t["block"] == block)
    print(block, outcomes.total(), dict(outcomes))
```

By cue or by side it goes the same way: what was planned or drawn for a trial (`params`, `factors`) is in the `data` of its `trial_start` event, and in the `values` of its row if the experiment records it.

How far and how fast did it run in each trial? A task acts after the move of its sample, so a trial has the samples after its `start_seq` up to its `end_seq`:

```python
import numpy as np

samples = session.samples
way = np.hypot(samples["d_fwd_cm"], samples["d_left_cm"])   # cm on the ball in each sample
speed = way / (samples["dt_us"] / 1e6)                      # cm/s
for t in trials:
    is_in_it = (samples["seq"] > t["start_seq"]) & (samples["seq"] <= t["end_seq"])
    print(t["trial"], way[is_in_it].sum(), np.median(speed[is_in_it]))
```

How long did the water take, from the sample that brought the animal into a zone? That is the delay of the rig only if the task asked for the water at that very sample. So this takes the requests with the `seq` of an `enter` event, and leaves out those for which the task waited first and those of an operator. It gives the time until the request reached the runtime, and until it was known what had become of it (`outcome`, section 6), all on the session clock:

```python
arrived = dict(zip(samples["seq"].tolist(), samples["t_host_ns"].tolist()))
entered = {e["seq"]: e["data"]["zone"] for e in session.events if e["kind"] == "zone"
           and e["data"]["edge"] == "enter" and e["data"]["cause"] == "move" and e["seq"] in arrived}
outcomes = {c["cmd_id"]: c for c in reversed(session.commands) if c["kind"] == "outcome"}   # the first counts
for c in session.commands:
    if c["kind"] == "request" and c["src"] == "motion" and c["seq"] in entered and c["cmd_id"] in outcomes:
        end = outcomes[c["cmd_id"]]
        asked, known = ((r["t_host_ns"] - arrived[c["seq"]]) / 1e6 for r in (c, end))
        print(c.get("trial"), entered[c["seq"]], asked, "ms,", known, "ms:", end["outcome"])
```

Any other tool reads the files too; two things to keep in mind:

- pandas reads a table with `pd.read_csv(path, sep="\t", quoting=3, float_precision="round_trip", keep_default_na=False, na_values=[""])`. Without `float_precision="round_trip"` its default float parser can return a double next to the one written; without `keep_default_na=False` and `na_values=[""]` it also takes names such as `NA`, `None` or `null`, which are valid outcomes and worlds, for missing values, while only an empty cell means one. `quoting=3` says that a quote is a character like any other: those in `values` of `trials.tsv` belong to its JSON, which `json.loads` reads. Other tools need to be told the same, in R with `quote = ""`.
- A file that a crash cut off may end in a line without its line end. Drop that line before reading (the Python reader does), or a reader may take it as a short row.

The gate analysis reads a session folder's `frames.tsv` and `longtasks.jsonl` directly: `npm run timing:gate -- <session folder>`.

**A session with several worlds.** Every pose, event, trial and frame names its world, and a position means something only together with it: two worlds may have the same coordinates. The agent changes worlds between two samples, at a `world_switch`: the pose of that `seq` is still in the old world, the next one in the new. `frames.tsv` names the world that was drawn: while a fade covers the old world, that is still the old one, although the poses are in the new already.

A `world_switch` without a `spawn` has kept the agent's place: the world has changed around it, and the coordinates go on. The way from the pose of its `seq` to the next was then walked in the new world, though the first of the two poses is the last of the old epoch. In `frames.tsv` a frame drawn between them has the `seq` of the switch with the `epoch` and the `world` of the new one. Under a fade the agent runs on in the old world until the colour covers it: these frames name the old `world` with a pose of the new `epoch`. If it is put somewhere before that, they hold the last pose before it. If it was to keep its place and had no room there, the event has the `spawn` on which it was put, and it is a switch like any other.

How much of that world was seen, the other columns say: nothing if `blank`, `covered` or `context_lost` is 1, and nothing either as long as `seq` is empty: the screen is black until the first pose, for the 5 s in which the frame clock is tested and longer. Else all of it if `veiled` is 0. So a world comes into sight with the first row that names it, has a `seq`, and has 0 in `blank` and `covered`, which is later than its `world_switch` by the whole of a `blank` transition and by half of a `fade`. In a fade the share of the colour in the picture follows `t_dev_us`. Let r be the time from the `world_switch` to the frame (the difference of their `t_dev_us`), divided by half the `duration_us` of the event's `transition`. In the rows of the old world, which have the `seq` of the event or, if the place was kept, a later one, the share is r, at most 1; in those of the new one, which come after them, it is 2 − r, at least 0. Of several switches at one sample only the last is seen. That holds if nothing lay over the old world when the task switched. If the screen was black then, or goes black in the first half, nothing of the old world is seen any more: the rest of that half is `covered`.

An event of the task names the sample at which it did something; when that was seen, `frames.tsv` says. A `display`, `blank` or `on`, is seen in the frames of its own `seq`, unless the task also moves the agent at that sample, by a teleport or a switch. Then the light goes on with the next sample's pose, at the new place, whichever of the two the task does first. And a blank that comes after the move begins with that pose as well: the old place stays lit for one sample more.

For example, the experiment `public/experiments/context-a-b-a` with 1 lap in each world instead of 15, run by the motion worker's code on the simulated ball at 60 cm/s (2026-12-24): one lap in `contextA`, one in `contextB`, one in `contextA` again. Its `trials.tsv`, without the columns of times and rewards:

| `trial` | `block` | `world` | `start_seq` | `start_epoch` | `end_seq` | `end_epoch` | `outcome` | `ended` | `values` |
|---|---|---|---|---|---|---|---|---|---|
| 1 | | contextA | 0 | 0 | 52 | 0 | rewarded | 1 | `{"laps":1}` |
| 2 | | contextB | 92 | 2 | 145 | 2 | rewarded | 1 | `{"laps":1}` |
| 3 | | contextA | 185 | 4 | 239 | 4 | rewarded | 1 | `{"laps":1}` |

After the first lap the task blanks the screen and puts the agent back to the start, still in `contextA` (epoch 1). Two seconds later, at sample 92, a timer fires, and the task switches. `events.jsonl` has all of it (here without the times, which are the same for all):

```text
seq epoch world    src    kind             data
 92     1 contextA task   task_event       {"event":"timer:interval","state":"interval","transition":0,"due_us":4665004}
 92     1 contextA task   task_state       {"state":"changeWorld","from":"interval"}
 92     1 contextA task   variables        {"values":{"laps":0}}
 92     1 contextA task   world_switch     {"from":"contextA","to":"contextB","spawn":"start","transition":{"type":"cut"},"due_us":null}
 92     2 contextB motion teleport_applied {"spawn":"start","x":0,"feet_y":9.536743061921982e-10,"z":84,"yaw":0}
 92     2 contextB task   task_event       {"event":"world:switched","state":"changeWorld","transition":0}
 92     2 contextB task   task_state       {"state":"run","from":"changeWorld"}
 92     2 contextB task   display          {"display":"on"}
 92     2 contextB task   freeze           {"freeze":false}
 92     2 contextB task   trial_start      {"trial":2,"block":null,"params":{},"factors":{},"variables":{"laps":0}}
```

The path of each trial, in its own world. A task acts after the move of its sample, so the path begins with the sample after `start_seq` and includes that of `end_seq`. A trial that was open when the session ended has no `end_seq`, and one that ended at the sample that started it has no path:

```python
poses = session.pose.rows
for t in session.trials.rows:
    if not t["ended"]:
        continue
    path = [p for p in poses if t["start_seq"] < p["seq"] <= t["end_seq"]]
    z = [round(p["z_cm"], 1) for p in (path[:1] + path[-1:])]
    print(t["trial"], t["world"], {p["world"] for p in path}, len(path), *z, t["outcome"])
```

```text
1 contextA {'contextA'} 52 78.0 -75.0 rewarded
2 contextB {'contextB'} 53 81.0 -75.0 rewarded
3 contextA {'contextA'} 54 81.0 -78.0 rewarded
```

A trial whose task switches worlds in the middle of it has poses in both; its row names the first.

**Before a folder leaves the lab.** A folder tells more than what the animal did. A path has the name of whoever was logged in, if the files lie below their own folder, and a computer can be named after a person; and what people wrote is there in their words:

| File | Fields | What they tell |
|---|---|---|
| `session.json` | `runtime.host`, `rig_info.host` | the computer |
| `session.json` | `rig.source`, `rig.data_root`, `rig.replaced`, `rig.in_force.backend`, `experiment.source`, `devices.<device>.files` | where files lay |
| `rig.json` | `dataRoot`, `backend`, `devices.<device>.trajectory.file` | the same |
| `sim/<device>.jsonl` | `config.trajectory.file`, `files` | the same, of a simulated device |
| `session.json` | `subject` | what the operator said of the animal |
| `rig.json` | `description`, `calibration.<device>.note` | what somebody wrote about the rig, such as who measured it |
| `experiment.json` | `meta` | what its author wrote about the experiment |
| `events.jsonl` | `data.action.note` | an operator's notes; `link.jsonl` has them too |

A sentence about something that went wrong (`abort_reason`, `alarms`, `recording.errors`) can quote a path. No analysis and no replay needs any of this, so it can be blanked in a copy. Where that changes a file of which `session.json` has the hash, `read_session()` and the replay say so; and the replay refuses an `experiment.json` that says anything else than it did.

## 12. Running a session again

What the agent did in a session, and what its task decided, follows from three things that the folder holds: the samples, the experiment and what an operator did. `npm run replay -- <session folder>` works it out once more, with the code of the motion worker itself, and holds the result against the record. A session of `test/scenes/smoke.mjs`, for example, which ran in Electron, with three worlds and an operator who stepped in:

```text
ses-scene-smoke-worlds: three-tracks, complete. 3686 samples.
  The same, bit for bit: 3686 poses, 80 events and 6 trials.
  The same programs: three-maze motion core 2, three-maze scene compiler 3, three-maze collider partitioner 2, Rapier 0.14.0.
  Then: three-maze 0.3.0, commit f7f4dc69; the motion worker in Electron 44.7.0. Now: three-maze 0.3.0, commit d0aa6d42; in Node 22.16.0.
```

And the same folder after somebody had written 7 counts in one sample where there were 6, and the displacement that goes with them:

```text
  NOT THE SAME: the first difference is at sample 2499.
  pose.tsv, line 2501, sample 2499: x_cm -2.719876187853515 then, -2.7233603755012155 now; z_cm -53.48372969031334 then, -53.51845532655716 now. 134 of 3686 poses differ, by up to 0.035 cm.
  The folder is not as the session left it:
  samples.tsv has been changed since the session: its hash is not the one in session.json.
  The statistics are not those of the tables: distance_cm 743.5835196891093 in session.json, 743.6184196891093 by the tables; ...
```

It takes several folders at once, or a data root with all the sessions in it. Its exit code is 0 if all of them are the same, 1 if one is not, 2 if one cannot be run again. An hour at 250 samples per second takes about half a minute (development PC, 2026-12-25).

**What it does.** It compiles `experiment.json`, with the seed that `compiled.trials` names and with the values that `settings` has, and gives the motion worker's code each row of `samples.tsv` (`seq`, `t_dev_us`, `dt_us`, `gap` and the displacement) as the link sent it, at the eye height of `motion.settings`. Every action of an operator that has a row with the outcome `done` is done after the sample `seq` of that row; one whose answer is not in the record is taken from its events. Then each pose has to be that of `pose.tsv`, each event that of `events.jsonl` (`kind`, the stamp and `data`), and the trials that these events make those of `trials.tsv`, to the last bit. Left out is what does not follow from the samples: the times of the computer (`t_host_ns`) and the water, which is a matter of the runtime and the valve: in `trials.tsv` the columns about rewards, and an `operator` that stands for nothing but water by hand. So is what comes of a silence, of which the task never hears: `void`, and the events `silence` and `trial_void`; and so is what the walker of a rehearsal has said, the event `walker`.

**What it says** if something is not the same: the sample at which that begins, the line, both values, how many differ and by how much. Apart from the run it looks at the folder: whether each file still has the hash that `session.json` gives, whether `rig.json` makes the displacements of the raw counts, whether each sample follows the one before, and whether the `statistics` are those of the tables. It names the programs, each of which has a number that goes up when it gives something else: if one of them is another than in the session, the same samples can give something else, and the commit in `session.json` has the ones of then (if `git_dirty` is false there). If they are the same, the hashes under `motion` and `compiled` have to be so too. `session.json` has no hash of its own: what else it says is taken on trust.

**Which sessions.** Any that ran an experiment file, however it ended: one that was aborted is run up to its last pose, and one with lost samples goes over the gaps as it did. The files of a session whose runtime was killed, or whose disk was full, do not all end at the same sample; what only one of them has is counted and left out. If the difference begins behind the end of `events.jsonl`, it can come of something that an operator did there, and the replay says so. A file that was cut off like this has no hash, so nobody can see a change in it that a replay does not use; how many lines a full disk did not take, the replay says for each. A folder is refused, in words, if it lacks something that a run needs: one of draft.5 or older has no copy of its experiment, a maze of v0.3 has none at all, and in a session that never began there is nothing to run.

**The JavaScript engine.** Which digit of a sine comes last is up to the engine: Node 22.16 and Electron 44.7 give another one for 3 % of all angles (a million of them, 2026-12-25). The mover hands its positions to Rapier in 32 bits, where this is nearly always lost. If a session that ran in Electron is not the same in Node, `npm.cmd run replay -- --electron <folder>` runs it in the Electron that is installed.

`test/frontend/replay/replay.test.ts` runs sessions of shipped experiments on the simulated rig, with chance, several worlds, lost samples, an operator who steps in and every way to end, and runs each again; then it changes copies of them in one place each.

## 13. What later plan items add

| Plan item | Adds |
|---|---|
| DPR-17 | the frame-log fields of `session.json` (frame count, frame-index gaps, post-ready rises, hidden and context-lost counts) |
| DPR-14 | the clock estimates that map the render host's and the device's clocks onto the session clock |
| DPR-26 | the freeze: this page becomes version 1.0.0 |

## 14. Sources

- Plan item DPR-07: the tables, one row per sample on receipt, the writer thread with a flush and fsync about every second, the trailing partial line dropped on read, the free-disk preflight, `commands.jsonl`, floats in shortest round-trip form; DPR-08a: the session record and crash detection; DPR-26: integer raw counts as the source of truth, `format_version`.
- The 2026-10 experiment-data design (a working paper, not published): the folder layout, the tables and the format decision with its crash measurements, from which this format departs where the link protocol fixed names and fields since (for example `samples.tsv` carries the calibrated displacement `d` of device protocol v1, section 7.2).
- [ADR-0003](adr/0003-render-worker-priority.md), Decision 3 (provenance records the render host, a fallback's reason and the versions); [ADR-0004](adr/0004-dependency-versions.md), Decision 1 (the versions every session records).
- [ADR-0002](adr/0002-task-engine-location.md): Rig runtime ("all persistence: raw samples on receipt, events, commands, acknowledgements (acks), frames, and the trial results table (`trials.tsv`) built from events plus acks"), Stamps, Gaps, Validation.
- [Device protocol v1](protocol/device-v1.md): sections 7.2 (the device sample), 8 (guarantee levels) and rules H1, H3, H4, H6, H8.
- [Link protocol v1](../protocol/v1/SPEC.md): sections 4.2 (clocks), 8 to 11 (samples, poses, events, render reports), rules E2, C5, P1, P2, V2, R1, R3.
- [Gate analysis](timing/gate-analysis.md), section 2: the input format of `frames.tsv` and `longtasks.jsonl`.
- `test/e2e/README.md`, Known failures and Known limits: the four v0.3 data-logging defects.
