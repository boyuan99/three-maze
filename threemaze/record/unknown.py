"""Why something in the session record is null (docs/data-format-v1.md, section 10, `unknown`).

A null alone would leave open whether there was no such thing, whether nobody could tell, or whether
somebody forgot it. So session.json has a sentence for every null that stands for something not known,
by the path of the field. A null that says that there was none, such as the `abort_reason` of a
complete session, needs no reason; the page names them.
"""
from collections.abc import Callable, Mapping
from typing import Any

OPEN = "not known yet: the session is still open"
CRASHED = "the runtime ended before this was known"

Reason = str | Callable[[Mapping[str, Any]], str]


def _nobody_connected_or(otherwise: str) -> Reason:
    return lambda record: "no motion worker connected" if record["client"] is None else otherwise


_NOT_TOLD = "the launcher did not say"
_NO_FILES = "the session ended before its files were opened"
_NO_SAMPLE = "no sample came"
_NO_GIT = "git could not tell: this copy of three-maze is no checkout, or git is not installed"

#: What is known only once the session has got so far: why it is null when the session is over
LATER: dict[str, Reason] = {
    "clock.start": "the session never ran",
    "clock.stop": "the session has not ended",
    "client": "no motion worker connected",
    "motion": _nobody_connected_or("the motion worker did not say"),
    "compiled": _nobody_connected_or("the motion worker did not say: its scene was not opened from an"
                                     " experiment file"),
    "settings": _nobody_connected_or("the motion worker did not say what the operator had chosen"),
    "render": "the scene never said that it was ready",
    "preflight": "the motion device states no sample period, or the session was not armed",
    "recording": _NO_FILES,
    "statistics": _NO_FILES,
}
#: What is known from the start, or never
AT_ONCE: dict[str, Reason] = {
    "runtime.three_maze.version": "package.json could not be read",
    "runtime.three_maze.git_commit": _NO_GIT,
    "runtime.three_maze.git_dirty": _NO_GIT,
    "task": "the session was given no task",
    "experiment": "the launcher did not give the file (--experiment-file)",
    "compiled.trials": "the experiment plans no trials, and leaves nothing to chance",
    "compiled.trials.seed": "nothing in the experiment is drawn by chance",
    "subject": "nobody said which animal it was (--subject-file)",
    "rig_info": _NOT_TOLD,
    "statistics.max_speed_cm_per_s": _NO_SAMPLE,
    "statistics.max_speed_seq": _NO_SAMPLE,
    "build.kind": _NOT_TOLD,
    "build.dist_sha256": lambda record: _NOT_TOLD if record["build"]["kind"] is None else
        "the pages were not loaded from a build of which a hash was taken",
    "build.git_commit": _NOT_TOLD,
}


def _is_null(record: Any, path: str) -> bool:
    """Whether the field is there and null. A field of a section that is null itself is not there."""
    for name in path.split("."):
        if not isinstance(record, Mapping) or name not in record:
            return False
        record = record[name]
    return record is None


def why_unknown(record: Mapping[str, Any]) -> dict[str, str]:
    """The reason for every null of the record that stands for something not known, by its path."""
    is_over = record["status"] in ("complete", "aborted")
    waiting = CRASHED if record["status"] == "crashed" else OPEN
    reasons = {}
    for path, why in (LATER | AT_ONCE).items():
        if _is_null(record, path):
            if path in LATER and not is_over:
                reasons[path] = waiting
            else:
                reasons[path] = why if isinstance(why, str) else why(record)
    return reasons
