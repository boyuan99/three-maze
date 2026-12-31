"""
A rehearsal: an experiment as it runs in a session, but without ball, valve and animal.

The scene window asks for one with experiment_register {filename, config, rehearsal: true}. Everything in it
is the code of a session, from the loading of the file to the summary, except for two stand-ins:

- Ball is in the place of the Teensy's port and sends the Teensy's own lines. How it rolls is said by two
  messages: drive {forward, left, turn, look}, from keys and mouse (src/console/drive.js), and walker {on}.
- DryValve is in the place of the DAQ task and notes when the valve would have opened, and for how long.

The data file lies in <DATA_DIR>/rehearsals/, that of the folder that is chosen for this PC if there is one
(rig_choice.py), or below ELSEWHERE on a PC that has no such drive. The experiment's
name begins with 'rehearsal_' in every line that it logs, and in the names of its files.

Nothing in a rehearsal can open the port or the valve. A file whose text shows that it could open a device by
itself is refused before it runs (_check_file). That leaves _new_port() and _new_daq_task() of hallway_base.py:
load() puts others in front of these two, and as long as a rehearsal is running they refuse.

And nothing of a rehearsal can get into a session: only load() adds it, to a class of its own that serves for one
run, and every start loads the files of experiments/ anew (experiment_loader.py).

hallway_base.py is imported with the first experiment, and not with this module, so that an edit before it
counts.
"""

import ast
import asyncio
import importlib
import logging
import math
import os
import random
import re
import time
from collections import deque
from pathlib import Path
from typing import Any, Dict, Optional

from backend.src import rig_choice

logger = logging.getLogger(__name__)

FULL_SPEED = 50.0              # cm/s, forward and sideways together
FULL_TURN = math.radians(120)  # rad/s
DRIVE_HOLDS_S = 0.5            # how long a message drive counts: if no other comes, the animal stops
HIGHEST_VOLTS = 5.0            # that the card gives, as _new_daq_task() of hallway_base.py asks it to
ELSEWHERE = Path(__file__).resolve().parents[2] / 'data'  # git ignores it; rigs/sim.json uses it as well

# What an experiment file may import: modules that open no device and start no other program
HARMLESS = frozenset((
    '__future__', 'abc', 'asyncio', 'bisect', 'collections', 'configparser', 'contextlib', 'copy', 'csv',
    'dataclasses', 'datetime', 'decimal', 'enum', 'fractions', 'functools', 'glob', 'heapq', 'io', 'itertools',
    'json', 'logging', 'math', 'numbers', 'numpy', 'operator', 'os', 'pandas', 'pathlib', 'pprint', 'random',
    're', 'scipy', 'shutil', 'statistics', 'string', 'sys', 'tempfile', 'textwrap', 'time', 'traceback', 'types',
    'typing', 'uuid', 'warnings'))
# What it may not name all the same: the two methods that reach the rig, what leads to modules and code that
# nobody sees here, and what reaches other programs
FORBIDDEN = re.compile(r'_new_port|_new_daq_task|__import__|modules|eval|exec|ctypeslib|[pP]open|startfile|system|'
                       r'subprocess|(create_)?subprocess_(exec|shell)|(spawn|exec)[lv]p?e?|'
                       r'open_connection|create_(connection|datagram_endpoint)')
OWN_PATH = re.compile(r'[A-Za-z]:[\\/]|[\\/]{2}')  # the beginning of 'D:/notes.csv' and of '//nas/notes.csv'

running = False  # whether the experiment that main.py has loaded last is a rehearsal


class Refused(Exception):
    """Why an experiment is not rehearsed, or a ball not rolled, in words for the operator."""


def keep_off():
    """hallway_base.py calls this before it opens the port or the valve. A rehearsed experiment does not get that far,
    but another one would that it starts by itself."""
    if running:
        raise Refused("In a rehearsal nothing opens the serial port or the valve. The stand-ins for them serve the "
                      "experiment itself, not another one that it starts")


# --- Which experiments can be rehearsed ------------------------------------------------------------

def load(loader, filename: str, rig: Optional[Dict[str, str]] = None) -> type:
    """The class of an experiment file, with what a rehearsal has of its own in front. rig: what is chosen for this PC
    (rig_choice.py). Of that only the folder counts here, and the names of the others in the log.

    Raises Refused, and whatever loader.load_experiment() raises.
    """
    if filename not in loader.get_available_experiments():
        raise FileNotFoundError(filename)
    _check_file(loader.experiments_dir, filename, set())
    experiment_class = loader.load_experiment(filename)
    base = importlib.import_module('backend.src.hallway_base')
    if not issubclass(experiment_class, base.HallwayExperiment):
        raise Refused(f"{filename} cannot be rehearsed: it does not build on backend/src/hallway_base.py but "
                      "brings its own code for the ball and the valve, and a rehearsal has no stand-ins for those")
    for cls in experiment_class.__mro__:  # those from experiments/ serve for this run alone
        if cls.__module__.partition('.')[0] == 'experiments' and hasattr(cls, 'DATA_DIR'):
            cls.DATA_DIR = _among_rehearsals(cls.DATA_DIR)
    rig_choice.hold(experiment_class, {name: _among_rehearsals(value) if name == 'DATA_DIR' else value
                                       for name, value in (rig or {}).items()})
    logger.info(f"{filename} is rehearsed: neither the serial port nor the valve will be opened")
    return type(experiment_class.__name__, (Rehearsal, experiment_class), {'__module__': experiment_class.__module__})


def _check_file(folder: Path, filename: str, checked: set):
    """Refuse a file that could open a device by itself, before anything in it runs. The files of the folder that it
    imports count as well."""
    checked.add(filename)

    def refuse(node, does, why="and could open a device with it. A rehearsal has stand-ins only for the port and "
                               "the valve that backend/src/hallway_base.py opens"):
        raise Refused(f"This experiment cannot be rehearsed: {filename} {does} in line {node.lineno}, {why}")

    nodes = list(ast.walk(ast.parse((folder / filename).read_bytes(), folder / filename)))
    in_functions = {inner for node in nodes if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
                    for inner in ast.walk(node)}
    for node in nodes:
        for name in _imported(node):
            package, _, rest = name.partition('.')
            module = rest.partition('.')[0]
            is_beside_it = (package == 'experiments' and (folder / f"{module}.py").is_file()
                            and not (folder / module / '__init__.py').is_file())  # which Python would take instead
            if is_beside_it:
                if node in in_functions:
                    refuse(node, f"imports {name}", "inside a function, where it may no longer be as it was checked. "
                                                    "Import it at the top of the file")
                for file in ('__init__.py', f"{module}.py"):  # Python runs the first with any file of the folder
                    if file not in checked and (folder / file).is_file():
                        _check_file(folder, file, checked)
            elif package not in HARMLESS and not f"{name}.".startswith('backend.src.hallway_base.'):
                refuse(node, f"imports {name}")
    data_dirs = {inner for node in nodes if isinstance(node, (ast.Assign, ast.AnnAssign))
                 and 'DATA_DIR' in ast.unparse(node).partition('=')[0] for inner in ast.walk(node)}
    for node in nodes:
        if isinstance(node, ast.Constant) and OWN_PATH.match(str(node.value)) and node not in data_dirs:
            logger.warning(f"{filename} names {node.value} in line {node.lineno}. What it writes there, it writes in "
                           "a rehearsal too: only self.DATA_DIR lies among the rehearsals")
        # The name of a variable, of an attribute, and of what is imported or defined. What an object calls its own is
        # harmless: self._new_daq_task() finds the stand-in, and super()._new_daq_task() does not
        is_its_own = getattr(getattr(node, 'value', None), 'id', None) == 'self'
        for name in (getattr(node, kind, None) for kind in ('id', 'attr', 'name', 'module')):
            if name and any(map(FORBIDDEN.fullmatch, name.split('.'))) and not is_its_own:
                refuse(node, f"uses {name}")
        # 'import backend.src.hallway_base' brings the whole package, and with it the ports of the Serial Monitor
        if isinstance(node, ast.Attribute) and re.match(r'backend\.src\.(?!hallway_base\b)', ast.unparse(node)):
            refuse(node, f"uses {ast.unparse(node)}")


def _imported(node) -> list:
    """The full names that an import statement brings, such as 'numpy.random.default_rng'."""
    if isinstance(node, ast.Import):
        return [alias.name for alias in node.names]
    if isinstance(node, ast.ImportFrom):
        module = ['experiments'] * bool(node.level) + [node.module] * bool(node.module)
        return ['.'.join([*module, alias.name]) for alias in node.names]
    return []


# --- The experiment in a rehearsal -----------------------------------------------------------------

def _among_rehearsals(folder):
    """The folder of the rehearsals in a folder of the data, or that itself if it is in one already."""
    if not isinstance(folder, (str, os.PathLike)) or 'rehearsals' in Path(folder).parts:
        return folder
    return type(folder)(os.path.join(folder, 'rehearsals'))


class Rehearsal:
    """What load() puts in front of an experiment's class."""

    stand_in_ball: Optional['Ball'] = None

    def _new_port(self):
        self.log("No serial port is opened: keys, mouse or the walker roll the ball, and nobody licks")
        self.stand_in_ball = Ball(self)
        return self.stand_in_ball

    def _new_daq_task(self):
        self.log("No DAQ task is opened: rewards are counted, and no water comes")
        return DryValve(self)

    def __setattr__(self, name: str, value):
        """What a rehearsal leaves behind says that it is one, and its data stay apart from those of the sessions,
        wherever the experiment wants them."""
        if name == 'experiment_id':
            value = f"rehearsal_{value}"
        elif name == 'DATA_DIR':
            value = _among_rehearsals(value)
        elif name == 'data_file_path':
            self._refuse_file_of_sessions(value)  # before the experiment opens it, which would empty it
        elif name == 'event_callback' and value:
            value = self._with_the_look(value)
        super().__setattr__(name, value)

    def _with_the_look(self, send):
        """Whoever turns the animal with the mouse sees at once where they look, ahead of the ball. For that a sample of a
        rehearsal says to the window (src/rehearsal/mouseLook.ts), besides what one of a session says: heading, rad, that
        it leads to; look, how much of the turn of the mouse is in it; and held, whether the animal does not turn."""
        async def event_callback(event_type: str, data: Dict[str, Any]):
            if event_type == 'serial_data' and self.stand_in_ball:
                data = {**data, 'heading': self.realtime_theta, 'look': self.stand_in_ball.look_read,
                        'held': self.frozen_by_operator}
            await send(event_type, data)
        return event_callback

    def _refuse_file_of_sessions(self, path):
        if not isinstance(path, (str, os.PathLike)):
            return  # there is none
        file = Path(os.path.abspath(path))
        if 'rehearsals' not in file.parent.parts:
            raise Refused(f"This experiment cannot be rehearsed: its data file is {file}, and not in self.DATA_DIR, "
                          "which keeps the data of a rehearsal apart from those of the sessions" + (
                              ". It has been opened already: see whether its rows are still there"
                              if getattr(self, 'data_file', None) else ""))

    def _open_data_file(self):
        try:
            os.makedirs(self.DATA_DIR, exist_ok=True)
        except FileNotFoundError:  # there is no such drive: this is not the PC of the rig
            # In front of the experiment's class, where a folder that is chosen for this PC holds
            wanted, type(self).DATA_DIR = self.DATA_DIR, _among_rehearsals(str(ELSEWHERE))
            vars(self).pop('DATA_DIR', None)
            self.log(f"This PC has no place for {wanted}, so no session could start on it. The data of this "
                     f"rehearsal go to {self.DATA_DIR}", logging.WARNING)
        super()._open_data_file()
        self._refuse_file_of_sessions(getattr(self.data_file, 'name', None))  # if it did not say where that is

    def get_state(self) -> Dict[str, Any]:
        return {'rehearsal': True, **super().get_state()}

    def _summarize(self, elapsed: float) -> Dict[str, Any]:
        print("REHEARSAL: no animal ran, and for the rewards below no water came", flush=True)
        return {'rehearsal': True, **super()._summarize(elapsed)}

    async def initialize(self, config: Dict[str, Any]) -> Dict[str, Any]:
        return await _not_for_ever(super().initialize(config), "initialize", 25)  # the window waits for 30 s

    async def terminate(self) -> Dict[str, Any]:
        try:
            # main.py ends one experiment after the other. The next one takes 2.5 s to begin, and a quit leaves 4 s
            return await _not_for_ever(super().terminate(), "terminate", 2)
        finally:
            if self.stand_in_ball and self.stand_in_ball.is_open:
                self.stand_in_ball.close()
                self.log("The end of this experiment does not close the port and the valve. After a session the next "
                         "one could not begin, and the valve would stay as it is", logging.ERROR)

    async def process_position_update(self, data: Dict[str, Any]) -> Dict[str, Any]:
        reply = await super().process_position_update(data)
        if self.stand_in_ball:
            self.stand_in_ball.animal_is_at(data.get('x', 0), data.get('z', 0),
                                            was_put_back=reply.get('action') == 'set')
        return reply


async def _not_for_ever(step, name: str, seconds: float):
    """Await a step of the experiment itself. As long as it lasts, no other experiment can begin, or none can end."""
    try:
        async with asyncio.timeout(seconds) as limit:
            return await step
    except TimeoutError:
        if not limit.expired():
            raise  # it is one of the experiment's own
        raise Refused(f"{name}() of the experiment is still not over after {seconds} s. If it waits for the Teensy: "
                      "the stand-in for it gives no answer") from None


class StandIn:
    IN_THE_PLACE_OF = ''

    def __getattr__(self, name):  # of what it does not have
        raise AttributeError(f"The stand-in for the {self.IN_THE_PLACE_OF} has no {name}: it does only what "
                             f"backend/src/hallway_base.py needs of a {self.IN_THE_PLACE_OF}")


class DryValve(StandIn):
    """Like the card it takes no voltage beyond its range, and none once it is closed."""

    IN_THE_PLACE_OF = 'DAQ task'

    def __init__(self, experiment):
        self._log = experiment.log
        self._output = f"{experiment.DAQ_DEVICE}/{experiment.DAQ_CHANNEL}"  # an experiment can have more than one
        self._now = time.perf_counter
        self._open_since = None
        self._is_closed = False

    def write(self, data, auto_start=None, timeout=None):
        if self._is_closed:
            raise RuntimeError("The DAQ task is closed")
        volts = data[-1] if hasattr(data, '__len__') else data
        if not 0 <= volts <= HIGHEST_VOLTS:
            raise ValueError(f"The card gives 0 to {HIGHEST_VOLTS} V, not {volts} V")
        if volts and self._open_since is None:
            self._open_since = self._now()
        elif not volts and self._open_since is not None:
            open_ms = 1000 * (self._now() - self._open_since)
            self._log(f"The valve would have been open for {open_ms:.0f} ms ({self._output})")
            self._open_since = None

    def close(self):
        if self._open_since is not None and not self._is_closed:
            self._log(f"The valve would have stayed open! ({self._output})", logging.ERROR)
        self._is_closed = True


class Ball(StandIn):
    """A ball without an animal, at the end of the Teensy's serial port.

    After the init line it sends a line for every sample, at the rate that this line asks for. The counts in
    it are what the ball has rolled since the last one, by the experiment's own calibration (ENCODER_TO_CM,
    YAW_PER_COUNT): a rehearsal cannot show that this is wrong. Only the turn of the mouse is not in whole counts, of
    which each is 3 degrees: the animal looks where the person does.
    """

    IN_THE_PLACE_OF = 'serial port'

    def __init__(self, experiment):
        self.port = f"stand-in for {experiment.PORT}"
        self.is_open = True
        self._log = experiment.log
        self._now = time.perf_counter  # not the clock of asyncio, which goes in steps of 16 ms on Windows
        self._period_ms = None        # between two samples; None before the init line
        self._started_at = 0.0
        self._sent = 0
        self._lines = deque()         # sent, and not read yet
        self._look = 0.0              # what the mouse has turned to the left in all, rad, as the window has said it last
        self._look_sent = 0.0         # ... and how much of that is in the samples
        self._looks = deque()         # the same up to each of the lines
        self.look_read = 0.0          # ... and up to the one that was read last
        self._rad_per_count = experiment.YAW_PER_COUNT

        # Each to the left, forward and in the turn, as the Teensy sends them
        self._full_speed = (FULL_SPEED / experiment.ENCODER_TO_CM, FULL_SPEED / experiment.ENCODER_TO_CM,
                            FULL_TURN / experiment.YAW_PER_COUNT)  # counts per s
        self._counts = [0.0, 0.0, 0.0]  # since the last sample, with the fraction that was left over there
        self._counted_until = 0.0
        self._plan = []               # how it goes on: [(the three parts of full speed, until when), ...]
        self._walker = None

    # What the experiment does with its port

    def write(self, data: bytes) -> int:
        line = data.decode('utf-8').strip()
        if init := re.fullmatch(r'\d+,([1-9]\d*),\d+,1', line):
            self._period_ms, self._sent, self._counts = int(init[1]), 0, [0.0, 0.0, 0.0]
            self._started_at = self._counted_until = self._now()
        elif self._period_ms is None:
            raise Refused(f"The stand-in for the ball does not know the init line {line!r}")
        else:
            self._log(f"The Teensy would have been sent {line!r}")
        return len(data)

    @property
    def in_waiting(self) -> int:
        self._catch_up()
        return sum(map(len, self._lines))

    def readline(self) -> bytes:
        if not self._lines:
            return b''
        self.look_read = self._looks.popleft()
        return self._lines.popleft()

    def close(self):
        self.is_open, self._period_ms = False, None
        self.walk(False)

    def _catch_up(self):
        """Send the samples that are due by now, and count what the ball has rolled since."""
        now = self._now()
        while self._period_ms and (due := self._started_at + (self._sent + 1) * self._period_ms / 1000) <= now + 1e-9:
            self._count(due)
            self._send()
        self._count(now)

    def _count(self, until: float):
        while self._plan and self._counted_until < until:
            parts, end = self._plan[0]
            seconds = max(min(end, until) - self._counted_until, 0)
            self._counts = [count + full * part * seconds
                            for count, full, part in zip(self._counts, self._full_speed, parts)]
            self._counted_until += seconds
            if end <= until:
                self._plan.pop(0)
        self._counted_until = max(self._counted_until, until)

    def _send(self):
        self._sent += 1
        whole = left, forward, turn = [round(count) for count in self._counts]
        self._counts = [count - sent for count, sent in zip(self._counts, whole)]
        if look := self._look - self._look_sent:
            turn += look / self._rad_per_count
            self._look_sent = self._look
        self._looks.append(self._look_sent)
        period_us = self._period_ms * 1000
        sensor = f"{left},{forward},{period_us}"
        self._lines.append(f"{self._sent * period_us},{sensor},{sensor},{left},{forward},{turn},0,0,{self._sent}\r\n"
                           .encode())

    # What rolls it

    def drive(self, forward: float, left: float, turn: float, look: Optional[float] = None):
        """Roll with these parts of full speed for DRIVE_HOLDS_S. look: what the mouse has turned to the left in all, rad.
        The next sample has all of it that none has had, however much: so nothing is lost with a message that is."""
        looks = look is not None and look != self._look
        moves = bool(forward or left or turn or looks)
        if self._walker and not moves:
            return  # a key was let go that had been pressed before the walker began
        if looks:
            self._look = look
        self._walker = None  # it gives way to whoever wants to move
        slower = max(math.hypot(forward, left), 1)
        self._go_on([((left / slower, forward / slower, turn), self._now() + DRIVE_HOLDS_S)] if moves else [])

    def walk(self, on: bool):
        """Let the ball roll by itself, or stop it."""
        self._walker = Walker(self._now()) if on else None
        self._go_on([Walker.RUN] if on else [])

    @property
    def driver(self) -> Optional[str]:
        self._catch_up()
        return 'walker' if self._walker else 'keys' if self._plan else None

    def animal_is_at(self, x: float, z: float, was_put_back: bool):
        """The window has answered a sample with this place; from there the animal may have gone back to the
        start."""
        if self._walker and was_put_back:
            self.walk(True)
        elif self._walker and (turn := self._walker.turn_at(self._now(), x, z)):
            self._go_on([((0, 0, math.copysign(1, turn)), self._now() + abs(turn) / FULL_TURN), Walker.RUN])

    def _go_on(self, plan: list):
        self._catch_up()
        self._plan = plan


class Walker:
    """Finds a way without knowing the maze: it runs on, and turns away when it does not get on.

    Then it turns to the left or to the right, as chance has it. If it soon stands again it tries the other
    side, and goes back at last. The angles vary a little: in an open field it would go round in a square.
    """

    SPEED = 30.0                                  # cm/s
    RUN = ((0, SPEED / FULL_SPEED, 0), math.inf)  # for the plan of the ball
    LOOKS_BACK_S = 0.5                            # over this time it takes its speed
    SOON = 25.0                                   # cm
    chance = random.Random()                      # its own: an experiment may have seeded the common one

    def __init__(self, now: float):
        self._runs_from = now   # until then it turns
        self._track = deque()   # where the animal has been lately: (time, x, z)
        self._begin = None      # where it was when this run began
        self._fastest = 5.0     # cm/s. Below 60 frames a second v0.3 moves the animal more slowly
        self._turns = []        # degrees, those that are still to be tried at this place

    def turn_at(self, now: float, x: float, z: float) -> Optional[float]:
        """The angle to turn by, to the left in rad, or None to run on."""
        if now < self._runs_from:
            return None
        self._begin = self._begin or (x, z)
        self._track.append((now, x, z))
        while len(self._track) > 1 and now - self._track[1][0] >= self.LOOKS_BACK_S:
            self._track.popleft()
        then, x0, z0 = self._track[0]
        if now - then < self.LOOKS_BACK_S:
            return None
        speed = math.dist((x, z), (x0, z0)) / (now - then)
        self._fastest = max(self._fastest, speed)
        if speed > 0.4 * self._fastest:
            return None

        if not self._turns or math.dist((x, z), self._begin) > self.SOON:
            side = self.chance.choice((-90, 90))
            self._turns = [side, 180, -side]
        turn = math.radians(self._turns.pop(0) + self.chance.uniform(-10, 10))
        self._runs_from = now + abs(turn) / FULL_TURN
        self._begin = None
        self._track.clear()
        return turn


# --- The messages ----------------------------------------------------------------------------------

def status(experiment) -> Dict[str, Any]:
    """What a status says of a rehearsal besides; nothing for a session. The driver is 'keys', which means the
    mouse too, 'walker' or None."""
    if not isinstance(experiment, Rehearsal):
        return {}
    return {'rehearsal': True, 'driver': experiment.stand_in_ball.driver if experiment.stand_in_ball else None}


def drive(experiment, data: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The message drive {forward, left, turn}, each from -1 to 1, and look, any number of rad, if somebody has the
    mouse. Only a refusal is answered."""
    try:
        parts = [data.get(name, 0) for name in ('forward', 'left', 'turn')]
        for part in parts:
            if isinstance(part, bool) or not isinstance(part, (int, float)) or not -1 <= part <= 1:
                raise Refused(f"forward, left and turn are numbers from -1 to 1, not {part!r:.40}")
        look = data.get('look')
        if look is not None and (isinstance(look, bool) or not isinstance(look, (int, float)) or not math.isfinite(look)):
            raise Refused(f"look is a number of rad, not {look!r:.40}")
        _ball_of(experiment).drive(*parts, look)
        return None
    except Refused as e:
        return {"type": "drive_error", "data": {"error": str(e)}}


def walk(experiment, data: Dict[str, Any]) -> Dict[str, Any]:
    """The message walker {on}."""
    try:
        on = data.get('on')
        if not isinstance(on, bool):
            raise Refused(f"on is true or false, not {on!r:.40}")
        _ball_of(experiment).walk(on)
        return {"type": "walker_done", "data": {"on": on}}
    except Refused as e:
        return {"type": "walker_error", "data": {"error": str(e)}}


def _ball_of(experiment) -> Ball:
    if not isinstance(experiment, Rehearsal):
        raise Refused("No rehearsal is running, and in a session only the animal rolls the ball")
    if not experiment.stand_in_ball:
        raise Refused("The rehearsal has not begun yet")
    return experiment.stand_in_ball
