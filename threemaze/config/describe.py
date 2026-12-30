"""What a rig file says, for the control window (docs/rig-file-v1.md): which rig it is, which devices
it has, and what is wrong with it, in words.

    python -m threemaze.config.describe <rig file>

prints one line of JSON, that of describe_file(). Electron's main process asks for it when somebody has
chosen a file (electron/rig.cjs), because load_rig alone judges one. The runtime says the same of the
file that it runs with (runtime/process.py), so that the picture gets its settings from the very bytes
that the session records.

`water` is what a page needs to say before a start what comes of a reward, by the rules of
runtime/water.py: null for a rig without a valve; else `limits`, those of safety.reward, `flushMs`, the
longest flush of the line, or null if there may be none, and `points`, what somebody has measured,
[[ms, ul], ...], or null, with the date of that. `roomNeeded`: a session begins only if so many bytes are
free on the disk of its data; null for a ball that states no period, where nobody looks.
"""
import json
import sys
from pathlib import Path
from typing import Any

from ..record.recorder import PREFLIGHT_HOURS, estimate_bytes_per_hour
from .rig import DeviceSpec, RigConfig, RigFileError, load_rig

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
        "problems": problems,
    }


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


def describe_file(path: str | Path) -> dict[str, Any]:
    """describe_rig(), or only the problems of a file that cannot be used."""
    try:
        return describe_rig(load_rig(path))
    except (RigFileError, OSError) as exc:
        return {"problems": problems_of(exc)}


def _what(device: DeviceSpec) -> str:
    """'simulated', or how the device is reached: 'port <its name>, profile v1'."""
    if device.driver == "simulated":
        return device.driver
    reached = [f"{key} {device.config[key]}" for key in ("port", "device", "channel", "profile")
               if key in device.config]
    return ", ".join(reached) or device.driver


if __name__ == "__main__":
    print(json.dumps(describe_file(sys.argv[1])))
