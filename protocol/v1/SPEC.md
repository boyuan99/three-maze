# Link protocol v1 (three-maze/link)

- Status: **core subset frozen on 2026-10-22**, when the project owner accepted it by pushing it to `main` (phase-1 plan item DPR-05a; planned freeze: 2026-10-23). Later changes only add to it ([section 14](#14-versioning)): the events of the experiment's task and several worlds in one session on 2026-12-24 ([section 10](#10-events); plan items TS-14, TS-09); on 2026-12-25 what an operator caused (V5), and that the task is told which zones they take the agent out of (V3), where the task is, who holds the agent or keeps the screen black, and how often the animal has licked, in the telemetry ([section 7](#7-session-state-and-telemetry)), the last frames of a session, the end of one whose picture is lost, what a transition between two worlds hid and the hash of the experiment file ([section 11](#11-render-reports), R4, R5, the flags of `frames` and the asset `experiment`), that a motion client leaves a session of another experiment (C4) and bears a longer silence until the session runs (B2), what a monitor is told of a session besides its numbers (T2, T3) and of what the valve may still give (`water_limits`), and the commands of an operator ([section 13](#13-an-operators-commands); plan item DPR-05b), with who may send them, whose pages may connect and what a client can take of the runtime ([section 5](#5-connection-and-handshake), C6 to C8), what the motion client says of the code that moves the agent, of the compiled experiment and of the settings chosen for it (C5); and what became of the water that the task or an operator asked for ([section 13](#water), O8; plan item DPR-09); and what comes of a motion client or a ball that falls silent: the valve is closed, the trial does not count, and the session ends if that lasts ([section 6](#6-heartbeat), B2, [section 8](#8-samples), S4, and the event `trial_void`; plan item DPR-11); and a switch of worlds that keeps the agent's place, whose `world_switch` names no `spawn` ([section 10](#10-events)); on 2026-12-30 the rehearsal, in which somebody rolls the ball in the place of an animal: the actions `drive` and `walker` and how the motion client drives ([section 13](#rehearsal), O9), `rehearsal` and `driver` of `session.state`, and the event `walker`, and what a person's mouse turns there (`look`, and bit 7 of the flags of `frames`).
- Applies to: the WebSocket connection between the three-maze rig runtime (Python) and its clients: the motion worker of the scene window and monitors such as the control window.
- Related: [device protocol v1](../../docs/protocol/device-v1.md) is the other side of the rig runtime, between the runtime and the devices on its serial ports; this protocol carries what the runtime derives from it and never the device lines themselves. [ADR-0001](../../docs/adr/0001-player-mover.md) (per-sample motion), [ADR-0002](../../docs/adr/0002-task-engine-location.md) (motion worker, rig runtime, stamps, epochs, watchdog), [ADR-0003](../../docs/adr/0003-render-worker-priority.md) (the motion worker owns the sample socket; frame log).
- Normative files: the JSON Schemas (draft 2020-12) in this folder fix the shape of every message; this document gives their meaning and the rules a schema cannot express. The examples, the validators and the generated TypeScript types follow the schemas ([section 15](#15-files-validators-and-tests)).

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119 and RFC 8174 when they appear in capitals. Every MUST has a rule id and a reason; [section 16](#16-rules-reasons-and-tests) lists them with the check that covers each.

## Contents

1. [Terms](#1-terms)
2. [Overview](#2-overview)
3. [Message types and the budget](#3-message-types-and-the-budget)
4. [Envelope and conventions](#4-envelope-and-conventions)
5. [Connection and handshake](#5-connection-and-handshake)
6. [Heartbeat](#6-heartbeat)
7. [Session state and telemetry](#7-session-state-and-telemetry)
8. [Samples](#8-samples)
9. [Poses](#9-poses)
10. [Events](#10-events)
11. [Render reports](#11-render-reports)
12. [Replies and errors](#12-replies-and-errors)
13. [An operator's commands](#13-an-operators-commands)
14. [Versioning](#14-versioning)
15. [Files, validators and tests](#15-files-validators-and-tests)
16. [Rules, reasons and tests](#16-rules-reasons-and-tests)
17. [Sources](#17-sources)

## 1. Terms

- **Rig runtime** (runtime): the Python process that reads the devices, records the session and supervises it (ADR-0002, Rig runtime; package `threemaze/`, plan item DPR-06a). It is the WebSocket server of this protocol.
- **Client**: a program connected to the runtime, with one of two roles.
- **Motion client**: the motion worker, a dedicated Web Worker in the scene window that runs the motion core (ADR-0002, Motion worker) and owns the sample socket (ADR-0003 1a). Role `motion`; at most one per session. The same module runs headless in Node for simulation and tests (ADR-0001 R7).
- **Monitor**: a client that observes, such as the control window. Role `monitor`.
- **Render host**: the code that draws the stimulus (ADR-0003 1c). It never connects to the runtime; its reports reach the runtime through the motion worker ([section 11](#11-render-reports)).
- **Device sample**: what the runtime derives from one device sample line: sequence number seq, device time t_dev, body-frame displacement and more ([device protocol v1, section 7.2](../../docs/protocol/device-v1.md#72-the-device-sample-the-host-derives)).
- **World**: one of the scenes of an experiment, with its own coordinates, zones and spawns (ADR-0005, Amendment 2026-12-24). The agent is in one at a time.
- **Task**: the experiment's state machine, which the motion worker runs on the device samples (ADR-0002, Motion worker). It may put the agent into another world.
- **Operator**: somebody who watches the session and steps in while it runs, at a monitor that has the operator's token ([section 5](#5-connection-and-handshake), C6).
- **Epoch**: the teleport and reset counter (ADR-0001, Terms; ADR-0002, Motion worker): 0 at session start, +1 whenever the motion worker applies a teleport or reset, or puts the agent into another world.
- **Stamp**: the (seq, epoch, t_dev) of the sample an event belongs to (ADR-0002, Stamps).
- **Request**: a message with an `id`; its **reply** carries the same value in `re`.

## 2. Overview

```text
 device ──serial lines (device protocol v1)──▶ rig runtime ◀──WebSocket (this protocol)──▶ motion worker ◀──MessagePort──▶ render host
                                                  ▲
                                                  └──────WebSocket (this protocol)──────▶ monitors (control window)
```

| From → to | Messages |
|---|---|
| runtime → motion client | `welcome`, `heartbeat`, `session.state`, `sample.batch`, `command`, `error` |
| motion client → runtime | `hello`, `heartbeat`, `pose.batch`, `event`, `render.report`, `ack`, `error` |
| runtime → monitor | `welcome`, `heartbeat`, `session.state`, `ack`, `error` |
| monitor → runtime | `hello`, `heartbeat` (optional), `command` (an operator's), `error` |

A session, as phase 1 runs it:

1. The control window connects as a monitor (`hello`, `welcome`) and receives `session.state` (`idle`).
2. The runtime configures and arms a session. The experiment and the rig file come from whoever starts the runtime, the control window (`electron/v1Session.cjs`) or a person on the command line, not through this protocol.
3. The scene window starts the motion worker, which connects with `hello` (role `motion`, its session, its versions). The `welcome` names the epoch to start with (0), the world, and the motion device's guarantee level.
4. The render host warms up and reports `render.report` `ready`, then the result of its frame-clock self-test (`render.report` `clock`).
5. The runtime runs the session: it streams `sample.batch`; the motion worker answers with `pose.batch` and `event`; both send `heartbeat` every 20 ms; monitors get `session.state` about every 100 ms, with telemetry and what has happened since the last one (T2). An operator may act meanwhile ([section 13](#13-an-operators-commands)).
6. The runtime ends the session, when its launcher or an operator says so, the task has ended ([section 10](#10-events), V4) or the picture is lost ([section 11](#11-render-reports), R5), reports `complete` or `aborted`, and closes the motion client's connection.

## 3. Message types and the budget

The three-maze design caps this protocol at 12 core message types for v1.0, so that someone porting a runtime or a renderer to another language learns a small protocol (plan reconciliation R16). The 2026-10 protocol design sketch had 42. The core subset defined 10, `command` is the eleventh, and the last place is for `time.sync` ([section 13](#what-is-still-to-come)). A test keeps to the budget.

| Type | Direction | Request or reply | When | Section |
|---|---|---|---|---|
| `hello` | client → runtime | request | first message of every connection | [5](#5-connection-and-handshake) |
| `welcome` | runtime → client | reply to `hello` | once | [5](#5-connection-and-handshake) |
| `heartbeat` | both | | every 20 ms | [6](#6-heartbeat) |
| `command` | monitor → runtime, runtime → motion | request | as an operator acts | [13](#13-an-operators-commands) |
| `ack` | both | reply | to a request that was carried out | [12](#12-replies-and-errors) |
| `error` | both | reply, or report | to a refused request, or about a faulty message | [12](#12-replies-and-errors) |
| `session.state` | runtime → client | | after `welcome`, on every change, about every 100 ms with telemetry | [7](#7-session-state-and-telemetry) |
| `sample.batch` | runtime → motion | | as samples arrive | [8](#8-samples) |
| `pose.batch` | motion → runtime | | about every 20 ms, and before every event | [9](#9-poses) |
| `event` | motion → runtime | | as events happen | [10](#10-events) |
| `render.report` | motion → runtime | | as the render host reports | [11](#11-render-reports) |

To stay in the budget, related payloads share one type and are told apart by a `kind` field: the events of the motion core and of the task share `event`, and the render host's warm-up report, frame log, long-task entries and frame-clock results share `render.report`. An operator's actions share `command`, where each is told by its name, as in an experiment file. Telemetry rides on `session.state`.

## 4. Envelope and conventions

### 4.1 Envelope

Every message is one JSON object:

```json
{"type": "event", "t": 9310415, "data": {"kind": "zone", "seq": 2028, "epoch": 3, "t_dev_us": 9112000, "world": "hallway", "zone": "reward", "edge": "enter", "cause": "move"}}
```

| Field | Present | Meaning |
|---|---|---|
| `type` | always | the message type ([section 3](#3-message-types-and-the-budget)) |
| `t` | always | when the sender sent the message: integer µs on the sender's monotonic clock ([4.2](#42-numbers-time-and-units)) |
| `id` | requests only (`hello`, `command`) | chosen by the requester; 1 to 64 characters `A-Z a-z 0-9 _ . : -` |
| `re` | replies only (`welcome`, `ack`; `error` when it answers a request) | the `id` of the request answered |
| `data` | always | the payload; its schema depends on `type` |

Each type's schema fixes which of `id` and `re` it has; any other envelope field is an error.

### 4.2 Numbers, time and units

**E1. Times are integer microseconds on monotonic clocks.** Every time field (`t`, every `*_us` field) MUST be a whole number of microseconds on a monotonic clock: `time.perf_counter_ns() // 1000` in the rig runtime, `Math.round(performance.now() * 1000)` in JavaScript, and, for `t_dev_us`, the unwrapped device clock (device protocol v1, H6). No field carries `Date.now()`, `time.time()` or another wall-clock time. *Reason:* wall clocks jump (time synchronisation, daylight saving); integers compare and subtract exactly in every language. Durations end in `_us` too.

There are four clock domains, and a time is only compared with times of its own domain:

| Domain | Fields |
|---|---|
| the runtime's session clock | `t` of messages the runtime sends |
| the motion worker's `performance.now()` | `t` of messages the motion worker sends |
| the render host's `performance.now()` | the `*_us` times inside `render.report` (named by `time_origin_us`, [section 11](#11-render-reports)) |
| the device clock | `t_dev_us` |

Mapping one domain onto another is plan item DPR-14 (with `time.sync`, DPR-05b); the device clock is mapped offline from the runtime's receive times.

**E2. Finite numbers within 2^53 − 1.** Every number MUST be finite; every integer MUST lie between 0 (or its schema's minimum) and 2^53 − 1 = 9007199254740991. A Python sender MUST serialise with `json.dumps(..., allow_nan=False)`. *Reason:* JSON has no NaN or Infinity, but Python's `json.dumps` writes them unless told not to and `json.loads` reads them, while JavaScript's `JSON.parse` rejects them (the protocol design sketch verified both, design sketch section 2); integers above 2^53 − 1 lose precision in JavaScript. 2^53 − 1 µs is about 285 years, so no time needs more.

Lengths are in scene units (1 unit = 1 cm, ADR-0001, Decision), angles in radians. +Y is up; yaw 0 looks down −Z and is positive counter-clockwise seen from above; a body-frame displacement is `d = [forward, left, dyaw]` with left positive (ADR-0001 R1; device protocol v1, section 7.2).

### 4.3 Strings: ids, text, and no file paths

Every string a message may hold is an enumerated value, a constant, or one of these patterned types (common.schema.json):

| Type | Pattern, in short | Used for |
|---|---|---|
| `Id` | a letter, then up to 63 of `A-Z a-z 0-9 _ . : -` (the scene-file id grammar) | worlds, zones, spawns, assets, experiments, device profiles, component and program names, the names in an action, the label of a mark |
| `RequestId` | as `Id`, may start with a digit | `id`, `re` |
| `SessionId` | up to 128 of `A-Z a-z 0-9 _ . : -` | sessions |
| `Text` | one line of up to 500 characters: no control character (U+0000 to U+001F, U+007F to U+009F) and no line or paragraph separator (U+2028, U+2029), which JavaScript and Python's `str.splitlines` treat as line ends; no `/` and no `\` | error messages, reasons, notes, the texts among a task's values |
| `Pointer` | a JSON Pointer whose segments are `A-Z a-z 0-9 _ -` | the place of a problem in a message |
| `TaskEventName` | `enter:`, `exit:` or `timer:` and an `Id`, `world:switched` or `always` | what a task reacts to ([section 10](#10-events)) |
| others | version numbers, a 32-digit hex token, a 64-digit hex SHA-256, an `#rrggbb` colour | |

None of them admits a `.py`, `.pyc`, `.pyd`, `.pyo` or `.pyw` name, in any letter case.

**E3. No file paths and no .py names on the wire.** No message carries a file path, a URL to a file or the name of a Python file. Experiments are named by registry id, sessions by an opaque session id, assets by id and SHA-256. The runtime alone turns a session id into files under the data root of its rig file. *Reason:* v0.3 let a client name the files the backend wrote and read (the 2026-10 design sketch, section 11, rule 5); paths in messages also tie a protocol log to one computer. The schemas enforce the rule: no string type admits `/` or `\` except the protocol name, an operator's note ([section 13](#13-an-operators-commands)) and a JSON Pointer, whose segments cannot hold a dot or a colon (so neither `C:/...` nor a file name fits; a dotless directory path such as `/home/data` would, which is why `path` is only ever filled from a validator's report), and none admits a `.py` name. A test checks that every string the schemas allow is constrained this way ([section 15](#15-files-validators-and-tests)).

### 4.4 Strict senders, tolerant receivers

**E4. Strict senders.** A sender MUST send only messages that validate against the schemas of the version agreed in `welcome`. three-maze's own senders are checked by their tests, and every message the runtime and the motion worker send in the end-to-end runs is validated by plan item DPR-18a. *Reason:* a receiver can then trust what it reads, and a fault shows up at its source.

**E5. Tolerant receivers.** A receiver MUST ignore properties it does not know, at any depth, because a later minor version may add optional ones ([section 14](#14-versioning)). A receiver that meets a message type, an event kind or a render-report kind it does not know MUST log it and otherwise ignore it; if the message carried an `id`, it answers with `error` `unknown_type`. *Reason:* a 1.1 runtime can then talk to a 1.0 worker and the reverse. The validators' `tolerant` option ignores unknown properties ([section 15](#15-files-validators-and-tests)). A `command` is the one exception (O1).

## 5. Connection and handshake

The runtime is a WebSocket (RFC 6455) server on the loopback interface; Electron gives it the port and gives the clients the URL (plan item DPR-15b). Every WebSocket message is a text frame holding exactly one message of this protocol, in UTF-8. Who may connect is plan item DPR-16a (a token, and a list of origins from the launcher); the `hello` field `token` is reserved for it. Until then every program on the computer may, and the pages that C7 names.

**C1. Hello first.** A client MUST send `hello` as its first message and nothing else before it receives `welcome`. The runtime MUST close a connection that has sent no `hello` within 2 s of opening (close code 4000), and MUST answer anything before `hello` with `error` `bad_message` and close (4000). *Reason:* the runtime learns the role, version and session before it sends any data; a stray connection cannot linger.

**C2. Versions.** `hello.version` is the highest version the client speaks. If its major version is not 1, the runtime MUST answer `error` `version_mismatch` with `re` and close (4002). Otherwise it answers `welcome` with `version` = 1 and the lower of the two minor versions, and both sides use that version from then on. *Reason:* both sides know which fields to expect; optional additions within a major version never break the other side (E5).

**C3. One motion client per session.** A `hello` with role `motion` MUST name the session the worker was started for. The runtime MUST refuse it with `error` `session_mismatch` and close (4005) if no session is configured or the session differs, and with `error` `role_conflict` and close (4003) if the session already has a motion client. If the session has ended before the client came, as one that could not be armed has, `message` says so and why: it is what the scene can show to whoever waits in front of it. *Reason:* a worker left over from an earlier session, or a second scene window, must never feed poses and events into the running session (ADR-0002: one epoch writer per session).

**C4. Welcome.** The `welcome` to a motion client MUST carry the session, the epoch to start with (0 for a new session), the world it starts in, and the motion device's profile and guarantee level (device protocol v1, sections 8.2 and 8.3). Right after `welcome`, the runtime MUST send `session.state`, and both sides start their heartbeats. A motion client that has loaded another world than this one, or another experiment than `session.state` names, MUST close the connection (4000) before it reports `ready`. The id of an experiment is the name of its file without `.experiment.json`. A name that is not a letter and then up to 63 letters, digits, `_`, `:` or `-`, such as `3-rooms`, is made one by both sides in the same way: `x_` before it, a `_` for every other character, and cut after 64. Nothing is compared if the scene is not from an experiment file. *Reason:* the motion worker needs the starting epoch and world; the device's guarantee level tells it, and every record it shapes, what a sequence gap means ([section 8](#8-samples)); and a session whose scene shows another experiment would be recorded under the name of one that never ran.

**C5. Versions for the session record.** A `hello` with role `motion` MUST give `versions`: the renderer, physics and browser-engine versions the motion client runs, for example `electron`, `three` and `rapier3d-compat`. The runtime records them with the `client` in the session record (plan item DPR-08a). Which render host draws, and why it fell back if it did, follows in `render.report` `ready` ([section 11](#11-render-reports)), because the host is certain only after warm-up. The `hello` SHOULD also give `motion`, the code and the settings that make poses and events of samples, with a hash of the colliders that were built, `compiled`, what the scene compiler made of the experiment file: its hashes, and the seed of what was drawn by chance; and `settings`, the values that the operator chose for settings of the experiment before the session. three-maze's motion worker does, and the runtime records them. *Reason:* every session record names its renderer and physics versions (ADR-0004, Decision 1; ADR-0003, Decision 3), and a hello without them would leave a session without its provenance; and only the motion worker knows what it was given and what it runs ([data format v1, section 10](../../docs/data-format-v1.md#10-sessionjson)).

**C6. Who may operate.** Only a monitor whose `hello` brings the operator's token, in `operator_token`, may send `command`; `welcome` tells every monitor whether it may (`operator`). One without the token, or with a wrong one, MUST be welcomed all the same, as long as there is room (C8), and see what any other monitor sees; its commands are refused (O3). The runtime gets the token from whoever starts it, in the environment variable `THREEMAZE_OPERATOR_TOKEN`, and MUST take it out of its environment before it starts another program. Without one nobody may operate, and with one that is not a token it does not start. It MUST compare the two in constant time, and MUST NOT let a token of a `hello` get into a log, a file, an error text or another message. *Reason:* every program on the computer, and every page that C7 lets in, can connect, and these commands end a session and open the water valve; whoever finds the token in a file, a log or the environment of another program could do the same. It is not the field `token`, because that one is to say who may connect, every client will have it, and a wrong one closes the connection, while this one says who may act, only the control window has it, and a wrong one changes nothing that a monitor sees.

**C7. No page from elsewhere.** The runtime MUST answer the opening handshake of a web page with HTTP 403 unless its `Origin` is `file://` or an `http` or `https` address of this computer (`localhost`, `127.0.0.1` or `[::1]`, with any port). Programs that are no browser name no origin and are let in. *Reason:* any web page that is open on the computer can connect to a port of the loopback interface, and could end a session without a token: some thousand tiny messages on every connection that a browser opens hold up the event loop, which also carries the samples, before the runtime has read the first of them. What the browser says of the page is the only thing that tells it from the windows of three-maze.

**C8. What a client can take.** The runtime MUST keep to these limits, so that nobody who is connected holds up a session that runs:

| Limit | Beyond it |
|---|---|
| 32 connections at a time | the new one is dropped at once |
| 8 monitors at a time that may not operate (C6) | the `hello` of the next gets `error` `refused`, and the connection is closed (1013); a monitor with the operator's token is let in |
| 8192 bytes in a message, but for those of the motion client after its `welcome` (1 MiB) | the connection is closed (1009) |
| 50 messages a second, all together, of those that anybody may send: every `hello`, and what monitors that may not operate say, heartbeats aside | the next one waits for its turn |

It MUST look at a message no further than to the first problem in it, and not at all at one of a type that its sender may not send, and MUST take no more than 256 bytes from a connection before the others and the samples have their turn: 64 KiB of empty pings, which need no `hello`, stop the event loop for 90 ms. *Reason:* the samples and the heartbeats go over one event loop. While it stands still, the picture does too, and after 2 s the motion client takes the runtime for dead (B2), and the session is over. One message with some thousand wrong poses, from a monitor that may send none, held it up for seconds, and 250 connections at once for a quarter of one; and what the logs keep of a monitor that never stops talking would fill the disk.

Close codes (RFC 6455, of its own and of its private range):

| Code | Meaning |
|---|---|
| 1000 | normal close |
| 1001 | the other side goes away: the runtime closes, or the page or the worker of the motion client has ended without a word, as when its window crashes |
| 1006 | no code at all: the connection broke, as when a process was killed |
| 1009 | a message was too long (C8) |
| 1013 | enough monitors look on; one may try again later (C8) |
| 4000 | protocol error: no `hello` within 2 s, or a message before `welcome`; from the motion client: what the runtime sent is not for it (C4), or cannot be used |
| 4001 | unauthorized (plan item DPR-16a) |
| 4002 | version mismatch |
| 4003 | role conflict: the session already has a motion client |
| 4004 | session ended: sent to the motion client after `complete` or `aborted` |
| 4005 | session mismatch: no session, or another session |
| 4008 | heartbeat timeout: the motion client has heard nothing of the runtime for too long (B2). The runtime never sends it: a motion client that was silent may come back |

Example handshakes, of the motion worker and of a monitor that may operate (from `examples/`):

```json
{"type": "hello", "t": 1203411, "id": "h1", "data": {"protocol": "three-maze/link", "version": "1.0", "role": "motion", "client": {"impl": "three-maze-motion-worker", "version": "0.3.0"}, "session": "2026-10-23T14-03-11Z_m12", "versions": {"electron": "44.7.0", "three": "0.169.0", "rapier3d-compat": "0.14.0"}}}
{"type": "welcome", "t": 512334012, "re": "h1", "data": {"protocol": "three-maze/link", "version": "1.0", "role": "motion", "client_id": "motion-1", "runtime": {"impl": "threemaze", "version": "0.3.0"}, "heartbeat_ms": 20, "watchdog_ms": 100, "epoch": 0, "session": "2026-10-23T14-03-11Z_m12", "world": "hallway", "device": {"profile": "v1", "completeness": "counted", "integrity": "crc8", "seq_source": "device", "time_source": "device", "period_us": 4000, "n_axes": 4, "device_id": "ball-01"}}}
{"type": "hello", "t": 88120, "id": "1", "data": {"protocol": "three-maze/link", "version": "1.0", "role": "monitor", "client": {"impl": "three-maze-control-window", "version": "0.3.0"}, "operator_token": "0123456789abcdef0123456789abcdef"}}
{"type": "welcome", "t": 510002230, "re": "1", "data": {"protocol": "three-maze/link", "version": "1.0", "role": "monitor", "client_id": "monitor-1", "runtime": {"impl": "threemaze", "version": "0.3.0"}, "heartbeat_ms": 20, "watchdog_ms": 100, "epoch": 0, "session": "2026-10-23T14-03-11Z_m12", "operator": true}}
```

## 6. Heartbeat

**B1. Heartbeat interval: 20 ms.** From `welcome` until the connection closes, the runtime and every motion client MUST send `heartbeat` from a timer with a period of `heartbeat_ms` = 20 ms, whether or not other messages flow. A coarse system timer may stretch single intervals (reason 3 below); the property that counts, and that the tests measure, is that the gap between two heartbeats stays well under `watchdog_ms`. Monitors MAY send heartbeats; the runtime ignores their absence. `data.n` counts a connection's heartbeats in one direction from 0, so a receiver can count missing ones; a motion client adds the last sample it processed (`last_seq`) and its epoch, in a rehearsal also how the ball is to roll (`drive`, [section 13](#rehearsal)), the runtime the last sample it sent.

**B2. Watchdog: 100 ms.** When the runtime has heard nothing of the motion client for longer than `watchdog_ms` = 100 ms while the session runs, measured on its own clock at receipt, it MUST at once close the valve and set every output to its safe state, in the middle of a pulse too, and MUST NOT open it before it hears of the motion client again (ADR-0002, Rig runtime; plan item DPR-11). This MUST NOT wait for the runtime's event loop, which may be what is held up. The trial that is open then does not count, however it ends, nor does one that began in the silence, by a sample that was taken more than 100 ms before its end: the runtime MUST say so in the record and to monitors (`trial_void`, [section 10](#10-events)), and give no more water for it (O8). It MUST NOT tell the motion client anything of this. *Reason:* the picture stands still while the motion worker does, and then jumps to where the animal has run meanwhile; whoever counts trials must not count one like that. And a task that knew of it would not come to the same session again from the same samples.

- **What counts as a sign of life** is anything that the motion client says, not a heartbeat alone. All of it comes in one queue, in which a heartbeat can stand behind thousands of events of one sample, as when a task passes over the rest of its trials: the runtime is behind then, and not the motion client silent.
- **A session goes on** when the motion client is heard again. That it has gone, or that the picture stood still for too long, ends it (R5). `events.jsonl` has every silence with its length, and an alarm tells of the first one.
- **The other way round** a motion client that receives no runtime heartbeat for longer than 2 s MUST treat the runtime as unresponsive: three-maze's freezes the stimulus and leaves (4008). That is no safety limit: the outputs are the runtime's. Until then the picture stands still, as long as it may for another reason (R5), and the samples come afterwards, those that the port could not hold as a counted gap; so a runtime that got no processor for a moment, on a computer that others keep busy, ends no session. three-maze's motion worker counts towards these limits only the time in which it could have taken a heartbeat, because heartbeats that arrive while it handles another message, or while its thread stands still, wait in its socket's queue (`src/motion/link.ts`).
- **Before and after.** None of this holds before the session runs. Until the first samples or the state `running`, whichever comes first, a motion client MUST bear 5 s of silence: arming the session is the runtime's heaviest work, and the computer loads the scene at the same time; with few cores free that has held up the heartbeats for 312 ms (2026-12-25). Nothing is lost by waiting then, but a motion client that has left cannot come back (C3). Nor does it hold after the session's final state, when the runtime only reads what is still on the way and then closes the connection.

Heartbeats are separate from samples and poses, so that the runtime can tell a dead worker (nothing heard for 100 ms) from a silent device (no sample, S4).

Why 20 ms (plan reconciliation R15: the 2026-10 design sketch's 1 s heartbeat with three misses cannot serve ADR-0002's 100 ms watchdog):

1. **The interval adds to the worst case.** ADR-0002's Validation 5 requires the outputs at zero within 100 ms plus one heartbeat interval of the last heartbeat. At 20 ms that bound is 120 ms. three-maze's runtime keeps it, also while a handler holds up its event loop (`threemaze/runtime/guard.py`): the valve was closed 101 ms after the last word of the worker, and 112 ms at the latest after it while the handler computed (2026-12-25; 240 silences, with a valve on a simulated serial port and with a stand-in for an NI-DAQ card without a clock, on a computer that other programs kept busy).
2. **Five heartbeats per watchdog window.** After a heartbeat, the next four are due within 80 ms and a fifth at 100 ms. The watchdog trips only when all five fail to arrive in time (four missing in a row and the fifth late), that is when the worker, the socket or the runtime's receiving loop stalls for about 80 ms beyond normal. A single late heartbeat (a garbage collection, a busy moment of the operating system) does not stop a session.
3. **Coarse timers still leave margin.** On Windows the default timer resolution is 15.6 ms: `asyncio.sleep(0.001)` took 15.3-15.4 ms on the development PC (measured in the 2026-10 design review). A 20 ms timer rounded up to the next tick fires every 31.25 ms, which still gives three heartbeats per 100 ms window. The actual gaps are measured in the end-to-end runs (plan items MOT-12 and DPR-18a: heartbeat gaps under 100 ms).
4. **One timer in the worker.** The motion worker sends its poses about every 20 ms (plan item MOT-12), so one timer can drive both.
5. **Negligible cost.** The motion client's heartbeat example is 75 bytes as compact JSON and the runtime's 49 bytes, so 50 heartbeats a second are under 4 kB/s in each direction; V8 parsed a 123-byte JSON message in 0.27 µs (design sketch section 0).

A 10 ms interval would tighten the bound by only 10 ms for twice the messages; a 50 ms interval would leave room for a single late heartbeat before the watchdog trips.

## 7. Session state and telemetry

**T1.** The runtime MUST send `session.state` to every client right after `welcome` and on every change of state, and, while a session is configured, at least every 100 ms with `telemetry`; from `armed` on, every `session.state` MUST also carry `device`, the motion device's profile and guarantee level as `welcome` gives them to the motion client (the runtime knows them once it has armed the device, device protocol v1, H9). *Reason:* the control window shows the session from these numbers at about 10 Hz (ADR-0003 1b), so the stimulus window does no extra work for them (plan items DPR-20, REN-6); a monitor connected before the session started learns the guarantee level only this way.

| State | Meaning (plan item DPR-06a) |
|---|---|
| `idle` | no session |
| `configured` | a session is set up: experiment, rig file and subject |
| `armed` | devices open and checked; waiting for the motion client's `ready` and frame-clock self-test |
| `running` | samples flow and trials run |
| `stopping` | ending: outputs safe, files closing; `reason` says who or what has ended it or, if it was lost, what the runtime had seen of that by then |
| `complete` | ended normally: by its task, an operator or the launcher |
| `aborted` | ended by a fault, before it ran, or because its picture or its ball was lost (R5, S4); `reason` says why |

Every state but `idle` names its `session`, and its `experiment` if the runtime was given the id of one (C4). That of a rehearsal has `rehearsal`, true, and as long as somebody rolls the ball `driver`, who it is ([section 13](#rehearsal)). The runtime owns every transition. A client can ask for one of them only, the end, and only an operator ([section 13](#13-an-operators-commands)); the runtime also ends the session when the motion client reports the end of the task (V4) and when the picture or the ball is lost (R5, S4). Every session that has run ends by way of `stopping`. After `complete` or `aborted` the runtime closes the motion client's connection with 4004; monitors stay connected.

When the motion client goes before anything has asked for the end of the session, the picture and the experiment's task go with it, and no other client may take its place (C3; going on with a new one is plan item DPR-13, phase 2): the session ends (R5). One that goes once the end was asked for changes nothing.

`telemetry` fields are all optional, so a runtime sends what it has: samples received, measured sample rate, sequence gaps and lost samples, CRC and parse errors (device protocol v1, section 8.3), licks, device state, how much of the session is on the disk, trials ended, rewards asked for and rewards given, falls, the way of the agent, frames, late frames, the frame-clock check with the rate it has measured last, the latest pose with its world, how long ago the last sample and the last pose came, where the task is, and the valve with the water it has given. What is absent the runtime does not know, and a monitor shows no number for it. `rewards_commanded` counts every reward that the task or an operator asked for, whatever became of it; `rewards_acknowledged` counts those of them whose outcome is `done` ([section 13](#water)). There is no gain field: the v1 path moves the avatar by device displacement, so gain is 1 by construction (ADR-0001, Consequences; ADR-0003 1d drops the step-0 gain report).

`licks` says how many contacts with the spout have begun since the start of the session, on all lick channels together (`count`), and whether there is one now (`level`, 1 or 0). It is absent if the rig records no licks, so that nobody reads a 0 as "the animal does not lick". In the same way `seq_gaps` and `samples_lost` are absent for a device whose losses nobody can see (`completeness` `received`), and `crc_errors` for one whose lines have no checksum.

`task` says where the experiment's task is, as far as its events have told ([section 10](#10-events)). It is there from the first of them on, and never in a session without a task:

| Field | Meaning |
|---|---|
| `world` | the world the agent is in: after a switch the new one at once, although the latest pose is still of the old one until the next sample |
| `state` | the state the task is in; absent until it has told one |
| `trial` | the trial that is open or, between two trials, the one that ended last; absent before the first. It is open as long as `trials`, the number of those that have ended, is below it |
| `block` | the block of that trial; absent for a trial that is not planned |
| `trial_since_us` | when the open trial started, on the runtime's clock; absent while none is open |
| `spawn` | the spawn on which the task or a switch between worlds has put the agent last in this world; absent if none has: the agent then began on the spawn `start`, or the world has changed around it. It is where an operator's teleport leads who wants the agent back at the start of its way |
| `variables` | the task's variables as they are now: all of them from the first trial on, before that those that it has set. A count over the last trials changes with the end of one, and is told then if the experiment records it, otherwise when the next one starts |
| `waits` | what an operator has set settings to that count from the next trial on, until that starts; absent if nothing waits |
| `reward` | how much the task has asked for as its last reward, `duration_ms` or `volume_ul`; absent before the first |
| `held_by` | who holds the agent, so that the animal's running does not move it: `operator`, `task` and, during a switch between two worlds that holds it, `transition`; absent if nobody does |
| `black_by` | who keeps the screen black: `operator`, `task`; absent if nobody does. What an operator holds lasts until one of them ends it, also after their monitor has gone |

`valve` says whether the rig has one (`available`, with the `reason` if not), whether it is `open`, and `may_be_open`: true as long as nobody knows that it has closed, also after the end of the session. `water` has the sums of the session: how long the valve was open for rewards, how much that was if the rig file has a calibration, and how many rewards of the task (`rewards`) and of operators (`manual`) were given; if nobody has measured how long the valve was open for some of them, how many those are (`unmeasured`). The motion client gets neither of the two, nor `rewards_acknowledged` (O8).

If the valve has not opened for rewards of the task, `water` says for how many (`refused`). `water_limits` says what may still be asked for ([section 13](#water)): the longest reward (`longest_us`), how long the valve stays closed between two (`gap_us`), how long it may be open in the whole session (`most_us`) and how much of that is left (`left_us`); and with a calibration that reaches into this, the least and the most that a reward in microlitres may be (`volumes_ul`). *Reason:* somebody who gives water by hand is offered only what will not be refused, and sees the end of a session's water before the animal runs for nothing. The motion client does not get this either.

### What a monitor is told

A monitor is for somebody who looks on, and who may open their window in the middle of a session, lose the connection, or have a window that does not get to reading for a while. So every `session.state` to a monitor says by itself how the session stands. It has the telemetry, from `armed` on and in the final state too, and besides these fields, which the motion client does not get:

| Field | Meaning |
|---|---|
| `states` | every state that the session has entered up to this one, with the runtime's clock at that moment and the `reason` of `stopping` and `aborted`: how long it has been running, and who ended it, also for a monitor that comes later |
| `ended_by` | who has ended it, for a program: `task`, `operator`, `launcher` or `scene` (R5). Absent if nobody did, as when the session could not be armed or its frame clock has failed |
| `scene` | the window that shows the stimulus: `absent`, `loading`, `ready` or `gone` |
| `port` | the serial port of the motion device, if it has one |
| `simulated` | the roles of the rig file, such as `reward`, whose device is only simulated: its pulses are recorded as those of a valve are, and no water comes |
| `events` | what has happened (T2) |
| `positions` | where the agent has been (T3) |

The final state is told when the end is through: the last samples have gone out, and what the motion client had to say to them is in. With one that hangs that takes seconds: until then a session that ran is `stopping`, any other keeps the state that it had, and the messages go on. After the final state, monitors get them once a second as long as they stay: what is known of the valve can still change.

**T2. Every event once, in order.** The runtime MUST tell every monitor the events of the session in `events`, numbered from 1 (`n`) in the order in which it recorded them, each once on a connection: in the first `session.state` after `welcome` all that it still has of the session, and in each later one those since the one before. It MUST have the last 4,000 of them and, however long ago they were, every `alarm` and `warning`, every `request` and what else an operator has caused, and every `trial_end`, `trial_void`, `output` and `fall`. A monitor that comes back knows by the numbers which of them it has had, and, if one is not one more than the one before it, that some of the others are lost to it. *Reason:* what is shown of trials, water and alarms has to be the same in every window, whenever that was opened, and in how many trials the animal was right is counted from all of them; and no monitor may cost the session more because it does not read: the runtime keeps the events once for all of them, and sends one that does not read nothing more until it does (C8).

Each of them has the runtime's clock at that moment (`t_us`), the trial that was open or, between two, had ended last (`trial`), and exactly one of these:

| Field | What it is |
|---|---|
| `event` | an event ([section 10](#10-events)), as it came from the motion client: `trial_start`, `trial_end` (with `lasted_us`, how long the trial took on the device clock), `reward`, `task_state`, `world_switch`, `teleport_applied`, `display`, `freeze`, `fall` (once the agent has sunk by 0.3 cm: an agent whose middle is less than half a cm beyond an edge rests on it, and can come back), `task_fault`, `task_end` and `walker`. The others, such as crossings of zones, come many to a trial and are in the record only. Or one that the runtime makes itself: `output`, what has become of a reward, once that is known, and `trial_void`, that a trial does not count |
| `request` | what an operator asked for, and what became of it (O6), with the `client` and the `id` by which a monitor whose connection broke before the answer finds its own again |
| `alarm` | an alarm of the session, with a `code` for a program and the `reason` for a person |
| `warning` | a diagnostic message of a device; or that an earlier session has crashed, which the runtime finds when it arms this one |

**T3. Where the agent has been.** With its telemetry the runtime MUST send monitors positions of the agent since the last one: of its poses at most 20 a second, and besides these the last one before the agent is put elsewhere and the last one of a trial. Each has the world it is in and the trial that was open. A monitor that does not read in time misses some. *Reason:* the pose of a telemetry every 100 ms is too seldom for a picture that moves and for the way on a map, and the motion client sends the poses anyway, so the stimulus window does nothing for it. `t_us` lays the device's clock on the runtime's: positions are as far apart as their samples were, whatever the batches they came in.

## 8. Samples

`sample.batch` carries device samples from the runtime to the motion client. One sample is the device sample of [device protocol v1, section 7.2](../../docs/protocol/device-v1.md#72-the-device-sample-the-host-derives):

| Field | Meaning |
|---|---|
| `seq` | uint32 sample number in stream order, wrapping from 4294967295 to 0 |
| `t_dev_us` | end of the sample's window on the unwrapped device clock, or the runtime's clock at receipt when the device has none |
| `dt_us` | the time `d` covers: t_dev_us minus the previous sample's (longer than one period after a gap) |
| `d` | `[forward cm, left cm, dyaw rad]` = C · raw with the rig file's calibration C |
| `raw` | counts per sensor axis since the previous sample (1 to 16 axes) |
| `flags` | bits 0-7: the device's flags byte, unchanged (bit 0 `count_incomplete`, bit 1 `no_tracking`); bit 8 (256): `dt_estimated`, `dt_us` is an estimate, not a measured window: for a stream's first sample, the declared period, or (seq + 1) times it when the first seq is above 0 (a v1 stream that starts at seq 0 carries the device's own window, which is not flagged); bit 9 (512): `dt_mismatch` (device protocol v1, H6); bits 10-15: reserved, 0 |
| `gap` | samples lost just before this one: counted from seq (`seq_source` `device`) or inferred from the device clock (`host`); 0 when none |

The batch's `seq_source` says who numbered the samples: `device` (device protocol v1) or `host` (the runtime numbered them as they arrived; profile legacy-v0.3). The runtime keeps the receive time of every sample in its own record (`samples.tsv`, plan item DPR-07); the motion worker does not need it, so it is not sent.

**S1. In order, each once, never dropped.** The runtime MUST send every accepted device sample to the motion client exactly once, in stream order, and MUST NOT drop or merge samples: if its send queue overflows, it raises a session alarm instead (plan item DPR-06b). *Reason:* the motion core consumes samples in seq order, each once (ADR-0001 R1), and the sum of the displacements sent must equal the sum received, bit for bit (plan item DPR-06b).

**S2. Batches carry no meaning.** The runtime MUST send a sample as soon as it has it; it batches only samples that are already waiting (at most 1000 per batch). The motion client MUST give the same result however the samples are batched. *Reason:* poses and events must not depend on transport timing (ADR-0001, Validation 7: arrival independence); a batch is only a way to send a backlog in one frame.

**S3. Gaps are stamped.** For a sample with `gap` > 0 the motion client MUST emit an `event` of kind `seq_gap` stamped with that sample ([section 10](#10-events)). *Reason:* every gap is logged (ADR-0002, Gaps), and the event places it in the event log next to the trials it may affect. Whether a gap is a counted loss or an inference is the batch's `seq_source` and the device's guarantee level in `welcome`.

The samples are the only clock of the experiment's task: if the device sends none any more, its timers wait, and a session that would end by itself does not. When no sample has come for 1 s, or for 20 sample periods if these take longer, while the session runs, the runtime raises a session alarm.

Example: the golden `S` lines of device protocol v1, section 11.1, with an example calibration (`examples/sample.batch--v1-device.json`, shortened):

```json
{"type": "sample.batch", "t": 513340377, "data": {"seq_source": "device", "samples": [
  {"seq": 2, "t_dev_us": 1008000, "dt_us": 4000, "d": [0.24430000000000002, -71.4752, 0.0], "raw": [-2048, 7, 0, 0], "flags": 1, "gap": 0},
  {"seq": 5, "t_dev_us": 1020000, "dt_us": 12000, "d": [0.0, 0.5584, 0.05], "raw": [16, 0, 25, 2], "flags": 0, "gap": 2}]}}
```

Floats are written as their shortest round-trip decimal (as Python's `repr` and JavaScript's `JSON.stringify` do), so the receiver gets the sender's double exactly.

**S4. No session without samples.** When the motion device has sent no sample for 1 s, or for 20 of its sample periods if these are longer, while the session runs, the runtime MUST raise a session alarm, keep the valve closed until the next sample, and say of the trial that is open that it does not count (`trial_void`), as in B2. After three times as long (T_fault: 3 s, or 60 periods) it MUST end the session, as `aborted` and with that as the reason. *Reason:* the animal runs, and the picture stands still. ADR-0002 (Gaps) has such a trial invalidated and such a session faulted; the shorter limit comes first so that a device that is back after a moment, with its samples lost and counted, costs a trial and not a session.

## 9. Poses

`pose.batch` carries the motion core's pose records from the motion client to the runtime (plan item MOT-02): for each processed sample, the agent's `x`, `feet_y` and `z`, its heading `yaw`, whether the mover met a wall (`contact`) and whether the agent is falling (`airborne`), stamped with the sample's `seq`, `t_dev_us` and the `epoch` in force.

**P1. One pose per sample.** The motion client MUST send exactly one pose for every sample it processes, in seq order. *Reason:* the session record has a pose for every sample, whatever the frame rate (plan item MOT-12: zero samples without a pose record; v0.3 wrote rows only when a frame reported a pose, ADR-0003, Context). At the end of a session the runtime waits for the pose of the last sample it sent, at most 1 s, and raises a session alarm if it does not come.

**P2. Poses before events.** The motion client MUST send the poses up to and including a sample before any `event` stamped with that sample, and otherwise flush its poses about every 20 ms. *Reason:* when the runtime handles an event, it already holds the pose the event happened at, so the recorder can write both in order (plan item DPR-07).

**P3. One world per batch.** A batch MUST NOT span a world switch; `world` names the world of every pose in it. The first batches are of the world that `welcome` names, and those of another world come after the `world_switch` that brings the agent there ([section 10](#10-events)). The pose of the sample at which the task switches is the last of the old world, whatever the transition between the two shows. *Reason:* a coordinate means nothing without its world (plan item TS-09). The runtime records a message that names a world nobody switched to as it is, so that no pose or trial is lost by one wrong name, and raises a session alarm.

## 10. Events

`event` carries one event from the motion client to the runtime: of the motion core, or of the experiment's task, which the motion worker runs on the same samples (`src/task/engine.ts`; plan item TS-14). One kind is the runtime's own, for monitors: `output`.

**V1. Stamps.** Every event MUST carry the stamp of the sample it belongs to, `seq`, `epoch` and `t_dev_us`, and the `world` it happened in (ADR-0002, Stamps; plan item TS-09). *Reason:* the event log is compared between hosts and runs on seq, epoch, t_dev, type and data, never on host time (ADR-0002, Validation), and the runtime acts only on events of the current epoch. With several worlds, that world is the following:

- of an event about a zone, `zone` or a `task_event` `enter:` or `exit:`, the world the zone belongs to: the zones that a switch makes the agent leave name the old world, although their epoch is the new one;
- of `world_switch` the world left, since it is the last event of the old epoch, but for crossings that come too late; from the `teleport_applied` after it on, the new one;
- of `trial_end` the world the trial took place in: the one the agent was in when it started or, if the task sent it to another at that same sample, that one.

Events of the motion core:

| Kind | When | Extra fields |
|---|---|---|
| `zone` | the agent's centre crossed a zone boundary in this sample (ADR-0001 R1) | `zone`, `edge` (`enter`, `exit`), `cause` (`move`, `teleport`, `world_switch`) |
| `fall` | the ground ray found no floor in this sample (ADR-0001 R4, fall_start) | |
| `land` | the agent landed on a floor in this sample (ADR-0001 R4) | |
| `teleport_applied` | a teleport, a reset or a switch to another world took effect after sample `seq`; `epoch` is the new epoch | `x`, `feet_y`, `z`, `yaw` after it, `spawn` if it named one, as the task always does but for a switch that keeps the agent's place |
| `seq_gap` | samples were lost before sample `seq` ([section 8](#8-samples), S3) | `lost` |
| `guard` | the overlap guard recovered or undid a move in this sample (ADR-0001 R6) | `result` (`recovered`, `undone`) |

Events of the task:

| Kind | When | Extra fields |
|---|---|---|
| `task_state` | it entered a state, whose entry actions follow | `state`, `from` (null at the start) |
| `task_event` | something happened that a state can react to, or a transition was taken that needs no event | `event` (`enter:<zone>`, `exit:<zone>`, `timer:<timer>`, `world:switched`, `always`); `state`, the one it was in; `transition`, the index of the transition taken, or null; for a zone `cause`, and `stale` (true) for a crossing that still waited when the task moved the agent elsewhere; for a timer or a transition between worlds `due_us`, when it was due |
| `timer` | a timer was started or cancelled | `edge` (`start`, `cancel`), `timer`; `due_us` for a start; `running` for a cancel (false: it was not running) |
| `variables` | the task set variables | `values`: those it set, as they are now; `waits` (true) if an operator has set settings that apply from the next trial on: they have these values with its `trial_start`, and until then the ones that they had |
| `display` | the task blanked the screen or showed the world again | `display` (`blank`, `on`) |
| `freeze` | the task stopped the animal's running from moving the agent, or let it | `freeze` |
| `reward` | the task asked for a reward; what becomes of it is in [section 13](#water) | `trial`, the one it belongs to, or null; one of `duration_ms` and `volume_ul` |
| `world_switch` | the task sent the agent to another world, or to the same one again: it is there from the next sample on | `from`, `to`; `spawn`, on which it was put, not there if it has kept its place; `transition`, what is seen of it: `type` (`cut`, `blank`, `fade`) and, but for a cut, `duration_us`, `color` and `motion` (`freeze`, `continue`); `due_us`, when that ends, or null for a cut |
| `trial_start` | a trial started | `trial`, from 1; `block`, or null for a trial that is not planned; `params`, `factors`, and `variables` after their reset |
| `trial_end` | a trial ended | `trial`, `block`; `outcome`, or null if the task started the next trial without ending this one; `values`, what the experiment records of every trial |
| `trial_ignored` | a trial was to start or end, and nothing changed | `request` (`start`, `end`), `reason` |
| `task_fault` | a mistake in the experiment stopped the task | `message`, `state` |
| `task_end` | the task has ended | `reason` (`endSession`, `maxTrials`, `maxDuration`, `whenBlocksDone`, `stopped`, `fault`); `trial`, the one still open, or null. `stopped` would be an end from outside, but three-maze's motion worker never sends it: a session that something else than its task ends has no `task_end` |

The event of a rehearsal ([section 13](#rehearsal)):

| Kind | When | Extra fields |
|---|---|---|
| `walker` | its walker cannot get on: once for each trouble, and once more if it gives up. Its stamp is that of the last sample | `trouble`: `stuck`, it walked and came no nearer; `no_way`, no way leads there; `nothing_to_do`, the task waits for nothing that an animal could do; `fell`, it has run off the floor; `silent`, the program that has the walker does not answer any more. `zone`, the one that it was going to, if it was one. `gave_up`: nothing it can do leads on, and it stands until somebody asks for it again, or puts the agent somewhere else |

The events of the runtime:

| Kind | When | Extra fields |
|---|---|---|
| `output` | it is known what became of water that was asked for (O8). Its stamp and its `world` are those of the moment in which it was asked for | `cmd_id`, its number in the session; `action` (`reward`, `prime`); `source`, who asked for it (`task`, `operator`); `trial`, that of a reward of the task; `outcome` (`done`, `truncated`, `refused`, `failed`, `unresolved`; [data format v1, section 6](../../docs/data-format-v1.md#6-commandsjsonl)); `width_us`, how long the valve was open, or null if nobody has measured it; `commanded_us`, how long it was to be, or null if nobody could say; `volume_ul`, if the rig file has a calibration; `reason`, if it is not `done` as it was asked for |
| `trial_void` | a trial does not count from now on, however it ends (B2, S4, R5). It comes once for a trial, with the stamp of the last pose | `trial`; `reason`: `worker_silent`, nothing was heard of the motion client, `samples_silent`, no sample came from the motion device, or `picture_lost`, the session has lost its picture; `silent_us`, but for a lost picture, how long the silence had lasted when this was said, or in all if it was over |

The names in these fields, of states, zones, timers, worlds, spawns, blocks, outcomes and values, are those of the experiment file, each an `Id`. What `params`, `factors`, `variables` and `values` hold is, by name, a number, a boolean, a text or null. A text is a `Text` ([section 4.3](#43-strings-ids-text-and-no-file-paths)) or empty: in one from the experiment file, as in `message`, the motion worker writes a space for every character that a `Text` cannot hold, such as a slash, and cuts it after 500. The task's own actions teleport and endSession have no kind of their own: `teleport_applied` and `task_end` say the same.

**V2. Dispatch order.** Within one sample the motion client MUST send events in the order the motion core and the task dispatched them (ADR-0002, Clock and order: non-motion inputs, zone exits, zone entries by id, due timers). *Reason:* the event log is the record the hosts are compared on. A switch to another world therefore gives `world_switch`, `teleport_applied`, a `zone` for each zone left in the old world and then for each entered in the new one and, once the event that caused it has run to completion, the `task_event` of each of these crossings. [Data format v1, section 11](../../docs/data-format-v1.md#11-reading-the-files) shows one of a real session.

**V3. Teleports.** The zone events a teleport causes MUST carry `cause` `teleport`, those of a switch to another world `cause` `world_switch`, and both the new epoch, and follow its `teleport_applied`. *Reason:* the motion core re-evaluates the zones after a teleport (plan item MOT-04), so leaving the reward zone by teleport shows up as a zone exit; such events are not behaviour, and the runtime logs them but never treats them as the animal's (ADR-0002, Stamps). Nor does the task: it is given the crossings with `cause` `move` only, and the exits that an operator caused, since a task that waits in a zone would otherwise take the agent to be there still.

**V4. The end of the task.** `task_end` MUST be the last event of the task, and the runtime MUST end the session when it receives one: as `complete`, or for the reason `fault` as `aborted`, with the `message` of the `task_fault` that came before. Until then the motion client goes on applying samples and sending their poses, except after a `fault`, when it freezes the stimulus and closes the connection. *Reason:* the motion worker alone knows when the experiment is over, and the runtime alone ends a session ([section 7](#7-session-state-and-telemetry)). A second `task_end`, or one that comes while the session is ending, changes nothing; but a `task_fault` raises a session alarm whenever it comes, so that no session with one passes for a good one.

**V5. What an operator caused.** An event that an operator caused MUST have `source` `operator`; without `source` it is the task's own, or the animal's. (An `output` always says who asked for it, the task too.) The motion worker does an operator's action ([section 13](#13-an-operators-commands)) between two samples, as it does those of the task ([src/motion/README.md](../../src/motion/README.md#an-operators-actions)), and the events of the action, the crossings it causes (`zone` and `task_event`), the `task_event` of a timer they started or of a switch between worlds they made, and a `task_end` that they brought about have it. What the task does in answer has not. *Reason:* a record has to tell what a person did from what the experiment did, and the samples give the same session again only together with it. Everything else about such an event is as if the task had done it: its trials count, and its rewards are asked for, like any other. Only what the two ask for with `freeze` and `display` is counted apart: the agent is held, and the screen black, as long as one of them wants it so. The events of the actions of a button that they have pressed, and the `output` of its rewards, have the name of the button in `button`, too. What a button does stands in the experiment file, so there it is as if the task had asked for it: its `freeze` is the task's, and its water waits for the valve as a reward of the task does and raises an alarm if it is refused. It is still water that an operator has caused, and no trial has earned it.

## 11. Render reports

The render host never connects to the runtime: it posts its reports to the motion worker over a `MessagePort`, and the motion worker forwards each one unchanged as `render.report` (ADR-0003 1a; plan item MOT-12). If the render host moves into a worker of its own (ADR-0003, Decision 3), only the sender of these posts changes.

**R1. Clock domain.** Every `render.report` MUST carry `time_origin_us`, `performance.timeOrigin` of the render host's realm in whole µs, and every `*_us` time in it MUST be on that realm's `performance.now()`. *Reason:* the stimulus window's clock differs from the motion worker's (each realm has its own time origin); the field names the domain, and plan items DPR-14 and REN-15 map it onto the session clock. It is not itself used as a time stamp (E1).

| Kind | Sent | Content | Plan items |
|---|---|---|---|
| `ready` | once, after every world, material and texture is warmed up and before any trial (ADR-0003 1b) | render host (`main` or `worker`, with any fallback reason), warm-up time, shader programs, textures and geometries after warm-up, drawing-buffer size, pixel ratio, refresh rate, the effective renderer settings by name, and the SHA-256 of every loaded asset, that of the experiment file as `experiment` | REN-8, REN-3, REN-11 |
| `frames` | at least every second; what follows if hardly any come is rule R5 | frame-log records: frame index, rAF timestamp, callback entry and exit, epoch, the seq of the pose drawn (two when interpolating), its t_dev, and flags (blank, frozen, hidden, context lost, programs or textures rose after ready, the colour of a transition between two worlds in the picture or hiding it, and in a rehearsal a heading that is a person's mouse's and not the pose's) | REN-11, DPR-17 |
| `long_tasks` | as observed | long-task and long-animation-frame entries from a `PerformanceObserver`, and the app's own timed handlers; no script attribution, which holds file URLs (E3) | REN-12, REN-15 |
| `clock` | after the 5 s self-test, then rolling | phase, pass, number of intervals, median frame rate, display refresh rate, 95th minus 5th percentile spread, warnings; no gain | REN-4 |

**R2. Ready before trials.** The runtime MUST NOT start the first trial before the `ready` report and the result of the frame-clock self-test have arrived; if the self-test has failed, or its result has not come 15 s after `ready`, as from a window that draws no frames, the runtime MUST NOT start the session at all: it ends as `aborted`, before its first sample, and `reason` has the numbers that were measured. Only whoever starts the runtime can allow such a session (`--allow-failed-clock`), and then a session alarm says what was wrong and that this was allowed (owner decision D8 a). If the self-test has passed, the first later result that fails raises an alarm too: a session has one for its clock at most. *Reason:* shader compiles and texture uploads after ready stall rendering for hundreds of milliseconds (ADR-0003, Evidence 3), and a wrong frame clock spoils the session's timing.

**R3. Frame batches.** A `frames` report MUST hold the frames of at most about one second, in frame order, and MUST hold frames of one world only. *Reason:* a crash loses at most one batch (plan item REN-11), and a report names its world once for all of its frames (plan item TS-09). It may go on over a switch that leads into the same world again: the frames before and after it differ in `epoch`. Where a switch keeps the agent's place, a fade shows the old world from where the agent is by now: those frames are of the old world and have the new `epoch`.

**R4. The last frames.** When the session is `stopping`, the motion client MUST have the render host send the frames it still holds, and the runtime waits for them, at most 0.25 s, before the final state, and raises a session alarm if none come. *Reason:* what the animal saw in the last second of a session belongs to its record. An aborted session that has run has this moment too, unless its motion client has gone.

**R5. No session without a picture.** When the animal has no picture any more, the runtime MUST end the session at once, as `aborted` and with that as the reason, whether it runs already or not. That is so when the motion client goes before anything has asked for the end of the session, because its window was closed, reloaded or has crashed or the scene could not go on, and when a running session has got fewer than 10 frames in 3 s (time in which the runtime is behind with the motion client's messages does not count: the frames may be among them): the picture stands still, or the window is minimised, which may go on with one frame a second and count as visible. That nobody sees the window while its frames go on, the runtime cannot tell: when another window covers it, on a desktop that Windows does not show, as while the computer is locked, or hidden, if it was opened with `backgroundThrottling` false. Whoever opens the window has to watch for these. three-maze's program ends the session, as `aborted`, when the window is minimised or hidden, when its screen has gone, and when the computer is locked or goes to sleep; it tells the operator when a window of its own covers the picture, and does not end the session for that: on a computer with one screen nobody could operate it (`electron/v1Session.cjs`). A window of another program, a question of Windows that takes the screen, or a projector that is switched off, nobody notices. The trial that is open when the picture is lost does not count (`trial_void`). The scene MUST leave, with the reason, when a frame cannot be drawn and when its graphics context is lost, also if the browser would bring the context back a second later. *Reason:* what is recorded after that is about an animal that does not see what the record says (owner decision DEC-068), and whoever counts complete sessions must not count one whose task stopped in the middle.

## 12. Replies and errors

**Q1. Every request answered once.** A receiver MUST answer every request exactly once: `hello` with `welcome` or `error`, any other request with `ack` or `error`, the reply carrying `re` = the request's `id`. That holds too for a `command` that does not validate, as long as its `id` can be read and is not that of another one that still waits (O4); a first message that is no valid `hello` is no request yet, and its `error` has no `re` (C1). *Reason:* a requester can then tell a lost request from a slow one, and the logs pair every request with its outcome. The requests are `hello` and `command`; the `ack` to a `command` says after which sample it was done, and that to one for water also what came of it ([section 13](#13-an-operators-commands)).

**Q2. Errors about messages.** A receiver that cannot use a message that was not a request MAY send `error` without `re`: `bad_json` for a frame that is not JSON, `bad_message` with the JSON Pointer `path` of the first problem, `unknown_type`, or `not_permitted`. Errors close the connection only as the table in [section 5](#5-connection-and-handshake) says. *Reason:* a faulty sender learns what it did wrong (the error model of the design sketch, section 7), and one bad message does not end a session. What a motion client says in a message that does not validate, or that the recorder refuses all the same, is missing from the session's tables, so the runtime also raises a session alarm at the first.

| Code | Sent when | The connection |
|---|---|---|
| `bad_json` | a frame is not JSON, or holds NaN or Infinity | stays open |
| `bad_message` | a message does not validate (with `path`), or a request has the `id` of one that still waits (O4) | stays open; closes (4000) before `welcome` |
| `unknown_type` | a request of a type the receiver does not know (E5) | stays open |
| `version_mismatch` | `hello` with another major version | closes (4002) |
| `unauthorized` | `hello` without a valid token (plan item DPR-16a) | closes (4001) |
| `role_conflict` | a second motion client for the session | closes (4003) |
| `session_mismatch` | a motion client of no or another session | closes (4005) |
| `not_permitted` | a client sent a type its role may not send ([section 2](#2-overview)), or the event that is the runtime's own | stays open |
| `refused` | a `command` is understood and not carried out: nothing has happened, and `message` says why (O2, O3); or a monitor is one too many (C8) | stays open; closes (1013) after a `hello` |
| `no_answer` | a `command` was sent on to the motion client, which has not answered, or the valve was told to open, and nobody knows what came of that (O5) | stays open |
| `internal` | the receiver failed | stays open unless the session aborts |

Examples:

```json
{"type": "error", "t": 512334020, "re": "h1", "data": {"code": "version_mismatch", "message": "hello asked for version 2.0; this runtime speaks 1.0"}}
{"type": "error", "t": 9310600, "data": {"code": "bad_message", "message": "seq must be at most 4294967295", "path": "/data/samples/0/seq"}}
{"type": "error", "t": 513413020, "re": "c7", "data": {"code": "refused", "message": "The world \"hallway\" has no spawn \"roof\"."}}
```

## 13. An operator's commands

`command` asks for one action of an operator. Their monitor sends it to the runtime, which does it itself, refuses it, or sends it on to the motion client; the answer goes back the same way.

```json
{"type": "command", "t": 90412077, "id": "c7", "data": {"action": {"teleport": "start"}}}
{"type": "ack", "t": 513412871, "re": "c7", "data": {"applied_seq": 2031}}
```

| Field | Meaning |
|---|---|
| `action` | what to do: an object with exactly one key, the action's name |
| `apply_seq` | for an action of the motion client: do it as soon as the sample of this number has been applied. Without it, and for a sample that is past: now, after the last one applied |
| `trial` | for an action of the motion client: the trial that had started last when the operator asked, as the telemetry has it (`task.trial`, [section 7](#7-session-state-and-telemetry)), or 0 if it has none yet. The motion client refuses the action if another trial has started when it is to be done |

| Action | Value | Done by |
|---|---|---|
| `note` | `{"text": <Remark>}`: one line of up to 500 characters of any kind, slashes and quotes among them; no control character and no line or paragraph separator | the runtime, into the session's log |
| `mark` | `{}`, or `{"label": <Id>}` for marks of several kinds | the runtime, into the log: this is the moment |
| `endSession` | `{}` | the runtime, as if its launcher had said so: the session ends as `complete`, and the `reason` of `stopping` names the operator. The `ack` says that the end has begun |
| `reward` | `{"durationMs": <milliseconds>}` or `{"volumeUl": <microlitres>}` | the runtime, within the limits of the rig file ([below](#water)) |
| `prime` | `{"durationMs": <milliseconds>}` | the runtime: it flushes the valve's line. It is no reward, and has a limit of its own in the rig file |
| `drive` | `{"forward": f, "left": l, "turn": t}`, each from -1 to 1 | the runtime, in a rehearsal only: the ball rolls so ([below](#rehearsal)) |
| `walker` | `{"on": true}` or `{"on": false}` | the runtime, in a rehearsal only: the walker rolls the ball, or no longer ([below](#rehearsal)) |
| `press` | the name of a button that the experiment offers (`task.buttons` in its file): the task does what stands there for it | the motion client |
| `teleport`, `freeze`, `display`, `set`, `trial`, `timer`, `switchWorld` | as in an experiment file, format 1.1; `set` with at most 32 variables, and one that has a `setting` only within its limits | the motion client ([src/motion/README.md](../../src/motion/README.md#an-operators-actions)) |

The names and texts in an action are those that the link can carry ([section 4.3](#43-strings-ids-text-and-no-file-paths)), so a variable cannot be set from here to a text with a slash, which an experiment file may give it. A note is the exception to E3: it is what a person writes ("1/2 of the dose"), the runtime does nothing but write it down, and a log that has other words than were typed is not to be trusted. A monitor replaces the line ends of a longer text by spaces before it sends it.

A monitor SHOULD give `trial` with every action that means the trial it shows, above all with the end of a trial, and 0 as long as it shows none. *Reason:* the animal may end the trial in the moment in which the operator presses the button, and the next one, which has just begun, would be lost in its place; or the task may start the first trial as they do.

**O1. All of it or nothing.** A `command` is the exception to E5: the runtime MUST answer one that has an action, or any property, that it does not know with `bad_message`, and carry nothing of it out; so the motion client gets only what this version has. *Reason:* without the part that is ignored it would be another action than was asked for; a reward, say, with an upper limit that only a later version knows. For the same reason a `command` has one action: its one answer is then about all of it.

**O2. Who does it.** The runtime MUST do or refuse `note`, `mark`, `endSession`, `reward`, `prime`, `drive` and `walker` itself and at once, and refuse them if they have an `apply_seq` or a `trial`. Every other action it MUST send on to the motion client as it came, with an `id` of its own, and in the order in which the requests came. The motion client does it between two samples and MUST answer once it is done or refused, after the events that the action caused (V5): with `ack` and `applied_seq`, the last sample that had been applied by then, or with `error` `refused` and the reason in one sentence, if nothing has happened. *Reason:* the log, the end of the session and the outputs are the runtime's, the agent and the task the motion worker's (ADR-0002); two monitors may have chosen the same `id`; and who reads the log finds what came of an action before the row that says it was done. In an `ack` of the runtime's own, `applied_seq` is the sample of the last pose that it had when it was asked.

**O3. Refused at once.** The runtime MUST answer `refused`, with the reason in one sentence, and send nothing on, if the monitor may not operate (C6) or the session is not `running`, which it is from its first sample on, also while its state is still being recorded; and, for an action of the motion client, if that is not connected, has said nothing for 0.5 s, or has 8 requests still to answer, those not counted that have had their `no_answer` (O5). *Reason:* who presses a button means now. A request that was kept would be done at a moment that nobody has chosen, and what piles up before a motion worker that stands still would all be done at once when it goes on.

**O4. Never twice.** A request MUST NOT be sent again by itself, neither by a monitor nor by the runtime: only the operator can ask a second time. An `id` MUST NOT be used for another request of the same connection while the first still waits for its answer; the runtime does not carry the second one out, and answers with `bad_message` without `re`. *Reason:* one that was not answered may have been done all the same, and would be done twice; and an answer whose `id` two requests have could be meant for either.

**O5. No answer.** If the motion client has not answered within 1 s, or has gone, the runtime MUST answer `no_answer`, with a sentence that says that nobody knows whether it was done, and never that it was not. An answer that comes later is recorded, and the monitor hears no more of it. Meanwhile the runtime MUST NOT hold up samples, heartbeats or other clients. *Reason:* the motion worker may have done it before it fell silent, or do it when it goes on; an operator who takes it for failed would ask again, and it would be done twice. An action whose `apply_seq` is more than a second ahead gets `no_answer` too, and is done when its sample comes. Water has no such second: its answer is due when the valve has closed, and `no_answer` when its device cannot say what came of the pulse.

**O6. Every request is recorded.** The runtime MUST write every request, done or refused, but for the `drive` of a rehearsal (O9), into the session's log, with who asked, the action as it was asked for, what became of it and after which sample ([data format v1, section 5](../../docs/data-format-v1.md#5-eventsjsonl)). One that does not validate is in the link log only, and one that comes while no session has a log in the runtime's own. *Reason:* with these rows, the samples and the experiment a session can be run again, and they tell what an operator wanted and did not get.

**O7. Not late.** The runtime MUST answer `refused`, with how old it is, a command that has waited on its way for longer than 3 s, and send nothing on, unless it is a `note`, a `mark` or an `endSession`; of any that has waited for 0.1 s or more its record says for how long (`waited_us`). *Reason:* a runtime that stood still for a while finds the commands of that time in the connection and would do them all when it goes on; by then nobody expects the water any more that they asked for. A note, a mark and an end are right also later, but the moment that was meant is the one at which they were sent. Every message has the time at which it was sent, on the sender's clock (`t`), so the runtime knows how much longer than the quickest message of that connection one has taken.

### Water

A task asks for water with the event `reward`, an operator with the actions `reward` and `prime`. The runtime sends all of it one way (`threemaze/runtime/water.py`; plan item DPR-09): it gives the request a number of the session, `cmd_id`, holds it to the limits of the rig file ([rig file v1, The valve](../../docs/rig-file-v1.md#the-valve)), opens the valve, and writes down what came of it ([data format v1, section 6](../../docs/data-format-v1.md#6-commandsjsonl)).

**O8. As it was asked for, or refused.** The runtime MUST NOT open the valve before the session has begun nor once it ends, nor for longer, sooner or in all for longer than the rig file allows, and MUST NOT shorten a pulse to fit into that. It MUST say of every request, once and with the reason, what became of it: in the record; to monitors, with the event `output`; and to the operator who asked, with the answer. It MUST NOT tell the motion client. *Reason:* whoever reads how much an animal has drunk has to be able to rely on it, and a pulse that was made to fit is neither what the experiment asked for nor a refusal that somebody notices. A task that knew of the valve would not come to the same session again from the same samples.

- A `volume_ul` becomes a pulse by the calibration of the valve in the rig file. Without one, or beyond what it has measured, it is refused.
- One pulse is given at a time. A reward of the task that finds the valve busy, or comes too soon after the last pulse, waits for it, for 1 s at most, and its `reason` then says for how long it has waited. *Reason:* two rewards of one sample, or one that comes right after an operator's, have been earned by the rules of the experiment, and a refusal would make a trial without a reward of one that should have had it. Later than that the animal would not know what it was for, and it is refused. An operator is refused at once: they mean now (O3); but water of a button that they have pressed waits, too, since two rewards in one button are meant to be two. What the animal has earned while the motion client was silent (B2) has waited since then, although it is asked for only when that is back.
- An operator's `ack` comes once the valve has closed. It has `cmd_id`, `outcome` (`done`, or `truncated` if the valve closed too early) and `width_us`, how long it was open, or null if nobody has measured that.
- When a session ends, its valve is closed first, in the middle of a pulse too. Only the end that the task itself asks for (V4) waits until the rewards that the task has asked for before have been given; often the last of them comes at the very sample of the end.
- A reward of the task that was refused raises a session alarm, once for each kind of reason, and so do one that its device has cut short, a pulse that has lasted much longer than it was to, and water of which nobody knows how much came. While nobody knows whether the valve has closed, an alarm says so, `may_be_open` is true ([section 7](#7-session-state-and-telemetry)), and nothing more is given, unless closing the valve would end the samples too ([rig file v1, The valve](../../docs/rig-file-v1.md#the-valve)).
- While the motion client or the motion device is silent (B2, S4), the valve is kept closed: a pulse that has begun is cut short, a reward of the task waits as behind another pulse, and an operator is refused. Only a valve on the device that sends the samples is not told to close, since that would end the samples too; the pulse, which this device times itself, goes on to its end. A reward for a trial that does not count is refused, with that as the reason; the water of a button is not, since no trial has earned it (V5).

```json
{"type": "command", "t": 90424102, "id": "c11", "data": {"action": {"reward": {"durationMs": 70}}}}
{"type": "ack", "t": 513483112, "re": "c11", "data": {"applied_seq": 2031, "cmd_id": 7, "outcome": "done", "width_us": 70004}}
```

### Rehearsal

In a rehearsal an experiment runs as in a session, over this link as well, but every device of the rig is simulated (`threemaze/runtime/rehearsal.py`): no port, no card and no valve is opened, whatever the rig file names, and in the place of an animal somebody rolls the ball. `session.state` says so to every client, with `rehearsal`, and with `driver` who it is: `keys`, a person, or `walker`, which the motion client has beside its motion core (three-maze's runs in a worker of its own, `src/rehearsal/`).

How the ball is to roll is said in parts of full speed: 1 is 50 cm/s for `forward` and for `left`, and 120 degrees a second for `turn`, to the left; forward and to the left together are no faster than 50 cm/s. The runtime makes counts of the sensors of it, by the calibration of the rig file backwards, so that the samples move the agent equally fast on every rig. Whoever rolls it says so again and again, 10 to 50 times a second, and only the last word counts:

- an operator with the action `drive`;
- a person at the window of the stimulus, and the walker, through the motion client, in the `drive` of its heartbeats, with `by`, which of the two it is.

A person at the window of the stimulus who turns with the mouse is to see it in the next picture, and not a sample later. So the window draws that turn ahead of the ball, and the `drive` of the heartbeat (`by` `keys`) has `look`: what the mouse has turned the agent by in all since the window opened, in rad, to the left, whatever the speed. The ball MUST turn with its next sample by all of it that no sample has had. A total, not a step: it does no harm if a word comes twice, late or not at all, and what is drawn and what the samples make agree once the mouse rests. `look` counts as wanting to move when it changes, also with all three at 0. In the frames in which the picture was ahead the motion client's host sets bit 7 of `flags` ([section 11](#11-render-reports)). The action `drive` has no `look`: whoever looks on from elsewhere sees what the samples make.

**O9. Only in a rehearsal, and only for half a second.** The runtime MUST refuse `drive` and `walker` in a session, and MUST NOT let the `drive` of a heartbeat change anything there. In a rehearsal what is said holds for 0.5 s; then the ball stands. The walker MUST count only while `driver` is `walker`: an operator asks for it with the action of this name, and it gives way to any person who wants to move, but not to a word that has all three at 0 and no new `look`. A motion client MUST draw nothing ahead of the poses unless `session.state` says that this is a rehearsal. *Reason:* in a session only the animal moves the picture; a window that hangs must not let the agent run on for ever; and whoever takes the keys means now, while a key that is let go may have been pressed before the walker began.

A `drive` that is done is an exception to O6: it has its `ack`, and is in no log, no record and no `events`, since there are 20 of them a second and the samples have what came of them. The heartbeats are in none anyway.

```json
{"type": "command", "t": 90431044, "id": "c13", "data": {"action": {"walker": {"on": true}}}}
{"type": "heartbeat", "t": 9310240, "data": {"n": 406, "last_seq": 2028, "epoch": 3, "drive": {"by": "walker", "forward": 0.55, "left": 0, "turn": 0.12}}}
{"type": "heartbeat", "t": 9330251, "data": {"n": 407, "last_seq": 2029, "epoch": 3, "drive": {"by": "keys", "forward": 0.6, "left": 0, "turn": 0, "look": -2.2}}}
```

### What is still to come

Plan item DPR-05b (week 6) completes version 1.0 before v1.0-rc. One of the 12 places is left, for `time.sync`, a request answered by `ack` with the runtime's receive and send times. What else is open needs no type of its own:

- the commands of a code task, each with the epoch that it brings in (teleport, freeze, setGain, display; ADR-0002, Code tasks; phase 2 by decision D20 = c), and other requests from monitors (subject fields; plan item TS-29): as actions of `command`;
- the clock-offset estimates of each client (`time.estimate` in the design sketch, section 6; plan item DPR-14): as new kinds of an existing type, which a minor version may add ([section 14](#14-versioning)).

## 14. Versioning

The protocol is `three-maze/link`, version `<major>.<minor>`; `hello` gives the highest version a client speaks and `welcome` the version both use (C2).

- A **minor** version only adds: optional properties, event and render-report kinds, error codes, actions of `command`, and (within the budget) message types. Receivers of an earlier minor version ignore what they do not know (E5), and refuse a `command` that has it (O1).
- A **major** version is needed to remove or rename anything, to make an optional property required, or to change the meaning of a field.

A device profile (`profile` in `welcome` and `session.state`) may have any name, so a device format that a lab defines for itself needs no new version. A client that does not know the name still knows the stream, from the fields beside it (`completeness`, `integrity`, `seq_source`, `time_source`).

This document is version **1.0**, core subset. Until v1.0-rc, DPR-05b and the items that implement the protocol may only add to it in the ways a minor version may; such additions stay 1.0, because every component of a three-maze build ships from the same commit. From v1.0-rc on, every change follows the two rules above.

One addition goes further than a minor version may: `world_switch` as the `cause` of a `zone` event (2026-12-24), a new value of a field that was there before, which an earlier receiver refuses. It comes only in a session with several worlds. So does a `world_switch` without a `spawn`, which was required until 2026-12-25: that is how a switch says that the agent has kept its place.

Some rules say something else than when they were frozen, though no message looks different for it (2026-12-25): a `frames` report may go on over a switch into the same world, which R3 had forbidden; a session whose frame clock has failed does not start, which R2 had left to decision D8; a session that an operator ends is `complete`, where section 7 had it `aborted`; and anything that the motion client says shows that it is there, where B2 had a heartbeat alone.

## 15. Files, validators and tests

| File | What it is |
|---|---|
| `protocol/v1/*.schema.json` | the schemas: `message.schema.json` validates any message and selects the type's own schema; `common.schema.json` holds the shared value types |
| `protocol/v1/examples/*.json` | one valid example of every message type, event kind, render-report kind and action of a `command`, named `<type>--<variant>.json` |
| `protocol/v1/examples/invalid/`, `invalid-text/` | malformed messages and raw frame texts |
| `protocol/v1/examples/expected-errors.json` | for every malformed example, the problems both validators must report: exactly these (path, keyword) pairs |
| `src/protocol/validate.js` | the JavaScript validator (Ajv 8, draft 2020-12), plain JavaScript so that Node runs it directly |
| `threemaze/link/validate.py` | the Python validator (jsonschema), its twin |
| `src/protocol/linkTypes.ts` | TypeScript types generated from the schemas: `LinkMessage`, `MessageOfType<'event'>`, one type per titled schema |
| `scripts/gen-link-types.mjs` | the generator: `npm run protocol:types` |
| `test/frontend/protocol/`, `test/backend/test_link_protocol.py` | the tests (`npm test`, `.venv/Scripts/python -m pytest`) |
| `threemaze/link/server.py`, `stream.py`, `receive.py`, `log.py` | the rig runtime's end (plan item DPR-06b): handshake, heartbeats, session state, the sample stream to the motion client, and the link log of what clients send, `<session>/link.jsonl` |
| `threemaze/link/telemetry.py`, `feed.py` | what monitors are told: the numbers and the positions; the events |
| `src/console/runtimeLink.ts` | the control window's end, a monitor ([docs/operator-console.md](../../docs/operator-console.md)) |
| `test/backend/runtime/test_link.py`, `test_operator.py`, `test_monitors.py` | the runtime's tests, with a mock motion worker and mock monitors; those of an operator's commands, and of what monitors are told |

Validating a message:

```js
import { linkErrors, parseLinkMessage } from './src/protocol/validate.js'
const { message, errors } = parseLinkMessage(frameText)          // errors: [{path, keyword, message}]
linkErrors(value, { tolerant: true })                            // a receiver's check (E5)
```

```python
from threemaze.link.validate import link_errors, parse_link_message
message, errors = parse_link_message(frame_text)                 # errors: [LinkIssue(path, keyword, message)]
link_errors(value, tolerant=True)
```

Both validators report each problem as a JSON Pointer to the offending value, the JSON Schema keyword that failed (`json` for text that is not JSON) and a message, one per path and keyword, sorted by path and keyword. Beyond the schemas they reject non-finite numbers wherever they appear and refuse NaN and Infinity in text (Python's `json.loads` would accept them); an integer too large for a double, which `JSON.parse` reads as Infinity, is not finite in Python either. When a field that only one event or report kind has is malformed, both also report that kind's fields as unevaluated at the parent; `expected-errors.json` lists this where it happens. A value that fits none of several forms (`anyOf`), such as the size of a reward, is one problem, at its own place, whatever is wrong inside it.

The tests check that:

- every valid example passes both validators, and every message type, event kind, render-report kind and action of a `command` has one;
- every malformed example fails both, with exactly the problems in `expected-errors.json`, so the two validators agree on every case;
- tolerant validation ignores unknown properties and still rejects what the schemas forbid;
- every schema is a valid draft 2020-12 schema; every string it admits is an enum, a constant or patterned; every pattern ends at the true end of the string; every required name is defined; every type has its own schema file; the types number 11, within the budget of 12;
- an action of a `command` has the form that it has in an experiment file: thousands of right and of wrong ones, held against `schema/experiment-v1.schema.json`;
- the generated types are up to date, and `npm run typecheck` compiles them together with typed examples and `@ts-expect-error` cases that the schemas also reject.

What a schema cannot check, the implementing items test: order and completeness of samples and poses (S1, P1: plan items DPR-06b, MOT-12), worlds, events in dispatch order, the end of the task and what an operator caused (P3, V1 to V5: `test/frontend/motion/`, `test/backend/runtime/test_task_session.py`), what monitors are told (T2, T3: `test/backend/runtime/test_monitors.py`), who may operate and an operator's commands (C6, O1 to O7: `test/backend/runtime/test_operator.py`, `test/frontend/motion/`), water (O8: `test/backend/runtime/test_water.py`), whose pages may connect and what a client can take (C7, C8: `test/backend/runtime/test_link.py`), a rehearsal (O9: `test/backend/runtime/test_rehearsal_v1.py`, `test/frontend/rehearsal/`), batching independence (S2: MOT-06), the handshake and close codes (C1-C3: DPR-06b, DPR-16a), the recording of versions (C5: DPR-08a), the heartbeat and the watchdog (B1, B2, S4: MOT-12, `test/backend/runtime/test_guard.py`, `test/backend/runtime/test_silence.py`), and that every message the runtime and the motion worker send in the end-to-end runs validates (E4: DPR-18a).

## 16. Rules, reasons and tests

| Rule | MUST | Reason (short) | Checked by |
|---|---|---|---|
| E1 | integer µs on monotonic clocks | no wall-clock jumps; exact arithmetic | schemas (integers); DPR-14 (no Date.now or time.time) |
| E2 | finite numbers, integers within 2^53 − 1 | JSON has no NaN; JavaScript precision | validators; tests in both languages |
| E3 | no file paths, no .py names | the runtime alone names files | schemas; schema lint and example scan tests |
| E4 | strict senders | faults show at their source | DPR-18a (end-to-end runs) |
| E5 | tolerant receivers | minor versions interoperate | validators' tolerant option; tests |
| C1 | `hello` first, within 2 s | role, version and session known before data | DPR-06b |
| C2 | major version 1, lower minor | both sides expect the same fields | DPR-06b |
| C3 | one motion client per session, of that session | one epoch writer; no stale worker | DPR-06b, DPR-16a |
| C4 | `welcome` gives session, epoch, world, device guarantees; a motion client with another world or experiment leaves | the worker starts in the right epoch and knows what gaps mean; the record names what ran | schema (role motion); DPR-06b; MOT-12 |
| C5 | a motion `hello` gives its versions, and what moves the agent | renderer and physics versions in every session record; a session can be run again | schema (role motion); DPR-08a, MOT-14 |
| C6 | only a monitor with the operator's token may send `command`; the token is written nowhere | whoever is connected could end a session, or open the valve | DPR-05b |
| C7 | a page of another origin than this computer's is not let in | any page that is open in a browser could hold up the samples | DPR-05b; DPR-16a |
| C8 | limits on connections, monitors, message sizes and on the messages a second that anybody may send; no more than the first problem of a message is looked for | nobody who is connected ends a session by it | DPR-05b |
| B1 | heartbeat on a 20 ms timer from both | watchdog margin ([section 6](#6-heartbeat)) | MOT-12 (gaps under 100 ms on a mock clock); DPR-18a |
| B2 | after 100 ms without a word of the motion client the valve is closed and the trial void; the motion client leaves after 2 s without a heartbeat, and until the session runs after 5 s | the picture stands still while the worker does (ADR-0002) | DPR-11 (ADR-0002 Validation 5); MOT-12 |
| T1 | `session.state` on change and every 100 ms with telemetry; `device` from `armed` on | control window at about 10 Hz; guarantee level for monitors | DPR-20 |
| T2 | a monitor is told every event of the session once, in order and numbered, those from before it came as well | every window shows the same; one that does not read costs nothing | DPR-20 |
| T3 | a monitor gets positions of the agent, at most 20 a second and the ends of its ways | a picture and a map without work for the stimulus window | DPR-20 |
| S1 | samples in order, each once, never dropped | ADR-0001 R1; displacement conserved | DPR-06b |
| S2 | send at once; batching changes nothing | arrival independence | MOT-06 (ADR-0001 Validation 7) |
| S3 | a gap becomes a `seq_gap` event | ADR-0002, Gaps | MOT-02 |
| S4 | without a sample for 1 s the valve is closed and the trial void; after 3 s the session ends | the picture stands still while the ball is silent (ADR-0002, Gaps) | DPR-11 |
| P1 | one pose per sample | a pose for every sample, whatever the frame rate | MOT-12, DPR-18a |
| P2 | poses before the events of their sample | ordered recording | MOT-12, DPR-07 |
| P3 | a pose batch never spans a world switch | coordinates belong to a world | schema (`world` required); TS-09 |
| V1 | events stamped with seq, epoch, t_dev, world | logs compared on stamps | schema; MOT-04, TS-14 |
| V2 | events in dispatch order | the event log is the comparison record | MOT-04, TS-13 |
| V3 | the zone events of a teleport or a switch carry its `cause` and the new epoch | not behaviour | MOT-04, TS-13, TS-09 |
| V4 | `task_end` comes last and ends the session | the worker knows when the experiment is over, the runtime ends sessions | TS-14 |
| V5 | what an operator caused has `source` `operator` | a person's doing is told from the experiment's; a session can be run again | TS-14 |
| R1 | render reports name their clock domain | two realms, two clocks | schema; REN-11 |
| R2 | no trial before `ready` and the self-test | no compile stalls; a checked clock | REN-8, REN-4 |
| R3 | frame batches of at most about 1 s, one world | bounded loss on a crash | REN-11 |
| R4 | the last frames are sent when the session is stopping | the record goes on to the end | REN-11 |
| R5 | a session whose picture is lost ends as `aborted`, and its open trial is void | the animal does not see what the record says | DPR-06c |
| Q1 | every request answered once, with `re` | pairs requests and outcomes | DPR-06b; DPR-05b |
| Q2 | errors report, and close only per the table | one bad message does not end a session | DPR-06b |
| O1 | a `command` is done as it was asked for, or not at all | without the part that is ignored it is another action | DPR-05b |
| O2 | the runtime does what concerns the log, the end and the outputs; the motion client the rest, its events before the answer | each acts on what is its own; the row stands behind what came of it | DPR-05b |
| O3 | what cannot be done now is refused at once | who asks means now; nothing piles up | DPR-05b |
| O4 | no request is sent twice by itself, no `id` is used twice at a time | nothing is done twice | DPR-05b |
| O5 | after 1 s without an answer: `no_answer`, never "it failed" | nobody knows whether it was done | DPR-05b |
| O6 | every request is recorded with its outcome | the session can be run again; a refusal is known | DPR-05b |
| O7 | what has waited for more than 3 s is not done, but for a note, a mark and the end | who asks means now | DPR-05b |
| O8 | water comes as it was asked for and within the rig's limits, or is refused; what came of it is said once, and not to the task | how much an animal has drunk can be relied on; a session can be run again | DPR-09 |
| O9 | only in a rehearsal somebody rolls the ball, for 0.5 s with each word; the walker gives way to a person; only there the picture is ahead of the poses | in a session only the animal moves the picture; nothing runs on for ever | `test/backend/runtime/test_rehearsal_v1.py`, `test/frontend/rehearsal/mouseLook.test.ts`, `test/frontend/scenes/v1Scene.test.ts` |

## 17. Sources

- [ADR-0001](../../docs/adr/0001-player-mover.md) at b96ad72: Terms (`:15`), R1 (`:38`), R3 (`:42-49`), R4 (`:51`), R6 (`:61`), R7 (`:63`), Validation 7 (`:89`).
- [ADR-0002](../../docs/adr/0002-task-engine-location.md) at b96ad72: Motion worker (`:43-47`), Clock and order (`:49`), Rig runtime and the 100 ms watchdog (`:51-56`), Stamps (`:60`), one task source (`:62`), code tasks and apply_seq (`:64`), Gaps and T_fault (`:66`), the budget of 12 actions (`:76`), Validation 5 (`:90`).
- [ADR-0003](../../docs/adr/0003-render-worker-priority.md) at b96ad72: 1a (`:44`), 1b (`:46`), 1c (`:48`), 1d (`:50`), Decision 3 (`:57`), Evidence 3 (`:107`).
- [Device protocol v1](../../docs/protocol/device-v1.md) (plan item DPR-01): sections 7.2 (the device sample), 8.2 and 8.3 (guarantee levels and session record), 11.1 and 11.3 (the golden lines behind the sample examples); rules H3 (gaps) and H6 (device time). Its heartbeat (H7, the runtime to a device every 100 ms) is a different heartbeat from this protocol's.
- The 2026-10 design review, whose working papers are not published: the protocol design (measurements, envelope and conventions, roles, handshake, close codes, epochs, clocks, error model, schema with Ajv 8.20); the backend design (two protocols, the task protocol and this link protocol, named and documented apart; at most 12 core messages); the phase-1 plan, items DPR-05a and DPR-05b and reconciliations R15 (heartbeat) and R16 (budget).
- Where this protocol departs from the design sketch, and why: 11 types instead of 42 (the budget); the motion worker owns the sample socket and consumes every sample once, so there is no per-frame inbox and no accumulating delta lane (ADR-0001 R1, ADR-0003 1a); a 20 ms heartbeat instead of 1 s (section 6); the protocol name `three-maze/link` instead of `three-maze/1.0` (backend-modules.md names the two protocols apart); no wall-clock anchor in `welcome` (E1; the session record keeps the start time, plan item DPR-08a); the session token is reserved, not yet checked (plan item DPR-16a).
