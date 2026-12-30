"""Validator for the link protocol v1 (protocol/v1/SPEC.md).

Checks a message against the JSON Schemas in protocol/v1 with jsonschema (draft 2020-12). It is the
Python twin of src/protocol/validate.js: both report the same problems in the same form
(LinkIssue(path, keyword, message), sorted by path and keyword) and accept and reject the same
messages, which test/backend/test_link_protocol.py and test/frontend/protocol check on the shared
examples in protocol/v1/examples.

Senders validate strictly. A receiver may pass tolerant=True, which ignores properties the schemas
do not know, as a newer minor version may add them (SPEC.md section 4.4).

    from threemaze.link.validate import link_errors, parse_link_message
    message, errors = parse_link_message(frame_text)

The schemas are read from the source checkout (protocol/v1 next to this package), the way the rig
runs three-maze.
"""
import copy
import json
import math
from pathlib import Path
from typing import NamedTuple

from jsonschema import Draft202012Validator
from referencing import Registry, Resource

SCHEMA_DIR = Path(__file__).resolve().parents[2] / "protocol" / "v1"
MESSAGE_SCHEMA = "message.schema.json"


class LinkIssue(NamedTuple):
    """One problem in a message.

    path: JSON Pointer to the offending value, "" for the message itself.
    keyword: the JSON Schema keyword that failed, or "json" for text that is not JSON.
    """

    path: str
    keyword: str
    message: str


def _load_schemas():
    schemas = {}
    for path in sorted(SCHEMA_DIR.glob("*.schema.json")):
        with open(path, encoding="utf-8") as fh:
            schemas[path.name] = json.load(fh)
    return schemas


LINK_SCHEMAS = _load_schemas()
"""Every schema file of protocol/v1 by file name; message.schema.json validates a whole message."""

LINK_MESSAGE_TYPES = tuple(LINK_SCHEMAS[MESSAGE_SCHEMA]["properties"]["type"]["enum"])
"""The message types of version 1, in the order of message.schema.json."""

_WELCOME = LINK_SCHEMAS["welcome.schema.json"]["$defs"]["data"]["properties"]
HEARTBEAT_MS = _WELCOME["heartbeat_ms"]["const"]
"""Heartbeat interval in ms, as welcome announces it (SPEC.md section 6)."""
WATCHDOG_MS = _WELCOME["watchdog_ms"]["const"]
"""Watchdog limit in ms, as welcome announces it (SPEC.md section 6)."""


def _relax(node):
    """A copy of a schema without its additionalProperties and unevaluatedProperties that are
    false, for tolerant receivers."""
    if isinstance(node, list):
        return [_relax(item) for item in node]
    if not isinstance(node, dict):
        return node
    return {
        key: _relax(value)
        for key, value in node.items()
        if not (key in ("additionalProperties", "unevaluatedProperties") and value is False)
    }


_validators = {}


def _validator(tolerant):
    validator = _validators.get(tolerant)
    if validator is None:
        schemas = {
            name: (_relax(schema) if tolerant else copy.deepcopy(schema))
            for name, schema in LINK_SCHEMAS.items()
        }
        registry = Registry().with_resources(
            (schema["$id"], Resource.from_contents(schema)) for schema in schemas.values()
        )
        validator = Draft202012Validator(schemas[MESSAGE_SCHEMA], registry=registry)
        _validators[tolerant] = validator
    return validator


def _inlined(node, file):
    """A copy of a schema of `file` with what each $ref names in its place."""
    if isinstance(node, list):
        return [_inlined(item, file) for item in node]
    if not isinstance(node, dict):
        return node
    node = {key: _inlined(value, file) for key, value in node.items()}
    if "$ref" not in node:
        return node
    name, _, path = node.pop("$ref").partition("#/")
    target = LINK_SCHEMAS[name or file]
    for part in path.split("/"):
        target = target[part]
    return {**node, "allOf": [*node.get("allOf", []), _inlined(target, name or file)]}


def _event_validators():
    """For each kind of event, a validator that asks what the event schema asks of that kind, for
    tolerant receivers. The schema as it is written asks about every kind in turn, which takes the
    runtime about 1 ms an event; this takes a tenth of that. The task sends a dozen events when a
    trial ends, a reward among them, and all of them are read on the event loop that carries the
    samples and the heartbeats."""
    file = "event.schema.json"
    schema = {key: value for key, value in LINK_SCHEMAS[file].items() if key != "$defs"}
    message = _relax(_inlined(schema, file))
    [data] = message["properties"]["data"]["allOf"]

    def asked_of(kind):
        asked = [(branch["if"]["properties"]["kind"], branch["then"]) for branch in data["allOf"]]
        return [then for of, then in asked if kind in of.get("enum", [of.get("const")])]

    return {
        kind: Draft202012Validator({**message, "properties": {
            **message["properties"], "data": {**data, "allOf": asked_of(kind) or [True]}}})
        for kind in data["properties"]["kind"]["enum"]
    }


_EVENTS = _event_validators()


def _is_event(value):
    """True only for an event that the schemas accept, properties they do not know aside."""
    data = value.get("data") if isinstance(value, dict) else None
    kind = data.get("kind") if isinstance(data, dict) else None
    return isinstance(kind, str) and kind in _EVENTS and _EVENTS[kind].is_valid(value)


def _pointer(parts):
    return "".join(
        "/" + str(part).replace("~", "~0").replace("/", "~1") for part in parts
    )


class _NotFinite:
    """What the schemas see in the place of a number that is not finite: something of no JSON type.
    Ajv takes such a number for that too (strictNumbers), so both validators report the same, also
    where a value may have one of several types."""

    def __repr__(self):
        return "a number that is not finite"


def _non_finite(value, path, out):
    """value for the schemas, and in out its numbers that are not finite doubles, wherever they are:
    json.loads turns 1e400 into inf, a dict built in code can hold nan, and an integer beyond the
    largest double (about 1.8e308) stays an exact int in Python where JSON.parse makes it Infinity.
    jsonschema's number type admits all three."""
    if isinstance(value, list):
        return [_non_finite(item, f"{path}/{i}", out) for i, item in enumerate(value)]
    if isinstance(value, dict):
        return {key: _non_finite(item, path + _pointer([key]), out) for key, item in value.items()}
    if isinstance(value, (int, float)):
        try:
            if math.isfinite(value):
                return value
        except OverflowError:  # an integer too large for a double
            pass
        out.append(LinkIssue(path, "type", "must be a finite number"))
        return _NotFinite()
    return value


def _tidy(issues):
    """One issue per path and keyword, sorted by path and keyword."""
    seen = {}
    for issue in issues:
        seen.setdefault((issue.path, issue.keyword), issue)
    return [seen[key] for key in sorted(seen)]


def link_errors(value, tolerant=False, first_only=False):
    """The problems that make value (a parsed message) an invalid link message; [] if valid.

    tolerant: ignore properties the schemas do not know.
    first_only: look no further than the first problem. The schemas are asked about every part of a
    message, 0.1 ms and more for each, and one of ten thousand wrong poses would take seconds.
    """
    issues = []
    checked = _non_finite(value, "", issues)
    if tolerant and not issues and _is_event(checked):
        return []
    for error in _validator(tolerant).iter_errors(checked):
        issues.append(LinkIssue(_pointer(error.absolute_path), str(error.validator), error.message))
        if first_only:
            break
    return _tidy(issues)


def is_link_message(value):
    """True if value is a valid link message (strict)."""
    return not link_errors(value)


def _reject_constant(name):
    raise ValueError(f"{name} is not JSON")


def _parse_int(digits):
    """An integer literal, read so that the result matches JSON.parse's: int() refuses more than
    4300 digits (sys.get_int_max_str_digits()), where JavaScript reads Infinity, so such a literal
    becomes a float, which is inf as well."""
    try:
        return int(digits)
    except ValueError:
        return float(digits)


def parse_link_message(text, tolerant=False):
    """Parses one message from the text of a WebSocket frame and validates it.

    Returns (message, []) for a valid message, else (None, issues). NaN and Infinity are not JSON
    and are refused, unlike json.loads' default; a number too large for a double is reported as not
    finite, as JavaScript reads it.
    """
    try:
        value = json.loads(text, parse_constant=_reject_constant, parse_int=_parse_int)
    except ValueError as err:          # json.JSONDecodeError is a ValueError
        return None, [LinkIssue("", "json", f"not JSON: {err}")]
    errors = link_errors(value, tolerant=tolerant)
    return (None, errors) if errors else (value, [])
