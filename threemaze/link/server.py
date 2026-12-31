"""The rig runtime's end of the link protocol three-maze/link v1 (protocol/v1/SPEC.md; plan item
DPR-06b): a WebSocket server on the loopback interface for the motion worker of the scene window
(role motion) and for monitors such as the control window (role monitor).

    server = LinkServer()
    port = await server.start()               # 127.0.0.1, a free port unless one is given
    session = Session(loop=asyncio.get_running_loop())
    session.configure(rig, ...)
    server.attach(session, world="hallway")   # the session's state and motion samples

With the rule ids of SPEC.md:
- handshake: hello first, within 2 s (C1); major version 1, the lower minor version (C2); one
  motion client per session, of that session (C3); a welcome with the session, the epoch, the
  world and the motion device's guarantee level, then session.state (C4); the hello's versions
  are logged for the session record (C5); a monitor that brings the operator's token may operate
  the session (C6), and the token goes no further than the check; a refused hello gets its error,
  then the close code of section 5 (Q1). A page of another origin than this computer's gets no
  WebSocket at all (C7);
- limits (C8): so many connections and monitors, so many bytes in a message, and so many messages a
  second of those that anybody may send. All of it is handled on the event loop that carries the
  samples and the heartbeats, and the picture stands still while that does (B2);
- samples: the session's motion samples, as the device's reader accepted and calibrated them, go
  to the motion client in seq order, each once, never dropped or merged (S1), as soon as they are
  there, up to 1000 in one sample.batch (S2). The queue in between (stream.py) raises a session
  alarm when the client falls behind, instead of dropping anything. Samples that arrive before the
  motion client connects wait for it;
- heartbeats every 20 ms to every client (B1); the motion client's heartbeats are counted and
  their gaps measured;
- silence (B2, S4; plan item DPR-11). Whatever the motion client says, the session's guard hears of
  it (threemaze/runtime/guard.py), which closes the valve on a thread of its own when nothing has come
  for 100 ms. The trial that is open then is void here, and so is one that began in the silence, however
  they end: the animal ran in front of a picture that stood still. The same holds when the ball is
  silent. The motion client is told nothing of it;
- a motion client that goes before the end of the session takes the picture and the task with it,
  and the picture of a scene that hardly draws any more stands still (R5): an alarm, and
  on_link_picture_lost tells whoever runs the session, as on_link_ball_lost does when no sample has
  come for T_fault (S4). A session that has ended says so, and why, to one that comes too late;
- received: pose.batch, event and render.report from the motion client go to the link log
  (log.py) with their receipt time, and to the session's recorder (threemaze/record/recorder.py,
  docs/data-format-v1.md): poses to pose.tsv, events to events.jsonl, frame and long-task reports
  to frames.tsv and longtasks.jsonl, the ready and clock reports to events.jsonl (ready also to the
  session record); the motion client's hello goes to the session record (C5). What arrives before
  the session is armed waits (MAX_EARLY messages) and is recorded once it is armed, after the
  armed state. An event of an older epoch than the latest is recorded and logged as stale
  and not passed on: the epoch, which the motion worker raises at every teleport or reset it
  applies (and which the runtime raises when it issues one, advance_epoch, for the code tasks of
  phase 2), replaces v0.3's filter for late positions (backend/src/main.py; ADR-0001 Terms; ADR-0002
  Code tasks). Non-stale events go to the listeners added with add_listener (on_link_event);
- an operator's commands (O1 to O8): a note, a mark, water and the end of the session are for the
  runtime to do or to refuse, every other action for the motion client, which gets it under an id of
  the runtime's own. Nothing waits for its answer meanwhile: it is matched to its request when it
  comes, and after answer_s the monitor is told that there was none. Nor does anything wait for the
  valve, which is asked in the same way (Session.reward, on_output). Every request is recorded with
  what became of it (Session.operator_request);
- a rehearsal (threemaze/runtime/rehearsal.py), in which somebody rolls the ball: an operator with the
  command `drive`, a person at the window of the stimulus and the walker, both in the heartbeats of the
  motion client. Each says ten times a second or more how it is to roll, and only the last word counts, so
  none of that is recorded, but what comes of it, the samples. In a session these commands are refused, and
  such a heartbeat is one like any other;
- errors (Q2): a frame that is not JSON gets bad_json, a message that does not validate gets
  bad_message with the path of its first problem, a type the client's role may not send gets
  not_permitted, and one that this server itself fails on gets internal; a message type, event kind
  or render-report kind of a later version is logged and ignored, and a request of an unknown type
  gets unknown_type (E5). None of these closes the connection after welcome. The first message of
  the motion client that does not validate, or that the recorder refuses, raises an alarm: the
  session's tables lack what it says;
- session.state to every client after welcome and on every change of the session's state, with
  the motion device's guarantee level from armed on, and, while a session is configured, every
  100 ms with its telemetry (T1; plan item DPR-20, telemetry.py). A client keeps at most one
  telemetry message in flight: one that does not read misses the next ones instead of piling
  them up. Meanwhile, once the session runs, an alarm says when the samples or the frames no longer
  come (_look_for_silence);
- to a monitor, each of these has besides what has happened since the one before (T2, feed.py), and
  where the agent has been (T3), the states that the session has entered and who has ended it. The
  last state is told once the end is through (below), which can wait for seconds for a motion client
  that hangs: until then a session that ran is `stopping`, and the messages go on. After the end they
  go on once a second: what is known of the valve can still change;
- when the session ends, every sample already received goes to the motion client first (the batch
  being sent included), which gets pose_wait_s to send the pose of the last one (rule P1: the
  session record has a pose for every sample), and FRAMES_WAIT_S to send the last frames, if the
  render host reports any (R4), then the final session.state, then its connection is closed with
  4004. An alarm says if those poses or frames have not come. The session waits for this before it
  closes its files (before_recording_closes), so the last poses, events and frames, and the alarms
  the end raises, are recorded;
  samples that can no longer go out (no motion client, arriving after the end, or in a batch that
  could not be sent) are counted as undelivered and raise an alarm;
- bounded waits: websockets waits for a socket's buffer to drain without a time limit, so a
  client that has stopped reading would hold up every send to it. The end of a session gives the
  last samples drain_timeout_s, and the final state and the close send_timeout_s each (the close
  also websockets' own close timeout); a motion client that takes nothing in that time is cut off
  (its connection aborted, with an alarm), and monitors get the final state without holding up
  the end. The server's close() is bounded the same way;
- the experiment's task, which the motion worker runs, comes as events too (V1 to V5, plan item
  TS-14), and so does what an operator has the motion worker do. They tell the telemetry where the
  task is. A reward that is asked for goes to the session (Session.reward); the end of the task is
  for whoever runs the session (process.py), as every event that is not stale is. The agent comes to
  another world only by a world_switch (P3): a message that names a world nobody switched to is
  recorded as it is, and raises an alarm, once for each world;
- one session at a time: once the end of a session is through, attach() takes the next one, with
  a fresh link log, epoch, motion client and sample stream, while monitors stay connected
  (section 7).

Nothing here answers a pose with a pose (v0.3 confirms the positions it receives), and nothing here
does motion arithmetic: the runtime sends displacements and the motion worker alone integrates them
(ADR-0001 R1). The session token and the launcher's list of origins are plan item DPR-16a; time.sync,
DPR-05b.
"""
import asyncio
import contextlib
import hmac
import itertools
import json
import logging
import math
import re
import threading
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from websockets.asyncio.server import Server, ServerConnection, serve
from websockets.exceptions import ConnectionClosed

from .. import __version__
from ..core.clock import SessionClock
from ..core.records import DeviceEvent, DeviceSample, StreamFault
from ..record.formats import PICTURE_LOST, RUNTIME_EVENTS, SAMPLES_SILENT, WORKER_SILENT
from .feed import Feed
from .log import LinkLog
from .receive import frames_ok, pose_batch_ok, read_frame, unknown_kind
from .stream import MAX_BATCH, SampleStream, backlog_limit
from .telemetry import FALLS_ON_US, FEW_FRAMES, FRAMES_SILENT_S, TELEMETRY_S, Telemetry
from .validate import HEARTBEAT_MS, LINK_SCHEMAS, WATCHDOG_MS, link_errors

log = logging.getLogger("threemaze.link")

PROTOCOL = "three-maze/link"
MAJOR, MINOR = 1, 0
HELLO_TIMEOUT_S = 2.0      # rule C1
DRAIN_TIMEOUT_S = 5.0      # how long the end of a session waits for the last samples to go out
SEND_TIMEOUT_S = 2.0       # how long the end of a session waits for a client to take a message
CLOSE_TIMEOUT_S = 2.0      # websockets' wait for the client's answer to a close
POSE_WAIT_S = 1.0          # how long the end of a session waits for the pose of the last sample
FRAMES_WAIT_S = 0.25       # ... and for the frames that the render host still holds
ANSWER_S = 1.0             # O5: how long the motion client has to answer a command
MAX_WAITING = 8            # O3: commands that the motion client has still to answer
SILENT_S = 0.5             # O3: when it has said nothing for so long, it is not asked for anything more
SILENCE_US = WATCHDOG_MS * 1000   # B2: a silence of the motion client longer than this voids a trial
LATE_S = 3.0               # O7: what has waited on its way for longer than this is not done any more
WAITED_US = 100_000        # O7: from so long on the record says how long a request has waited
MAX_CONNECTIONS = 32       # C8: at a time, those included that have not said hello
READ_SIZE = 256            # C8: bytes that one turn of the event loop takes from a connection
MAX_MESSAGE = 8192         # C8: bytes in one message, but for those of the motion client,
MAX_MOTION_MESSAGE = 1 << 20   # ... whose reports are longer
MAX_LOOKING_ON = 8         # C8: monitors that may not operate, at a time
TURN_S = 0.02              # C8: from one message to the next of those that anybody may send
MAX_EARLY = 10_000         # messages kept for the recorder until the session is armed
MAX_UNRECORDED_WARNINGS = 10   # messages the recorder refused, named in warning events
AFTER_THE_END = 10         # of so many telemetry messages one still goes to the monitors
_FINAL = ("complete", "aborted")
_CONFIGURED = ("configured", "armed", "running", "stopping")  # rule T1: telemetry in these

# What each role may send (SPEC.md section 2); hello only as the first message
_ALLOWED = {"motion": {"heartbeat", "pose.batch", "event", "render.report", "ack", "error"},
            "monitor": {"heartbeat", "command", "error"}}

# The actions of an operator that are not the motion client's (O2), and what the session's other
# states than running have to say to any (O3)
_WATER = ("reward", "prime")
_OF_A_REHEARSAL = ("drive", "walker")
_OWN_ACTIONS = ("note", "mark", "endSession", *_WATER, *_OF_A_REHEARSAL)
_PARTS = ("forward", "left", "turn")
_CAME_OF_WATER = ("valve", "water", "water_limits", "rewards_acknowledged")   # of the telemetry (O8)
_DONE_LATE = ("note", "mark", "endSession")   # O7
_NOT_RUNNING = {"idle": "No session is running.",
                "configured": "The session has not started yet.",
                "armed": "The session has not started yet.",
                "stopping": "The session is ending.",
                "complete": "The session has ended.",
                "aborted": "The session has ended."}
_NOBODY_KNOWS = "nobody knows whether this was done."   # O5: how every no_answer ends
_WHY_VOID = {WORKER_SILENT: "nothing was heard of the motion worker",
             SAMPLES_SILENT: "no sample came from the motion device",
             PICTURE_LOST: "its picture was lost"}
_NO_TOKEN = "0" * 32   # C6: stands where a client has sent the operator's token

# C7: programs, which name no origin, and the pages of this computer
_ORIGINS = (None, re.compile(r"file://|https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?"))

_COMMON = LINK_SCHEMAS["common.schema.json"]["$defs"]
_ID = re.compile(_COMMON["id"]["pattern"])
_REQUEST_ID = re.compile(_COMMON["request_id"]["pattern"])


def experiment_id(name: str) -> str:
    """C4: the name of an experiment's file as an id of the protocol, by the same rule as the motion
    client's (src/motion/link.ts, experimentId): a name may begin with a digit, or have a space."""
    if re.fullmatch(r"[A-Za-z][A-Za-z0-9_:-]{0,63}", name):
        return name
    return "x_" + re.sub(r"[^A-Za-z0-9_:-]", "_", name)[:62]
_POINTER = re.compile(_COMMON["pointer"]["pattern"])
_NOT_TEXT = re.compile(r"[/\\\x00-\x1f\x7f-\x9f\ud800-\udfff  ]")
_PY_NAME = re.compile(r"\.[Pp][Yy]([CcDdOoWw]?)(?![A-Za-z0-9_])")


def text(value: str) -> str:
    """A string the protocol's Text type admits: one line of at most 500 characters, without
    slashes, control characters or .py names (common.schema.json, rule E3), nor halves of a
    surrogate pair, which UTF-8 cannot encode."""
    clean = _NOT_TEXT.sub(" ", value)
    clean = _PY_NAME.sub(r" py\1", clean).strip()
    return (clean or "-")[:500]


def encode(message: dict[str, Any]) -> str:
    """One message as a text frame: compact JSON, no NaN or Infinity (rule E2); floats in their
    shortest round-trip form, so the receiver gets the sender's doubles exactly. In ASCII: a text of
    an operator may hold half of a surrogate pair, at which websockets would drop the connection."""
    return json.dumps(message, allow_nan=False, separators=(",", ":"))


class LinkProtocolError(Exception):
    """A message this server built does not validate (only with check_outgoing)."""


class _Connection(ServerConnection):
    """C8: a connection too many goes as soon as it is there. Thousands that open, or are given up,
    in one turn of the event loop would hold it up for longer than the watchdogs wait (B2). So would
    what one read brings, which websockets takes apart in one go: of the 64 KiB that asyncio reads on
    Windows, or the 256 elsewhere, every 6 bytes can be a ping."""

    def connection_made(self, transport: Any) -> None:
        if hasattr(transport, "_data"):    # the proactor loop's; the first read comes after this
            transport._data = bytearray(READ_SIZE)
        transport.max_size = READ_SIZE     # the selector loop's
        super().connection_made(transport)
        if len(self.server.handlers) > MAX_CONNECTIONS:
            transport.abort()


def _in_one_line(record: logging.LogRecord) -> bool:
    """The websockets package writes a traceback for every request that comes from a page of another
    origin, asks for no WebSocket or breaks off, and there may be thousands."""
    if record.msg == "opening handshake failed" and record.exc_info:
        record.msg, record.exc_info = f"{record.msg}: {record.exc_info[1]}", None
    return True


# Its warnings only: at DEBUG it writes down what it reads, the token of a hello with it (C6)
_websockets_log = logging.getLogger("websockets.server.link")
_websockets_log.setLevel(logging.WARNING)
_websockets_log.addFilter(_in_one_line)


@dataclass
class _Client:
    ws: ServerConnection
    id: str
    role: str
    hello: dict[str, Any]
    operator: bool = False         # it may send commands (C6)
    tasks: list[asyncio.Task] = field(default_factory=list)
    sent_heartbeats: int = 0
    heartbeats: int = 0
    missing_heartbeats: int = 0
    last_heartbeat_ns: int | None = None
    max_heartbeat_gap_ns: int = 0
    last_n: int | None = None
    last_seq: int | None = None
    epoch: int | None = None
    cut: bool = False              # aborted because it took no message within the time limit
    telemetry: asyncio.Task | None = None   # the telemetry message being sent to it
    telemetry_skipped: int = 0     # telemetry messages it missed while one was still being sent
    told: int = 0                  # a monitor: the number of the last event it was sent (T2)
    # From the time in its last message, on its own clock, to the receipt of it on the runtime's; and
    # the least that this ever was. What is above that the message has waited (O7)
    delay_us: int = 0
    least_delay_us: float = math.inf
    gone: asyncio.Event = field(default_factory=asyncio.Event)  # its handler has finished

    @property
    def looks_on(self) -> bool:
        return self.role == "monitor" and not self.operator

    def came(self, message: Mapping[str, Any], t_ns: int) -> None:
        self.delay_us = t_ns // 1000 - message["t"]
        self.least_delay_us = min(self.least_delay_us, self.delay_us)

    @property
    def waited_us(self) -> int:
        """How long its last message has waited on its way."""
        return int(self.delay_us - self.least_delay_us)


@dataclass
class _Request:
    """An operator's action that the motion client was asked to do, or the valve, until it is known
    what became of it."""
    client: _Client
    row: dict[str, Any]            # what events.jsonl will say of it, as far as it is known
    t_ns: int                      # when it came
    timer: asyncio.TimerHandle | None = None   # O5: the end of the motion client's time to answer
    given_up: bool = False         # ... has come: the monitor was told no_answer


class _News:
    """Tells a session's feed what the session itself records and the monitors are to know (T2). A
    listener of this one session."""

    def __init__(self, feed: Feed, telemetry: Telemetry, clock: SessionClock):
        self._feed, self._telemetry, self._clock = feed, telemetry, clock

    def on_session_event(self, session: Any, src: str, kind: str, t_host_ns: int,
                         data: Mapping[str, Any], seq: int | None) -> None:
        """An alarm, a warning of a device, or an operator's request with what became of it."""
        if kind == "alarm":
            about = next((data[name] for name in ("file", "device", "world") if name in data), None)
            said = {"source": data["source"], "reason": text(data["reason"]),
                    **({"code": data["code"]} if "code" in data else {}),
                    **({"about": text(about)} if about else {})}
        elif kind == "warning":
            said = {name: text(str(data[name])) for name in ("device", "code", "message")
                    if name in data}
        else:
            kind = "request"
            said = {name: data[name] for name in ("client", "id", "action", "apply_seq", "waited_us",
                                                  "outcome", "late") if name in data}
            for name, value in (("for_trial", data.get("trial")), ("seq", seq),
                                ("reason", data.get("reason") and text(data["reason"]))):
                if value is not None:
                    said[name] = value
        self._feed.tell(kind, said, t_host_ns, self._telemetry.task.get("trial"))

    def on_output(self, session: Any, output: Mapping[str, Any]) -> None:
        """What has become of a reward, as an event of kind output."""
        self._feed.event(output, self._clock.now_ns(), self._telemetry.task.get("trial"))


class LinkServer:
    def __init__(self, *, clock: Any = None, host: str = "127.0.0.1", port: int = 0,
                 hello_timeout_s: float = HELLO_TIMEOUT_S, heartbeat_s: float = HEARTBEAT_MS / 1000,
                 backlog: int | None = None, drain_timeout_s: float = DRAIN_TIMEOUT_S,
                 send_timeout_s: float = SEND_TIMEOUT_S, telemetry_s: float = TELEMETRY_S,
                 pose_wait_s: float = POSE_WAIT_S, answer_s: float = ANSWER_S,
                 operator_token: str | None = None, check_outgoing: bool = False):
        """operator_token: what a monitor's hello must bring for it to operate the session (C6);
        without one nobody may."""
        self.clock = clock if clock is not None else SessionClock()
        self.host = host
        self.port = port
        self.hello_timeout_s = hello_timeout_s
        self.heartbeat_s = heartbeat_s
        self.drain_timeout_s = drain_timeout_s
        self.send_timeout_s = send_timeout_s
        self.telemetry_s = telemetry_s
        self.pose_wait_s = pose_wait_s
        self.answer_s = answer_s
        self._operator_token = operator_token
        self.check_outgoing = check_outgoing   # validate every message sent (tests, rule E4)
        self._backlog = backlog
        self._server: Server | None = None
        self._numbers = itertools.count(1)
        self.clients: dict[str, _Client] = {}
        self.motion: _Client | None = None
        self.motion_hello: dict[str, Any] | None = None
        self.motion_gone = False
        self.session: Any = None
        self.motion_device: str | None = None
        self.world: str | None = None
        self._worlds: set[str] = set()   # those the session has come to
        self._pose_world: str | None = None   # that of last_pose
        self.state = "idle"
        self._state_ns = 0   # when the session entered it
        self._before_the_end = ("idle", None)   # what the clients are told until its end is through
        self.reason: str | None = None
        self.epoch = 0
        self.stream: SampleStream | None = None
        self.link_log = LinkLog()
        self.alarms: list[dict[str, Any]] = []
        self.listeners: list[Any] = []
        self.telemetry = Telemetry()
        self.feed = Feed()
        self.telemetry_sent = 0
        self._telemetry_task: asyncio.Task | None = None
        self.finished: asyncio.Event | None = None
        self.last_pose: dict[str, Any] | None = None
        self.counts = dict.fromkeys(
            ("poses", "pose_batches", "pose_order_errors", "events", "stale_events",
             "render_reports", "client_errors", "errors_sent", "unknown_ignored", "refused",
             "unrecorded"), 0)
        self._last_pose_seq: int | None = None
        self._last_stamp: dict[str, int] = {}   # of the last pose: seq, epoch, t_dev_us
        self._command_ids = itertools.count(1)
        self._waiting: dict[str, _Request] = {}   # by the id the motion client knows them by
        self._pouring: dict[int, _Request] = {}   # water, by its cmd_id
        self._ending = False   # an operator has ended the session, whose state will say so
        self._next_turn = 0.0   # C8, _in_turn(): on the event loop's clock
        self._closing = False
        self._pose_wanted: tuple[int, asyncio.Event] | None = None   # (seq, set when its pose came)
        self._is_lacking = False   # the tables lack a message of the motion client: an alarm said so
        self._was_late = False     # it was silent for a moment, and an alarm has said so
        self._heard_ns: int | None = None      # when it said something last, from its first heartbeat on
        self._has_begun = False    # the session runs: from now on a silence counts (B2)
        self._ball_since_ns: int | None = None   # since when the ball is silent, if it is
        self._silence: tuple[float, int] | None = None   # its last one: the end, ns, and how long, us
        self._void: set[int] = set()   # the trials that do not count
        self._has_frames = False   # the render host reports its frames
        self._last_frames: asyncio.Event | None = None   # set by the first report after `stopping`
        self._early: list[tuple[str, dict[str, Any], int, dict[str, Any]]] = []
        self._finished_sync = threading.Event()   # finished, for the session's thread
        self._finishing: asyncio.Task | None = None
        self._ended = False   # the final state went out: no sample can follow it
        self._handlers = {"heartbeat": self._on_heartbeat, "pose.batch": self._on_poses,
                          "event": self._on_event, "render.report": self._on_report,
                          "command": self._on_command, "ack": self._on_ack,
                          "error": self._on_client_error}

    # --- the server ---------------------------------------------------------------------------

    async def start(self, sock: Any = None) -> int:
        """Listen on host:port (port 0: a free one), or on `sock`, a socket already bound (the
        runtime's process binds its own, threemaze/runtime/process.py); returns the port."""
        self.finished = asyncio.Event()
        where = {"sock": sock} if sock is not None else {"host": self.host, "port": self.port}
        self._server = await serve(self._handle, origins=_ORIGINS, max_size=MAX_MESSAGE,
                                   create_connection=_Connection, logger=_websockets_log,
                                   compression=None, ping_interval=None,
                                   open_timeout=self.hello_timeout_s,
                                   close_timeout=CLOSE_TIMEOUT_S, **where)
        self.host, self.port = self._server.sockets[0].getsockname()[:2]
        self._telemetry_task = asyncio.get_running_loop().create_task(self._send_telemetry())
        log.info("link: listening on ws://%s:%d", self.host, self.port)
        return self.port

    @property
    def url(self) -> str:
        return f"ws://{self.host}:{self.port}"

    async def close(self) -> None:
        """Close every connection (1001, going away) and stop listening; a client that takes no
        message within the time limit is cut off."""
        self._closing = True
        if self._finishing is not None:
            await asyncio.shield(self._finishing)
        if self._telemetry_task is not None:
            self._telemetry_task.cancel()
            self._telemetry_task = None
        await asyncio.gather(*(   # together: each that takes nothing any more needs its time limit
            self._bounded(client, client.ws.close(1001, "the rig runtime is closing"),
                          "the 1001 close", self.send_timeout_s + CLOSE_TIMEOUT_S, alarm=False)
            for client in list(self.clients.values())))
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()
            self._server = None
        self.link_log.close()

    def add_listener(self, listener: Any) -> None:
        """listener.on_link_hello(server, role, hello data, t_ns) for every client welcomed,
        listener.on_link_event(server, message, t_ns) for every event that is not stale,
        listener.on_link_report(server, report data, t_ns) for every render report,
        listener.on_link_end(server, reason) when an operator ends the session, which whoever runs
        it then does, listener.on_link_picture_lost(server, why) when the motion client goes before
        the session has ended, or the scene of a running one hardly draws any more,
        listener.on_link_ball_lost(server, why) when its samples have stayed away for T_fault, and
        listener.on_link_alarm(server, alarm) for every alarm, where it has them; on the event
        loop."""
        self.listeners.append(listener)

    def _tell(self, method: str, *args: Any) -> int:
        """Returns how many listeners have it and did not fail."""
        heard = 0
        for listener in list(self.listeners):
            call = getattr(listener, method, None)
            if call is not None:
                try:
                    call(self, *args)
                    heard += 1
                except Exception:  # noqa: BLE001 - one listener must not stop the others
                    log.exception("link: listener %r failed in %s", listener, method)
        return heard

    # --- the session --------------------------------------------------------------------------

    def attach(self, session: Any, *, world: str) -> None:
        """Serve `session`, a configured session that runs on this server's event loop
        (Session(loop=...); ValueError otherwise): its state, its motion samples, the epoch from
        0, in world `world`, the one it starts in. Called on the event loop.

        One session at a time: the next one is attached once the end of this one is through
        (`finished`), and starts afresh (link log, epoch, motion client, sample stream); monitors
        stay connected."""
        if not _ID.search(world):
            raise ValueError(f"world {world!r} is not an id of the link protocol")
        # The session hands its transitions and records to its own loop, and the sample stream's
        # asyncio objects belong to this one: they must be the same (asyncio is not thread-safe)
        if getattr(session, "loop", None) is not asyncio.get_running_loop():
            raise ValueError("the session must run on the link server's event loop"
                             " (Session(loop=asyncio.get_running_loop()))")
        if self.session is not None and (self._finishing is None or not self._finishing.done()):
            raise ValueError(f"the server serves session {self.session.session_id} until its end"
                             " is through")
        device = session.motion_link_device()
        if device is None:  # a configured session whose motion device states its level (C4)
            raise ValueError("the session is not configured, or its motion device does not state"
                             " its guarantee level")
        if self.session is not None:  # nothing of the session before carries over
            self.link_log.close()
            self.link_log = LinkLog()
            self._early = []
            self.finished = asyncio.Event()
            self.motion = self.motion_hello = self.last_pose = self._last_pose_seq = None
            self.motion_gone = self._ended = self._ending = False
            self._last_stamp = {}
            self._pouring = {}
            self._finishing = None
            self.state, self.reason = "idle", None
            self._pose_wanted = self._last_frames = None
            self._has_frames = self._is_lacking = self._was_late = self._has_begun = False
            self._heard_ns = self._ball_since_ns = self._silence = None
            self._void = set()
            self._finished_sync = threading.Event()
        self.session, self.world, self.epoch = session, world, 0
        self._worlds = {world}
        self.motion_device = session.rig.bindings["motion"]
        self.telemetry = Telemetry(device.get("period_us"),
                                   sees_losses=device.get("completeness") != "received",
                                   records_licks="lick" in session.rig.bindings)
        self.feed = Feed()   # of which the monitors have had nothing: the state below tells them so
        limit = self._backlog or backlog_limit(device.get("period_us"))
        self.stream = SampleStream(limit=limit, on_alarm=self._alarm)
        session.add_listener(self)
        session.add_listener(_News(self.feed, self.telemetry, self.clock))
        self._state_ns = session.history[-1].t_ns
        self._set_state(session.state.value, session.abort_reason)

    def advance_epoch(self, epoch: int) -> None:
        """The runtime issued a teleport or reset with this epoch: from now on, events of a lower
        epoch are stale (ADR-0002, Code tasks: phase 2). What an operator does needs no call: the
        motion worker's events bring its epoch."""
        self.epoch = max(self.epoch, epoch)

    def on_session_state(self, session: Any, transition: Any) -> None:
        """Session listener: every transition, on the event loop."""
        if session is self.session:  # not an earlier session's
            if self._early and session.recorder is not None:  # armed: what came before
                self._record_early(session.recorder)
            self._state_ns = transition.t_ns
            self._set_state(transition.target.value, transition.reason)

    def before_recording_closes(self, session: Any, timeout_s: float) -> None:
        """Session listener, on the thread that ends the session, before it closes its files: wait,
        at most timeout_s, until the end of the session on the link is through (the last samples,
        their poses, the final state), so that what the motion client sends until then, and the
        alarms the end raises, are recorded. Not on the event loop's thread, whose end could then
        never come."""
        if session is not self.session or self.finished is None:
            return
        loop = getattr(session, "loop", None)
        if loop is None or loop.is_closed() or not loop.is_running():
            return  # nothing would end the session on the link
        try:
            asyncio.get_running_loop()
            return  # on an event loop's thread: waiting here would hold the end up
        except RuntimeError:
            pass
        if not self._finished_sync.wait(timeout_s):
            log.warning("link: the end of session %s took longer than %g s; what the motion"
                        " client sends from now on may come after the files are closed",
                        session.session_id, timeout_s)

    def on_device_batch(self, session: Any, device: str, records: list) -> None:
        """Session listener: the records of one read of a device, on the event loop, in order."""
        if session is not self.session or device != self.motion_device or self.stream is None:
            return
        samples = [r for r in records if type(r) is DeviceSample]
        if samples:
            self._begins()
            if self._ball_since_ns is not None:   # it is heard again
                self._was_silent(SAMPLES_SILENT, self._ball_since_ns, samples[0].t_host_ns)
                self.session.guard.let_open(SAMPLES_SILENT)
                self._ball_since_ns = None
            self.telemetry.on_samples(samples)
            self.stream.push(samples)
            if self._ended:  # after the final state no sample may go out: reported, not kept
                self.stream.abandon("they arrived after the end of the session was sent")
        self.telemetry.on_licks(r for r in records if type(r) is DeviceEvent and r.kind == "lick")
        for record in records:
            if type(record) is StreamFault:
                self.telemetry.on_fault()
                self._alarm(f"the motion device's stream failed: {record.reason}",
                            {"code": "stream_failed", "device": device})

    def on_output(self, session: Any, output: dict[str, Any]) -> None:
        """Session listener: what came of a reward or a flush, as the data of an event of kind
        output, on the event loop."""
        if session is self.session:
            self._answer_water(output)

    def _set_state(self, state: str, reason: str | None) -> None:
        if state == self.state and reason == self.reason:
            return
        now = self.clock.now_ns()
        if state == "running":
            self._begins()
        elif self._has_begun:
            self._last_silences(now)
        if state in _FINAL and self.state not in _FINAL:
            self._before_the_end = ("stopping" if self.state == "running" else self.state,
                                    reason or self.reason)
        self.state, self.reason = state, reason
        if self.session is not None and self.session.files is not None:  # from armed on
            self.link_log.open(self.session.files)
        self.link_log.write(now, "session_state", state=state, reason=reason)
        if state in _FINAL:
            if self._finishing is None:
                self._finishing = asyncio.get_running_loop().create_task(self._finish())
            return
        if state == "stopping" and self._has_frames:
            self._last_frames = asyncio.Event()
        self._broadcast_state()

    async def _finish(self) -> None:
        """S1 to the end: every sample already received goes to the motion client before the
        final state; then 4004 closes the motion client's connection (section 5). Each wait is
        bounded (see the module docstring), so a client that has stopped reading holds up
        neither the end of the session nor the server's close."""
        stream, served = self.stream, self.motion is not None
        if stream is not None and stream.pending:  # waiting, or in a batch still being sent
            if self.motion is not None:
                await stream.drained(self.drain_timeout_s)
            if self.motion is not None:
                stream.abandon("the motion client did not take the last samples within"
                               f" {self.drain_timeout_s:g} s of the session's end")
            else:  # or it went while the end waited for it
                stream.abandon("the session ended without a motion client")
        if self.motion is not None and not self.motion.cut and stream is not None \
                and stream.last_sent_seq is not None:
            await self._poses_up_to(stream.last_sent_seq, self.motion)
        if self.motion is not None and self._last_frames is not None:
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(self._last_frames.wait(), FRAMES_WAIT_S)
        self._ended = True
        motion = self.motion
        self._tell_monitors()   # they stay connected; one that does not read waits
        if motion is not None:  # the final state, then the 4004 close
            frame = self._encode(self._state_message())
            if await self._bounded(motion, self._send_frame(motion, frame), "the final state",
                                   self.send_timeout_s, alarm=True):
                await self._bounded(motion, motion.ws.close(4004, "the session ended"),
                                    "the 4004 close", self.send_timeout_s + CLOSE_TIMEOUT_S,
                                    alarm=False)
            # Its handler settles a batch still in flight (sent or undelivered) before the stream's
            # record below is written
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(motion.gone.wait(), self.send_timeout_s)
        self._give_up_waiting("The session ended without an answer of the motion worker")
        for request in self._pouring.values():   # which the end of the session has answered before
            self._tell_later(request.client, self._conclude(
                request.row, request.t_ns, "no_answer",
                f"The session ended without an answer of the valve: {_NOBODY_KNOWS}"))
        if self._early:  # the session ended before it was armed: they are in its link log only
            self._unrecorded(f"{len(self._early)} messages of the motion client arrived before the"
                             " session was armed, which it never was", self._early)
        if served and self._last_frames is not None and not self._last_frames.is_set():
            self._alarm("the render host sent no frames at the end of the session: frames.tsv may"
                        " lack the last second", {"code": "last_frames_missing"})
        if stream is not None:
            last, sent = self._last_pose_seq, stream.last_sent_seq
            if served and sent is not None and last != sent:  # else its going said so
                poses, known = " sent no pose", {}
                if last is not None:
                    poses, known = f"'s last pose is that of sample {last}", {"last_pose_seq": last}
                self._alarm(f"the motion client{poses}, but it was sent samples up to {sent}: what"
                            " the agent and the task did at those without a pose is not recorded",
                            {"code": "last_poses_missing", **known, "up_to_seq": sent})
            self.link_log.write(self.clock.now_ns(), "stream_end", **stream.stats())
        self._tell_monitors()   # of the alarms of the end
        self.link_log.close()
        if self.finished is not None:
            self.finished.set()
        self._finished_sync.set()

    async def _poses_up_to(self, seq: int, client: _Client) -> bool:
        """P1 at the end: wait at most pose_wait_s for the pose of sample seq, the last one sent,
        unless the motion client goes first."""
        if self._last_pose_seq == seq:
            return True
        arrived = asyncio.Event()
        self._pose_wanted = (seq, arrived)
        waits = [asyncio.ensure_future(arrived.wait()), asyncio.ensure_future(client.gone.wait())]
        loop = asyncio.get_running_loop()
        began = loop.time()
        try:
            await asyncio.wait(waits, timeout=self.pose_wait_s,
                               return_when=asyncio.FIRST_COMPLETED)
        finally:
            for wait in waits:
                wait.cancel()
            self._pose_wanted = None
        if arrived.is_set():
            return True
        self.link_log.write(self.clock.now_ns(), "poses_missing", up_to_seq=seq,
                            last_pose_seq=self._last_pose_seq,
                            waited_s=round(loop.time() - began, 3),
                            client_gone=client.gone.is_set())
        log.warning("link: no pose of sample %d at the session's end (last pose: sample %s)", seq,
                    self._last_pose_seq)
        return False

    def device_entry(self) -> dict[str, Any] | None:
        return self.session.motion_link_device() if self.session is not None else None

    @property
    def _told_state(self) -> tuple[str, str | None]:
        """The state and its reason as the clients are told them: the end is one once it is through
        (_finish). Until then poses, events and alarms still come, and who heard of the end would
        not wait for them. One that never ran is not said to be stopping, by which a launcher knows
        that it has."""
        return (self._before_the_end if self.state in _FINAL and not self._ended
                else (self.state, self.reason))

    def _state_message(self, telemetry: bool = False) -> dict[str, Any]:
        """session.state; with telemetry, the session's numbers too (in a configured state)."""
        state, reason = self._told_state
        data: dict[str, Any] = {"state": state}
        session = self.session
        if session is not None and state != "idle":
            data["session"] = session.session_id
            task = getattr(session, "task", None)
            if task is not None:
                data["experiment"] = experiment_id(task.ref)
            if session.is_rehearsal:
                data["rehearsal"] = True
                driver = session.ball and session.ball.driver
                if driver and state == "running":
                    data["driver"] = driver
            if reason and state in ("stopping", "aborted"):
                data["reason"] = text(reason)
            if state not in ("configured",):
                device = self.device_entry()
                if device is not None:
                    data["device"] = device
            if telemetry and state in _CONFIGURED:
                data["telemetry"] = self._telemetry()
        return self._message("session.state", data)

    def _monitor_frames(self, positions: Sequence[Mapping[str, Any]] = ()
                        ) -> Callable[[_Client], str]:
        """session.state as monitors get it, for each of them: with the events it has not had (T2)."""
        message, session = self._state_message(), self.session
        if session is not None and self.state != "idle":
            data = message["data"]
            data["telemetry"] = self._telemetry()   # after the end too: these are the last numbers
            data["scene"] = ("gone" if self.motion_gone else "absent" if self.motion is None
                             else "ready" if self.telemetry.is_ready else "loading")
            data["states"] = [   # the session, on a thread of its own, may be further already
                {"state": step.target.value, "t_us": step.t_ns // 1000,
                 **({"reason": text(step.reason)} if step.reason else {})}
                for step in session.history if step.t_ns <= self._state_ns
                and (self._ended or step.target.value not in _FINAL)]
            devices = session.rig.devices
            port = devices[self.motion_device].config.get("port")
            for name, value in (("port", port if _ID.search(port or "") else None),
                                ("simulated", [role for role, device in session.rig.bindings.items()
                                               if devices[device].driver == "simulated"]),
                                ("ended_by", self.state in ("stopping", *_FINAL) and session.ended_by),
                                ("positions", positions)):
                if value:
                    data[name] = value
        whole = self._encode(message)
        made: dict[int, str] = {}   # by the number of the last event that a monitor has had

        def frame(client: _Client) -> str:
            told, client.told = client.told, self.feed.last
            if told not in made:
                events = self.feed.after(told)
                made[told] = f'{whole[:-2]},"events":[{",".join(events)}]}}}}' if events else whole
                if events and self.check_outgoing:
                    self._encode(json.loads(made[told]))
            return made[told]

        return frame

    def _tell_monitors(self) -> None:
        """The session's state and what is new, to every monitor at once."""
        frame = self._monitor_frames(self.telemetry.take_positions())
        loop = asyncio.get_running_loop()
        for client in list(self.clients.values()):
            if client.role == "monitor":
                client.tasks.append(loop.create_task(self._send_frame(client, frame(client))))

    def _telemetry(self) -> dict[str, Any]:
        """The session's telemetry (telemetry.py); empty before the session is armed."""
        session = self.session
        if self.state == "configured":
            return {}
        device = session.inputs.get("motion")
        streaming = getattr(device, "streaming", self.state == "running")
        pose = self.last_pose and {**self.last_pose, "world": self._pose_world}
        numbers = self.telemetry.snapshot(self.clock.now_ns(), device=device,
                                          streaming=bool(streaming), recorder=session.recorder,
                                          pose=pose)
        if session.water is not None:
            numbers.update(session.water.telemetry())
            limits = session.water.limits()
            if limits is not None:
                numbers["water_limits"] = limits
        return numbers

    async def _send_telemetry(self) -> None:
        """T1: every telemetry_s, while a session is configured, session.state with telemetry to
        every client, to the motion client without what became of the water, and more seldom to
        monitors once it has ended; a client that has not taken the previous one misses this one."""
        loop = asyncio.get_running_loop()
        due = loop.time()
        for tick in itertools.count():
            due += self.telemetry_s
            now = loop.time()
            if due < now - self.telemetry_s:  # the loop was held up: no burst to catch up
                due = now
            await asyncio.sleep(max(0.0, due - now))
            if self.state == "running":
                self._look_for_silence()
            positions = self.telemetry.take_positions()
            if self.state == "idle" or (self._ended and tick % AFTER_THE_END) or not self.clients:
                continue
            try:
                to_monitor = self._monitor_frames(positions)
                to_motion = None if self.state in _FINAL else self._encode(
                    self._without_water(self._state_message(telemetry=True)))
                for client in list(self.clients.values()):
                    if client.telemetry is not None and not client.telemetry.done():
                        client.telemetry_skipped += 1
                    elif client.role == "monitor":
                        client.telemetry = loop.create_task(
                            self._send_frame(client, to_monitor(client)))
                    elif to_motion is not None:
                        client.telemetry = loop.create_task(self._send_frame(client, to_motion))
            except Exception:  # noqa: BLE001 - the next one may go out; the link goes on
                log.exception("link: telemetry not sent")
                continue
            self.telemetry_sent += 1

    @staticmethod
    def _without_water(message: dict[str, Any]) -> dict[str, Any]:
        """session.state for the motion client, which is not told what became of a reward (O8)."""
        data = message["data"]
        numbers = {name: number for name, number in data["telemetry"].items()
                   if name not in _CAME_OF_WATER}
        return {**message, "data": {**data, "telemetry": numbers}}

    # --- silence (rules B2, S4, R5; threemaze/runtime/guard.py closes the valve) -------------------

    def _look_for_silence(self) -> None:
        """Alarms for what no longer comes, unless an alarm has said why: that the device's stream
        has failed, or that the motion client has gone, and the render host with it. And the trial that
        is open meanwhile does not count."""
        now, motion = self.clock.now_ns(), self.motion
        silent_us = 0 if self._heard_ns is None else (now - self._heard_ns) // 1000
        if silent_us > SILENCE_US:
            self._void_open(WORKER_SILENT, silent_us)
        # Its heartbeats come in one queue with all it sends: if they are late although it is heard, the
        # runtime is behind, as after thousands of events at one sample
        is_behind = (motion is not None and motion.last_heartbeat_ns is not None
                     and silent_us <= SILENCE_US
                     and now - motion.last_heartbeat_ns > SILENCE_US * 1000)
        for name in self.telemetry.gone_silent(self.telemetry_s, is_behind):
            if name == "samples":
                self._ball_since_ns = (self.telemetry.sampled_ns
                                       or now - round(self.telemetry.samples_silent_s * 1e9))
                self.session.guard.keep_closed(SAMPLES_SILENT)
                self._void_open(SAMPLES_SILENT, (now - self._ball_since_ns) // 1000)
                if not self.telemetry.fault:
                    self._alarm("the motion device has sent no sample for"
                                f" {self.telemetry.samples_silent_s:g} s: the agent stands still, and"
                                " the task's timers wait",
                                {"code": "samples_silent", "device": self.motion_device})
            elif name == "ball":
                self._tell("on_link_ball_lost", "the motion device has sent no sample for"
                                                f" {self.telemetry.ball_lost_s:g} s")
            elif name == "frames" and self.motion is not None:
                why = (f"the scene has reported fewer than {FEW_FRAMES} frames in"
                       f" {FRAMES_SILENT_S:g} s: its picture stands still, or its window is hidden")
                self._alarm(why, {"code": "picture_still"})
                self._void_open(PICTURE_LOST)
                self._tell("on_link_picture_lost", why)

    def _begins(self) -> None:
        """The session runs: with its first samples or, if these come later, its state. That is told once it
        is on the disk, and the first trial can have begun by then. What was silent before, while the
        scene was loading, does not count."""
        if not self._has_begun and self.state in ("armed", "running"):
            self._has_begun = True
            if self._heard_ns is not None:
                self._heard_ns = self.clock.now_ns()

    def _heard(self, t_ns: int) -> None:
        """The motion client has said something, whatever it is: also what it had said before, if the
        runtime is behind with it."""
        since, self._heard_ns = self._heard_ns, t_ns
        if since is not None and self._has_begun and t_ns - since > SILENCE_US * 1000:
            self._was_silent(WORKER_SILENT, since, t_ns)
        if self.session.guard is not None:   # once a trial that is void can get no water any more
            self.session.guard.heard(t_ns)

    def _was_silent(self, reason: str, since_ns: int, now_ns: int, is_end: bool = False) -> None:
        """A silence is over, or the session (is_end)."""
        lasted_us, task = (now_ns - since_ns) // 1000, self.telemetry.task
        said = {"of": reason.partition("_")[0], "lasted_us": lasted_us,
                **({"trial": task["trial"]} if "trial_since_us" in task else {})}
        self._record_own("silence", said, now_ns)
        self._void_open(reason, lasted_us)
        if reason == SAMPLES_SILENT:
            return
        self._silence = (math.inf if is_end else now_ns, lasted_us)
        if not self._was_late:
            self._was_late = True
            self._alarm(f"nothing was heard of the motion worker for {lasted_us // 1000} ms: one of the"
                        " two programs got no processor, or had too much to do. The picture stood still"
                        " meanwhile, so a trial that was open does not count, and the valve was kept"
                        " closed. events.jsonl has every such silence",
                        {"code": "worker_late", "gap_ms": lasted_us // 1000})

    def _last_word(self, now_ns: int) -> None:
        """The motion client says nothing more: the session ends, or it has gone. From then on it is not
        silent but away, for which nobody has to look to the computer."""
        since, self._heard_ns = self._heard_ns, None
        if since is not None and now_ns - since > SILENCE_US * 1000:
            self._was_silent(WORKER_SILENT, since, now_ns, is_end=True)

    def _last_silences(self, now_ns: int) -> None:
        """The session ends, and with it what is silent."""
        self._last_word(now_ns)
        if self._ball_since_ns is not None:
            self._was_silent(SAMPLES_SILENT, self._ball_since_ns, now_ns, is_end=True)
            self._ball_since_ns = None
        self._has_begun = False

    def _late_us(self, t_dev_us: int, now_ns: int) -> int:
        """How long ago the sample of this time was taken, if that was in a silence of the motion client,
        and more than SILENCE_US before its end; else 0. Such samples are applied only when the client is
        back, whenever the runtime has read them."""
        if self._silence is None or self.last_pose is None:
            return 0
        taken_us = self.telemetry.taken_us(t_dev_us)
        return now_ns // 1000 - taken_us if self._silence[0] / 1000 - taken_us > SILENCE_US else 0

    def _void_open(self, reason: str, silent_us: int | None = None) -> None:
        task = self.telemetry.task
        if "trial_since_us" in task:
            self._void_trial(task["trial"], reason, silent_us)

    def _void_trial(self, trial: int, reason: str, silent_us: int | None) -> None:
        """This trial does not count, however it ends. Told once, with the first reason: to the record,
        to the monitors, and then to the valve, which gives no more water for it."""
        session = self.session
        if trial in self._void or session.recorder is None:
            return
        self._void.add(trial)
        why = (f"Trial {trial} does not count: {_WHY_VOID[reason]}"
               + ("." if silent_us is None else f" for {silent_us / 1e6:.1f} s."))
        log.warning("session %s: %s", session.session_id, why)
        now, stamp = self.clock.now_ns(), {**self._last_stamp, "world": self._pose_world}
        void = {"trial": trial, "reason": reason,
                **({} if silent_us is None else {"silent_us": silent_us})}
        self._record_own("trial_void", void, now, **stamp)
        self.feed.event({"kind": "trial_void", **stamp, **void}, now,
                        self.telemetry.task.get("trial"))
        if session.water is not None:
            session.water.void(trial, why)

    def _broadcast_state(self) -> None:
        if not self.clients:
            return
        self._tell_monitors()
        if self.motion is not None:
            frame = self._encode(self._state_message())
            self.motion.tasks.append(
                asyncio.get_running_loop().create_task(self._send_frame(self.motion, frame)))

    # --- messages -----------------------------------------------------------------------------

    def _message(self, kind: str, data: dict[str, Any], *, rid: str | None = None,
                 re_id: str | None = None) -> dict:
        message: dict[str, Any] = {"type": kind, "t": self.clock.now_ns() // 1000}
        if rid is not None:
            message["id"] = rid
        if re_id is not None:
            message["re"] = re_id
        message["data"] = data
        return message

    def _encode(self, message: dict[str, Any]) -> str:
        if self.check_outgoing:
            problems = link_errors(message)
            if problems:
                raise LinkProtocolError(f"{message['type']}: {problems}")
        return encode(message)

    async def _send(self, ws: ServerConnection, message: dict[str, Any]) -> None:
        await ws.send(self._encode(message))

    async def _send_frame(self, client: _Client, frame: str) -> None:
        try:
            await client.ws.send(frame)
        except ConnectionClosed:
            pass

    async def _bounded(self, client: _Client, action: Any, what: str, limit_s: float, *,
                       alarm: bool) -> bool:
        """Await a send to `client`, or its close, for at most limit_s; True if it completed. A
        client that took nothing in that time is cut off: its connection is aborted, since
        websockets waits for the socket's buffer to drain without a time limit."""
        try:
            await asyncio.wait_for(action, limit_s)
            return True
        except asyncio.TimeoutError:
            client.cut = True
            reason = f"{client.id} took no message within {limit_s:g} s ({what}): cut off"
            self.link_log.write(self.clock.now_ns(), "cut", client=client.id, waiting_for=what)
            if alarm:
                self._alarm(reason, {"code": "scene_cut_off", "client": client.id})
            else:
                log.warning("link: %s", reason)
            client.ws.transport.abort()
            return False

    def _error(self, code: str, message: str, *, re_id: str | None = None,
               path: str | None = None) -> dict[str, Any]:
        data: dict[str, Any] = {"code": code, "message": text(message)}
        if path and _POINTER.search(path):
            data["path"] = path
        self.counts["errors_sent"] += 1
        if re_id is not None and not _REQUEST_ID.search(re_id):
            re_id = None
        return self._message("error", data, re_id=re_id)

    async def _refuse(self, ws: ServerConnection, number: int, code: str, message: str,
                      close_code: int, re_id: str | None = None, path: str | None = None) -> None:
        message = text(self._without_token(message))
        self.counts["refused"] += 1
        self.link_log.write(self.clock.now_ns(), "refused", connection=number, code=code,
                            message=message, close_code=close_code)
        log.warning("link: connection %d refused (%s): %s", number, code, message)
        try:
            await self._send(ws, self._error(code, message, re_id=re_id, path=path))
            await ws.close(close_code, code)
        except ConnectionClosed:
            pass

    # --- connections --------------------------------------------------------------------------

    async def _in_turn(self) -> None:
        """C8: what anybody may say, a hello and the messages of a monitor without the token, comes
        one after another, so many a second. All at once, or without an end, it would hold up the
        samples and the heartbeats."""
        now = asyncio.get_running_loop().time()
        self._next_turn = max(self._next_turn + TURN_S, now)
        await asyncio.sleep(self._next_turn - now)

    async def _handle(self, ws: ServerConnection) -> None:
        number = next(self._numbers)
        client = await self._handshake(ws, number)
        if client is None:
            return
        loop = asyncio.get_running_loop()
        try:
            client.tasks.append(loop.create_task(self._heartbeat(client)))
            if client.role == "motion":
                client.tasks.append(loop.create_task(self._send_samples(client)))
            await self._receive(client)
        finally:
            await self._gone(client)

    async def _handshake(self, ws: ServerConnection, number: int) -> _Client | None:
        try:
            frame = await asyncio.wait_for(ws.recv(), self.hello_timeout_s)
            came_ns = self.clock.now_ns()
        except asyncio.TimeoutError:
            self.counts["refused"] += 1
            self.link_log.write(self.clock.now_ns(), "refused", connection=number, code="no_hello",
                                close_code=4000)
            await ws.close(4000, f"no hello within {self.hello_timeout_s:g} s")
            return None
        except ConnectionClosed:
            return None
        await self._in_turn()
        message, issues = read_frame(frame, ("hello",))
        if issues:  # C1: anything before hello gets bad_message, then 4000
            [(path, keyword, words)] = issues
            # C6: the validator's words repeat what was sent, which may be a token with a slip
            problem = words if keyword == "json" else f"{keyword} at {path or 'its top'}"
            await self._refuse(ws, number, "bad_message",
                               f"the first message must be a valid hello: {problem}", 4000,
                               path=path)
            return None
        if message["type"] != "hello":
            await self._refuse(ws, number, "bad_message",
                               f"the first message must be hello, not {message['type']}", 4000)
            return None
        # C6: neither token of a hello is written down, nor the operator's in a place that it is not for
        token = message["data"].pop("operator_token", None)
        message["data"].pop("token", None)
        message = json.loads(self._without_token(encode(message)))
        rid, data = message["id"], message["data"]
        major, minor = (int(part) for part in data["version"].split("."))
        if major != MAJOR:
            await self._refuse(ws, number, "version_mismatch",
                               f"hello asked for version {data['version']}; this runtime speaks"
                               f" {MAJOR}.{MINOR}", 4002, re_id=rid)
            return None
        role = data["role"]
        if role == "motion":
            session_id = self.session.session_id if self.session is not None else None
            if session_id is None or self.state in ("idle",) + _FINAL:
                why = "no session is running here" if self.state not in _FINAL else (
                    f"the session is {self.state}" + (f": {self.reason}" if self.reason else ""))
                await self._refuse(ws, number, "session_mismatch", why, 4005, re_id=rid)
                return None
            if data["session"] != session_id:
                await self._refuse(ws, number, "session_mismatch",
                                   f"the session here is {session_id}, not {data['session']}",
                                   4005, re_id=rid)
                return None
            if self.motion is not None or self.motion_gone:
                why = ("the session has a motion client" if self.motion is not None else
                       "the session's motion client has gone; resuming is not supported yet")
                await self._refuse(ws, number, "role_conflict", why, 4003, re_id=rid)
                return None
            ws.protocol.max_size = MAX_MOTION_MESSAGE
        operator = (role == "monitor" and None not in (token, self._operator_token)
                    and hmac.compare_digest(token.encode(), self._operator_token.encode()))
        client = _Client(ws, f"{role}-{number}", role, message, operator)
        client.came(message, came_ns)
        if client.looks_on and sum(c.looks_on for c in self.clients.values()) >= MAX_LOOKING_ON:
            await self._refuse(ws, number, "refused", f"{MAX_LOOKING_ON} monitors look on already",
                               1013, re_id=rid)
            return None
        welcome = {"protocol": PROTOCOL, "version": f"{MAJOR}.{min(minor, MINOR)}", "role": role,
                   "client_id": client.id, "runtime": {"impl": "threemaze", "version": __version__},
                   "heartbeat_ms": HEARTBEAT_MS, "watchdog_ms": WATCHDOG_MS, "epoch": self.epoch}
        if self.session is not None and self.state != "idle":
            welcome["session"] = self.session.session_id
        if role == "motion":
            welcome["world"] = self.world
            welcome["device"] = self.device_entry()
        else:
            welcome["operator"] = operator
        now = self.clock.now_ns()
        self.link_log.write(now, "hello", client=client.id, message=message)
        try:
            await self._send(ws, self._message("welcome", welcome, re_id=rid))
            await ws.send(self._encode(self._state_message()) if role == "motion"
                          else self._monitor_frames()(client))
        except ConnectionClosed:
            return None
        self.clients[client.id] = client
        if role == "motion":
            self.motion = client
            self.motion_hello = message
            client_hello = getattr(self.session, "client_hello", None)
            if client_hello is not None:  # C5: the versions go to the session record
                try:
                    client_hello(data, now)
                except Exception:  # noqa: BLE001 - the link goes on; the log says why
                    log.exception("link: the hello of %s was not recorded", client.id)
        self.link_log.write(self.clock.now_ns(), "welcome", client=client.id, epoch=self.epoch,
                            device=welcome.get("device"), operator=operator)
        log.info("link: %s connected%s", client.id, " and may operate the session" if operator
                 else "")
        self._tell("on_link_hello", role, data, now)
        return client

    def _without_token(self, text: str) -> str:
        """C6: what a client has sent, without the operator's token, wherever it stands in it."""
        return text.replace(self._operator_token, _NO_TOKEN) if self._operator_token else text

    async def _gone(self, client: _Client) -> None:
        if client.telemetry is not None:
            client.telemetry.cancel()
        for task in client.tasks:
            task.cancel()
        self.clients.pop(client.id, None)
        code, reason = client.ws.close_code, client.ws.close_reason or ""
        reason = reason and text(self._without_token(reason))   # one line, for the log
        self.link_log.write(self.clock.now_ns(), "closed", client=client.id, close_code=code,
                            close_reason=reason, heartbeats=client.heartbeats,
                            missing_heartbeats=client.missing_heartbeats,
                            max_heartbeat_gap_us=client.max_heartbeat_gap_ns // 1000)
        said = f"{code}: {reason}" if reason else f"{code}"
        log.info("link: %s closed (%s)", client.id, said)
        stream = self.stream if client is self.motion else None
        if client is self.motion:
            self.motion = None
            self.motion_gone = True
            if self.state not in _FINAL:
                self._alarm(f"the motion client closed its connection ({said}) while the session"
                            f" is {self.state}", {"code": "scene_gone", "client": client.id,
                                                  "close_code": code, "close_reason": reason})
                if self._has_begun:
                    self._last_word(self.clock.now_ns())
                    self._void_open(PICTURE_LOST)
                self._tell("on_link_picture_lost", f"the scene has gone ({said})" if reason else
                           "the scene has gone without a word, as when its window crashes (close code"
                           f" {code})")
            self._give_up_waiting("The motion worker has gone without an answer")
        if client.tasks:  # cancelled: a batch the sender had in flight is settled first
            await asyncio.wait(client.tasks)
        if stream is not None:
            stream.close()
        client.gone.set()

    async def _heartbeat(self, client: _Client) -> None:
        """B1: a heartbeat every heartbeat_s from welcome until the connection closes; to the
        motion client with the last sample sent."""
        loop = asyncio.get_running_loop()
        due = loop.time()
        while True:
            data: dict[str, Any] = {"n": client.sent_heartbeats}
            if client.role == "motion" and self.stream is not None \
                    and self.stream.last_sent_seq is not None:
                data["last_seq"] = self.stream.last_sent_seq
            try:
                await self._send(client.ws, self._message("heartbeat", data))
            except ConnectionClosed:
                return
            client.sent_heartbeats += 1
            due += self.heartbeat_s
            await asyncio.sleep(max(0.0, due - loop.time()))

    async def _send_samples(self, client: _Client) -> None:
        """S1, S2: every sample, in order, as soon as it is there. A batch that cannot be sent is
        reported as undelivered, never silently lost, and the samples after it go on."""
        stream = self.stream
        if stream is None:
            return
        seq_source = self.session.motion_link_device().get("seq_source", "device")
        while True:
            batch = await stream.take(MAX_BATCH)
            try:
                frame = self._encode(self._message("sample.batch", {
                    "seq_source": seq_source, "samples": [s.link() for s in batch]}))
                await client.ws.send(frame)
            except ConnectionClosed:
                stream.not_sent(batch, f"the connection of {client.id} closed")
                return
            except asyncio.CancelledError:
                stream.not_sent(batch, f"{client.id} was dropped while a batch was being sent")
                raise
            except Exception as exc:  # noqa: BLE001 - for example a value JSON cannot hold
                log.exception("link: a sample batch for %s failed", client.id)
                stream.not_sent(batch, f"the batch could not be sent: {type(exc).__name__}: {exc}")
                continue
            if client.cut:  # aborted while the batch waited in the socket's buffer
                stream.not_sent(batch, f"the connection of {client.id} was cut")
                return
            stream.sent_ok(batch)

    async def _receive(self, client: _Client) -> None:
        try:
            async for frame in client.ws:
                beats = client.heartbeats
                await self._on_frame(client, frame)
                if client.looks_on and client.heartbeats == beats:
                    await self._in_turn()
                    if self._closing:   # and thousands may be left of a flood
                        return
                # websockets hands over the messages it holds without a turn of the event loop, on
                # which the heartbeats and the samples wait: they get one after every message
                await asyncio.sleep(0)
        except ConnectionClosed:
            pass

    async def _on_frame(self, client: _Client, frame: str | bytes) -> None:
        """One message of a welcomed client: checked, then given to its handler, which returns the
        answer if it has one."""
        t_ns = self.clock.now_ns()
        if client is self.motion and self._heard_ns is not None:
            self._heard(t_ns)
        allowed = _ALLOWED[client.role]
        message, issues = read_frame(self._without_token(frame) if isinstance(frame, str)
                                     else frame, allowed)
        if issues:
            await self._invalid(client, message, issues, t_ns)
            return
        kind, rid = message["type"], self._reply_id(client, message)
        client.came(message, t_ns)
        if kind not in allowed or (kind == "event" and message["data"]["kind"] in RUNTIME_EVENTS):
            self.link_log.write(t_ns, "not_permitted", client=client.id, type=kind)
            await self._reply(client, self._error(
                "not_permitted", f"a {client.role} client does not send"
                f" {kind if kind not in allowed else 'what the runtime alone can say'}", re_id=rid))
            return
        try:
            answer = self._handlers[kind](client, message, t_ns)
        except Exception:  # noqa: BLE001 - one message must not end the session (Q2)
            log.exception("link: a message of %s (%s) could not be handled", client.id, kind)
            answer = self._error("internal", f"the runtime failed on a message of type {kind}",
                                 re_id=rid)
        if answer is not None:
            await self._reply(client, answer)

    def _reply_id(self, client: _Client, message: Any) -> str | None:
        """The id that the answer to a message carries (Q1), if the message has one. None too if a
        request with this id still waits: the answer would be taken for that one's (O4)."""
        rid = message.get("id") if isinstance(message, dict) else None
        if not isinstance(rid, str) or any(
                request.client is client and request.row["id"] == rid and not request.given_up
                for request in (*self._waiting.values(), *self._pouring.values())):
            return None
        return rid

    async def _reply(self, client: _Client, message: dict[str, Any]) -> None:
        try:
            await self._send(client.ws, message)
        except ConnectionClosed:
            pass

    async def _invalid(self, client: _Client, value: Any, issues: list, t_ns: int) -> None:
        unknown = unknown_kind(value)
        if unknown is not None:  # E5: a later version's type or kind: logged, otherwise ignored
            self.counts["unknown_ignored"] += 1
            self.link_log.write(t_ns, "ignored", client=client.id, unknown=unknown, message=value)
            if unknown == "type" and isinstance(value.get("id"), str):
                await self._reply(client, self._error(
                    "unknown_type", f"this runtime does not know the type {value['type']}",
                    re_id=self._reply_id(client, value)))
            return
        [first] = issues
        if first.keyword == "json":
            self.link_log.write(t_ns, "bad_json", client=client.id, problem=first.message)
            await self._reply(client, self._error("bad_json", first.message))
            return
        self.link_log.write(t_ns, "bad_message", client=client.id,
                            problems=[[first.path, first.keyword, first.message[:500]]],
                            message=value)
        if client is self.motion:
            self._tables_lack("the motion client sent a message that does not validate"
                              f" ({first.path or first.keyword})",
                              {"client": client.id, "path": first.path})
        await self._reply(client, self._error(
            "bad_message", f"the message does not validate ({first.keyword}: {first.message})",
            re_id=self._reply_id(client, value), path=first.path))

    # --- what a client sends ------------------------------------------------------------------

    def _on_heartbeat(self, client: _Client, message: dict[str, Any], t_ns: int) -> None:
        data = message["data"]
        if client.last_heartbeat_ns is not None:
            gap = t_ns - client.last_heartbeat_ns
            if gap > client.max_heartbeat_gap_ns:
                client.max_heartbeat_gap_ns = gap
        elif client is self.motion:   # its first one, which comes before its ready report
            self._heard(t_ns)
        if client.last_n is not None and data["n"] > client.last_n + 1:
            client.missing_heartbeats += data["n"] - client.last_n - 1
        client.last_heartbeat_ns, client.last_n = t_ns, data["n"]
        client.heartbeats += 1
        client.last_seq = data.get("last_seq", client.last_seq)
        client.epoch = data.get("epoch", client.epoch)
        if "drive" in data and client is self.motion:
            self._drive(data["drive"], data["drive"]["by"])

    def _drive(self, how: Mapping[str, float], by: str) -> None:
        """Somebody rolls the ball of a rehearsal. Everybody hears at once who does it now, the walker too,
        which gives way to a person."""
        ball = self.session.ball if self.session is not None else None
        if ball is None or self.state != "running":
            return
        driver, parts = ball.driver, tuple(how[part] for part in _PARTS)
        if by == "walker":
            ball.steer(parts)
        else:
            ball.drive(parts, how.get("look"))
        if ball.driver != driver:
            self._broadcast_state()

    def _check_world(self, world: str, what: str) -> None:
        """P3: only a world_switch brings the agent to another world."""
        if world not in self._worlds:
            self._worlds.add(world)
            self._alarm(f"the motion client sent {what} of the world {world}, but the session has"
                        " never switched to it", {"code": "unknown_world", "world": world})

    def _on_poses(self, client: _Client, message: dict[str, Any], t_ns: int) -> None:
        self._pose_world = message["data"]["world"]
        self._check_world(self._pose_world, "poses")
        poses = message["data"]["poses"]
        self.counts["pose_batches"] += 1
        self.counts["poses"] += len(poses)
        previous = self._last_pose_seq
        for pose in poses:  # P1: one pose per sample, in seq order
            if previous is not None and not 0 < (pose["seq"] - previous) % (1 << 32) < (1 << 31):
                self.counts["pose_order_errors"] += 1
            previous = pose["seq"]
        self._last_pose_seq = previous
        last = poses[-1]
        self.last_pose = {name: last[name] for name in ("seq", "x", "feet_y", "z", "yaw")}
        self._last_stamp = {name: last[name] for name in ("seq", "epoch", "t_dev_us")}
        self.telemetry.on_poses(self._pose_world, poses, t_ns)
        self._tell_falls(t_ns)
        if self.telemetry.falls_on():
            self._alarm(f"the agent has been falling for {FALLS_ON_US / 1e6:g} s: it has run off an open"
                        f" edge of the world {self._pose_world}, and there is no floor below it",
                        {"code": "falls_on", "world": self._pose_world})
        self._record_batch("poses", client, message, t_ns, "poses", "seq", pose_batch_ok(message))
        wanted = self._pose_wanted
        if wanted is not None and any(pose["seq"] == wanted[0] for pose in poses):
            wanted[1].set()

    def _tell_falls(self, t_ns: int) -> None:
        for fall in self.telemetry.take_falls():
            self.feed.event(fall, t_ns, self.telemetry.task.get("trial"))

    def _on_event(self, client: _Client, message: dict[str, Any], t_ns: int) -> None:
        data = message["data"]
        self._check_world(data["world"], "an event")
        if data["kind"] == "world_switch":
            self._worlds.add(data["to"])
        stale = data["epoch"] < self.epoch
        self.counts["events"] += 1
        if stale:
            self.counts["stale_events"] += 1
        else:
            self.epoch = data["epoch"]
        self.link_log.write(t_ns, "event", client=client.id, stale=stale, epoch_in_force=self.epoch,
                            message=message)
        self._record("motion_event", data, t_ns, stale=stale)
        if stale:
            log.info("link: stale %s event of epoch %d (epoch %d in force) logged, not passed on",
                     data["kind"], data["epoch"], self.epoch)
            return
        self.telemetry.on_event(data, t_ns)
        if data["kind"] == "fall":
            self._tell_falls(t_ns)
        else:
            self.feed.event(data, t_ns, self.telemetry.task.get("trial"))
        if data["kind"] == "trial_start" and self._late_us(data["t_dev_us"], t_ns):
            self._void_trial(data["trial"], WORKER_SILENT, self._silence[1])   # nobody saw it begin
        if data["kind"] == "reward":
            self.session.reward(data, t_ns, late_us=self._late_us(data["t_dev_us"], t_ns))
        self._tell("on_link_event", message, t_ns)

    def _on_report(self, client: _Client, message: dict[str, Any], t_ns: int) -> None:
        if message["data"]["kind"] == "frames":
            self._check_world(message["data"]["world"], "frames")
            self._has_frames = True
            if self._last_frames is not None:
                self._last_frames.set()
        self.counts["render_reports"] += 1
        if message["data"]["kind"] == "frames":
            self._record_batch("render_report", client, message, t_ns, "frames", "frame",
                               frames_ok(message))
        else:
            self.link_log.write(t_ns, "render.report", client=client.id, message=message)
            self._record("render_report", message["data"], t_ns)
        self.telemetry.on_report(message["data"])
        self._tell("on_link_report", message["data"], t_ns)

    # --- the recorder -------------------------------------------------------------------------

    def _record_batch(self, method: str, client: _Client, message: dict[str, Any], t_ns: int,
                      name: str, number: str, exact: bool) -> None:
        """A batch of poses or frames (the list `name` of the message) to the recorder and the link
        log. Their rows hold all of the message but the time it was sent, so the log gets only that,
        their count and the first and last `number`; the whole message if one of them got no row, or
        if it is not `exact`: a property that the protocol does not know (E5) has no column."""
        rows = message["data"][name]
        if self._record(method, message["data"], t_ns) == len(rows) and exact:
            entry = {"t": message["t"], name: len(rows), f"first_{number}": rows[0][number],
                     f"last_{number}": rows[-1][number]}
        else:
            entry = {"message": message}
        self.link_log.write(t_ns, message["type"], client=client.id, **entry)

    def _record(self, method: str, data: dict[str, Any], t_ns: int, **options: Any) -> int | None:
        """Hand what the motion client sent to the session's recorder (poses, motion_event,
        render_report), in the order received, once the session is armed; before that it waits
        (at most MAX_EARLY messages). The recorder exists a moment before the armed state is
        recorded, and this server learns of the state after it is (on_session_state), so what
        comes in between waits too: events.jsonl has the armed state first. Returns what the
        recorder does, or None if the message waits or was not recorded."""
        recorder = self.session.recorder if self.session is not None else None
        if recorder is None or self.state in ("idle", "configured"):
            if len(self._early) < MAX_EARLY:
                self._early.append((method, data, t_ns, options))
            else:
                self._unrecorded(f"more than {MAX_EARLY} messages of the motion client arrived"
                                 " before the session was armed", [(method, data, t_ns, options)])
            return None
        if self._early:
            self._record_early(recorder)
        return self._to_recorder(recorder, method, data, t_ns, options)

    def _record_early(self, recorder: Any) -> None:
        early, self._early = self._early, []
        for method, data, t_ns, options in early:
            self._to_recorder(recorder, method, data, t_ns, options)

    def _to_recorder(self, recorder: Any, method: str, data: dict[str, Any], t_ns: int,
                     options: dict[str, Any]) -> int | None:
        try:
            return getattr(recorder, method)(data, t_ns, **options)
        except Exception as exc:  # noqa: BLE001 - one message the recorder refuses, not the link
            self.counts["unrecorded"] += 1
            log.error("link: %s of the motion client not recorded: %s: %s", method,
                      type(exc).__name__, exc)
            self._tables_lack("the recorder refused a message of the motion client"
                              f" ({method}: {exc})", {"input": method})
            if self.counts["unrecorded"] <= MAX_UNRECORDED_WARNINGS:
                with contextlib.suppress(Exception):
                    recorder.event("runtime", "warning", t_host_ns=t_ns, data={
                        "code": "link_not_recorded", "input": method,
                        "message": f"{type(exc).__name__}: {exc}"})
            return None

    def _record_own(self, kind: str, data: dict[str, Any], t_ns: int, **stamp: Any) -> None:
        """An event that the runtime itself has to say of the session."""
        try:
            self.session.recorder.event("runtime", kind, data=data, t_host_ns=t_ns, **stamp)
        except Exception as exc:  # noqa: BLE001 - the session goes on, and the log has it
            log.error("link: an event (runtime %s) was not recorded: %r", kind, exc)

    def _tables_lack(self, why: str, fields: dict[str, Any]) -> None:
        """A message of the motion client gets no row: an alarm for the first one."""
        if not self._is_lacking:
            self._is_lacking = True
            self._alarm(f"{why}: what it says is missing from the session's tables. link.jsonl has"
                        " it, and any more of them", {"code": "not_recorded", **fields})

    def _unrecorded(self, why: str, messages: list) -> None:
        self.counts["unrecorded"] += len(messages)
        self.link_log.write(self.clock.now_ns(), "unrecorded", reason=why, messages=len(messages))
        log.error("link: %s; they are in the link log only", why)
        if messages is self._early:
            self._early = []

    def _on_client_error(self, client: _Client, message: dict[str, Any], t_ns: int) -> None:
        self.link_log.write(t_ns, "client_error", client=client.id, message=message)
        code, said = message["data"]["code"], message["data"]["message"]
        if client is self.motion and message.get("re") in self._waiting:
            if code == "internal":   # it may have failed half way
                self._answered(client, message["re"], t_ns, "no_answer",
                               f"The motion worker failed on it ({said[:300]}): {_NOBODY_KNOWS}")
            else:
                self._answered(client, message["re"], t_ns, "refused", said)
            return
        self.counts["client_errors"] += 1
        log.warning("link: %s reported %s: %s", client.id, code, said)

    # --- what an operator asks for (rules O1 to O7) -----------------------------------------------

    def _on_command(self, client: _Client, message: dict[str, Any],
                    t_ns: int) -> dict[str, Any] | None:
        """One action: done here, refused, or handed on to the motion client (no answer yet)."""
        rid, data = message["id"], message["data"]
        action = next(iter(data["action"]), "")
        row = {"client": client.id, "id": rid, **data}
        if client.waited_us >= WAITED_US:
            row["waited_us"] = client.waited_us
        is_taken = self._reply_id(client, message) is None
        why_not = (f"A request with the id {rid} still waits for its answer." if is_taken
                   else self._hindrance(client, action, data))
        if action == "drive" and why_not is None:   # 20 a second: they are in no log and no record
            self._drive(data["action"][action], "keys")
            return self._message("ack", {}, re_id=rid)
        sent_as = None
        if why_not is None and action not in _OWN_ACTIONS:
            sent_as = f"op-{next(self._command_ids)}"
        self.link_log.write(t_ns, "command", client=client.id, message=message, sent_as=sent_as)
        if sent_as is not None:
            self._hand_on(client, sent_as, data, row, t_ns)
            return None
        if is_taken:   # an answer with this id would be taken for that of the other request
            self._record_request(row, t_ns, "refused", why_not)
            return self._error("bad_message", why_not, path="/id")
        if why_not is None and action in _WATER:
            return self._pour(client, action, data["action"][action], row, t_ns)
        if why_not is None:
            why_not = self._do(client, action, data["action"][action])
        if why_not is None:
            return self._conclude(row, t_ns, "done", seq=self._last_pose_seq)
        return self._conclude(row, t_ns, "refused", why_not)

    def _hindrance(self, client: _Client, action: str, data: dict[str, Any]) -> str | None:
        """Why an action cannot be done now, or not for this client; None if nothing is in its way
        (C6, O2, O3, O7)."""
        if self._operator_token is None:
            return ("Nobody may operate this session: the rig runtime was started without an"
                    " operator's token.")
        if not client.operator:
            return "This monitor may only look on: its hello did not bring the operator's token."
        # It runs from its first sample on; its state says so once that is on the disk (_begins)
        if self.state != "running" and not (self.state == "armed" and self._has_begun):
            return _NOT_RUNNING[self.state]
        if self._ending:
            return _NOT_RUNNING["stopping"]
        if client.waited_us > LATE_S * 1e6 and action not in _DONE_LATE:
            return (f"This was sent {client.waited_us / 1e6:.1f} s ago. After {LATE_S:g} s a step is"
                    " not done any more.")
        if action in _OF_A_REHEARSAL and self.session.ball is None:
            return "No rehearsal is running, and in a session only the animal rolls the ball."
        if action in _OWN_ACTIONS:
            return ("Only what the motion worker does can wait for a sample or be meant for one trial."
                    if data.keys() & {"apply_seq", "trial"} else None)
        if self.motion is None:
            return "The motion worker is not connected."
        silent_s = 0.0 if self._heard_ns is None else (self.clock.now_ns() - self._heard_ns) / 1e9
        if silent_s > SILENT_S:   # once it is back, it would do all that has piled up
            return (f"The motion worker has been silent for {silent_s:.1f} s, and gets nothing to"
                    " do until it is back.")
        # One that was told no_answer may wait for a sample far ahead, and must not lock the others out
        if sum(not request.given_up for request in self._waiting.values()) >= MAX_WAITING:
            return f"{MAX_WAITING} requests still wait for the motion worker's answer."
        return None

    def _pour(self, client: _Client, action: str, asked: dict[str, Any], row: dict[str, Any],
              t_ns: int) -> dict[str, Any] | None:
        """Water that an operator asks for. It is answered once the valve has closed (on_output),
        unless it is refused."""
        if not self._last_stamp:
            return self._conclude(row, t_ns, "refused", "The first sample has not come yet, and"
                                  " nobody could say later when this was.")
        [(unit, size)] = asked.items()
        name = "duration_ms" if unit == "durationMs" else "volume_ul"
        cmd_id, why_not = self.session.reward(
            {**self._last_stamp, "world": self._pose_world, "source": "operator", name: size}, t_ns,
            src="operator", action=action)
        row = {**row, "cmd_id": cmd_id}
        if why_not is not None:
            return self._conclude(row, t_ns, "refused", why_not)
        self._pouring[cmd_id] = _Request(client, row, t_ns)
        return None

    def _answer_water(self, output: dict[str, Any]) -> None:
        """What came of water. If an operator has asked for it, this is their answer."""
        request = self._pouring.pop(output["cmd_id"], None)
        if request is None:
            return
        outcome, reason, seq = output["outcome"], output.get("reason"), output["seq"]
        if outcome in ("done", "truncated"):
            answer = self._conclude(request.row, request.t_ns, "done", reason, seq, {
                name: output[name] for name in ("cmd_id", "outcome", "width_us")})
        else:
            answer = self._conclude(request.row, request.t_ns, "refused" if outcome == "refused"
                                    else "no_answer", reason)
        self._tell_later(request.client, answer)

    def _do(self, client: _Client, action: str, value: Any) -> str | None:
        """Another of the runtime's own actions; returns why not, if it is refused. A note and a
        mark are done with the row that every request has."""
        if action == "endSession":
            self._ending = self._tell(
                "on_link_end", f"an operator ended the session ({client.id})") > 0
            return None if self._ending else "Nothing here can end the session."
        if action == "walker":
            self.session.ball.walk(value["on"])
            self._broadcast_state()
        return None

    def _hand_on(self, client: _Client, sent_as: str, data: dict[str, Any], row: dict[str, Any],
                 t_ns: int) -> None:
        """An action for the motion client. Nothing waits for the answer: _answered takes it."""
        loop, motion = asyncio.get_running_loop(), self.motion
        frame = self._encode(self._message("command", data, rid=sent_as))
        timer = loop.call_later(self.answer_s, self._no_answer, sent_as,
                                f"The motion worker has not answered within {self.answer_s:g} s")
        self._waiting[sent_as] = _Request(client, row, t_ns, timer)
        motion.tasks.append(loop.create_task(self._send_frame(motion, frame)))

    def _on_ack(self, client: _Client, message: dict[str, Any], t_ns: int) -> None:
        self.link_log.write(t_ns, "ack", client=client.id, message=message)
        self._answered(client, message["re"], t_ns, "done",
                       seq=message["data"].get("applied_seq"))

    def _answered(self, client: _Client, sent_as: str, t_ns: int, outcome: str,
                  reason: str | None = None, seq: int | None = None) -> None:
        """The motion client's answer to a command. After no_answer it is recorded only (O5)."""
        request = self._waiting.pop(sent_as, None)
        if request is None:
            log.warning("link: %s answers %s, for which nobody waits", client.id, sent_as)
            return
        request.timer.cancel()
        if request.given_up:
            self._record_request(request.row, t_ns, outcome, reason, seq, late=True)
        else:
            self._tell_later(request.client,
                             self._conclude(request.row, request.t_ns, outcome, reason, seq))

    def _no_answer(self, sent_as: str, why: str) -> None:
        """O5: the monitor is told so. The request goes on waiting, for an answer that is late."""
        request = self._waiting[sent_as]
        request.given_up = True
        self._tell_later(request.client, self._conclude(request.row, request.t_ns, "no_answer",
                                                        f"{why}: {_NOBODY_KNOWS}"))

    def _give_up_waiting(self, why: str) -> None:
        """No answer can come any more."""
        for sent_as, request in list(self._waiting.items()):
            request.timer.cancel()
            if not request.given_up:
                self._no_answer(sent_as, why)
        self._waiting.clear()

    def _conclude(self, row: dict[str, Any], t_ns: int, outcome: str, reason: str | None = None,
                  seq: int | None = None, more: dict[str, Any] | None = None) -> dict[str, Any]:
        """What has become of a request is recorded (O6); returns the answer that says so (Q1), an
        ack with what there is `more` to say."""
        self._record_request(row, t_ns, outcome, reason, seq)
        if outcome != "done":
            return self._error(outcome, reason, re_id=row["id"])
        at = {} if seq is None else {"applied_seq": seq}
        return self._message("ack", {**at, **(more or {})}, re_id=row["id"])

    def _record_request(self, row: dict[str, Any], t_ns: int, outcome: str,
                        reason: str | None = None, seq: int | None = None, *,
                        late: bool = False) -> None:
        """O6: a row in events.jsonl, as long as the session's files take one."""
        said = {"outcome": outcome, **({"reason": reason} if reason else {}),
                **({"late": True} if late else {})}
        log.info("link: %s asked for %s: %s%s%s", row["client"], ", ".join(row["action"]) or
                 "nothing", outcome, " (late)" if late else "", f": {reason}" if reason else "")
        if self.session is not None and not self.finished.is_set():
            self.session.operator_request({**row, **said}, t_ns, seq)

    def _tell_later(self, client: _Client, answer: dict[str, Any]) -> None:
        """The answer to a request that has waited. A client that has gone gets none."""
        if client.id in self.clients:
            client.tasks.append(asyncio.get_running_loop().create_task(
                self._send_frame(client, self._encode(answer))))

    # --- alarms and numbers -------------------------------------------------------------------

    def _alarm(self, reason: str, fields: dict[str, Any]) -> None:
        """A session alarm: in the link log, the session's alarms (Session.raise_alarm) and to
        the listeners; never silent. fields: with a `code`, as there."""
        alarm = {"t_ns": self.clock.now_ns(), "reason": reason, **fields}
        self.alarms.append(alarm)
        self.link_log.write(alarm["t_ns"], "alarm", reason=reason, **fields)
        raise_alarm = getattr(self.session, "raise_alarm", None)
        if raise_alarm is not None:
            raise_alarm("link", reason, **fields)
        else:
            log.error("link alarm: %s", reason)
        self._tell("on_link_alarm", alarm)

    def stats(self) -> dict[str, Any]:
        clients = {cid: {"role": c.role, "heartbeats_received": c.heartbeats,
                         "heartbeats_sent": c.sent_heartbeats,
                         "telemetry_skipped": c.telemetry_skipped,
                         "missing_heartbeats": c.missing_heartbeats,
                         "max_heartbeat_gap_us": c.max_heartbeat_gap_ns // 1000}
                   for cid, c in self.clients.items()}
        out: dict[str, Any] = {"state": self.state, "epoch": self.epoch, **self.counts,
                               "alarms": len(self.alarms), "telemetry_sent": self.telemetry_sent,
                               "clients": clients}
        if self.stream is not None:
            out["stream"] = self.stream.stats()
        return out
