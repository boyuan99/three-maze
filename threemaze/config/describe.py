"""What a rig file says, for the control window (docs/rig-file-v1.md): which rig it is, which devices
it has, and what is wrong with it, in words.

    python -m threemaze.config.describe <rig file> [--data-root DIR] [--ball-port PORT]
        [--water-output CARD/CHANNEL]

prints one line of JSON, that of describe_file(). Electron's main process asks for it when somebody has
chosen a file (electron/rig.cjs), because load_rig alone judges one. The runtime says the same of the
file that it runs with (runtime/process.py), so that the picture gets its settings from the very bytes
that the session records.

`water` is what a page needs to say before a start what comes of a reward, by the rules of
runtime/water.py: null for a rig without a valve; else `limits`, those of safety.reward, `flushMs`, the
longest flush of the line, or null if there may be none, and `points`, what somebody has measured,
[[ms, ul], ...], or null, with the date of that. `roomNeeded`: a session begins only if so many bytes are
free on the disk of its data; null for a ball that states no period, where nobody looks.

The options are what a person has chosen for this computer in the place of what the file says, and all
that is told is as it holds then. `canChoose` says which of the three this rig has, and `inFile` what
the file has of those that hold in its place, by the names of the choice (electron/rigChoice.cjs):
dataFolder, ballPort and waterOutput.
"""
import argparse
import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from ..record.recorder import PREFLIGHT_HOURS, estimate_bytes_per_hour
from .rig import (Chosen, DeviceSpec, RigConfig, RigFileError, add_chosen_arguments, chosen_by,
                  load_rig)

# What the launcher does by itself, whatever a file says of it (`backend`)
_STARTED_BY_THE_LAUNCHER = {"mode": "spawn"}


def describe_rig(rig: RigConfig) -> dict[str, Any]:
    """problems: what a session with a picture needs and the runtime alone does not, which is why
    load_rig takes a file without it."""
    problems = []
    if rig.motion.display_mode is None:
        problems.append('/motion/displayMode: missing; a session with a picture needs it. "latest"'
                        ' shows the newest pose in every frame, "smooth" one that lies a fixed time'
                        " back, between two samples")
    if dict(rig.backend) != _STARTED_BY_THE_LAUNCHER:
        problems.append("/backend: the control window starts the rig runtime by itself and cannot do"
                        ' it in another way yet; leave "backend" out')
    motion = rig.motion
    return {
        "name": rig.name,
        "isSimulated": all(rig.devices[name].driver == "simulated" for name in rig.bound_devices()),
        "devices": [{"name": name, "role": role, "what": _what(rig.devices[name])}
                    for role, name in rig.bindings.items()],
        "dataRoot": str(rig.data_root),
        "picture": {"eyeHeight": motion.eye_height, "displayMode": motion.display_mode,
                    "displayDelayUs": motion.display_delay_us},
        "water": _water(rig),
        "roomNeeded": _room_needed(rig),
        "canChoose": {"dataFolder": True, "ballPort": "port" in _config_of(rig, "motion"),
                      "waterOutput": "channel" in _config_of(rig, "reward")},
        "inFile": _in_file(rig),
        "problems": problems,
    }


def _config_of(rig: RigConfig, role: str) -> Mapping[str, Any]:
    name = rig.bindings.get(role)
    return {} if name is None else rig.devices[name].config


def _in_file(rig: RigConfig) -> dict[str, str]:
    file = {one["pointer"]: one["file"] for one in rig.replaced}
    said, valve = {}, f"/devices/{rig.bindings.get('reward')}"
    if (root := file.get("/dataRoot")) is not None:
        said["dataFolder"] = str(rig.resolve(root))
    if (port := file.get(f"/devices/{rig.bindings['motion']}/port")) is not None:
        said["ballPort"] = port
    if {f"{valve}/device", f"{valve}/channel"} & file.keys():
        config = _config_of(rig, "reward")
        said["waterOutput"] = "/".join(file.get(f"{valve}/{key}", config[key])
                                       for key in ("device", "channel"))
    return said


def _water(rig: RigConfig) -> dict[str, Any] | None:
    valve = rig.bindings.get("reward")
    if valve is None:
        return None
    measured = rig.calibration.get(valve, {})
    points = measured.get("points")
    return {"limits": dict(rig.safety["reward"]),
            "flushMs": rig.safety.get("prime", {}).get("maxPulseMs"),
            "points": None if points is None else [list(point) for point in points],
            "date": measured.get("date")}


def _room_needed(rig: RigConfig) -> int | None:
    """As the runtime asks for it when the session is armed (record/recorder.py, disk_preflight)."""
    ball = rig.bindings["motion"]
    period_us = rig.devices[ball].config.get("periodUs")
    if period_us is None:
        return None
    n_axes = len(rig.calibration[ball]["matrix"][0])
    return round(PREFLIGHT_HOURS * estimate_bytes_per_hour(period_us=period_us, n_axes=n_axes))


def problems_of(exc: RigFileError | OSError) -> list[str]:
    """Why a file cannot be used, each with its place in the file."""
    if isinstance(exc, RigFileError):
        return [str(issue) if issue.pointer else issue.message[0].upper() + issue.message[1:]
                for issue in exc.issues]
    if isinstance(exc, FileNotFoundError):
        return ["The file is not there"]
    if isinstance(exc, PermissionError):
        return ["The file cannot be read: access was denied"]
    return [f"The file cannot be read: {exc.strerror or exc}"]


def describe_file(path: str | Path, chosen: Chosen = Chosen()) -> dict[str, Any]:
    """describe_rig(), or of a file that cannot be used only the problems. If only its devices do not go
    together there is the rest as well: what somebody has chosen may be to blame, and they have to see
    it to choose something else."""
    try:
        return describe_rig(load_rig(path, chosen))
    except (RigFileError, OSError) as exc:
        rig = getattr(exc, "rig", None)
        return {**(describe_rig(rig) if rig else {}), "problems": problems_of(exc)}


def _what(device: DeviceSpec) -> str:
    """'simulated', or how the device is reached: 'port <its name>, profile v1'."""
    if device.driver == "simulated":
        return device.driver
    reached = [f"{key} {device.config[key]}" for key in ("port", "device", "channel", "profile")
               if key in device.config]
    return ", ".join(reached) or device.driver


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="python -m threemaze.config.describe",
                                     description="What a rig file says, as one line of JSON.")
    parser.add_argument("rig", help="the rig file (docs/rig-file-v1.md)")
    add_chosen_arguments(parser)
    args = parser.parse_args()
    print(json.dumps(describe_file(args.rig, chosen_by(args))))
