"""The experiment file of a session (docs/adr/0005-experiment-file-format.md, F9), as the runtime
takes it: its exact bytes, which go into the session folder next to the rig file, and their SHA-256.

The runtime does not read what the experiment says. The scene compiles the same file, the motion
worker runs its task, and the scene's ready report names the file it has read by its hash (link
protocol, section 11). So a copy that is not what ran is noticed before the first sample
(ExperimentFile.not_shown), for example because somebody saved the experiment in the scene designer
while the session was being started.
"""
import hashlib
import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

SUFFIX = ".experiment.json"
FORMAT = "three-maze-experiment"
#: The id of the experiment file among the assets of the ready report
ASSET_ID = "experiment"


class ExperimentFileError(ValueError):
    """The file cannot be the experiment of the session; the message says why."""


@dataclass(frozen=True)
class ExperimentFile:
    source: Path
    raw: bytes      # as they were read, once
    sha256: str     # of raw

    def not_shown(self, assets: Iterable[Mapping[str, str]]) -> str | None:
        """Why a session with this copy must not go on, from the assets that the scene has loaded;
        None if it shows this very file."""
        shown = next((asset["sha256"] for asset in assets if asset["id"] == ASSET_ID), None)
        if shown == self.sha256:
            return None
        if shown is None:
            return "the scene does not say which experiment file it shows"
        return ("the experiment file was changed while the session was being started: the scene shows"
                " another version of it than the session folder has. Start the session again")


def load_experiment(path: str | Path, name: str) -> ExperimentFile:
    """Read the experiment file of the experiment `name`, which is that of the file without
    .experiment.json. ExperimentFileError if it is another file; OSError if it cannot be read."""
    path = Path(path)
    if path.name != name + SUFFIX:
        raise ExperimentFileError(f"the session is of the experiment {name!r}, but its file is"
                                  f" {path.name}, not {name}{SUFFIX}")
    raw = path.read_bytes()
    try:
        content = json.loads(raw.decode("utf-8-sig"))
    except ValueError as exc:
        raise ExperimentFileError(f"{path} is not JSON: {exc}") from None
    if not isinstance(content, dict) or content.get("format") != FORMAT:
        raise ExperimentFileError(f"{path} is not an experiment file: its \"format\" is not"
                                  f" \"{FORMAT}\"")
    return ExperimentFile(path.resolve(), raw, hashlib.sha256(raw).hexdigest())
