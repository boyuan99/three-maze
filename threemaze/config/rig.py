"""Rig file v1: load, validate, apply defaults (plan item DPR-06a; docs/rig-file-v1.md).

A rig file is checked in two steps, and every problem is reported with the JSON pointer of the
field it concerns (RFC 6901, for example /devices/ball/periodUs):

1. JSON Schema 2020-12 (rigs/schema/rig-v1.schema.json): types, ranges, required and unknown
   fields, and each built-in driver's own fields;
2. what a schema cannot express: bindings name existing devices that can serve the role, licks
   come from the motion device, the motion device has a calibration whose matrix fits its axes, the
   points of a valve's calibration rise, a bound reward device has a safety envelope, and each
   driver's own checks.

The result, RigConfig, is read-only and keeps the exact bytes that were validated, so the copy
written into the session folder, and its SHA-256, are of the file the session actually used.
Defaults come from the schema's "default" keywords, never from code.

What a person has chosen for this computer in the place of what the file says (Chosen) holds in all of
RigConfig but `raw` and `sha256`, so that whoever opens something of the rig opens the same; `replaced`
says what the file has there.

Numbers are stricter than JSON Schema alone: an "integer" field takes only a number written
without a fraction or exponent (jsonschema also counts 50000.0 as an integer, which a device
would then receive as "50000.0"), and a number too large for a double (1e400) is an error like
NaN, not infinity.
"""
import argparse
import functools
import hashlib
import importlib
import json
import math
import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from types import MappingProxyType
from typing import Any

import jsonschema

from ..api.registry import driver_class

SCHEMA_PATH = Path(__file__).resolve().parents[2] / "rigs" / "schema" / "rig-v1.schema.json"
# What a rig with a valve has to write. No numbers: somebody would take them for a recommendation
LIMITS = ('"safety": {"reward": {"maxPulseMs": <longest pulse>, "minIntervalMs": <shortest time'
          ' from the end of one to the start of the next>, "maxTotalMsPerSession": <longest open'
          ' time in a session>}}')

# Sections whose omitted fields take the schema's defaults (recorded with the session)
_DEFAULTED_SECTIONS = ("motion", "backend")


@dataclass(frozen=True)
class RigIssue:
    """One problem in a rig file: where (JSON pointer, "" for the whole file) and what."""

    pointer: str
    message: str

    def __str__(self) -> str:
        return f"{self.pointer or '(file)'}: {self.message}"


class RigFileError(Exception):
    """The rig file cannot be used. `issues` lists every problem found, in pointer order. `rig` is what
    it would be if each entry is right and only the devices do not go together, else None."""

    def __init__(self, source: str, issues: list[RigIssue], rig: "RigConfig | None" = None):
        self.source = source
        self.issues = issues
        self.rig = rig
        lines = "\n".join(f"  {issue}" for issue in issues)
        super().__init__(f"invalid rig file {source}:\n{lines}")


@dataclass(frozen=True)
class Chosen:
    """What a person has chosen for this computer in the place of what a rig file says; None: as in the
    file. What the rig does not have, such as the port of a simulated ball, counts for nothing."""

    data_root: str | None = None      # relative to the current folder
    ball_port: str | None = None      # of the motion device, with whatever else that device serves
    water_output: str | None = None   # <card>/<channel> of a valve on an NI-DAQ card


@dataclass(frozen=True)
class DeviceSpec:
    name: str
    driver: str
    config: Mapping[str, Any]


@dataclass(frozen=True)
class MotionSettings:
    eye_height: float
    max_speed: float
    display_mode: str | None       # None: left open; v1 has no default (src/motion/poseHistory.ts)
    display_delay_us: int | None   # None: one sample period + 1 ms (src/motion/poseHistory.ts)


@dataclass(frozen=True)
class RigConfig:
    """A validated rig file. Mappings are read-only; lists are tuples."""

    source: str
    rig_dir: Path
    raw: bytes                           # the file's bytes exactly as validated
    sha256: str                          # of raw
    data: Mapping[str, Any]              # the parsed file with defaults applied
    name: str
    devices: Mapping[str, DeviceSpec]
    bindings: Mapping[str, str]          # role -> device name
    calibration: Mapping[str, Any]       # device name -> calibration entry
    data_root: Path
    # What stands in the place of something of the file: {"pointer": where, "file": what that has,
    # "value": what holds}
    replaced: tuple[Mapping[str, Any], ...]
    safety: Mapping[str, Any]            # role -> envelope
    backend: Mapping[str, Any]
    motion: MotionSettings
    is_rehearsal: bool = False           # its devices are stand-ins (threemaze/runtime/rehearsal.py)

    def bound_devices(self) -> list[str]:
        """Names of the devices bound to a role, each once, in the order of the bindings."""
        return list(dict.fromkeys(self.bindings.values()))

    def to_dict(self) -> dict[str, Any]:
        """`data` as plain JSON values."""
        return _thaw(self.data)

    def resolve(self, path: str) -> Path:
        """A path of the file: a relative one is relative to the folder of the file."""
        return _resolved(path, self.rig_dir)


def _resolved(path: str, rig_dir: Path) -> Path:
    path = Path(path)
    return path if path.is_absolute() else Path(os.path.normpath(rig_dir / path))


@functools.lru_cache(maxsize=1)
def load_schema() -> dict:
    with open(SCHEMA_PATH, encoding="utf-8") as fh:
        return json.load(fh)


def _json_integer(checker: Any, instance: Any) -> bool:
    """An integer as JSON text writes it: a Python int from the parser, never a float such as
    50000.0 (which jsonschema's own "integer" accepts) and never a bool."""
    return isinstance(instance, int) and not isinstance(instance, bool)


@functools.lru_cache(maxsize=1)
def _validator_class() -> type:
    schema = load_schema()
    base = jsonschema.validators.validator_for(schema)
    base.check_schema(schema)
    return jsonschema.validators.extend(
        base, type_checker=base.TYPE_CHECKER.redefine("integer", _json_integer))


@functools.lru_cache(maxsize=1)
def _validator() -> jsonschema.protocols.Validator:
    return _validator_class()(load_schema())


def schema_defaults(section: str) -> dict[str, Any]:
    """The schema's default value of every field of a top-level section that has one."""
    props = load_schema()["properties"][section].get("properties", {})
    return {key: sub["default"] for key, sub in props.items() if "default" in sub}


def device_defaults(definition: str) -> dict[str, Any]:
    """The schema's default value of every field of one of its $defs that has one, for example
    "serialLinesDevice": a driver reads its rig-file entry with these filled in."""
    props = load_schema()["$defs"][definition].get("properties", {})
    return {key: sub["default"] for key, sub in props.items() if "default" in sub}


def validate_fragment(instance: Any, definition: str, base: str = "") -> list[RigIssue]:
    """Validate a value against one of the schema's $defs (for example "simulatedDevice"), the
    way it is validated inside a rig file; pointers start with `base`."""
    schema = load_schema()
    sub = {"$schema": schema["$schema"], "$defs": schema["$defs"], "$ref": f"#/$defs/{definition}"}
    return _schema_issues(_validator_class()(sub), instance, base)


def load_rig(path: str | Path, chosen: Chosen = Chosen()) -> RigConfig:
    """Read and validate a rig file. Raises RigFileError (or OSError if it cannot be read)."""
    path = Path(path)
    raw = path.read_bytes()
    return parse_rig(raw, source=str(path), rig_dir=path.resolve().parent, chosen=chosen)


def parse_rig(raw: bytes, *, source: str, rig_dir: Path, chosen: Chosen = Chosen()) -> RigConfig:
    """Validate the bytes of a rig file; relative paths in it are relative to rig_dir."""
    importlib.import_module("threemaze.devices")  # registers the built-in drivers
    data = _parse_json(raw, source)
    issues = _duplicate_keys(data, "") + _schema_issues(_validator(), data, "")
    if not issues:
        issues = _semantic_issues(data, rig_dir)
    if issues:
        raise RigFileError(source, sorted(set(issues), key=lambda i: (i.pointer, i.message)))

    data = _plain(data)
    replaced = _replace(data, chosen, rig_dir)
    if replaced and (issues := _schema_issues(_validator(), data, "")):
        raise RigFileError(source, sorted(set(issues), key=lambda i: (i.pointer, i.message)))
    for section in _DEFAULTED_SECTIONS:
        values = schema_defaults(section)
        values.update(data.get(section, {}))
        data[section] = values

    motion = data["motion"]
    frozen = _freeze(data)
    rig = RigConfig(
        source=source,
        rig_dir=rig_dir,
        raw=bytes(raw),
        sha256=hashlib.sha256(raw).hexdigest(),
        data=frozen,
        name=data["name"],
        devices=MappingProxyType({name: DeviceSpec(name, entry["driver"], frozen["devices"][name])
                                  for name, entry in data["devices"].items()}),
        bindings=frozen["bindings"],
        calibration=frozen["calibration"],
        data_root=_resolved(data["dataRoot"], rig_dir),
        replaced=_freeze(replaced),
        safety=frozen.get("safety", MappingProxyType({})),
        backend=frozen["backend"],
        motion=MotionSettings(eye_height=motion["eyeHeight"], max_speed=motion["maxSpeed"],
                              display_mode=motion.get("displayMode"),
                              display_delay_us=motion.get("displayDelayUs")),
    )
    if issues := _port_issues(rig):
        raise RigFileError(source, issues, rig)
    return rig


# --- what a person has chosen for this computer -----------------------------------------------


def add_chosen_arguments(parser: argparse.ArgumentParser) -> None:
    """The options with which every program that opens something of a rig takes a Chosen, and
    chosen_by() reads."""
    parser.add_argument("--data-root", help="replaces the rig file's dataRoot")
    parser.add_argument("--ball-port", help="replaces the port of the motion device, if it has one")
    parser.add_argument("--water-output", metavar="CARD/CHANNEL",
                        help="replaces the output of a valve on an NI-DAQ card, by its names in NI MAX")


def chosen_by(args: argparse.Namespace) -> Chosen:
    return Chosen(args.data_root, args.ball_port, args.water_output)


def _replace(data: dict, chosen: Chosen, rig_dir: Path) -> list[dict[str, Any]]:
    """Put what was chosen into the data of a file. Returns what differs from the file."""
    replaced = []

    def put(entry: dict, key: str, value: str, pointer: str, is_same: bool) -> None:
        if not is_same:
            replaced.append({"pointer": _join(pointer, key), "file": entry[key], "value": value})
            entry[key] = value

    devices, bindings = data["devices"], data["bindings"]
    if chosen.data_root is not None:
        root = os.path.abspath(chosen.data_root)
        put(data, "dataRoot", root, "",
            os.path.normcase(root) == os.path.normcase(_resolved(data["dataRoot"], rig_dir)))
    ball = devices[bindings["motion"]]
    if chosen.ball_port is not None and "port" in ball:
        put(ball, "port", chosen.ball_port, f"/devices/{bindings['motion']}",
            port_key(ball["port"]) == port_key(chosen.ball_port))
    valve = devices.get(bindings.get("reward"), {})
    if chosen.water_output is not None and valve.get("driver") == "nidaq_ao":
        card, _, channel = chosen.water_output.rpartition("/")
        for key, value in (("device", card), ("channel", channel)):
            put(valve, key, value, f"/devices/{bindings['reward']}", valve[key].lower() == value.lower())
    return replaced


def port_key(port: str) -> str:
    """The same for two names of one serial port: to Windows capital letters make no other, nor does the
    \\\\.\\ with which each can begin."""
    return re.sub(r"^\\\\\.\\", "", port).upper() if os.name == "nt" else port


def _port_issues(rig: RigConfig) -> list[RigIssue]:
    """Two devices that a session opens on one serial port: the second would find it in use."""
    issues, its = [], {}
    for name in rig.bound_devices():
        port = rig.devices[name].config.get("port")
        if port is None or "://" in port:   # of pySerial: each is a port of its own
            continue
        first = its.setdefault(port_key(port), name)
        if first != name:
            issues.append(RigIssue(f"/devices/{name}/port", f"{port} is the port of the device"
                                   f" {first!r} as well, and only one of them can have it"))
    return issues


# --- JSON -----------------------------------------------------------------------------------


class _Object(dict):
    """A JSON object that remembers keys it saw twice (json keeps only the last value)."""

    duplicates: list[str]


def _object_hook(pairs: list[tuple[str, Any]]) -> _Object:
    obj = _Object()
    obj.duplicates = []
    for key, value in pairs:
        if key in obj:
            obj.duplicates.append(key)
        obj[key] = value
    return obj


class _NotANumber(ValueError):
    pass


def _reject_constant(name: str) -> Any:
    raise _NotANumber(f"{name} is not a JSON number")


def _finite_float(text: str) -> float:
    value = float(text)
    if not math.isfinite(value):
        raise _NotANumber(f"{text} is beyond the range of a number")
    return value


def _parse_json(raw: bytes, source: str) -> Any:
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise RigFileError(source, [RigIssue("", f"not UTF-8 text: {exc}")]) from None
    try:
        return json.loads(text, object_pairs_hook=_object_hook, parse_constant=_reject_constant,
                          parse_float=_finite_float)
    except json.JSONDecodeError as exc:
        message = f"not valid JSON: {exc.msg} (line {exc.lineno}, column {exc.colno})"
        raise RigFileError(source, [RigIssue("", message)]) from None
    except _NotANumber as exc:
        raise RigFileError(source, [RigIssue("", f"not valid JSON: {exc}")]) from None


def _duplicate_keys(value: Any, pointer: str) -> list[RigIssue]:
    found = []
    if isinstance(value, _Object):
        found += [RigIssue(_join(pointer, key), "key given twice; remove one")
                  for key in dict.fromkeys(value.duplicates)]
        for key, item in value.items():
            found += _duplicate_keys(item, _join(pointer, key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            found += _duplicate_keys(item, _join(pointer, index))
    return found


def _join(pointer: str, token: Any) -> str:
    return f"{pointer}/{str(token).replace('~', '~0').replace('/', '~1')}"


def _pointer(path: Any) -> str:
    out = ""
    for token in path:
        out = _join(out, token)
    return out


def _plain(value: Any) -> Any:
    if isinstance(value, dict):
        return {key: _plain(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_plain(item) for item in value]
    return value


def _freeze(value: Any) -> Any:
    if isinstance(value, dict):
        return MappingProxyType({key: _freeze(item) for key, item in value.items()})
    if isinstance(value, list):
        return tuple(_freeze(item) for item in value)
    return value


def _thaw(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {key: _thaw(item) for key, item in value.items()}
    if isinstance(value, tuple):
        return [_thaw(item) for item in value]
    return value


# --- step 1: the schema -----------------------------------------------------------------------

# What the patterns of the schema allow, for whoever has never seen a regular expression
_IN_WORDS = {
    "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$": "letters, digits, '.', '_' and '-' only, no space, and first a letter or a digit",
    "^[a-z][a-z0-9_]{0,31}$": "small letters, digits and '_' only, no space, and first a letter",
    "^[A-Za-z0-9._-]{1,32}$": "letters, digits, '.', '_' and '-' only, no space",
    "^[A-Za-z0-9_-]{1,255}$": "a name as NI MAX shows it, such as Dev1",
    "^ao[0-9]{1,3}$": "one analog output: ao and its number",
}


def _schema_issues(validator: Any, data: Any, base: str) -> list[RigIssue]:
    issues = []
    for error in validator.iter_errors(data):
        pointer = base + _pointer(error.absolute_path)
        instance = error.instance
        if error.validator == "required":
            for key in error.validator_value:
                if isinstance(instance, dict) and key not in instance:
                    issues.append(RigIssue(_join(pointer, key), "missing (required)"))
        elif error.validator == "additionalProperties" and isinstance(instance, dict):
            allowed = list(error.schema.get("properties", {}))
            for key in instance:
                if key not in allowed:
                    hint = f"; allowed here: {', '.join(allowed)}" if allowed else ""
                    issues.append(RigIssue(_join(pointer, key), f"unknown field{hint}"))
        elif "propertyNames" in error.relative_schema_path:
            issues.append(RigIssue(_join(pointer, instance), f"invalid name: {error.message}"))
        elif error.validator == "pattern" and error.validator_value in _IN_WORDS:
            issues.append(RigIssue(pointer, f"{instance!r} does not match what may stand here:"
                                            f" {_IN_WORDS[error.validator_value]}"))
        else:
            issues.append(RigIssue(pointer, error.message))
    return issues


# --- step 2: what the schema cannot express ---------------------------------------------------


def _semantic_issues(data: dict, rig_dir: Path) -> list[RigIssue]:
    issues = []
    devices = data["devices"]
    calibration = data["calibration"]
    bindings = data["bindings"]

    for name, entry in devices.items():
        cls = driver_class(entry["driver"])
        if cls is None:  # listed in the schema but not registered: a packaging error
            issues.append(RigIssue(f"/devices/{name}/driver",
                                   f"driver {entry['driver']!r} is not available"))
            continue
        for suffix, message in cls.check_config(entry, rig_dir):
            issues.append(RigIssue(f"/devices/{name}{suffix}", message))

    for role, name in bindings.items():
        if name not in devices:
            known = ", ".join(devices)
            issues.append(RigIssue(f"/bindings/{role}",
                                   f"no device named {name!r} (devices: {known})"))
            continue
        cls = driver_class(devices[name]["driver"])
        if cls is not None and role not in cls.roles(devices[name]):
            issues.append(RigIssue(
                f"/bindings/{role}",
                f"device {name!r} cannot serve the {role} role with its configuration"
                f" (it can serve: {', '.join(sorted(cls.roles(devices[name]))) or 'none'})"))

    if bindings.get("lick", bindings["motion"]) != bindings["motion"]:
        issues.append(RigIssue("/bindings/lick", f"has to be the motion device, {bindings['motion']!r}: a"
                                                 " lick is recorded with the sample of the ball that it"
                                                 " belongs to"))

    for name in calibration:
        if name not in devices:
            issues.append(RigIssue(f"/calibration/{name}", f"no device named {name!r} in /devices"))

    motion = bindings.get("motion")
    if motion in devices and "matrix" not in calibration.get(motion, {}):
        pointer = f"/calibration/{motion}" + ("/matrix" if motion in calibration else "")
        issues.append(RigIssue(pointer, "missing: the motion device needs its calibration matrix"))

    for name, entry in calibration.items():
        if "points" in entry:
            issues += _points_issues(entry["points"], f"/calibration/{name}/points")
        elif "matrix" not in entry and name != motion:
            issues.append(RigIssue(f"/calibration/{name}", "holds nothing measured: a valve has"
                                                           " points, a motion device a matrix"))
        if "matrix" not in entry:   # which the motion device has to have, above
            continue
        widths = [len(row) for row in entry["matrix"]]
        pointer = f"/calibration/{name}/matrix"
        if len(set(widths)) > 1:
            issues.append(RigIssue(pointer, f"rows have {widths} columns; every row needs one column"
                                            " per sensor axis"))
            continue
        cls = driver_class(devices[name]["driver"]) if name in devices else None
        axes = cls.axis_count(devices[name]) if cls is not None else None
        if axes is not None and widths[0] != axes:
            issues.append(RigIssue(pointer, f"has {widths[0]} columns, but device {name!r} has {axes}"
                                            " sensor axes"))

    if "reward" in bindings and "reward" not in data.get("safety", {}):
        issues.append(RigIssue("/safety/reward", "missing: a rig with a valve says how much water"
                               f" it may give at most, in ms: {LIMITS}. Nothing is assumed: choose"
                               " what is right for your valve and your animals"))
    return issues


def _points_issues(points: list, pointer: str) -> list[RigIssue]:
    """The points of a valve's calibration rise in both, so that every volume between them has one
    width; and nobody has measured a pulse of nothing, from which a line would say how much water
    the shortest ones give, with which many a valve does not open at all."""
    issues, before = [], (0, 0)
    for i, (ms, ul) in enumerate(points):
        if ms <= 0 or ul <= 0:
            issues.append(RigIssue(f"{pointer}/{i}", f"{ms:g} ms and {ul:g} µl are no measured"
                                                     " pulse: leave this point out"))
        elif ms <= before[0] or ul <= before[1]:
            issues.append(RigIssue(f"{pointer}/{i}", f"[{ms:g}, {ul:g}] stands behind"
                                   f" [{before[0]:g}, {before[1]:g}]: write the points in rising"
                                   " order, each longer than the one before and with more water"))
        before = (ms, ul)
    return issues
