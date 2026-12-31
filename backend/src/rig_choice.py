"""
What a person has chosen for this computer in the place of what the experiments say: the port of the ball, the folder
of the data, the output of the card that opens the valve. Electron's main process keeps it (electron/rigChoice.cjs). It
comes by the names that the experiments have for it, in the config of experiment_register and in 'describe':

    rig: {'PORT': 'COM12', 'DATA_DIR': 'E:/mice', 'DAQ_DEVICE': 'Dev2', 'DAQ_CHANNEL': 'ao1'}

Each is there only if somebody has chosen it. hold() puts it into the class of an experiment before one is made of it,
and there it stays: whatever the file has in its class and whatever its code sets later, self.PORT is the port that was
chosen. Only classes of the files in experiments/ are changed. They serve for one run (experiment_loader.py), and those
of hallway_base.py, which all experiments share, are never touched, so nothing of it is left for the next session.

It does not count for an experiment that opens something with code of its own and does not ask for these names; and the
output of the valve not for one that names another output besides, or whose code chooses it: it may have several valves,
and all of its water would come from one. counts() says that, for description.py before a start and for hold() at it, so
that nothing of it is held then.
"""

import ast
import inspect
import logging
import os
import re
import sys
from typing import Dict, Iterable, List, Optional

logger = logging.getLogger(__name__)

# What can be chosen, by its name in the control window, and the names that an experiment has for it
CHOICE = {'ballPort': ('PORT',), 'waterOutput': ('DAQ_DEVICE', 'DAQ_CHANNEL'), 'dataFolder': ('DATA_DIR',)}
# What an experiment for which one of them does not count decides by itself, in words for the operator
DECIDES = {'ballPort': "which port it opens", 'waterOutput': "which output opens the valve",
           'dataFolder': "where its data go"}

BASE = 'backend.src.hallway_base'
# The methods of hallway_base.py that open something, and what each asks for
OPENS = {'_open_serial': ('PORT',), '_new_port': ('PORT',), '_open_data_file': ('DATA_DIR',),
         '_open_daq': ('DAQ_DEVICE', 'DAQ_CHANNEL'), '_new_daq_task': ('DAQ_DEVICE', 'DAQ_CHANNEL')}
OUTPUT = r'(^|/)ao(\d+$|$|[{%])'  # 'ao1', 'Dev2/ao1', and the beginning of f'Dev2/ao{n}'


def checked(rig) -> Dict[str, str]:
    """The choice as it came, {} without one. The main process has looked at what somebody has typed. Whatever is no
    choice all the same must not lead to a start with other devices than the page shows: ValueError, in words."""
    if not rig:
        return {}
    names = {name for names in CHOICE.values() if isinstance(rig, dict) and rig.keys() & names for name in names}
    if not names or rig.keys() != names or not all(isinstance(value, str) and value for value in rig.values()):
        raise ValueError(f"What was chosen for this PC cannot be read: {rig!r:.200}")
    if not os.path.isabs(rig.get('DATA_DIR', os.getcwd())):
        raise ValueError("The folder of the data has to be a whole path, such as E:\\data, not "
                         f"{rig['DATA_DIR']:.200}")
    return dict(rig)


# --- For which experiments it counts ---------------------------------------------------------------

def counts(experiment_class: type, trees: Iterable[ast.AST]) -> Dict[str, Optional[bool]]:
    """Whether what a person chooses counts for an experiment, by the names of CHOICE. trees: the code of its files.
    None if nobody can say it, for a class of description.py that builds on one of another file, which was not read."""
    nodes = [node for tree in trees for node in ast.walk(tree)]
    methods = [node for node in nodes if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))]
    is_on_base = any(cls.__module__ == BASE for cls in experiment_class.__mro__)
    asked = _asked_for(nodes)
    passed_by = {name for method in methods for name in OPENS.get(method.name, ())
                 if not _asked_for(ast.walk(method)) & {name, *_that_open(name)}}
    # Experiment.PORT = 'COM5' in a method puts another one in the place of what hold() has put into the class
    passed_by |= {node.attr for method in methods for node in ast.walk(method) if isinstance(node, ast.Attribute)
                  and isinstance(node.ctx, ast.Store) and getattr(node.value, 'id', None) != 'self'}
    if any(map(_chooses_an_output, methods)) or _names_another_output(experiment_class, nodes, methods):
        passed_by.update(CHOICE['waterOutput'])

    def counts_for(what, name):
        held = inspect.getattr_static(experiment_class, name, None)
        if held is None and getattr(experiment_class, 'has_unknown_parent', False):
            return None
        is_worked_out = hasattr(held, '__get__')  # as a property is, by a rule
        return (hasattr(experiment_class, name) and name not in passed_by and (is_on_base or name in asked)
                and not (what == 'waterOutput' and is_worked_out))

    can = {}
    for what, names in CHOICE.items():
        all_count = [counts_for(what, name) for name in names]
        can[what] = False if False in all_count else None if None in all_count else True
    return can


def _asked_for(nodes: Iterable[ast.AST]) -> set:
    return {node.attr for node in nodes if isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Load)}


def _that_open(name: str) -> set:
    return {method for method, names in OPENS.items() if name in names}


def _chooses_an_output(method: ast.AST) -> bool:
    """Whether a method says which output of the card it means, can set one by a name that is not in the text, or puts
    the card or the channel together with another one."""
    nodes = list(ast.walk(method))
    if len(_asked_for(nodes) & set(CHOICE['waterOutput'])) == 1:
        return True
    for node in nodes:
        if isinstance(node, ast.Attribute) and isinstance(node.ctx, ast.Store) and node.attr in CHOICE['waterOutput']:
            return True
        if isinstance(node, ast.Constant) and re.search(OUTPUT + r'|^DAQ_(DEVICE|CHANNEL)$', str(node.value)):
            return True
        if {getattr(node, 'attr', None), getattr(node, 'id', None)} & {'__dict__', '__setattr__', 'vars', 'setattr'}:
            return True
    return False


def _names_another_output(experiment_class: type, nodes: List[ast.AST], methods: List[ast.AST]) -> bool:
    """Whether the files name an output outside of the methods that is not that of the class, such as LEFT = 'ao1'."""
    device, channel = (str(getattr(experiment_class, name, '')) for name in CHOICE['waterOutput'])
    # What another class of theirs has, on which this one builds, is no second one
    own = [node for node in nodes if isinstance(node, ast.Assign)
           and all(getattr(target, 'id', None) in CHOICE['waterOutput'] for target in node.targets)]
    known = {inner for node in (*methods, *own) for inner in ast.walk(node)}
    return any(isinstance(node, ast.Constant) and re.search(OUTPUT, str(node.value)) and node not in known
               and not is_same('waterOutput', node.value, channel)
               and not is_same('waterOutput', node.value, f"{device}/{channel}") for node in nodes)


# --- Holding it ------------------------------------------------------------------------------------

class _Held:
    """An attribute whose value was chosen. The code of an experiment that sets another one goes on as if it had. A
    folder in the chosen one is one that it makes of that, for each animal for example."""

    def __init__(self, name: str, value):
        self.name, self.value = name, value

    def __get__(self, experiment, owner=None):
        return self.value

    def __set__(self, experiment, value):
        if self.name == 'DATA_DIR' and isinstance(value, (str, os.PathLike)) and _is_in(value, self.value):
            self.value = value
        elif self.value != value:
            logger.info(f"{type(experiment).__module__} sets {self.name} to {str(value)!r:.200}. {self.value}, which "
                        "was chosen for this PC, holds")


def hold(experiment_class: type, rig: Dict[str, str]) -> List[str]:
    """Let the choice stand in the class of an experiment that has just been loaded. Returns the names of CHOICE that do
    not count for it."""
    files = {module.__file__ for name, module in sys.modules.items()
             if name.partition('.')[0] == 'experiments' and getattr(module, '__file__', None)} if rig else ()
    trees = []
    for file in files:
        with open(file, 'rb') as source:
            trees.append(ast.parse(source.read(), file))
    can, passed_by = counts(experiment_class, trees), []
    for what, names in CHOICE.items():
        if names[0] in rig and not can[what]:
            passed_by.append(what)
            continue
        for name in names if names[0] in rig else ():
            for cls in experiment_class.__mro__:
                if cls.__module__.partition('.')[0] == 'experiments' and hasattr(cls, name):
                    its, value = inspect.getattr_static(cls, name), rig[name]
                    setattr(cls, name, _Held(name, type(its)(value) if isinstance(its, os.PathLike) else value))
    return passed_by


def is_same(what: str, one: str, other: str) -> bool:
    """Whether two values of what can be chosen mean the same: Windows makes no difference between capital letters, and
    COM3 is also called \\\\.\\COM3."""
    if what == 'dataFolder':
        return _whole(one) == _whole(other)
    return _plain(one) == _plain(other)


def _whole(folder) -> str:
    return os.path.normcase(os.path.abspath(folder))


def _is_in(folder, parent) -> bool:
    return os.path.join(_whole(folder), '').startswith(os.path.join(_whole(parent), ''))


def _plain(name: str) -> str:
    return re.sub(r'^\\\\\.\\', '', name).lower()


def not_held(experiment, rig: Dict[str, str], passed_by: List[str]) -> List[str]:
    """What of the choice does not count for an experiment that has begun, a sentence each: by what it has opened, as
    far as it tells that, and else by what hold() has found."""
    port = getattr(getattr(experiment, 'serial_port', None), 'port', None)
    file = getattr(experiment, 'data_file_path', None)
    folder = os.path.dirname(os.path.abspath(file)) if isinstance(file, (str, os.PathLike)) else None
    told = []
    for what, names in CHOICE.items():
        if names[0] not in rig:
            continue
        chosen, words = '/'.join(rig[name] for name in names), None
        if what == 'ballPort' and isinstance(port, str):
            words = None if is_same(what, port, chosen) else f"It has opened {port}"
        elif what == 'dataFolder' and folder:
            words = None if _is_in(folder, chosen) else f"Its data go to {folder}"
        elif what in passed_by:
            words = f"The experiment decides by itself {DECIDES[what]}"
        if words:
            told.append(f"{words}: {chosen}, which is chosen for this PC, does not count for it")
    return told
