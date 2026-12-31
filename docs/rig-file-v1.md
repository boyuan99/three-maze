# Rig file v1

- Status: version 1, phase 1 (plan item DPR-06a); later phase-1 items add fields, never remove them
- Schema: [`rigs/schema/rig-v1.schema.json`](../rigs/schema/rig-v1.schema.json) (JSON Schema 2020-12)
- Read by: the rig runtime, `threemaze/config/rig.py`
- Related: [ADR-0001](adr/0001-player-mover.md) R3 (eye height belongs to the rig), [ADR-0002](adr/0002-task-engine-location.md) (Rig runtime: safety envelope in the rig file), [device protocol v1](protocol/device-v1.md) (section 7.2: the calibration matrix)

A rig file describes one rig: its devices, which device serves which role, their calibration,
where session data go, the limits on its outputs, how its backend starts, and the motion settings
that belong to the rig rather than to an experiment. Experiments name roles (`motion`,
`reward`), never ports or channels, so the same experiment runs on any rig whose file binds those
roles. A third role, `lick`, is for the record only.

The rig runtime reads the rig file when a session is configured. Nothing is opened or written for
a file that does not validate. When the session is armed, the runtime copies the exact bytes it
validated into the session folder as `rig.json`, with `rig.json.sha256` next to it
(`sha256sum -c rig.json.sha256` checks the copy). A running session keeps that snapshot: editing
the file affects the next session only.

## Example

[`rigs/sim.json`](../rigs/sim.json), the simulated rig, which needs no hardware:

```json
{
  "$schema": "schema/rig-v1.schema.json",
  "format": "three-maze-rig",
  "version": 1,
  "name": "sim",
  "devices": {
    "ball": {
      "driver": "simulated",
      "deviceId": "sim-ball",
      "periodUs": 50000,
      "sensor": { "cmPerCount": 0.0349, "radPerCount": 0.05 },
      "trajectory": { "kind": "segments", "segments": [{ "durationS": 1, "forwardCmPerS": 11.168 }] }
    },
    "valve": { "driver": "simulated", "deviceId": "sim-valve", "outputs": 1 }
  },
  "bindings": { "motion": "ball", "reward": "valve" },
  "calibration": {
    "ball": { "matrix": [[0, 0.0349, 0], [0.0349, 0, 0], [0, 0, 0.05]] }
  },
  "dataRoot": "../data",
  "safety": {
    "reward": { "maxPulseMs": 300, "minIntervalMs": 250, "maxTotalMsPerSession": 60000 }
  },
  "motion": { "eyeHeight": 3.7, "displayMode": "smooth" }
}
```

(The file in the repository also has a `description` and a calibration `note`.) For a rig as v0.3
uses it, start from `rigs/example-v03-rig.json` ([below](#from-v03s-experiment-files-to-a-rig-file)),
for one with a device that speaks device protocol v1 from `rigs/example-ball.json`
([below](#a-rig-with-hardware)).

## Fields

Unknown fields are errors everywhere, so a misspelt field never goes unnoticed. Defaults come from
the schema's `default` keywords; every session records the values in force. Integer fields take
whole numbers written without a fraction or exponent (`50000`, not `50000.0` or `5e4`).

| Field | Required | Default | Meaning |
|---|---|---|---|
| `format` | yes | | `"three-maze-rig"` |
| `version` | yes | | `1`. A later minor change only adds optional fields. |
| `name` | yes | | Rig name, part of every session folder name: letters, digits, `.`, `_`, `-`. |
| `description` | no | | Free text. |
| `devices` | yes | | Devices by name (`a-z`, digits, `_`). Each has a `driver` and that driver's fields. Only devices bound to a role are opened. |
| `bindings.motion` | yes | | Device whose samples move the avatar. |
| `bindings.reward` | no | | The valve: the output device for water ([below](#the-valve)). Without it the rig gives none. |
| `bindings.lick` | no | | Device whose lick channels are recorded ([`licks.tsv`](data-format-v1.md#lickstsv)). It has to be the motion device, because every lick is recorded with the sample of the ball that it belongs to; one with profile `v1` has to declare a lick channel in its hello, or the session is not armed. Without it the session records no licks, and no page shows any. |
| `calibration.<device>` | for the motion device | | Of the motion device `matrix`: the calibration matrix C of device protocol v1 (section 7.2), 3 rows (forward cm, left cm, counter-clockwise yaw rad) by one column per sensor axis of the device. Entry [r][j] is what one count of axis j adds to row r, so the entries hold the cm per count, the axis signs and the yaw factor. Of the valve `points`: how much water a pulse gives ([below](#the-valve)). Optional `date` (YYYY-MM-DD) and `note`. |
| `dataRoot` | yes | | Folder for the session folders ([data format v1](data-format-v1.md) lists what each holds). A relative path is relative to the rig file's folder. Another one can be [chosen for one computer](#chosen-for-one-computer). |
| `safety.reward` | if `reward` is bound | none: each rig states its own | `maxPulseMs` (longest pulse), `minIntervalMs` (end of one pulse to start of the next), `maxTotalMsPerSession` (open time summed over a session): what the runtime holds every pulse to ([below](#the-valve)). |
| `safety.prime` | no | none: nobody can flush the line | `maxPulseMs`: the longest flush of the valve's line. |
| `backend.mode` | no | `"spawn"` | How the Electron app starts the backend: `spawn`, `external` (already running) or `none`. With `command`, `cwd`, `env`, `startupTimeoutS`, `shutdownGraceS` (no defaults). Nothing follows it yet: the control window starts the runtime in its own way and refuses a file that asks for another one (plan item DPR-15b); the runtime ignores it. |
| `motion.eyeHeight` | no | `3.7` | Eye above the avatar's feet, in scene units (cm): the height v0.3 sessions used (ADR-0001 R3, owner 2026-10-07). ADR-0001's validation covers 3.7; another value needs its suite re-run. |
| `motion.maxSpeed` | no | `141` | Fastest running speed, in cm/s, that checks of a scene against this rig assume, such as the zone-thickness lint (ADR-0001 R1). 141 is the speed up to which ADR-0001 validates the mover (Decision driver 2). **Not a clamp**: the runtime never limits the speed, and there is no clamp field (D10, owner 2026-10-09). The fastest speed of a session is in its [session.json](data-format-v1.md#10-sessionjson) (`statistics`). |
| `motion.displayMode` | no | none | `smooth` (interpolate with a delay D) or `latest` (newest pose), plan item MOT-13. Absent, nothing chooses one: the mode for paper data is open (D17), and the control window starts no session until the file says it. |
| `motion.displayDelayUs` | no | none | D of the smooth mode, in µs. Absent: one sample period + 1 ms. |

The sample rate is not a separate field: it is the motion device's own setting (`periodUs` of the
`simulated` and `serial_lines` drivers), which the device's hello is checked against.

The stimulus window gets the eye height, the display mode and the delay of the file that the runtime
has validated, through Electron's main process: the runtime prints them when it starts
(`threemaze/config/describe.py`). What the window used is in `render.settings` of
[session.json](data-format-v1.md#10-sessionjson).

### Chosen for one computer

Three things of a rig depend on the computer more than on the rig: Windows gives a port another number, and
a data drive is not there. The control window lets a person [choose them](running-v1-experiments.md#once-for-each-computer-the-port-the-output-and-the-folder)
for the computer that it runs on, for every experiment, also those of v0.3. The file stays as it is, and what was
chosen holds in its place:

| Chosen | In the place of | Option |
|---|---|---|
| the folder of the data | `dataRoot` | `--data-root` |
| the port of the ball | `port` of the motion device, if that has one. A valve and lick channels of the same device go with it | `--ball-port` |
| the output of the valve | `device` and `channel` of the reward device, if its driver is `nidaq_ao` | `--water-output Dev1/ao0` |

What a rig does not have, such as the port of a simulated ball, is left as it is. The options are those of the
runtime, of a flush (`threemaze/runtime/flush.py`), of a test of the valve (`threemaze/runtime/valve_test.py`) and of
`python -m threemaze.config.describe`, which says what a
file comes to with them. So all of them open the same devices. `rig.json` in the session folder is the file as it is,
and [`session.json`](data-format-v1.md#10-sessionjson) says what held in the place of what (`rig.replaced`).

### Driver `simulated`

The reference simulated device of device protocol v1 (`threemaze/devices/sim`), in the rig
runtime's own process: no serial port and no hardware. It answers `hello`, streams between `start`
and `stop`, answers pulses and keeps to every device rule of the protocol, unless told to break
the transport with `faults`. The same device runs behind the end-to-end bench's simulated serial
port (`THREEMAZE_SIM_PROTOCOL=v1`, [test/e2e/README.md](../test/e2e/README.md)).

| Field | Default | Meaning |
|---|---|---|
| `profile` | `"v1"` | What it speaks: `v1`, or `legacy-v0.3`, the stream of the Teensy of a v0.3 rig ([device-v1.md](protocol/device-v1.md#10-profile-legacy-v03), section 10), so that a rig like that can be tried without its hardware ([`rigs/sim-v03.json`](../rigs/sim-v03.json)). It is started by the line that v0.3 sent, and it is a ball only: `lick`, `outputs`, `ack`, `maxPulseUs`, `onLatencyUs`, `hbMs`, `fw` and the fault `badCrc` are errors then. The trajectory's lick level is in every line. |
| `deviceId` | required | 1 to 32 characters `A-Z a-z 0-9 . _ -`, sent in its hello (with `legacy-v0.3` only its name). |
| `periodUs` | | Sample period in µs. Present: it streams samples of three axes, in the order of the v0.3 stream's fields 7, 8 and 9 (lateral, forward and yaw counts), and can serve `motion`. |
| `sensor` | | `cmPerCount` and `radPerCount`: what one count is. Needed by `segments` and `samples` trajectories. |
| `trajectory` | none: it stands still, still sending a sample every period | `{"kind": "segments", "segments": [...], "loop": true}`: piecewise-constant motion, each segment `durationS` with `forwardCmPerS`, `leftCmPerS`, `yawDegPerS` (counter-clockwise) and `lick` (0 or 1), rounded to whole samples. `{"kind": "samples", "file": ...}`: one row per sample with the columns `forward_cm`, `left_cm`, `dyaw_rad` and optionally `lick`. `{"kind": "replay", "file": ...}`: the counts of a recorded stream, one sample per recorded sample, at this device's own period: a raw capture (`tools/capture_raw.py`) or a file of device lines, either v1 `S` lines with three axes or v0.3 13-field lines. Files play once unless `"loop": true`; segments loop unless `"loop": false`. File names are relative to the rig file; a file that cannot be read or used is an error of the rig file, reported with its pointer before the session is armed. |
| `lick` | `0` | `1`: its hello declares `lick=1`, and it reports the trajectory's lick level as `L` lines on channel 0. With `0` it sends no `L` lines (device-v1.md section 4.4). It has no frame-clock input: it never declares `fclk` and sends no `F` lines. |
| `outputs` | `0` | Output channels. At least 1: it can serve `reward`. |
| `ack` | `true` | Answer every pulse with one `A` (device-measured on and off times) or `X` line. |
| `maxPulseUs` | none | Its own longest pulse; longer ones get `X,<cmd_id>,range`. |
| `onLatencyUs` | `0` | Time from a pulse command to the output going on. |
| `hbMs` | none | Heartbeat timeout it declares: once it has had a `beat`, it closes an open output, and refuses pulses, when no `beat` came for this long. Below 300 the session refuses to arm (rule H5), so a lower value simulates a device that breaks that rule. |
| `fw` | none | Firmware version in its hello. |
| `clockStartUs` | `0` | Its microsecond clock when it is opened. |
| `lineEnding` | `"lf"` | `"crlf"` writes lines as `Serial.println()` does. |
| `faults` | none | Faults at sample numbers of every stream, each written to its log with that number: `drop` (`count` samples produced, never sent), `badCrc` (a digit corrupted under the original checksum), `truncate` (only the first `keepBytes` bytes; the next line follows them), `split` (`pieces` pieces `gapUs` apart, within one period), `burst` (`count` lines held and sent together), `silence` (no sample or lick line for `durationMs`; outputs still answer), `wrap` (its clock wraps from 4294967295 to 0 between `seq` − 1 and `seq`, first stream). |

The simulated device is read as a device on a serial port is, by the reader and the host's side of
the protocol that the `serial_lines` driver below uses (plan item DPR-03,
`threemaze/devices/serial_lines.py`): it gets `stop` and `hello` when the session is armed, and the
session refuses to arm if the hello's device id, period or axes differ from the rig file or from
the calibration's columns, or if it declares a heartbeat timeout below 300 ms (rule H5); from then
on a device that declares a heartbeat timeout gets a `beat` every 50 ms (rule H7); it gets `start`
and `stop` with the session; and a device with outputs gets `stop`, which closes them, whenever
outputs are made safe (a device that also streams then sends its stop report). Each device writes
two files into the session folder:

- `raw/<device>.tsv`: every line the device sent, stamped with the session clock at the read that
  completed it, and every command, in the raw capture format of `tools/capture_raw.py` ("three-maze
  raw capture 1"); `test/e2e/sim/threemaze_sim/conformance.py` checks it;
- `sim/<device>.jsonl`: the device's own log: every command, stream start and stop, lick edge and
  fault, and every pulse with its commanded and actual on and off times; and the runtime's calls
  (open, start, safe_state, stop, close) with the hello it received.

### Driver `serial_lines`

A device on a serial port of this computer (USB CDC or a UART), read line by line in the profile
its entry names: `v1`, [device protocol v1](protocol/device-v1.md), or `legacy-v0.3`, the 13 numbers
a line that the Teensy of a v0.3 rig sends (section 10 of that page). One reader thread per device
blocks in the port's read (with a 50 ms timeout, so that it can be stopped; it never polls the
runtime's event loop), reassembles the lines however their bytes arrive, stamps each with the session
clock at the read that completed it, checks it by the rules of its profile, counts every rejected
line by cause, writes every line to the raw-line log, and hands the device samples, with the
device's other records, to the runtime. With `v1` the host's side of the session sequence runs as
for the simulated device above (section 6), and the waits are the protocol's proposed defaults; with
`legacy-v0.3` it is that of section 10.1.

| Field | Profile | Default | Meaning |
|---|---|---|---|
| `port` | both | required | The port: its name (`COM5` on Windows, `/dev/ttyACM0` on Linux) or a pySerial URL (`loop://` is a loopback port for tests). |
| `profile` | both | required | `v1` or `legacy-v0.3`. |
| `baud` | both | `115200` | Baud rate; a native USB device ignores it. |
| `periodUs` | both | none | The sample period, in µs. `v1`: the one that the hello must declare; present, the device streams samples and can serve `motion`; absent, its hello must declare 0. `legacy-v0.3`: always given, and the device's clock must keep to it (rule L5). |
| `rawLog` | both | `true` | Write the raw-line log `raw/<device>.tsv` in the session folder. Always on with `legacy-v0.3`. |
| `deviceId` | `v1` | none | When given, the hello must report this id (rule H5). |
| `outputs` | `v1` | `0` | Output channels the rig uses. At least 1: the device can serve `reward`, and its hello must declare at least as many (key `out`). |
| `openDelayMs` | `v1` | `0` | Wait after opening the port, for boards that reset when it opens (section 6, step 1). |
| `helloIntervalMs` | `v1` | `500` | Send `hello` again this often until the device answers (step 3). |
| `helloTimeoutMs` | `v1` | `5000` | Refuse to arm the session when no hello came within this time (step 3). |
| `stopTimeoutMs` | `v1` | `500` | Wait this long for the stop report after `stop` (step 7). |
| `ackTimeoutMs` | `v1` | `500` | Wait this long, after the end of a pulse, for what the device says became of it, if its hello declares that it does (`ack=1`; rule H8). |
| `initLines` | `legacy-v0.3` | `["10000,50,10,1"]` | The lines that start the device's stream, each sent with LF (rule L1): the one line that v0.3 sent. What its four numbers mean is not documented; the second is probably the period in ms, so change `periodUs` with it. |
| `initDelayMs` | `legacy-v0.3` | `2000` | Wait after opening the port before the init lines are sent. |
| `time` | `legacy-v0.3` | `"us_clock"` | What the first number of a line is: `us_clock`, a clock of the device in microseconds; `none`, no clock, so the time at which a line arrives is taken, and losses are not seen (rule L5). |

The number of sensor axes is not a field. With `v1` the hello reports it, and it must equal the number
of columns of the device's calibration matrix; with `legacy-v0.3` it is 3.

**When something is wrong** with a device on a port, the session says so in words: in the reason for
which it is not armed or was aborted, in an alarm, and in `session.json` (`abort_reason`, `alarms`).

| What is wrong | What it says | When |
|---|---|---|
| There is no such port | `this computer has no serial port COM3 (it has: COM4). Is the cable in, and is it the right port?` | The session is not armed. |
| Another program has it | `another program holds the port COM3. Close it there first: a serial monitor, the program that loads the firmware, or another three-maze` | The session is not armed. |
| The device is silent | `has sent nothing within 5 s of the line that starts it` (`v1`: `did not answer hello within 5 s`) | The session is not armed. |
| It sends something else | `and none is a sample of v0.3's stream. The last:`, and what it sent last | The session is not armed. |
| It sends the other 13 numbers a line, those of the line `START,50,0` | `it sends the other stream of 13 numbers` | As soon as the ball has moved for half a second. Before the start: the session does not start. |
| The period is not that of the rig file | `field 0 of its lines goes on by 20000 from one to the next, but the rig file says that a sample lasts 50000 us` (`v1`: `does not match the rig file: period_us`) | With `v1` the session is not armed. With `legacy-v0.3` after 100 lines, 5 s at 20 a second; the scene takes about as long to be ready, and the session does not start then. |
| The cable is pulled out | `the connection to it is lost, as when its cable is pulled out or its power goes` | At once, as an alarm: no sample comes any more, and the agent stands still. Putting the cable back does not help this session, which ends as aborted; the next one opens the port anew. |
| The device starts afresh in the middle of a session, or the time in one of its lines is damaged | `it has started afresh, a line was damaged on the way, or field 0 is no clock` (`v1`, whose lines have a checksum: `the device clock went from`) | At once, and it ends this session as a cable does. |

### Driver `nidaq_ao`

A valve on an analog output of an NI-DAQ card, wired as in a v0.3 rig: one voltage holds it open,
another closed. It needs the NI-DAQmx driver of National Instruments; the Python package `nidaqmx`,
which `npm ci` installs, is loaded only when a rig file names this driver.

| Field | Default | Meaning |
|---|---|---|
| `device` | required | The card's name, as NI MAX shows it: `Dev1`. |
| `channel` | required | Its analog output: `ao0`. |
| `openV` | required | The voltage that holds the valve open: 5 in a v0.3 rig. |
| `closedV` | required | The voltage that holds it closed: 0 there. |

When the session is armed, the output gets `closedV` before anything else happens to it, whatever an
earlier program has left there. Then the runtime asks the card whether its analog output has a clock
of its own. A card that has one gets every pulse whole, the open voltage for so long and the closed one
behind it, and ends it by itself; it has to prove that first, with a pulse of `closedV`, which moves
nothing. For any other card this computer writes the one voltage and then the other. `output_timing` of
the device in `session.json` says which it is, `hardware` or `software`, and `timing` of each pulse in
`commands.jsonl` too.

This driver has never run on a real card: it is tested against a stand-in for the package `nidaqmx`
(`test/e2e/sim`). Before the first animal, look at the valve while an operator gives a few rewards.

## The valve

Water that the experiment's task or an operator asks for takes one way to the valve
(`threemaze/runtime/water.py`), whichever driver it has, and this file says what passes. What came of
every request is in [commands.jsonl](data-format-v1.md#6-commandsjsonl), with the reason if it was not
given.

**Limits.** The file of a rig with a valve is refused without `safety.reward`. There is no default, since
how much is right depends on your valve and your animals.

- `maxPulseMs`: a longer reward is refused, not shortened.
- `minIntervalMs`: so long the valve stays closed after every pulse. A reward of the task that comes
  sooner waits for the valve, for 1 s at most, and the record says so; an operator who asks sooner is
  refused.
- `maxTotalMsPerSession`: a pulse that would go beyond it is refused, and all that would come after it.
  Flushes count too. A pulse of which nobody knows when it has ended counts until the valve is known to
  be closed.

A reward of the task that was refused raises an alarm.

**Flushing the line.** An operator can open the valve for long enough to fill its line with water, if
`safety.prime` says for how long at a time: `"prime": { "maxPulseMs": <longest flush> }`. Nobody may be
at the spout then. A flush is no reward, and the record keeps the two apart. Before the first animal of a
day no session is there yet, and nothing records it: the control window offers it in its cell Water, and
by hand

```sh
.venv/Scripts/python -m threemaze.runtime.flush --rig rigs/my-rig.json --ms 1500
```

opens the valve once, by the same limits, and says what came of it (`threemaze/runtime/flush.py`). Ctrl+C
closes it at once.

**Testing the valve.** Whether the valve opens and closes at all, and how much water it gives, the page
**Valve test** of the control window shows while no session is on
([how](running-v1-experiments.md#testing-the-valve)). The limits of the rig file hold there for its valve, for
one test as for a session, and those of every test besides: a pulse of 10 s at most, 1000 pulses and 120 s
of open valve in one test, and 50 ms between two pulses. One pulse that is longer than `safety.reward`
allows is a flush, up to `safety.prime`. A valve on an output of an NI-DAQ card can be tested there without
a rig file. By hand,

```sh
.venv/Scripts/python -m threemaze.runtime.valve_test --rig rigs/my-rig.json --ms 70 --pulses 100 --every-ms 500
.venv/Scripts/python -m threemaze.runtime.valve_test --output Dev1/ao0 --volts 5 --ms 70
```

do the same, and say of each pulse how long it was (`threemaze/runtime/valve_test.py`).

**Rewards in microlitres.** An experiment can ask for a volume (`volumeUl`) instead of a time. For that
the file has to say how much water your valve gives:

```json
"calibration": {
  "valve": {
    "points": [[20, 1.5], [40, 3.1], [80, 6.4]],
    "date": "2026-12-20",
    "note": "100 pulses each, weighed; bottle 60 cm above the spout"
  }
}
```

Each point is a pulse that somebody has measured: how long the valve was opened, in ms, and how many
µl that gave. (These numbers are made up.) Between two points a straight line tells how long a volume
takes; a volume below the first or above the last is refused, because nobody has measured it. With a
calibration the record gives the volume of every pulse, also of one that was asked for in ms.

To measure a point, let the valve open 100 times for the same time, catch the water and weigh it: 1 mg
is 1 µl, so 100 pulses that weigh 310 mg gave 3.1 µl each. Do it for the shortest and for the longest
reward that you mean to give, and for one or two in between; do it again when the tube, the valve or the
height of the bottle changes. **Valve test**, in the list of the control window, does all but the weighing:

1. Fill the line, so that no air is in it: **Flush the line** beside the water, or one long pulse.
2. Choose the valve, type how long a pulse is to be, and say that no animal is at the spout. Hold a cup that
   you have weighed under it, and press **Series**.
3. Weigh the cup again, and type how much more it weighs. **Keep this point** puts what one pulse gave into the
   table, which stays on this computer. A point is marked if a longer pulse gave less, and how far each lies
   off a straight line stands beside it: a valve gives more water in even steps, and what does not was
   mostly weighed wrong.
4. Do the same for the other lengths. **Copy for the rig file** then gives the entry `"valve"` of the block
   above, with the date: put it into `calibration`, beside that of the ball. The page writes into no rig file.

The other way is a session, whose record then has every pulse. The ready-made design **Valve calibration**
gives the pulses. It is on the list of the control window, and in the family **For the rig** of the scene
designer:

1. Flush the line. The ball has to be connected: its samples are the clock.
2. Choose **Valve calibration**, press **Without an animal**, then **Try it**, and hold a cup that you have
   weighed under the spout. The first pulse comes 3 s after the session has begun, and the last one is over
   before it ends by itself. Do not press **Give water** meanwhile: that pulse would be in the cup as well.
3. Weigh the cup again, and divide the water, in mg, by the number under **Rewards** on the page after the
   session: the pulses that the record counts as `done`. In `trials.tsv` every pulse has a row, with
   `rewards_done` and `reward_delivered_us`.
4. Write the length of a pulse and what it gave, `[ms, µl]`, into `points`.

As it ships it gives 100 pulses of 70 ms, one every 0.5 s. For another point type another **Length of a
pulse** below the animal before you press **Try it**; the number of the pulses and the time from one to the
next stand beside it. They hold for this session only: the next one begins with 70 ms again, and **As last
time** takes what the last one had. The limits above hold here as well: if a pulse and `minIntervalMs`
together take longer than the time from one to the next, the pulses wait for the valve, and those that would
wait for more than 1 s are refused.

**A valve that may be open.** The valve is closed when the session is armed and, before anything else,
when it ends, in the middle of a pulse too. If its device does not say then that it has closed, or says
nothing of a pulse during the session and does not answer the closing either, nobody knows whether water
runs: an alarm says so, no more water is given, and during a session the device is told again every
second. Look at the valve, and shut the water off by hand if it runs. (A valve on the device that sends
the samples is not told during a session, since that would end them too. The next reward is given then,
and shows whether the valve is closed.)

The runtime cannot close a valve any more when it has been killed or Windows has stopped. The control
window then says that the valve may be open, and starts nothing before the water is shut off. (If that
happens to the program of a flush or a test, or if it stands still, another one is started that only
closes the valve, `threemaze/runtime/close_valve.py`, and the window says so only if that fails, too.) A
microcontroller that declares a heartbeat timeout does it then by itself
([device protocol v1](protocol/device-v1.md), `hb`). A card that ends its pulses by its own clock needs
nobody any more for the one that it has begun; but whether the driver of National Instruments lets it go
on when the program is gone, nobody has tried yet. Kill the runtime in the middle of a flush and look at
the valve before you rely on it. A card without a clock keeps the voltage that it has: if that happens in
the middle of a pulse, the valve stays open until the next session is armed or somebody shuts the water
off. Protection against all this is the rig's own
([ADR-0002](adr/0002-task-engine-location.md), Rig runtime).

**When something hangs.** Who closes the valve then depends on what it is that hangs:

- **The motion worker**, which runs the experiment. When the runtime has heard nothing of it for 100 ms,
  it closes the valve, in the middle of a pulse too, and gives no water until it hears of it again
  ([link protocol, B2](../protocol/v1/SPEC.md#6-heartbeat)). Asking for a reward is a word of the motion
  worker, so this never cuts short one that is given at once and takes less than those 100 ms.
- **The ball.** When no sample has come for 1 s, or for 20 sample periods if these are longer, the valve
  is closed as well, until the next sample.
- **A part of the runtime**, such as a step that holds up its event loop. The pulses and the watch over the
  motion worker have threads of their own there: a pulse ends on time, and the valve is closed as above.
- **The driver of the card**, or whatever does not come back from a call. Nobody can close the valve from
  here then. 3 s after the pulse should have ended an alarm says that it may be open, and the session can
  still be ended. Shut the water off by hand.
- **All of the runtime**, as when Windows gives its process no processor. Then the pulse that has begun is
  ended by whoever times it, and none begins:

| The valve is on | Who ends the pulse, and when |
|---|---|
| a serial port | its device, on time: it was told how long to open. One that declares `hb` also closes whatever is open when no `beat` has come for so long |
| a card with a clock for its output | the card, on time |
| a card without one | nobody, until the runtime goes on. It closes the valve at once then |

The program that has started the runtime waits 5 s for a word of it. Then it tells it to end the session,
and 12 s later it kills it. From then on nobody closes the valve of a card without a clock any more, as
above.

A valve on the device that sends the samples is not told to close in the middle of a pulse as long as the
session runs, because that would end the samples too. That pulse goes on to its end, which this device
times, and no other begins.

**How exact a pulse is.** That depends on who ends it, and `timing` in the record says who it was:

| `timing` | Who ends the pulse | How long 70 ms are |
|---|---|---|
| `hardware` | a device on a serial port that measures its pulses (its hello says `ack=1`), or a card with a clock for its output | as the device has measured each, `width_us`; with a card what its clock gives |
| `software` | this computer, for a card without one | 69.9 to 70.4 ms; while other programs kept every core of the computer busy 69.8 to 70.9, but for one in 200 of up to 73.3 |
| `unreported` | a device on a serial port that does not answer (`ack=0`) | nobody knows: `done` says no more than that the time has passed |

The numbers in the middle were measured on 2026-12-25, 200 pulses each time, with the whole runtime at
work on 1,000 samples a second and a stand-in for the card that writes down when it gets each voltage.
If a real card takes longer for the one voltage than for the other, that comes on top. In v0.3, whose
timer goes in steps of 15.6 ms, 70 ms are 47 to 78. How fast the valve itself opens and closes is in none
of this; the calibration has it, since it is measured with the water.

## Validation

The runtime checks a rig file in two steps and reports every problem of a step at once, each with
the JSON pointer (RFC 6901) of the field it concerns:

1. the schema: types, ranges, required and unknown fields, and each driver's fields;
2. what the schema cannot express: each binding names an existing device that can serve the role,
   the motion device has a calibration whose matrix has one column per sensor axis, every
   calibration names an existing device, the points of a valve rise, each longer than the one before
   and with more water, a bound reward device has its limits, and no two devices with a role are on
   one serial port, which only one of them could open.

A file that fails step 1 is not checked by step 2. JSON that cannot be parsed, a key given twice
in one object, `NaN` or `Infinity`, and a number too large for a double (such as `1e400`) are
errors too. For example:

```text
invalid rig file rigs/my-rig.json:
  /devices/ball/periodUs: 0 is less than the minimum of 1
  /devices/ball/port: unknown field; allowed here: driver, profile, deviceId, periodUs, sensor, trajectory, lick, outputs, ack, maxPulseUs, onLatencyUs, hbMs, fw, clockStartUs, lineEnding, faults
  /motion/speedClamp: unknown field; allowed here: eyeHeight, maxSpeed, displayMode, displayDelayUs
```

## From v0.3's experiment files to a rig file

In v0.3 these values are constants of the experiments. They stand at the head of the class
`HallwayExperiment` in `backend/src/hallway_base.py`, under the names given here, and an experiment in
`experiments/` that needs another value sets it itself. At commit 4310070, to which the line numbers
belong, every experiment file had its own, and they already disagreed.

| v0.3 | Where | Rig file v1 |
|---|---|---|
| serial port: `PORT` `COM3`, `BAUD_RATE` 115200 | `experiments/hallway04_experiment.py:156-157` | the motion device's entry: `port` and `baud` of the `serial_lines` driver, profile `legacy-v0.3` |
| `INIT_LINE` `10000,50,10,1`, sent 2 s after opening the port | `experiments/hallway04_experiment.py:169-173` | `initLines`, without the `\n`, and `initDelayMs` of that entry |
| `DT`, 1/20 s between two samples | `experiments/hallway04_experiment.py:81` | `periodUs` of that entry: 50000 |
| the valve: `DAQ_DEVICE` `Dev1`, `DAQ_CHANNEL` `ao0`, `WATER_VOLTAGE` 5 V | `experiments/hallway04_experiment.py:190-191`, `:90` | the reward device's entry: `device`, `channel` and `openV` of the `nidaq_ao` driver; `closedV` is 0 |
| data folder: `DATA_DIR`, a folder on the data drive | `experiments/hallway04_experiment.py:214` | `dataRoot`, with `/` for `\` |
| cm per count k: `ENCODER_TO_CM` 0.0349; rad per count y: `YAW_PER_COUNT` 0.05 | `experiments/hallway04_experiment.py:84`, `:287-288`; 0.0364 in `hallway_experiment.py:75` at commit 4310070 | `calibration.<device>.matrix`: `[[0, k, 0], [k, 0, 0], [0, 0, y]]` |
| eye height 3.7 (ball centre + 1.6, camera + 1.6) | `src/scenes/serial/PythonCustomScene.vue:235`, `:574` (ADR-0001, Context) | `motion.eyeHeight` |
| speed clip ±100 units/s per axis: `MAX_LINEAR_VELOCITY` | `experiments/hallway04_experiment.py:80`, `:531-541` | none (D10): v1 slows no animal down. Only a line that says more than 100 m/s is left out, because it was damaged on the way |

[`rigs/example-v03-rig.json`](../rigs/example-v03-rig.json) is the rig file for these constants. To make
the one of your rig:

1. **Copy it** under a name of your own, and give the rig its `name`: it becomes part of every session
   folder's name.
2. **Look up your constants** and write those that differ into their fields. The Teensy, the valve and
   their wires stay as they are: the runtime sends the Teensy the same line and reads the same numbers.
3. **Write your limits for the water** into `safety.reward`. The file is refused until they are there:
   how much a reward may give with your valve, and an animal get in a session, nobody else can say.
   v0.3 knew one limit, 1000 ms for a single reward (`MAX_REWARD_MS`).
4. **Check the rig** with a [first session](#the-first-session-on-the-rig), without an animal.

How long a reward is (`WATER_DURATION_MS`), the track and the end of a trial are not in the rig file:
they belong to the experiment. Two lines of the example are no constants of v0.3. `bindings.lick`
records the lick signal, which v0.3 wrote into its data files too. `displayMode` is `smooth`, because
v0.3's picture glides from one sample to the next as well, where `latest` would move it 20 times a
second; which of the two is right for the data of a paper is open (D17).

A test (`test/backend/runtime/test_no_rig_constants.py`) fails if a port name, baud rate, the v0.3
init line, an NI-DAQ channel, a drive path or a v0.3 cm-per-count value appears in the runtime's
code.

## The first session on the rig

What this version knows of the Teensy, it knows from v0.3's code and from a simulated one: no session
with the real one is recorded here yet
([device-v1.md, section 10.6](protocol/device-v1.md#106-facts-to-confirm-on-the-real-device)). So the
first session on a rig is a check, without an animal and without a picture. It takes a few minutes, and
nothing opens the valve in it. Close v0.3, if it runs, because it holds the port, and type in the
repository folder:

```sh
.venv/Scripts/python -m threemaze.runtime.process --rig rigs/my-rig.json --experiment check --world check --start now
```

When it says `running`, stand behind the animal's place, look the way it looks, and do the following
one after the other, with a few seconds of rest before each. A dot on the ball shows when it is once
round. Then end the session with Ctrl+C and open `samples.tsv` in a spreadsheet; it is in the newest
folder of your `dataRoot`. After a few seconds, and again at the end, the program says `ERROR` because
samples wait for a `motion client`: there is no picture here that takes them. Any other `ERROR` says what
is wrong ([the words](#driver-serial_lines)).

| Do this | These columns move, the others hardly | This is right |
|---|---|---|
| Leave the ball alone for 10 s | | every count is 0 |
| Turn the ball once round **ahead**, as an animal does that runs straight on: its top comes towards you | `raw_1_counts`, `d_fwd_cm` | they are positive, and `d_fwd_cm` adds up to the ball's circumference (a ball of 20 cm: 63) |
| Turn it once round **to the left**, as an animal does that walks sideways to its left: its top goes to the right | `raw_0_counts`, `d_left_cm` | they are positive, and `d_left_cm` adds up to the same |
| Turn it **once round on the spot**, as an animal does that turns to its left: seen from above it turns clockwise | `raw_2_counts`, `d_yaw_rad` | they are positive, and `d_yaw_rad` adds up to 6.28 |
| **Touch the spout** five times with a wet finger, for a second each | `lick_0` | it is not 0 as long as you touch, and `licks.tsv` has five rows with `level` 1 |

And for the session as a whole:

- `dt_us` is about 50000 in every row, and `gap` is 0: field 0 is the clock that v0.3 took it for.
- In `session.json`, under `devices` and `ball`, `counters` has as many `samples` as `lines`, and 0 for
  the rest (`ignored` counts headers and the like, which v0.3 passed over too). The session counts as
  aborted, because Ctrl+C ended it, and has alarms about the `motion client`: both are as they should be
  here.
- In `raw/ball.tsv`, which has every line as the Teensy sent it, look at three numbers that nothing
  relies on yet, and write down what you see: does the last of the 13 go up by 1 from line to line,
  and are the fourth and the seventh 50000? If the last one counts the samples, a later version can
  count what is lost, where this one can only infer it from the clock.
- Once, before you rely on the rig, let a session run for 75 minutes. The clock is taken for one of 32
  bits, which begins at 0 again after 71.6: the rows have to go on there, and `gap` stays 0.

If only a sum is wrong, so is the factor: the circumference divided by the sum of `raw_1_counts` is
yours, or 6.28 divided by that of `raw_2_counts`. Write it into `calibration.ball.matrix`, with the date.
The maze then moves by another amount for the same step than it did in v0.3, which a trained animal may
notice: whether you keep v0.3's factor is your choice, and `note` is the place to say so.

If a sign or a column is wrong, record no animal yet. v0.3 moved its agent by the same three numbers with
the same signs, so either your experiment files had others, or the stream is not what this version takes
it for.

After that, start a session with a picture and see that it follows the ball: ahead is ahead, and when
the animal turns to its left, the maze goes to the right.

## A rig with hardware

[`rigs/example-ball.json`](../rigs/example-ball.json) is the filled-in file of a rig with a ball
and a water valve, each on a microcontroller of its own that speaks
[device protocol v1](protocol/device-v1.md). They are the two devices of the protocol's golden
lines (section 11.1), so firmware that answers like those lines fits the file. Copy it to a name of
your own and change:

- `name`: it becomes part of every session folder's name;
- `port` of each device: `.venv/Scripts/python -m serial.tools.list_ports -v` lists the serial
  ports of the computer and what is connected to them;
- `deviceId`, `periodUs` and `outputs`: what the device's hello says; the session refuses to arm
  when they do not fit;
- `calibration.ball.matrix`: one column per sensor axis, in the order of the device's `S` lines; the
  numbers in the example are made up. To measure yours, record a session in which you turn the ball
  as an animal would that runs a known distance straight ahead, another as if it walked to its left,
  and a third as if it turned once round to its left. The ball moves the opposite way under its
  feet: its top goes backwards when the animal runs ahead. The last `S` line of `raw/ball.tsv`
  holds the counts of each axis since the start; where one axis senses one motion, its entry is the
  distance in cm (or the turn in rad) divided by its counts, sign included. Write down when and how
  in `date` and `note`;
- `dataRoot`: a folder on the data drive, for example `D:/three-maze-data`;
- `motion.displayMode`, which the example lacks: `latest` or `smooth`. The control window runs nothing
  without it, because which of them the data of a paper need is open;
- `safety.reward`: the limits of your valve ([The valve](#the-valve)). Every rig states its own; the
  numbers in the example are made up too.

A rig without a valve leaves out the device `valve`, `bindings.reward` and `safety`. To try the file
without a scene, run a session with `--start now` ([Running a session](#running-a-session)), move
the ball, end it with Ctrl+C and look at `samples.tsv`, whose last columns are the calibrated
motion.

## The simulated rigs

`rigs/sim.json` binds a simulated ball at 20 samples per second (the rate of v0.3's simulated
Teensy, `test/e2e/sim`) and a simulated valve. The ball runs straight ahead at 11.168 cm/s, which
is 16 counts per sample, as v0.3's simulated Teensy does. Its calibration is v0.3's mapping, as the legacy
profile of device protocol v1 states it (section 10.4): forward = axis 1 × 0.0349 cm, left = axis
0 × 0.0349 cm, yaw = axis 2 × 0.05 rad. Its safety envelope only guards the simulated valve:
`maxPulseMs` 300 and `minIntervalMs` 250 are the illustrative values of the 2026-10 experiment-data
design's example rig file, and
`maxTotalMsPerSession` 60000 is a choice for the simulator, large enough that simulated sessions
never reach it. Its `displayMode`, `smooth`, is a choice for the simulator too: with 20 samples a second
the picture would go in steps. Its `dataRoot`, `../data`, is the folder `data/` at the repository root,
which git ignores.

`rigs/sim-gate.json` is the input of the week-6 gate (D6 = a): the same rig with the ball on a
looped, scripted B1-like trajectory at 20 samples per second (running bouts at 11.168 and
22.336 cm/s, stops with lick contact, turns at 45°/s). The speeds are v0.3's simulated speed and
twice that; the turn rate and the timing are illustrative, not measured. A recorded stream of the
owner's device replaces it if one is captured (D6): set its trajectory to `replay`.

`rigs/sim-v03.json` is a v0.3 rig without its hardware: the ball runs as in `rigs/sim-gate.json`, but
what it sends is the stream of v0.3's Teensy, 13 numbers a line, and the runtime reads it as it reads
that Teensy (profile `legacy-v0.3`), from the line that starts it on. A session with it shows what one on
such a rig records, before anybody stands there.

## Running a session

At a rig the control window does it, with the rig file that somebody has chosen there:
[Running an experiment of v1](running-v1-experiments.md). By hand,

```sh
.venv/Scripts/python -m threemaze.runtime.process --rig rigs/sim.json --experiment hallway04 --world hallway --start now
```

runs one session of a rig file in the rig runtime's own process (plan item DPR-06c): it configures
the session, prints `WebSocket server ready on port <N>` once the link server listens (from 8765
on, the port Electron's launcher looks for), arms the session, starts it and records it under the
rig file's `dataRoot`, or in the folder [chosen in its place](#chosen-for-one-computer) with `--data-root`. The session gets a name of its own, with the time;
one that `--session-id` gives must not be that of another session there, or it is not armed. With an
experiment file, `--experiment` is the name of the file that the scene opens, without
`.experiment.json`: a scene that has opened another one leaves, which ends the session before it has
begun. `--experiment-file` is that file itself, and the runtime copies it into the session folder:
without it the session [cannot be run again](data-format-v1.md) from there. `--subject-file` is a JSON
file with what is known of the animal, by the fields of
[`schema/subject-v1.schema.json`](../schema/subject-v1.schema.json), and `--rig-info-file` one with its
displays and graphics cards, as `npm.cmd run rig:info -- --out FILE` writes it, both for the session's record.

Without `--start` the session starts when the scene has reported its stimulus ready (the `ready`
report, link protocol sections 7 and 11) and, 5 s later, that its frame clock has passed its
self-test: so no sample flows in front of a black screen, or with frames that come at wrong times. If
the self-test has failed, for example because the display sleeps, or refreshes at another rate than the primary one, the
session is aborted before its first sample, and `abort_reason` in `session.json` says what was
measured. The same happens if no result has come 15 s after `ready`, as from a window that draws no
frames. With `--allow-failed-clock` it starts all the same, and an alarm in `session.json` says so. With
`--rehearsal` it is a [rehearsal](running-v1-experiments.md#rehearsing), which opens none of the devices of the
rig file, has no `--subject-file`, and lies in the folder `rehearsals` of the data root. A
scene that never becomes ready leaves the session armed until the runtime is shut down. For tests,
`--start client` starts the session when the motion worker connects, and `--start now`, as here,
right after arming.

To see such a session, open the scene in a browser. No menu leads there yet, so all of it stands in the
address. In one terminal `npm run dev`, in another the runtime, which now waits for the scene:

```sh
.venv/Scripts/python -m threemaze.runtime.process --rig rigs/sim.json --experiment endless-corridor --world corridor --session-id ses-try-1 --allow-failed-clock
```

and then, with the port that the runtime has printed:

```text
http://localhost:5173/#/v1/experiment?link=ws://127.0.0.1:8765&session=ses-try-1&experiment=experiments/endless-corridor/endless-corridor.experiment.json&displayMode=smooth
```

After 5 s the simulated ball runs down the corridor, 27 s for a lap. An experiment of your own needs a
folder in `public/experiments/`, and `--world` is its `initialWorld`. A browser does not say how fast its
display is, hence `--allow-failed-clock`. The session ends when its task does, or as aborted when you close
the page; the runtime goes on until Ctrl+C. `session.json` in `data/ses-try-1/` says how it ended
([data format](data-format-v1.md#10-sessionjson)). The next session needs another name.

Started as Electron starts it, with a pipe as stdin and `THREEMAZE_PARENT_PIPE=1`, the
runtime ends the session when the word `shutdown` arrives on that pipe (a running session
completes) or `abort`, each with the reason for the record behind a colon if the launcher has one
(`shutdown: the control window was closed`), and aborts it when the pipe breaks (the launcher exited
or crashed); without them it reads nothing from stdin. Ctrl+C aborts the session. When the animal has no picture any more, the
runtime aborts the session by itself: the window of the scene was closed or has crashed, the graphics
card has stopped drawing for it, or the picture stands still. Once a shutdown is requested the process
exits within 10 s however the cleanup goes.
`threemaze/runtime/process.py` lists the options, the exit codes and the lifecycle, and
`electron/runtime.cjs` is Electron's end of it.

## Later in phase 1

Plan items that extend this format: a way to start the runtime as `backend` says (DPR-15b). The data
root and which subject fields every session has to have are open (D16).
