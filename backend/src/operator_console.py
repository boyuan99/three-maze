"""
The operator's side of a session: what the control window is told of it, and the steps it can take.

docs/operator-console.md describes the messages, the steps and their record. A client that sends 'observe'
with the token becomes an observer: it gets the status of the session, its events and the positions of the
animal, and it alone may send steps ('operator') and ask what an experiment would do ('describe').

The session must not notice any of this:
- main.py and the experiment only tell what they know anyway: begin(), sample(), position(), report() of
  hallway_base.py and so on. That takes a few microseconds and never waits, and a mistake in here ends in
  the log, not in the session.
- Every observer has a queue and a task that empties it. One that does not read loses positions first,
  and its connection is closed in the end.
- Every step runs in a task of its own, and its record is written in a thread: a slow disk would hold up
  the event loop, which also ends the pulses of the valve.

What a step does to the animal and to the valve is in hallway_base.py (operator_reward and those beside
it). An experiment that does not build on it has the steps that need nothing from it.
"""

import asyncio
import contextlib
import functools
import hmac
import inspect
import json
import logging
import math
import numbers
import os
import time
from collections import deque
from itertools import pairwise
from typing import Any, Dict, List, NamedTuple, Optional, Tuple

from websockets.exceptions import ConnectionClosed

from backend.src import rehearsal

logger = logging.getLogger(__name__)

# In the order in which the control window gets them
STEPS = ('reward', 'teleport', 'freeze', 'display', 'set', 'run', 'note', 'mark', 'endSession')
# These need a running experiment; all but 'run' are methods of it: operator_reward() and so on
NEED_THE_EXPERIMENT = ('reward', 'teleport', 'freeze', 'set', 'run')
# A step is not done if its turn comes too late, for example because the backend hung: by then nobody expects the
# water any more. Only these are: a note and a mark keep the time at which they were sent, and an end is an end
REMARKS = ('note', 'mark')
DONE_LATE = (*REMARKS, 'endSession')
LATE_MS = 3000           # since a step was sent, by the timestamp of its message

EVENTS_KEPT = 500        # an observer that comes later gets these
TICK_S = 0.1             # between two messages with positions
STATUS_MS = 1000         # between two statuses while nothing happens
ROW_MS = 50              # between two positions for the observers
SAMPLES_MS = 2000        # over which the rate of the samples is counted
SPEED_MS = 1000          # over which the speed of the animal is taken
SAME_WARNING_MS = 10000  # a warning that comes again sooner is still the same one
NOTE_CHARACTERS = 1000
FRAMES_IN_A_REPORT = 300  # of the stimulus window's frame clock (windowFrames in src/utils/frameClock.js)
NEEDED_HZ = 60           # the rate of the display with which v0.3 moves the animal as fast as the ball

# Messages that wait for an observer. From the first number on it gets no more positions, with the second
# its connection is closed; when it comes back, it gets the last events anew
WAITING_WITHOUT_POSITIONS = 50
WAITING_AT_MOST = EVENTS_KEPT

SESSION_OVER = "The session ended before this was done"
OTHER_SETTINGS = "It cannot begin with these settings. {}"
VALVE_MAY_BE_OPEN = 'VALVE_MAY_BE_OPEN'  # the code of the warning that the valve could not be closed
PICTURE_LOST = 'PICTURE_LOST'  # and of this one
NOWHERE_TO_RECORD = ("The experiment does not say which data file it writes, so what was said of the animal is not recorded "
                     "beside one")
NO_PICTURE = "The stimulus has lost its picture: it is black, while trials and water go on"


class Refused(Exception):
    """A step that is not done, and why, in words for the operator."""


def _is_number(value) -> bool:
    return isinstance(value, numbers.Real) and not isinstance(value, bool)  # one of numpy's is as good


class Setting(NamedTuple):
    """One of an experiment's OPERATOR_SETTINGS."""
    label: str
    unit: str
    low: float
    high: float

    def checked(self, value) -> float:
        """The value, if it is a number within the limits."""
        if _is_number(value) and self.low <= value <= self.high:
            return value
        raise Refused(f"{self.label}: from {self.low} to {self.high} {self.unit}, not {value!r:.40}")


def _now() -> float:
    """ms since 1970, as all times in the messages."""
    return round(time.time() * 1000, 1)


def _steady() -> float:
    """ms by a clock that nobody sets, for ages, rates and what is due. Windows may set that of _now() at any time, and
    with one that is set back an hour the control window would hear nothing for so long."""
    return round(time.monotonic() * 1000, 1)


def _plain(value):
    """The same in what JSON knows, for whatever an experiment hands over: arrays, sets, NaN, any object."""
    if isinstance(value, dict):
        return {str(key): _plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_plain(item) for item in value]
    if hasattr(value, 'tolist'):  # numpy's numbers and arrays
        return _plain(value.tolist())
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    return value if value is None or isinstance(value, (str, int)) else str(value)


def _json(value, **options) -> str:
    try:
        return json.dumps(value, allow_nan=False, **options)
    except (TypeError, ValueError):
        return json.dumps(_plain(value), **options)


def _message(kind: str, data: Dict[str, Any], request_id=None) -> str:
    answers = {} if request_id is None else {'requestId': request_id}
    return _json({'type': kind, 'data': data, **answers, 'timestamp': _now()})


def _append(path: str, text: str):
    # Half of a character, which JavaScript lets through, becomes its JSON escape
    with open(path, 'a', encoding='utf-8', errors='backslashreplace') as file:
        file.write(text)


def _late_frames(kinds, details: Dict[str, Any]) -> int:
    """How many frames came late in the time of a report of the stimulus window's frame clock.

    The clock takes the rate at which most frames come for that of the display, and counts what is slower
    (droppedFrames). Once half of them are late, that is a half or a third of the display's rate, and it hardly
    counts any. The display's rate tells it, or the one that is needed if the report does not say by which
    display the frames go.
    """
    most, display = details.get('vsyncHz'), details.get('displayHz')
    if 'primary' in kinds or not display:
        display = NEEDED_HZ
    refreshes = round(display / most) if most else 1  # of the display, from one frame to the next
    if refreshes < 2:
        return details.get('droppedFrames') or 0
    return round(FRAMES_IN_A_REPORT * (refreshes * most / details['effectiveHz'] - 1))


def _counts(experiment) -> Dict[str, Any]:
    """What an experiment says it has counted, for example {'trialNumber': 3, 'numRewards': 2}."""
    try:
        return {name: count for name, count in experiment.get_state()['experiment'].items() if _is_number(count)}
    except Exception:
        return {}  # the state of a self-contained experiment can be anything


def read_declared(experiment, name, read) -> Tuple[Dict[str, Any], List[str]]:
    """What an experiment offers by one of its declarations, and why it does not offer the rest of it: what cannot
    be right is left out. The experiment can also be a class."""
    declared, found, problems = getattr(experiment, name, None) or {}, {}, []
    for key in declared:
        try:
            found[key] = read(experiment, key, declared[key])
        except Exception as e:
            problems.append(f"{name} cannot offer {key}: {e}")
    return found, problems


def read_setting(experiment, name, declared) -> Setting:
    setting = Setting(*declared)
    value = getattr(experiment, name)
    if not _is_number(value):
        raise ValueError(f"its value is {value!r}, not a number")
    if not float(setting.low) < float(setting.high):
        raise ValueError(f"the lowest value is {setting.low}, the highest {setting.high}")
    if name == 'WATER_DURATION_MS' and setting.high > experiment.MAX_REWARD_MS:
        raise ValueError(f"above MAX_REWARD_MS, {experiment.MAX_REWARD_MS} ms, the valve stays closed")
    return setting


def read_action(experiment, name, declared) -> str:
    if not callable(getattr(experiment, name)):
        raise ValueError("it is not a method")
    return str(declared)


def offered(experiment, settings: Dict[str, Setting], actions: Dict[str, str]) -> Dict[str, Any]:
    """The settings and the actions of an experiment as the control window gets them."""
    waiting = getattr(experiment, 'waiting_settings', {})
    return {'settings': [{'name': name, 'label': setting.label, 'unit': setting.unit, 'min': setting.low,
                          'max': setting.high, 'value': getattr(experiment, name),
                          **({'waiting': waiting[name]} if name in waiting else {})}
                         for name, setting in settings.items()],
            'actions': [{'name': name, 'label': label} for name, label in actions.items()]}


def give_to_class(experiment_class, values):
    """Put the settings with which the operator wants to begin into the class of an experiment, as if its file said so:
    what __init__ works out of one is right then, too. What cannot stand there is left to begin_with(), such as a value
    that is not allowed, or a setting that only __init__ declares."""
    for name in values if isinstance(values, dict) else ():
        with contextlib.suppress(Exception):
            setting = read_setting(experiment_class, name, experiment_class.OPERATOR_SETTINGS[name])
            setattr(experiment_class, name, setting.checked(values[name]))


class Session:
    """What is known of a session, from its registration until the next one begins."""

    def __init__(self, file: str, window):
        self.file = file
        self.window = window         # the connection of the stimulus window, until it leaves
        self.animal = None           # what was said of it before the start: {'id': 'm12', ...}
        self.experiment = None       # from the time its file has been loaded until the end
        self.said_at_the_end = None  # what the experiment said of itself then
        self.state = 'starting'      # then 'running' and 'ended', or 'failed'
        self.is_ending = False
        self.ended_by = None         # 'operator' or 'window' (main.py); None: the backend was shut down
        self.started_at = _now()
        self.ended_at = None
        self.id = f"{file.removesuffix('.py')}-{self.started_at:.0f}"
        self.error = self.summary = None

        self.events = deque(maxlen=EVENTS_KEPT)
        self.has_news = False        # since the last status
        self.warnings = {}           # text -> when it came last; this and the next times are those of _steady()
        self.last_trial_at = self.last_reward_at = None
        self.counts = {}             # at the last reset, for an experiment that reports nothing
        self.trial_began_at = _steady()

        self.samples = 0
        self.sample = {}             # the newest one, as it went to the window
        self.sampled_at = None
        self.sample_times = deque(maxlen=4000)
        self.placed_at = None        # when the window sent its last position
        self.put_at_start()
        self.track = deque(maxlen=SPEED_MS // ROW_MS + 1)  # when it was where in the last second: (time, x, z)
        self.rows: List[list] = []   # those that the observers do not have yet
        self.next_row_at = 0
        self.passed_over = None      # the newest position, if it came too soon after the last row to be one
        self.window_kinds = None     # of the warnings in its last renderer_status
        self.window_warnings: List[str] = []  # their words
        self.window_fps = None
        self.late_frames = 0         # in all its reports
        self.has_picture = True      # it can lose its graphics context, and is black then

        self.settings: Dict[str, Setting] = {}
        self.actions: Dict[str, str] = {}
        self.problems: List[str] = []  # with what the experiment declares
        self.blank = False
        self.open_outputs = set()    # of the card: those that could not be closed, and have not been since
        self.data_file = None
        self.operator_file = None    # once there is one
        self.lines: List[str] = []   # of the record, not yet written
        self.writing = None

    @property
    def is_over(self) -> bool:
        return self.ended_at is not None

    @property
    def trial(self) -> int:
        """The number of the trial that runs, 1 for the first."""
        return getattr(self.experiment, 'current_trial', None) or (self.counts.get('trialNumber') or 0) + 1

    @property
    def output(self) -> Optional[str]:
        """The output of the card that opens the valve, such as 'dev1/ao0'. None in a rehearsal, which has a stand-in
        for the valve, and for an experiment that does not know whether it is closed."""
        experiment = self.experiment
        if isinstance(experiment, rehearsal.Rehearsal) or not hasattr(experiment, '_may_be_open'):
            return None
        return f"{experiment.DAQ_DEVICE}/{experiment.DAQ_CHANNEL}".lower()

    def valve(self) -> Dict[str, Any]:
        """The valve as a status has it."""
        if self.output and not self.experiment._may_be_open:
            self.open_outputs.discard(self.output)  # a later close has succeeded
        no_valve = getattr(self.experiment, 'no_valve', None)
        return {'available': getattr(self.experiment, 'daq_task', None) is not None,
                **({'reason': no_valve} if no_valve else {}),
                **({'mayBeOpen': True} if self.open_outputs else {})}

    @property
    def start(self) -> Optional[Dict[str, float]]:
        """Where the trial that runs has begun. An experiment that does not build on hallway_base.py does not say it."""
        if (began_at := getattr(self.experiment, '_began_at', None)) is None:
            return None
        x, z, _, heading = map(float, began_at)
        return {'x': x, 'z': z, 'heading': heading}

    def put_at_start(self):
        """Where the player stands when the stimulus window opens, and soon after every reset."""
        start = self.start or {'x': 0.0, 'z': 0.0, 'heading': 0.0}
        self.x, self.y, self.z, self.heading = start['x'], 0.5, start['z'], start['heading']

    def place(self) -> Dict[str, float]:
        return {'x': round(self.x, 3), 'z': round(self.z, 3), 'y': round(self.y, 3),
                'heading': round(self.heading, 4)}

    def sample_us(self) -> Optional[int]:
        """The newest sample's time on the treadmill's clock, by which a step is found in the data file."""
        with contextlib.suppress(TypeError, ValueError):
            return int(self.sample.get('timestamp'))
        return None

    def speed(self, now) -> float:
        """How fast the animal was in the last second, along its way."""
        track = [row for row in self.track if now - row[0] < SPEED_MS]
        if len(track) < 2:
            return 0
        way = sum(math.dist(a[1:3], b[1:3]) for a, b in pairwise(track))
        return round(1000 * way / (track[-1][0] - track[0][0]), 1)

    def samples_per_second(self, now) -> float:
        times = self.sample_times
        while times and times[0] < now - SAMPLES_MS:
            times.popleft()
        span = now - times[0] if times else 0
        # The clock goes in steps of 16 ms. Within one or two of them nobody can tell a rate
        return round(1000 * (len(times) - 1) / span, 1) if span > 100 else 0

    def checked(self, name, value) -> float:
        """The value, if the experiment offers this setting and it is within the limits."""
        setting = self.settings.get(str(name))
        if not setting:
            raise Refused(f"The experiment offers no setting {name!r:.40}")
        return setting.checked(value)

    def moment(self) -> Dict[str, Any]:
        """Where in the data the session is now, for a line of the record."""
        return {'trial': self.trial, 'position': self.place(), 'sampleUs': self.sample_us()}

    def steps(self) -> List[str]:
        """The names of the steps that can be done in the state that it is in."""
        if self.is_over or self.is_ending:
            return []
        can = {'display', 'note', 'mark', 'endSession'}
        if self.state == 'running':
            can |= {step for step in NEED_THE_EXPERIMENT if hasattr(self.experiment, f'operator_{step}')}
            can |= {'run'} if self.actions else set()
        if not self.settings:
            can.discard('set')
        if getattr(self.experiment, 'daq_task', None) is None:
            can.discard('reward')
        return [step for step in STEPS if step in can]

    def experiment_says(self) -> Dict[str, Any]:
        """What the experiment says of itself. A self-contained one says less: None is what it leaves out."""
        experiment = self.experiment
        counts = _counts(experiment) if experiment else {'trialNumber': 0, 'numRewards': 0}
        serial_port = getattr(experiment, 'serial_port', None)  # None until it is open
        said = {
            **rehearsal.status(experiment),
            'maze': getattr(experiment, 'MAZE', None),
            'start': self.start,
            'trials': counts.get('trialNumber'),
            'rewards': counts.get('numRewards'),
            'manualRewards': getattr(experiment, 'manual_rewards', 0),
            'waterMs': getattr(experiment, 'water_ms', None) if experiment else 0,
            'port': getattr(serial_port, 'port', None) or getattr(experiment, 'PORT', None),
            'valve': self.valve(),
            'frozen': getattr(experiment, 'frozen_by_operator', False),
            **offered(experiment, self.settings, self.actions),
        }
        if 'fallCount' in counts:
            said['falls'] = counts['fallCount']
        data_file = getattr(experiment, 'data_file_path', None)
        if data_file:
            said['dataFile'] = data_file
            with contextlib.suppress(OSError):
                said['dataBytes'] = os.path.getsize(data_file)
        return said

    def status(self) -> Dict[str, Any]:
        """The data of session_status."""
        now = _steady()
        if self.experiment and self.placed_at is None:
            self.put_at_start()  # each time: a task can choose it as late as in its initialize()
        status = {
            'state': self.state,
            'sessionId': self.id,
            'experiment': self.file,
            'startedAt': self.started_at,
            **(self.said_at_the_end or self.experiment_says()),
            'samples': {'count': self.samples, 'perSecond': self.samples_per_second(now),
                        'ageMs': None if self.sampled_at is None else round(now - self.sampled_at)},
            'window': {'connected': self.window is not None,
                       'ageMs': None if self.placed_at is None else round(now - self.placed_at),
                       'picture': 'shown' if self.has_picture else 'lost',
                       'warnings': self.window_warnings, 'lateFrames': self.late_frames},
            'position': {**self.place(), 'speed': self.speed(now)},
            'blank': self.blank,
            'steps': self.steps(),
        }
        if self.window_fps is not None:
            status['window']['fps'] = self.window_fps
        for name, value in (('endedAt', self.ended_at), ('endedBy', self.ended_by),
                            ('error', self.error), ('summary', self.summary),
                            ('lastTrialAt', self.last_trial_at), ('lastRewardAt', self.last_reward_at),
                            ('operatorFile', self.operator_file), ('animal', self.animal and self.animal['id'])):
            if value is not None:
                status[name] = value
        return status


class Observer:
    """A control window, and what it still has to be sent."""

    def __init__(self, connection):
        self._connection = connection
        self._waiting = asyncio.Queue()
        self._sending = asyncio.create_task(self._send())
        self._closing = None

    def send(self, message: str, is_positions: bool = False):
        waiting = self._waiting.qsize()
        if self._closing or is_positions and waiting >= WAITING_WITHOUT_POSITIONS:
            return
        if waiting < WAITING_AT_MOST:
            self._waiting.put_nowait(message)
            return
        logger.warning("A control window does not read what it is sent; closing its connection")
        self._closing = asyncio.create_task(self._close())

    async def _close(self):
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(1):
                await self._connection.close(1013, "Too slow")
        # As long as nothing is read, that message is not sent either, and close() would wait for ever
        self._connection.transport.abort()

    async def _send(self):
        with contextlib.suppress(ConnectionClosed):
            while True:
                await self._connection.send(await self._waiting.get())

    def leave(self):
        self._sending.cancel()


def _quietly(method):
    """For what the server and the experiment call: an error in here is logged once and goes no further."""
    @functools.wraps(method)
    def call(self, *args, **kwargs):
        try:
            return method(self, *args, **kwargs)
        except Exception:
            if method.__name__ not in self._failed:
                self._failed.add(method.__name__)
                logger.error(f"The operator's console failed in {method.__name__}(); the session goes on",
                             exc_info=True)
    return call


class OperatorConsole:
    """Takes what main.py and the experiment tell, tells the observers, and does the operator's steps."""

    def __init__(self, token: Optional[str], to_windows, end_session):
        """token: what an observer has to know; without one there are no observers.
        to_windows(type, data) sends a message to the stimulus windows. The coroutine end_session() ends the
        session as when its window closes."""
        self._token, self._to_windows, self._end_session = token, to_windows, end_session
        self.session: Optional[Session] = None
        self.observers: Dict[Any, Observer] = {}  # by connection
        self._ticking = None
        self._status_due = 0
        self._underway = set()  # a task for each step that is being done
        self._describing = set()  # and for each experiment that is being described
        self._failed = set()

    # --- What main.py tells ------------------------------------------------------------------------

    @_quietly
    def begin(self, file: str, window=None, has_picture=True) -> Session:
        """A window has asked for an experiment. The observers hear of it as soon as it is known with what it begins
        (opening), or that it cannot (failed)."""
        last = self.session
        if last and last.blank:  # which the window may have been told when it connected
            self._to_windows('display', {'blank': False})
        session = self.session = Session(str(file), window)
        session.has_picture = has_picture
        session.open_outputs = set(last.open_outputs) if last else set()  # the water may still be running
        return session

    @_quietly
    def is_with(self, animal: Dict[str, Any]):
        """Which animal it is, by the fields of schema/subject-v1.schema.json, to which somebody has held it. The status
        has its name, and the record all of it, once. Nothing of it goes into the log."""
        self.session.animal = animal

    @_quietly
    def loaded(self, experiment):
        """Its file has been loaded."""
        session = self.session
        session.experiment = experiment
        if session.open_outputs and session.output:
            experiment._may_be_open = True  # until it closes its valve, as after a pulse of its own
        if hasattr(experiment, 'on_report'):
            experiment.on_report = functools.partial(self._report, session)
            session.put_at_start()
        if hasattr(experiment, 'operator_set'):
            session.settings, session.problems = read_declared(experiment, 'OPERATOR_SETTINGS', read_setting)
        session.actions, problems = read_declared(experiment, 'OPERATOR_ACTIONS', read_action)
        session.problems += problems
        if session.animal:
            self._record(session, {'time': _now(), 'action': 'animal', 'arguments': session.animal, **session.moment(),
                                   'result': {}, 'atStart': True})

    def begin_with(self, values):
        """Begin with the settings that the operator has chosen, {name: value}. Raises Refused if the step 'set' would not
        take one of them. Then the session must not start: the operator would believe in another reward than the animal
        gets."""
        session = self.session
        try:
            if not isinstance(values, dict):
                raise Refused(f"They have to be names with their values, not {values!r:.40}")
            for name, value in values.items():
                session.checked(name, value)
            session.experiment.operator_begin_with(values)
        except Exception as e:  # a property can refuse its value
            raise Refused(OTHER_SETTINGS.format(e)) from e
        for name, value in values.items():
            self._keep(session, {'time': _now(), 'action': 'set', 'arguments': {'name': name, 'value': value},
                                 **session.moment(), 'result': {'fromTrial': 1}, 'atStart': True})

    async def opening(self):
        """It opens its port next, which can hold up the event loop for seconds. What is known by now goes out before."""
        self._tell_opening()
        for _ in range(3 if self.observers else 0):  # on Windows a second message goes out a turn after the first
            await asyncio.sleep(0)

    @_quietly
    def _tell_opening(self):
        self._tell_status()
        for problem in self.session.problems:  # the session runs all the same
            logger.warning(f"{self.session.file}: {problem}")
            self._report(self.session, 'warning', {'text': problem})
        if not self.session.has_picture:
            self.picture(False)

    @_quietly
    def running(self):
        session = self.session
        session.state = 'running'
        session.data_file = getattr(session.experiment, 'data_file_path', None)
        session.counts = _counts(session.experiment)
        self._event(session, 'start')
        self._tell_status()
        self._write(session)
        if session.animal and not session.data_file:
            self._report(session, 'warning', {'text': NOWHERE_TO_RECORD})

    @_quietly
    def failed(self, session: Optional[Session], error: str):
        """A session could not start."""
        if session and not session.is_over:  # it may have been ended while it was starting
            session.error = error
            self._tell_status()  # a page puts an event to the session of which it has the status
            self._event(session, 'failed', error=error)
            self._finish(session, 'failed')

    def ending(self, experiment, ended_by: Optional[str] = None):
        """The experiment is about to be terminated: no step can begin any more."""
        session = self.session
        if session and session.experiment is experiment and not session.is_ending:
            session.is_ending, session.ended_by = True, ended_by

    async def ended(self, experiment, summary=None, error: Optional[str] = None):
        """The experiment has been terminated, and the valve is closed. Ends the steps that are underway."""
        session = self.session
        if not session or session.experiment is not experiment or session.is_over:
            return
        steps = self._underway - {asyncio.current_task()}
        if steps:
            await asyncio.sleep(0)  # one that has just come has to begin first, to be refused
            for step in steps:
                step.cancel()
            await asyncio.wait(steps, timeout=1)
        session.summary, session.error = summary, error
        more = {'endedBy': session.ended_by, 'error': error}
        self._event(session, 'end', summary=summary, **{name: value for name, value in more.items() if value})
        self._finish(session, 'ended')
        if session.writing:
            await asyncio.wait([session.writing], timeout=1)

    @_quietly
    def _finish(self, session, state):
        session.state, session.ended_at = state, _now()
        session.data_file = getattr(session.experiment, 'data_file_path', None)
        session.said_at_the_end = session.experiment_says()
        session.experiment = None
        self._tell_status()
        self._write(session)

    @_quietly
    def sample(self, data: Dict[str, Any]):
        """A sample goes to the stimulus window."""
        session = self.session
        if session:
            session.samples += 1
            session.sample = data
            session.sampled_at = _steady()
            session.sample_times.append(session.sampled_at)

    @_quietly
    def position(self, data: Dict[str, Any], is_late: bool = False):
        """The stimulus window has answered a sample. A late answer is from before a reset."""
        session, now = self.session, _steady()
        if not session:
            return
        session.placed_at = now
        if is_late:
            return
        session.x, session.z = float(data['x']), float(data['z'])
        session.y, session.heading = float(data['y']), float(data['theta'])
        if not self.observers:
            session.passed_over = None
            return
        row = [_now(), *session.place().values(), session.trial]
        # Up to half a period early is in time: the window answers 20 samples a second, some a little early
        if now < session.next_row_at - ROW_MS / 2:
            session.passed_over = row
            return
        session.next_row_at = max(session.next_row_at, now) + ROW_MS
        session.passed_over = None
        session.rows.append(row)
        session.track.append((now, session.x, session.z))

    @_quietly
    def was_reset(self):
        """The stimulus window is told to put the player back to the start. An experiment on hallway_base.py
        has reported why. Of another one the counts tell whether a trial has ended."""
        session = self.session
        if not session or hasattr(session.experiment, 'on_report'):
            return
        counts, now = _counts(session.experiment), _steady()
        new = {name for name, count in counts.items() if count != session.counts.get(name)}
        if 'trialNumber' in new:
            self._report(session, 'trial_end', {'durationS': (now - session.trial_began_at) / 1000,
                                                'rewarded': 'numRewards' in new})
            session.trial_began_at = now
        cause = 'trial' if 'trialNumber' in new else 'fall' if 'fallCount' in new else 'abort'
        self._report(session, 'reset', {'cause': cause})
        session.counts = counts  # from here on it is the next trial

    @_quietly
    def window_reports(self, data: Dict[str, Any]):
        """The stimulus window has checked its frame clock (renderer_status)."""
        session = self.session
        if not session:
            return
        # Any client can send one. What nobody understands fails here, and not in every status from then on
        kinds, details = data.get('kinds') or [], data.get('details') or {}
        warnings = data['message'].split(' | ') if kinds else []
        fps = details.get('effectiveHz')
        fps = fps and round(fps, 1)
        session.late_frames += _late_frames(kinds, details)
        are_new, session.window_kinds = kinds != session.window_kinds, kinds
        session.window_warnings, session.window_fps = warnings, fps
        if are_new:
            for text in warnings:
                self.warning(text)

    def is_shown_in(self, window) -> bool:
        """Whether this is the stimulus window of the session."""
        return self.session is not None and self.session.window is window

    @_quietly
    def picture(self, is_there: bool):
        """The stimulus window has lost its picture, or it shows one again."""
        session = self.session
        session.has_picture, session.has_news = is_there, True
        if not is_there and not session.is_over:
            # Each time, and not as _report() does it: one that is lost again within 10 s is another one
            self._event(session, 'warning', text=NO_PICTURE, code=PICTURE_LOST)

    @_quietly
    def warning(self, text: str):
        """Something that the operator should know. While it goes on, it is told once."""
        if self.session:
            self._report(self.session, 'warning', {'text': text})

    @_quietly
    def has_changed(self):
        """Something that a status says has changed without an event: the observers get it within TICK_S."""
        if self.session:
            self.session.has_news = True

    @_quietly
    def leave(self, connection):
        """A client has left, whether it observed or not."""
        session, observer = self.session, self.observers.pop(connection, None)
        if session and session.window is connection:
            session.window, session.has_news = None, True
        if observer:
            observer.leave()
        if not self.observers and self._ticking:
            self._ticking.cancel()
            self._ticking = None
            if session:
                session.rows.clear()

    @property
    def is_blank(self) -> bool:
        """Whether the stimulus of the session is black."""
        return bool(self.session and self.session.blank and not self.session.is_over)

    @property
    def is_ended_by_operator(self) -> bool:
        return bool(self.session and self.session.ended_by == 'operator')

    # --- What the experiment tells -----------------------------------------------------------------

    @_quietly
    def _report(self, session, kind, data):
        """Take what an experiment reports (report() in hallway_base.py)."""
        if session.is_over:
            return
        now = _steady()
        if kind == 'warning':
            data['text'] = str(data['text'])  # an experiment can log an error itself, or a list
            if data.get('code') == VALVE_MAY_BE_OPEN and session.output:
                session.open_outputs.add(session.output)
            last = session.warnings.get(data['text'], -math.inf)
            if len(session.warnings) >= 100:
                session.warnings.clear()
            session.warnings[data['text']] = now
            if now - last < SAME_WARNING_MS:
                return
        elif kind == 'trial_end':
            session.last_trial_at = _now()
        elif kind == 'reward' and not data['manual']:
            session.last_reward_at = _now()
        elif kind == 'reset':
            if session.passed_over:  # the way goes on to where it ended
                session.rows.append(session.passed_over)
                session.passed_over = None
            session.put_at_start()
            session.track.clear()
        self._event(session, kind, **data)

    # --- What the observers are told ---------------------------------------------------------------

    def observe(self, connection, data, request_id=None) -> Optional[Dict[str, Any]]:
        """Make a client an observer. The answer goes into its queue, ahead of all that happens from now on;
        only a refusal is returned."""
        token = data.get('token') if isinstance(data, dict) else None
        if not self._token:
            error = "This backend was started without a token, so nobody can observe it"
        elif not hmac.compare_digest(str(token).encode(errors='replace'), self._token.encode()):
            error = "The token is wrong"
        else:
            if connection not in self.observers:
                self.observers[connection] = Observer(connection)
            if not self._ticking:
                self._ticking = asyncio.create_task(self._tick())
            session = self.session
            so_far = {'session': session and session.status(), 'events': list(session.events) if session else []}
            self.observers[connection].send(_message('observing', so_far, request_id))
            return None
        self.leave(connection)
        return {'type': 'observe_error', 'data': {'error': error}}

    def describe(self, connection, data, request_id, look) -> Optional[Dict[str, Any]]:
        """Tell an observer what a start of an experiment would open and give, which the coroutine look(filename, rig)
        finds out (description.py). The answer goes into its queue; only that to a client that is no observer is
        returned."""
        observer = self.observers.get(connection)
        if not observer:
            error = "Only a window that observes the session can ask what an experiment would do"
            return {'type': 'describe_error', 'data': {'error': error}}
        # A task of its own: a folder that does not answer must not hold up the steps that this window sends next
        task = asyncio.create_task(self._describe(observer, data, request_id, look))
        self._describing.add(task)
        task.add_done_callback(self._describing.discard)
        return None

    async def _describe(self, observer, data, request_id, look):
        try:
            if self.session and not self.session.is_over:
                raise Refused("A session or a rehearsal is running, and it comes first. Ask again when it is over")
            about = data if isinstance(data, dict) else {}
            kind, told = 'description', await look(about.get('filename'), about.get('rig'))
        except Exception as e:
            kind, told = 'describe_error', {'error': str(e) or repr(e)}
        observer.send(_message(kind, told, request_id))

    async def _tick(self):
        while True:
            await asyncio.sleep(TICK_S)
            self._tell_news()

    @_quietly
    def _tell_news(self):
        session = self.session
        if not session:
            return
        if session.rows:
            rows, session.rows = session.rows, []
            self._tell('session_positions', {'rows': rows}, is_positions=True)
        # A page ticks off what a start has got so far: a sample, the valve, the data file
        if session.has_news or session.state == 'starting' or _steady() >= self._status_due:
            self._tell_status()

    @_quietly
    def _tell_status(self):
        self._status_due = _steady() + STATUS_MS
        if self.observers:
            self.session.has_news = False
            self._tell('session_status', self.session.status())

    @_quietly
    def _event(self, session, kind, **data):
        event = {'t': _now(), 'kind': kind, 'trial': session.trial, **data}
        session.events.append(event)
        session.has_news = True
        if session is self.session:
            self._tell('session_event', event)

    def _tell(self, kind, data, is_positions=False):
        if self.observers:
            message = _message(kind, data)
            for observer in self.observers.values():
                observer.send(message, is_positions)

    # --- What the operator does --------------------------------------------------------------------

    def operate(self, connection, data, request_id=None, sent_at=None) -> Optional[Dict[str, Any]]:
        """Take a step from an observer. The answer goes into its queue once the step is done; only that to a
        client that is no observer is returned. sent_at is the message's timestamp."""
        observer = self.observers.get(connection)
        if not observer:
            error = "Only a window that observes the session can step in"
            return {'type': 'operator_error', 'data': {'error': error}}
        step = asyncio.create_task(self._step(observer, data, request_id, sent_at))
        self._underway.add(step)
        step.add_done_callback(self._underway.discard)
        return None

    async def _step(self, observer, data, request_id, sent_at):
        """Do a step, tell all observers, and keep it in the record."""
        session = self.session if self.session and not self.session.is_over else None
        arguments = dict(data) if isinstance(data, dict) else {}
        action = arguments.pop('action', None)
        now = _now()
        sent_at = min(sent_at, now) if _is_number(sent_at) and sent_at > 0 else None
        is_remark = action in REMARKS
        line = {'time': is_remark and sent_at or now, 'action': action, 'arguments': arguments,
                **(session.moment() if session else {})}
        try:
            outcome = {'result': await self._do(session, action, arguments, sent_at) or {}}
        except Refused as e:
            outcome = {'error': str(e)}
        except (Exception, asyncio.CancelledError) as e:
            if session.is_ending:  # which cancels the step, and closes the valve for good
                words = SESSION_OVER
            else:
                words = f"{type(e).__name__}: {e}"
                logger.error(f"The operator's step {action} failed", exc_info=True)
            # Nobody knows how much of it was done, which the code tells from a refusal
            outcome = {'error': words, 'code': 'INTERNAL_ERROR'}

        self._keep(session, {**line, **outcome})
        if 'result' in outcome:
            if is_remark:
                self._event(session, action, t=line['time'], **arguments)
            elif action != 'endSession':  # of which _do() has told
                # By sentAt a window whose connection broke before the answer finds its step again
                self._event(session, 'operator', action=action, **arguments, **outcome, sentAt=sent_at)
            if session is self.session:
                self._tell_status()  # so that it is there before the answer
        kind = 'operator_done' if 'result' in outcome else 'operator_error'
        observer.send(_message(kind, {'action': action, **outcome}, request_id))

    async def _do(self, session, action, arguments, sent_at):
        """Do a step. Returns what there is to say of it, or raises Refused."""
        if action not in STEPS:
            raise Refused(f"There is no step {action!r:.40}")
        if not session:
            raise Refused("No session is running")
        if session.is_ending:
            raise Refused("The session is ending")
        if action not in DONE_LATE:
            if sent_at is None:
                raise Refused("The message does not say when it was sent, so nobody knows how late this comes")
            if (late := _now() - sent_at) > LATE_MS:
                raise Refused(f"This was sent {late / 1000:.1f} s ago. After {LATE_MS // 1000} s a step is not "
                              "done any more")
        if action in NEED_THE_EXPERIMENT:
            if session.state != 'running':
                raise Refused("The session is still starting")
            if action != 'run' and not hasattr(session.experiment, f'operator_{action}'):
                raise Refused(f"{session.file} cannot do this: it does not build on "
                              "backend/src/hallway_base.py")
        do = functools.partial(getattr(self, f'_do_{action}'), session)
        try:
            inspect.signature(do).bind(**arguments)
        except TypeError as e:
            raise Refused(f"{action}: {e}") from None
        if action == 'endSession':  # before the end that it causes
            self._event(session, 'operator', action=action, result={}, sentAt=sent_at)
        return await do(**arguments)

    async def _do_reward(self, session, ms=None):
        if ms is not None:
            setting = session.settings.get('WATER_DURATION_MS')
            if not setting:
                raise Refused("The experiment declares no limits for WATER_DURATION_MS in OPERATOR_SETTINGS, "
                              "so only a reward of the usual length can be given")
            setting.checked(ms)
        return await session.experiment.operator_reward(ms)

    async def _do_teleport(self, session, to, trial=None):
        """trial is the one that the operator saw. If it has ended since, the next one must not be aborted for it."""
        if to != 'start':
            raise Refused(f"The animal can only be put back to the 'start', not to {to!r:.40}")
        if trial is not None and trial != session.trial:
            raise Refused(f"This was meant for trial {trial!r:.40}, but now trial {session.trial} runs")
        await session.experiment.operator_teleport()

    async def _do_freeze(self, session, on):
        if not isinstance(on, bool):
            raise Refused("freeze: on has to be true or false")
        session.experiment.operator_freeze(on)

    async def _do_display(self, session, blank):
        if not isinstance(blank, bool):
            raise Refused("display: blank has to be true or false")
        self._to_windows('display', {'blank': blank})
        session.blank = blank

    async def _do_set(self, session, name, value):
        return session.experiment.operator_set(name, session.checked(name, value))

    async def _do_run(self, session, name):
        if str(name) not in session.actions:
            raise Refused(f"The experiment offers no action {name!r:.40}")
        returned = getattr(session.experiment, name)()
        if inspect.isawaitable(returned):
            returned = await returned
        return None if returned is None else {'returned': returned}

    async def _do_note(self, session, text):
        if not isinstance(text, str) or not text.strip() or len(text) > NOTE_CHARACTERS:
            raise Refused(f"A note is a text of 1 to {NOTE_CHARACTERS} characters")

    async def _do_mark(self, session):
        """There is nothing to do but to keep it."""

    async def _do_endSession(self, session):
        await self._end_session()
        return {'summary': session.summary}

    def _keep(self, session, line):
        """Keep a step in the log and, if there is a session, in its record."""
        logger.info(f"Operator: {_json(line):.1000}")
        if session:
            self._record(session, line)

    def _record(self, session, line):
        session.lines.append(_json(line, ensure_ascii=False) + "\n")
        self._write(session)

    def _write(self, session):
        """Append the lines that wait to the record, as soon as there is a data file."""
        if session.lines and session.data_file and (not session.writing or session.writing.done()):
            session.writing = asyncio.create_task(self._write_lines(session))

    async def _write_lines(self, session):
        path = os.path.splitext(session.data_file)[0] + '.operator.jsonl'
        while session.lines:
            lines = list(session.lines)
            try:
                await asyncio.to_thread(_append, path, ''.join(lines))
            except Exception as e:
                logger.error(f"Cannot write the operator's steps to {path}: {e}")
                self._report(session, 'warning', {'text': f"The operator's steps cannot be written: {e}"})
                return  # they wait for the next step
            del session.lines[:len(lines)]
            session.operator_file = path
