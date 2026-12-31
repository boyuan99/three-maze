"""Reading what a client sends (link protocol v1, protocol/v1/SPEC.md sections 4.4 and 12).

read_frame() parses one WebSocket frame and checks it as a tolerant receiver (E5): unknown
properties are ignored, anything else the schemas forbid is reported (validate.py). A command alone
is checked strictly (O1): an action of which a part was ignored would be another than was asked for.
The messages a motion client sends often, heartbeat and pose.batch (about every 20 ms) and
render.report frames (every second, a record per frame), take a fast path: a direct check of exactly
the fields of their schemas, which accepts only messages the schemas accept and hands everything
else to the full validator (0.1 to 0.2 ms per pose or frame, which would hold up the samples and
heartbeats on the same event loop). A test holds it to the validator on the protocol's examples and
their mutations. For the same reason the validator looks no further than the first problem, and is
not asked about a message that its sender may not send: any program can connect (C8).
"""
import json
import math
import re
from collections.abc import Container
from typing import Any

from .validate import (LINK_MESSAGE_TYPES, LINK_SCHEMAS, LinkIssue, _parse_int, _reject_constant,
                       link_errors)

MAX_INT = (1 << 53) - 1
MAX_SEQ = (1 << 32) - 1
_ID = re.compile(LINK_SCHEMAS["common.schema.json"]["$defs"]["id"]["pattern"])
EVENT_KINDS = frozenset(
    LINK_SCHEMAS["event.schema.json"]["$defs"]["data"]["properties"]["kind"]["enum"])
REPORT_KINDS = frozenset(
    LINK_SCHEMAS["render.report.schema.json"]["$defs"]["data"]["properties"]["kind"]["enum"])
_POSE_KEYS = frozenset(LINK_SCHEMAS["pose.batch.schema.json"]["$defs"]["pose"]["properties"])
_DRIVE = LINK_SCHEMAS["heartbeat.schema.json"]["$defs"]["drive"]
_DRIVE_KEYS, _DRIVE_REQUIRED = frozenset(_DRIVE["properties"]), frozenset(_DRIVE["required"])
_FRAME = LINK_SCHEMAS["render.report.schema.json"]["$defs"]["frame"]
_FRAME_REQUIRED = frozenset(_FRAME["required"])
_ENVELOPE = frozenset(("type", "t", "data"))


def _maximum(schema: dict) -> int:
    """The maximum of a field whose schema, or the common type it names, is an integer from 0 up."""
    if "$ref" in schema:
        schema = LINK_SCHEMAS["common.schema.json"]["$defs"][schema["$ref"].rpartition("/")[2]]
    if schema.get("type") != "integer" or schema.get("minimum") != 0:
        raise ValueError(f"the fast path checks integers from 0 up only, not {schema}")
    return schema["maximum"]


#: The largest value of each field of a frame record
_FRAME_MAX = {name: _maximum(schema) for name, schema in _FRAME["properties"].items()}


def _uint(value: Any, high: int = MAX_INT) -> bool:
    return type(value) is int and 0 <= value <= high


def _number(value: Any) -> bool:
    if type(value) is float:
        return math.isfinite(value)
    return type(value) is int and -MAX_INT <= value <= MAX_INT


def _drive_ok(drive: Any) -> bool:
    return (type(drive) is dict and _DRIVE_REQUIRED <= drive.keys() <= _DRIVE_KEYS and drive["by"] in ("walker", "keys")
            and all(_number(drive[part]) and -1 <= drive[part] <= 1 for part in ("forward", "left", "turn"))
            and _number(drive.get("look", 0)))


def heartbeat_ok(message: dict) -> bool:
    """True only for a heartbeat its schema accepts, with no property it does not name."""
    if message.keys() != _ENVELOPE or not _uint(message["t"]):
        return False
    data = message["data"]
    if type(data) is not dict or not _uint(data.get("n")):
        return False
    for key, value in data.items():
        if key == "last_seq":
            if not _uint(value, MAX_SEQ):
                return False
        elif key == "epoch":
            if not _uint(value):
                return False
        elif key == "drive":   # of a rehearsal
            if not _drive_ok(value):
                return False
        elif key != "n":
            return False
    return True


def pose_batch_ok(message: dict) -> bool:
    """True only for a pose.batch its schema accepts, with no property it does not name."""
    if message.keys() != _ENVELOPE or not _uint(message["t"]):
        return False
    data = message["data"]
    if type(data) is not dict or data.keys() != {"world", "poses"}:
        return False
    world, poses = data["world"], data["poses"]
    if type(world) is not str or not _ID.search(world):
        return False
    if type(poses) is not list or not 1 <= len(poses) <= 1000:
        return False
    for pose in poses:
        if (type(pose) is not dict or pose.keys() != _POSE_KEYS
                or not _uint(pose["seq"], MAX_SEQ) or not _uint(pose["epoch"])
                or not _uint(pose["t_dev_us"])
                or not (_number(pose["x"]) and _number(pose["feet_y"]) and _number(pose["z"])
                        and _number(pose["yaw"]))
                or type(pose["contact"]) is not bool or type(pose["airborne"]) is not bool):
            return False
    return True


def frames_ok(message: dict) -> bool:
    """True only for a render.report of kind frames its schema accepts, with no property it does
    not name."""
    if message.keys() != _ENVELOPE or not _uint(message["t"]):
        return False
    data = message["data"]
    if type(data) is not dict or data.keys() != {"kind", "time_origin_us", "world", "frames"}:
        return False
    if data["kind"] != "frames" or not _uint(data["time_origin_us"]):
        return False
    world, frames = data["world"], data["frames"]
    if type(world) is not str or not _ID.search(world):
        return False
    if type(frames) is not list or not 1 <= len(frames) <= 1000:
        return False
    for frame in frames:
        if type(frame) is not dict or not frame.keys() >= _FRAME_REQUIRED:
            return False
        for name, value in frame.items():
            if type(value) is not int or not 0 <= value <= _FRAME_MAX.get(name, -1):
                return False
    return True


_FAST = {"heartbeat": heartbeat_ok, "pose.batch": pose_batch_ok, "render.report": frames_ok}


def read_frame(frame: str | bytes,
               allowed: Container[str] = LINK_MESSAGE_TYPES) -> tuple[Any, list[LinkIssue]]:
    """(value, []) for a valid message; (value, [the first problem]) otherwise, where value is the
    parsed JSON (None if the frame is not JSON text), so that the caller can tell an unknown type or
    kind (E5) from a malformed message (Q2). allowed: the types that the sender may send; a message
    of another of the protocol's types comes back unchecked, without a problem."""
    if not isinstance(frame, str):
        return None, [LinkIssue("", "json", "a binary frame: every message is a text frame")]
    try:
        return _read_text(frame, allowed)
    except RecursionError:  # about a thousand arrays or objects inside each other
        return None, [LinkIssue("", "json", "nested too deeply to be read")]


def _read_text(frame: str, allowed: Container[str]) -> tuple[Any, list[LinkIssue]]:
    try:
        value = json.loads(frame, parse_constant=_reject_constant, parse_int=_parse_int)
    except ValueError as err:          # json.JSONDecodeError is a ValueError
        return None, [LinkIssue("", "json", f"not JSON: {err}")]
    kind = value.get("type") if type(value) is dict else None
    if kind in LINK_MESSAGE_TYPES and (
            kind not in allowed or kind in _FAST and _FAST[kind](value)):
        return value, []
    return value, link_errors(value, tolerant=kind != "command", first_only=True)[:1]


def unknown_kind(value: Any) -> str | None:
    """What a receiver does not know in an invalid message (E5): "type" for a message type of a
    later version, "kind" for an event or render-report kind it does not know; else None."""
    if type(value) is not dict or type(value.get("type")) is not str:
        return None
    if value["type"] not in LINK_MESSAGE_TYPES:
        return "type"
    data = value.get("data")
    kind = data.get("kind") if type(data) is dict else None
    if type(kind) is str and ((value["type"] == "event" and kind not in EVENT_KINDS)
                              or (value["type"] == "render.report" and kind not in REPORT_KINDS)):
        return "kind"
    return None
