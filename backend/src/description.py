"""
What a start of an experiment would open and give: the answer to the message 'describe' (docs/operator-console.md).
The control window says it before a person presses Run. So nothing is opened for it, and nothing is guessed: what
cannot be known before a start is null in the answer, and nan in here.

An experiment that can be rehearsed opens no device as its file is loaded (_check_file in rehearsal.py). It is loaded as
for a start, and its class is read. No experiment is made of it, because what one begins would go on. Of any other file
only the text is read: it could open the port or the valve as soon as it runs. So it is with one that writes files then
(_watch).

operator_console.py asks for this only while no session is running, and the next one does not notice that a file has
been loaded for it (_without_a_trace).
"""

import ast
import asyncio
import builtins
import contextlib
import importlib
import inspect
import logging
import math
import numbers
import os
import random
import re
import shutil
import sys
import threading
import types
import uuid
import warnings
from collections import Counter
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Dict, Optional

from backend.src import rehearsal, rig_choice
from backend.src.experiment_loader import OUTDATED, REQUIRED_METHODS, ExperimentLoader, file_version
from backend.src.operator_console import Refused, offered, read_action, read_declared, read_setting
from backend.src.rig_choice import BASE, OPENS

LOOK_S = 3  # that Windows gets to say which ports it has and what it knows of a folder

# What is told of an experiment, besides the settings that the operator can change
TOLD = ('MAZE', 'START', 'START_HEADING', 'PORT', 'DAQ_DEVICE', 'DAQ_CHANNEL', 'WATER_DURATION_MS', 'MAX_REWARD_MS',
        'DATA_DIR', 'OPERATOR_SETTINGS', 'OPERATOR_ACTIONS')
# These methods run in a trial, like those of OPERATOR_ACTIONS. What any other one sets can count from the start
IN_A_TRIAL = ('trial_ended', 'trial_aborted', 'reward_ms')
# An experiment with one of these of its own decides for each trial how much water it gives
REWARD_RULES = ('reward_ms', '_deliver_water', '_open_valve', '_handle_trial_end')
# and with one of these where it begins, whatever its START says
START_RULES = ('_start_position', '_go_to_start')

# Not the threads of asyncio, which also write the record of the operator's steps: a folder on a network that does not
# answer can hold a thread for a minute. The ports are looked for in one of their own, so that they are known all the same
_for_ports, _for_folders = ThreadPoolExecutor(1, 'ports'), ThreadPoolExecutor(4, 'folders')


async def describe(loader: ExperimentLoader, filename=None, rig=None) -> Dict[str, Any]:
    """The data of 'description' for a file of the loader's folder, or without one what holds for the rig alone. rig:
    what a person has chosen for this PC in the place of what the file says (rig_choice.py). Raises Refused, in the
    words with which a start would fail."""
    about = {'experiment': None, 'ports': None, 'warnings': []}
    going_on = asyncio.all_tasks()
    try:
        if filename is not None:
            # In the event loop: no session can begin meanwhile
            about = _read(loader, filename, rig_choice.checked(rig))
    except (Exception, SystemExit) as e:  # a file can end the program as it runs
        raise Refused(loader.words_of(e)) from e
    finally:
        for begun in asyncio.all_tasks() - going_on:  # by the file, as it was loaded
            begun.cancel()

    loop, folder = asyncio.get_running_loop(), about.get('folder')
    looks = {loop.run_in_executor(_for_ports, _look_for_ports, about): "which ports it has"}
    if folder and folder['path'] is not None:
        looks[loop.run_in_executor(_for_folders, _look_at_folder, folder)] = f"whether {folder['path']} is there"
    await asyncio.wait(looks, timeout=LOOK_S)
    for look, what in looks.items():
        if look.done():
            look.result()
        else:
            look.cancel()  # if no thread has begun it yet, it is not needed any more
            about['warnings'].append(f"Windows has not said within {LOOK_S} s {what}")
    return about


def _look_for_ports(about: Dict[str, Any]):
    """Fill in the ports that Windows has now. None is opened."""
    from serial.tools import list_ports

    try:
        about['ports'] = [{'name': port.device, 'description': port.description}
                          for port in sorted(list_ports.comports())]
    except OSError as e:
        about['warnings'].append(f"Windows does not say which ports it has: {e}")
    for port in about['ports'] or ():
        if about.get('port') and port['name'].lower() == about['port'].lower():
            about['port'] = port['name']  # so that the two can be compared: for Windows com3 is COM3


def _look_at_folder(folder: Dict[str, Any]):
    """Fill in what Windows says of the folder of the data."""
    path = folder['path']
    folder['isThere'] = os.path.isdir(path)
    place = Path(os.path.abspath(path))
    for there in (place, *place.parents):  # a start makes the folder if it can
        with contextlib.suppress(OSError):
            folder['freeBytes'] = shutil.disk_usage(there).free
            break
    if folder['isThere']:
        folder['canWrite'] = folder['freeBytes'] != 0 and _takes_files(path)
    elif folder['freeBytes'] is None or os.path.exists(path):
        folder['canWrite'] = False  # there is no such disk, or a file has this name: no start can make the folder


def _takes_files(folder: str) -> bool:
    """Whether a file can be made in a folder, which Windows tells only to whoever makes one. This one Windows removes as
    it is closed, also if the backend is ended before that, and the folder keeps its date."""
    file = os.path.join(folder, f'{uuid.uuid4()}.tmp')
    try:
        date = os.stat(folder)
        os.close(os.open(file, os.O_CREAT | os.O_EXCL | getattr(os, 'O_TEMPORARY', 0)))
        if os.name != 'nt':
            os.remove(file)
    except OSError:
        return False
    with contextlib.suppress(OSError):
        os.utime(folder, ns=(date.st_atime_ns, date.st_mtime_ns))
    return True


# --- What the file says ----------------------------------------------------------------------------

def _read(loader: ExperimentLoader, filename, rig: Dict[str, str]) -> Dict[str, Any]:
    if filename not in loader.get_available_experiments():
        raise FileNotFoundError(f"Experiment file not found: {filename}")
    loaded = getattr(sys.modules.get(BASE), '__file__', None)
    if loaded in loader._backend and file_version(loaded) != loader._backend[loaded]:
        raise Refused("hallway_base.py has been edited since three-maze loaded it, and a start would still run the old "
                      "one. Restart three-maze first")

    folder, files, experiment_class = loader.experiments_dir, set(), None
    with _without_a_trace() as base:
        try:
            rehearsal._check_file(folder, filename, files)
            trees = [ast.parse((folder / file).read_bytes(), folder / file) for file in files]
            if _imports(trees, r'hallway_base'):
                experiment_class = _load(folder, filename)
            if not (experiment_class and issubclass(experiment_class, base.HallwayExperiment)):
                raise rehearsal.Refused(f"{filename} cannot be rehearsed: it does not build on backend/src/"
                                        "hallway_base.py but brings its own code for the ball and the valve")
            can_choose = rig_choice.counts(experiment_class, trees)
            return _told(filename, experiment_class, _set_by(trees, experiment_class), rig, can_choose)
        except rehearsal.Refused as e:
            rehearsed, why = {'available': False, 'reason': str(e)}, ""
        except _NotForThis as e:
            rehearsed, why = {'available': True}, f", because it {e} as soon as it is loaded"

        tree = ast.parse((folder / filename).read_bytes(), folder / filename)
        as_written = _as_written(tree, filename, base)
        can_choose = rig_choice.counts(as_written, [tree])
        if not hasattr(as_written, 'PORT'):
            as_written.PORT = _only_port_in(tree)
        about = _told(filename, as_written, _set_by([tree], as_written, outside_too=True), rig, can_choose)
        words = f"{filename} was only read for this and not run{why}. What its text does not say is missing here"
        return {**about, 'rehearsal': rehearsed, 'warnings': [words, *about['warnings']]}


def _imports(trees: list, module: str) -> bool:
    """Whether one of these files imports a module, by a pattern for what stands in its text."""
    return any(re.search(module, ast.unparse(node)) for tree in trees for node in ast.walk(tree)
               if isinstance(node, (ast.Import, ast.ImportFrom)))


def _load(folder: Path, filename: str) -> type:
    """The experiment class of a file, unless the file tries what is not for a description. This counts also if it goes
    on after that: with `except OSError: FOLDER = 'C:/other'` it would not say what a start gives."""
    try:
        return ExperimentLoader(folder).load_experiment(filename)
    finally:
        if _tried:
            raise _NotForThis(_tried[0])


def _told(filename: str, experiment_class: type, set_later: set, rig: Dict[str, str],
          can_choose: Dict[str, Optional[bool]]) -> Dict[str, Any]:
    """What a class says, but for the names that something else in the file sets, and what is chosen for this PC in its
    place."""
    def is_unknown(name):
        held = inspect.getattr_static(experiment_class, name, None)
        is_worked_out = hasattr(held, '__get__') and not callable(held)  # by the experiment, as a property is
        return name in set_later or None in set_later or held is math.nan or is_worked_out

    # Whatever the file does with these, a start puts them in its place
    chosen = {name: rig[name] for what, names in rig_choice.CHOICE.items() for name in names
              if can_choose[what] and name in rig}
    names = dict.fromkeys((*TOLD, *_declared(experiment_class, 'OPERATOR_SETTINGS')))
    unknown = [name for name in names if is_unknown(name) and name not in chosen]
    start = type(experiment_class.__name__, (experiment_class,),
                 {**{name: {} if name.startswith('OPERATOR_') else math.nan for name in unknown}, **chosen})

    def text(name, of=start):
        held = getattr(of, name, None)
        return str(held) if isinstance(held, (str, os.PathLike)) else None

    def in_file(what):
        parts = [None if is_unknown(name) else text(name, experiment_class) for name in rig_choice.CHOICE[what]]
        return None if None in parts else '/'.join(parts)

    def is_own(rule):
        return rule in set_later or None in set_later or getattr(getattr(start, rule, None), '__module__', None) != BASE

    settings, problems = {}, []
    if hasattr(start, 'operator_set'):  # as in a session (loaded() of operator_console.py)
        settings, problems = read_declared(start, 'OPERATOR_SETTINGS', read_setting)
    actions, more = read_declared(start, 'OPERATOR_ACTIONS', read_action)
    problems += more
    ms, most = getattr(start, 'WATER_DURATION_MS', math.nan), getattr(start, 'MAX_REWARD_MS', math.nan)
    if not isinstance(ms, numbers.Real):
        problems.append(f"WATER_DURATION_MS is {ms!r:.40}, not a number: with that the valve stays closed")
        ms = None
    elif ms > most:
        problems.append(f"WATER_DURATION_MS is {ms}. Above MAX_REWARD_MS, {most} ms, the valve stays closed")
    has_start = hasattr(start, '_start_position')
    if has_start and any(map(is_own, START_RULES)) and 'START' not in unknown:
        unknown.append('START')
    if unknown:
        problems.append(f"{filename} decides {', '.join(unknown)} in its code, so nobody can say that before a start")
    in_its_place = {}
    for what, names in rig_choice.CHOICE.items():
        if names[0] not in rig:
            continue
        value, its = '/'.join(rig[name] for name in names), in_file(what)
        if can_choose[what] is None:
            problems.append(f"Whether {value}, which is chosen for this PC, counts for {filename} shows at the start")
        elif not can_choose[what]:
            problems.append(f"{value}, which is chosen for this PC, does not count for {filename}, which decides by "
                            f"itself {rig_choice.DECIDES[what]}")
        elif its is None or not rig_choice.is_same(what, its, value):
            in_its_place[what] = its
    return {
        'experiment': filename,
        'maze': text('MAZE'),
        'start': _place_of_start(start) if has_start and not {'START', 'START_HEADING'} & {*unknown} else None,
        'port': text('PORT'),
        'ports': None,
        'output': f"{text('DAQ_DEVICE')}/{text('DAQ_CHANNEL')}" if text('DAQ_DEVICE') and text('DAQ_CHANNEL') else None,
        'reward': {'ms': ms, 'variable': any(map(is_own, REWARD_RULES))},
        **offered(start, settings, actions),
        'folder': {'path': text('DATA_DIR'), 'isThere': None, 'canWrite': None, 'freeBytes': None},
        'canChoose': can_choose,
        'inFile': in_its_place,
        'rehearsal': {'available': True},
        'warnings': problems
    }


def _place_of_start(experiment_class: type) -> Dict[str, float]:
    """Where trials begin. If that is no place it fails, in the words with which a start does."""
    x, z, _, heading = experiment_class._start_position(types.SimpleNamespace(
        START=experiment_class.START, START_HEADING=experiment_class.START_HEADING, start_height=0)).tolist()
    return {'x': x, 'z': z, 'heading': heading}


def _declared(experiment_class: type, name: str) -> Mapping:
    held = getattr(experiment_class, name, None)
    return held if isinstance(held, Mapping) else {}


def _set_by(trees: list, experiment_class: type, outside_too=False) -> set:
    """The attributes that the methods of a file set, or can set, but for the methods that only run in a trial, and, if
    it was not run, the code outside of its classes as well. None among them stands for one whose name is not in the
    text."""
    during = {*IN_A_TRIAL, *_declared(experiment_class, 'OPERATOR_ACTIONS')}
    parts = [node for tree in trees for node in ast.walk(tree)
             if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name not in during]
    if outside_too:
        parts += [node for tree in trees for node in tree.body if not isinstance(node, ast.ClassDef)]
    config = _declared(experiment_class, 'CONFIG_KEYS')  # what initialize() sets of the config that it is given
    names = set()
    for part in parts:
        nodes, method = list(ast.walk(part)), getattr(part, 'name', None)
        # With one of its own, which does not call that of hallway_base.py, it opens something else than its class says
        if method in OPENS and not any(getattr(node, 'attr', None) == method for node in nodes):
            names.update(OPENS[method])
        for node in nodes:
            if isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Store):
                names.add(node.attr)
            elif getattr(node, 'attr', None) in ('__dict__', '__setattr__') or getattr(node, 'id', None) == 'vars':
                names.add(None)
            elif isinstance(node, ast.Call) and getattr(node.func, 'id', None) == 'setattr':
                name = node.args[1] if len(node.args) > 1 else None
                names.add(name.value if isinstance(name, ast.Constant) else None)
            elif method in ('__init__', 'initialize') and isinstance(node, (ast.Constant, ast.keyword)):
                word = node.value if isinstance(node, ast.Constant) else node.arg
                if word in config:
                    names.add(config[word])
    return names


def _as_written(tree: ast.Module, filename: str, base) -> type:
    """The experiment of a file that must not run, as a class with what stands in the text (_literals). If it builds on
    a class of the file or of hallway_base.py, it has what that has. Raises what a start would fail with, as far as the
    text tells."""
    if _imports([tree], r'\bbackend\.src\b.*\bexperiment_base\b'):
        raise ValueError(OUTDATED.format(filename))
    known = {**vars(builtins), **{alias.asname or alias.name: getattr(base, alias.name, None) for node in ast.walk(tree)
                                  if isinstance(node, ast.ImportFrom) and node.module == BASE for alias in node.names}}
    module = types.ModuleType('as_written')
    for node in tree.body:
        if isinstance(node, ast.ClassDef):
            parents = [getattr(base, one.attr, None) if isinstance(one, ast.Attribute)
                       else known.get(getattr(one, 'id', None)) for one in node.bases]
            held = _literals(node)
            if None in parents:  # one of another file, which may have a port and all that an experiment needs
                held = {'PORT': None, 'CONFIG_KEYS': base.HallwayExperiment.CONFIG_KEYS, 'has_unknown_parent': True,
                        **dict.fromkeys(REQUIRED_METHODS, math.nan), **held}
            held.update((method, print) for method in REQUIRED_METHODS if held.get(method) is math.nan)
            known[node.name] = type(node.name, tuple(one for one in parents if isinstance(one, type)),
                                    {**held, '__module__': module.__name__})
            setattr(module, node.name, known[node.name])
    written = ExperimentLoader._find_experiment_class(module, filename)
    if getattr(written, 'HARDWARE_MODE', None) in ('managed', 'autonomous'):
        raise ValueError(OUTDATED.format(filename))
    return written


def _only_port_in(tree: ast.Module) -> Optional[str]:
    """The port of an experiment that has no name for it: it opens it with code of its own, somewhere in the file."""
    ports = {node.value for node in ast.walk(tree)
             if isinstance(node, ast.Constant) and re.fullmatch(r'(?i)COM\d+', str(node.value))}
    return ports.pop() if len(ports) == 1 else None


def _literals(written: ast.ClassDef) -> Dict[str, Any]:
    """What a class gives as it stands in the text, such as a number, a word or a dictionary of them; nan for the
    rest."""
    times = Counter(node.id for node in ast.walk(written)
                    if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store))
    held: Dict[str, Any] = dict.fromkeys(times, math.nan)
    for node in written.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            is_property = any(getattr(one, 'id', None) == 'property' for one in node.decorator_list)
            held[node.name] = math.nan if is_property else print  # any function will do
        elif isinstance(node, (ast.Assign, ast.AnnAssign)):
            name = getattr(node.targets[0] if isinstance(node, ast.Assign) else node.target, 'id', None)
            if times[name] == 1:
                with contextlib.suppress(ValueError, TypeError):
                    held[name] = ast.literal_eval(node.value)
    return held


# --- Without a trace -------------------------------------------------------------------------------

# How Python tells an audit hook that something on the disk is about to change, besides 'open'
CHANGES = ('os.mkdir', 'os.remove', 'os.rename', 'os.rmdir', 'os.truncate', 'os.link', 'os.symlink', 'os.chmod',
           'os.utime')
WRITES = os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_TRUNC
DEVICE = re.compile(r'(?i)(^|[\\/])COM\d+:?$')  # as in open('COM4'), which rehearsal.py does not find

_watched = None  # the thread that loads a file for a description now
_tried: list = []  # what the file would have done there that is not for this, in words


class _NotForThis(PermissionError):
    """What a file would do as it is loaded, but not for a description. To the file it is as if Windows refused it."""


def _watch(event: str, args: tuple):
    """An audit hook: Python calls it before anything touches a file or a folder, whatever does it. With
    open('D:/sides.csv', 'w') outside of its methods an experiment would empty the file of the last session as soon as
    somebody chooses it. A running session opens no files, so that this costs it nothing."""
    if _watched is None or _watched != threading.get_ident():
        return
    if event == 'open' and DEVICE.search(str(args[0])):
        does = f"opens {args[0]}"
    elif event == 'open' and args[2] & WRITES:
        does = f"writes {args[0]}"
    elif event == '_winapi.CopyFile2':  # shutil.copy2()
        does = f"writes {args[1]}"
    elif event in CHANGES and os.path.exists(args[0]) != (event == 'os.mkdir') and not str(args[0]).endswith('.pyc'):
        does = f"changes {args[0]}"
    else:
        return  # it changes nothing, such as the making of a folder that is there, or only what Python has compiled
    _tried.append(does)
    raise _NotForThis(does)


sys.addaudithook(_watch)


def _open_nothing(experiment):
    raise rehearsal.Refused("Nothing is opened for a description")


def _is_loaded_for_a_start(name: str) -> bool:
    return name == BASE or name.partition('.')[0] == 'experiments'


@contextlib.contextmanager
def _without_a_trace():
    """hallway_base.py is loaded anew in here, and so are the files of experiments/; then all of it is forgotten. The
    next session finds what it would have found: these files with what their classes hold, or none of them, so that an
    edit of hallway_base.py before the first session counts. It also finds as they were the random numbers, the current
    folder, sys.path, the filters of warnings and the level of the log.

    The hallway_base.py of in here reaches no rig, also if a file begins something with it that goes on. Nothing can
    write a file meanwhile (_watch)."""
    global _watched
    import numpy  # which hallway_base.py needs as well

    package = importlib.import_module('backend.src')
    modules = {name: sys.modules.pop(name) for name in list(sys.modules) if _is_loaded_for_a_start(name)}
    root = logging.getLogger()
    logs = [logging.getLogger(f'backend.src.{name}') for name in ('experiment_loader', 'rehearsal')]
    as_it_was = [(random.setstate, random.getstate()), (numpy.random.set_state, numpy.random.get_state()),
                 (root.setLevel, root.level), (os.chdir, os.getcwd())]
    path, sys.path = sys.path, [*sys.path]
    leaves_no_compiled_files, sys.dont_write_bytecode = sys.dont_write_bytecode, True
    for log in logs:
        log.disabled = True  # else the log would tell of a start
    _tried.clear()
    _watched = threading.get_ident()
    try:
        with warnings.catch_warnings(action='ignore'):
            base = importlib.import_module(BASE)
            base.HallwayExperiment._new_port = base.HallwayExperiment._new_daq_task = _open_nothing
            yield base
    finally:
        _watched = None
        for name in list(sys.modules):  # a list, as another thread can import something meanwhile
            if _is_loaded_for_a_start(name):
                del sys.modules[name]
        vars(package).pop('hallway_base', None)
        sys.modules.update(modules)
        if BASE in modules:
            package.hallway_base = modules[BASE]
        for log in logs:
            log.disabled = False
        sys.path, sys.dont_write_bytecode = path, leaves_no_compiled_files
        for put_back, what in as_it_was:
            put_back(what)
