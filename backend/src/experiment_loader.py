"""
Finds and loads the experiment files, experiments/*.py, that a scene window asks for by name.

At every start the experiment and every file of the folder that it imports run anew, as they are then: an edit
counts, and nothing that they hold goes from one session into the next, such as a list in a class. The
modules of the backend, hallway_base.py among them, are loaded once per start of three-maze; the log
warns if one of them has been edited since.

All experiments share hallway_base.py. What one changes in it, for example with
HallwayExperiment.WATER_DURATION_MS = 700, is put back before the next one is loaded, and the operator is
warned of it (changes).
"""

import contextlib
import copy
import hashlib
import importlib.util
import inspect
import logging
import os
import sys
import traceback
from pathlib import Path
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

# A class with these methods is an experiment, whatever it inherits from
REQUIRED_METHODS = ('initialize', 'get_state', 'terminate')

# Files that expect the backend to have the hardware still turn up
OUTDATED = ("{} builds on ExperimentBase or sets HARDWARE_MODE to 'managed' or 'autonomous', which three-maze "
            "can no longer run. Build its class on HallwayExperiment of backend/src/hallway_base.py instead; "
            "docs/adding-scenes-and-experiments.md shows how")


# What the code of the backend fails with only if an experiment has given it something wrong
MISTAKES = (ArithmeticError, AssertionError, AttributeError, LookupError, NameError, TypeError)


def _full(path) -> str:
    """The full path, to be compared: Windows writes one in capitals and small letters, with / and with \\."""
    return os.path.normcase(os.path.abspath(path))


BACKEND = os.path.join(_full(os.path.dirname(__file__)), "")


def file_version(path: str) -> str:
    """The SHA-256 of what the file says now, or why it cannot be read."""
    try:
        return hashlib.sha256(Path(path).read_bytes()).hexdigest()
    except OSError as e:
        return str(e)


def _held_by(owner) -> Dict[str, Any]:
    """The names of a module or a class with what they hold: a copy of what can be changed in place. Without the names
    that Python itself writes into a module, for example when something in it causes a warning."""
    return {name: copy.copy(held) if type(held) in (dict, list, set) else held for name, held in vars(owner).items()
            if not (inspect.ismodule(owner) and name.startswith("__"))}


def _is_same(old, new) -> bool:
    """Whether two things say the same of themselves. To compare them can fail, for example with numpy's arrays."""
    try:
        return old is new or repr(old) == repr(new)
    except Exception:
        return False


class ExperimentLoader:
    """The experiment files of a folder: every *.py whose name does not start with an underscore."""

    def __init__(self, experiments_dir: str = "experiments"):
        self.experiments_dir = Path(experiments_dir)
        self._folder = os.path.join(_full(experiments_dir), "")
        self._backend = {}  # file of a module of the backend -> its SHA-256 when it was loaded
        self._shared = {}   # hallway_base.py and each class in it -> what it held before the last experiment
        self._last = None   # the file of that one
        self._told = set()  # what changes() has told of it
        if self.experiments_dir.exists():
            count = len(self.get_available_experiments())
            logger.info(f"Found {count} experiments in {self.experiments_dir}")
        else:
            logger.warning(f"Experiments directory not found: {self.experiments_dir}")

    def get_available_experiments(self) -> list:
        """The names of the files, for example ['hallway01_experiment.py']."""
        names = (path.name for path in self.experiments_dir.glob("*.py"))
        return sorted(name for name in names if not name.startswith("_"))

    def load_experiment(self, filename: str) -> type:
        """The experiment class of a file, from the file as it is now. The last experiment must have ended.

        Raises FileNotFoundError, ValueError if the file holds no experiment, and whatever running the
        file raises.
        """
        if filename not in self.get_available_experiments():
            raise FileNotFoundError(f"Experiment file not found: {filename}")
        for file, version in self._backend.items():
            if file_version(file) != version:
                logger.warning(f"{Path(file).name} has been edited since three-maze loaded it; the edit "
                               "counts after a restart of three-maze")

        self._put_back()
        self._forget()
        self._remember_shared(filename)
        path = self.experiments_dir / filename
        source = path.read_bytes()
        logger.info(f"Loading experiment from file: {filename} (sha256 {hashlib.sha256(source).hexdigest()})")
        try:
            spec = importlib.util.spec_from_file_location(f"experiments.{path.stem}", path)
            module = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = module
            # Run the bytes that were hashed
            try:
                exec(spec.loader.source_to_code(source, spec.origin), module.__dict__)
            except ImportError as e:
                if e.name == 'backend.src.experiment_base' or "'experiment_base'" in str(e):
                    raise ValueError(OUTDATED.format(filename)) from None
                raise
            experiment_class = self._find_experiment_class(module, filename)
            if getattr(experiment_class, 'HARDWARE_MODE', None) in ('managed', 'autonomous'):
                raise ValueError(OUTDATED.format(filename))
        except Exception as e:
            logger.error(f"Error loading experiment {filename}: {e}", exc_info=True)
            raise
        finally:
            for name, module in list(sys.modules.items()):
                file = getattr(module, "__file__", None)
                if name.startswith("backend.") and file:
                    self._backend.setdefault(file, file_version(file))

        logger.info(f"Successfully loaded experiment class: {experiment_class.__name__}")
        self._log_bases(experiment_class)
        return experiment_class

    def words_of(self, error: BaseException) -> str:
        """Why a start has failed, in words. If a file of the folder is to blame they say where to look: the last line of one
        that was running. That a port does not open, or what the backend refuses in words of its own, is no mistake of
        such a line, though it may have led there, as one with super().initialize()."""
        words, place = str(error), None
        for frame, line in traceback.walk_tb(error.__traceback__):
            file = os.path.normcase(frame.f_code.co_filename)
            if file.startswith(self._folder):
                place = frame.f_code.co_filename, line
            elif file.startswith(BACKEND) and not isinstance(error, MISTAKES):
                place = None
        if isinstance(error, SyntaxError) and error.filename and _full(error.filename).startswith(self._folder):
            words, place = error.msg, (error.filename, error.lineno)  # this file never ran
        what = type(error).__name__
        if place:
            what = f"{type(error).__name__} in {os.path.basename(place[0])}, line {place[1]}"
        elif not isinstance(error, MISTAKES):
            return words or what
        return f"{what}: {words}" if words else what

    def _forget(self):
        """Let every file of the folder run anew at its next import.

        Python would take its bytecode of an imported file for current if only the file's size and the second of its
        last change agree with it, as they can after an edit from 70 to 40, or when one file is copied over another.
        """
        for file in self.experiments_dir.rglob("*.py"):
            with contextlib.suppress(OSError):
                os.remove(importlib.util.cache_from_source(file))
        for name, module in list(sys.modules.items()):
            file = getattr(module, "__file__", None) or ""  # one can have been imported by another name, too
            if name.partition(".")[0] == "experiments" or os.path.normcase(file).startswith(self._folder):
                del sys.modules[name]

    # --- What all experiments share ----------------------------------------------------------------

    def _remember_shared(self, filename: str):
        self._last, self._told, self._shared = filename, set(), {}
        try:
            base = importlib.import_module("backend.src.hallway_base")
        except Exception:
            return  # an experiment that builds on it fails for the same reason, and says so
        classes = [held for held in vars(base).values() if getattr(held, "__module__", None) == base.__name__]
        self._shared = {owner: _held_by(owner) for owner in (base, *classes)}

    def _changed(self) -> list:
        """What the last experiment has changed in hallway_base.py: [(the module or the class, the name in it)]."""
        changed, nothing = [], object()
        for owner, before in self._shared.items():
            now = _held_by(owner)
            changed += [(owner, name) for name in {**before, **now}
                        if not _is_same(before.get(name, nothing), now.get(name, nothing))]
        return changed

    def _put_back(self):
        for owner, name in self._changed():
            if name in self._shared[owner]:
                setattr(owner, name, self._shared[owner][name])
            else:
                delattr(owner, name)

    def changes(self) -> Optional[str]:
        """What to tell the operator if the last experiment has changed something in hallway_base.py, once for each."""
        named = [f"{owner.__name__.rpartition('.')[2]}.{name}" for owner, name in self._changed()]
        news = [name for name in named if name not in self._told]
        self._told.update(news)
        return (f"{self._last} changes {', '.join(news)}, which all experiments share. It counts now, and is put back "
                "before the next experiment. Set it in the class of the experiment instead") if news else None

    def _log_bases(self, experiment_class: type):
        """Log the version of the backend's modules that the class builds on, hallway_base.py for one:
        most settings of an experiment are there."""
        for name in dict.fromkeys(base.__module__ for base in experiment_class.__mro__):
            file = getattr(sys.modules.get(name), "__file__", None)
            if file in self._backend:
                logger.info(f"It builds on {Path(file).name} (sha256 {self._backend[file]})")

    @staticmethod
    def _find_experiment_class(module, filename: str) -> type:
        """The experiment among the classes that the file itself defines.

        Its name there decides: Experiment, else one that ends in Experiment, else any. Among equals the
        alphabet decides.
        """
        found = []
        for name, cls in vars(module).items():
            if not isinstance(cls, type) or cls.__module__ != module.__name__:
                continue
            if all(callable(getattr(cls, method, None)) for method in REQUIRED_METHODS):
                rank = 0 if name == 'Experiment' else 1 if name.endswith('Experiment') else 2
                found.append((rank, name, cls))
        if not found:
            raise ValueError(f"No experiment found in {filename}: it needs a class of its own with the "
                             "methods initialize, get_state and terminate, for example one built on "
                             "HallwayExperiment of backend/src/hallway_base.py")
        return min(found, key=lambda entry: entry[:2])[2]
