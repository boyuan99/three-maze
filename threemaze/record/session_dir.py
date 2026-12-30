"""The session folder: <data root>/<session id>/, with the rig file and the experiment file copied
into it.

A copy is the exact bytes that the session was set up with (RigConfig.raw, ExperimentFile.raw), next
to its SHA-256 in the format of sha256sum, so `sha256sum -c rig.json.sha256` checks it.
"""
import re
from datetime import datetime
from pathlib import Path

RIG_COPY = "rig.json"
EXPERIMENT_COPY = "experiment.json"

# Matched whole (fullmatch): Python's $ also matches before a final line end
_SESSION_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")


def default_session_id(rig_name: str, when: datetime | None = None) -> str:
    """ses-<local date and time>_rig-<rig name>, for example ses-20261009T101500_rig-sim."""
    when = when or datetime.now()
    return f"ses-{when:%Y%m%dT%H%M%S}_rig-{rig_name}"


def check_session_id(session_id: str) -> None:
    """A session id is one folder name: letters, digits, '.', '_' and '-'."""
    if not _SESSION_ID.fullmatch(session_id):
        raise ValueError(f"invalid session id {session_id!r}: use letters, digits, '.', '_' and '-'")


def create_session_dir(data_root: Path, session_id: str, *, is_default: bool) -> Path:
    """Create a new, empty session folder; an existing one is never reused. If the name is taken,
    an id of default_session_id() gets a suffix -2, -3, ...: two sessions started in the same
    second. One that somebody has given is refused, with FileExistsError: they will look for the
    session under that name, and find the other."""
    check_session_id(session_id)
    data_root.mkdir(parents=True, exist_ok=True)
    for n in range(1, 1000 if is_default else 2):
        path = data_root / (session_id if n == 1 else f"{session_id}-{n}")
        try:
            path.mkdir()
        except FileExistsError:
            continue
        return path
    raise FileExistsError(f"the data root has a session {session_id!r} already; a new session needs"
                          " an id of its own")


def write_copy(session_dir: Path, name: str, raw: bytes, sha256: str) -> None:
    """Write a file that the session was set up with, the exact bytes, and <name>.sha256."""
    with open(session_dir / name, "xb") as fh:
        fh.write(raw)
    with open(session_dir / f"{name}.sha256", "x", encoding="ascii", newline="\n") as fh:
        fh.write(f"{sha256}  {name}\n")
