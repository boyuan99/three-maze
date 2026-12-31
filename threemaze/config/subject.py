"""The animal of a session, as the operator describes it before the start (owner decision D16, open).

The launcher writes what the operator has filled in into a file (--subject-file of
threemaze/runtime/process.py): what stands on a command line can be read by every program and every
user of the computer. schema/subject-v1.schema.json is the one list of the fields, for the form that
asks for them too. A field that is not listed there goes into the record as it is. The backend of v0.3
(backend/src/main.py) checks with check_subject() what it is told of the animal of its sessions.
"""
import functools
import json
from pathlib import Path
from typing import Any

import jsonschema

SCHEMA_PATH = Path(__file__).resolve().parents[2] / "schema" / "subject-v1.schema.json"


class SubjectError(ValueError):
    """The description cannot be used; the message names the fields and says why."""

    def __init__(self, why: str):
        super().__init__(f"what is said of the animal cannot be used: {why}")


@functools.lru_cache(maxsize=1)
def _validator() -> jsonschema.Draft202012Validator:
    return jsonschema.Draft202012Validator(json.loads(SCHEMA_PATH.read_text(encoding="utf-8")))


def _said(error: jsonschema.ValidationError) -> str:
    """A problem in words, by the field and the rule and without what was given: they go into the log
    of the program too, where nothing of an animal is to stand. A pattern means nothing to whoever
    fills in a form, its description does."""
    rule, of = error.validator, error.validator_value
    if rule == "required":   # the message names the field that is missing, and nothing else
        return error.message
    what = {"pattern": lambda: f"is not {error.schema.get('description', 'as it has to be')}",
            "type": lambda: f"is not of type {of!r}",
            "enum": lambda: f"is none of {', '.join(map(str, of))}",
            "exclusiveMinimum": lambda: f"has to be more than {of:g}",
            }.get(rule, lambda: f"breaks the rule {rule}: {of!r}")()
    return f"{'.'.join(map(str, error.absolute_path)) or 'it'} {what}"


def check_subject(subject: Any) -> dict[str, Any]:
    """The description itself, if it is one. SubjectError names everything that is wrong with it."""
    try:
        json.dumps(subject, allow_nan=False)
    except (TypeError, ValueError) as exc:   # or session.json could not be written
        raise SubjectError(str(exc)) from None
    problems = sorted(map(_said, _validator().iter_errors(subject)))
    if problems:
        raise SubjectError("; ".join(problems))
    return subject


def load_subject(path: str | Path) -> dict[str, Any]:
    """Read and check the description in a file, one JSON object. OSError if it cannot be read."""
    try:
        subject = json.loads(Path(path).read_bytes().decode("utf-8-sig"))
    except ValueError as exc:
        raise SubjectError(f"it is not JSON: {exc}") from None
    return check_subject(subject)
