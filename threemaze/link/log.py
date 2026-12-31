"""The link log: <session>/link.jsonl (plan item DPR-06b).

One JSON object per line, in the order things happened on the link: every message a client sent
except heartbeats (pose.batch, event, render.report, error, command, ack, and hello without its
tokens), each with the session clock at its receipt (t_ns), the client's name, for events whether it
was stale and for commands the id under which the motion client got it; what the runtime decided
(welcome, refusals with their close codes, errors it sent, alarms, the poses still missing at the
session's end, messages that could not be recorded); and a summary of the samples sent when the
stream ends. Floats are written in their shortest round-trip form, so every value reads back as
received. Until the session has a folder (it gets one when armed), records are kept in memory and
written first. The session's writer thread writes them (threemaze/record/writer.py), so a disk that
hangs or fails holds up neither the event loop nor the connection. The recorder gets the same
messages for the session's data files. Of a batch of poses or frames that is recorded there, this
log says only when it was sent, how many there were and the first and last number.
"""
import json
from typing import Any

FILE = "link.jsonl"


class LinkLog:
    """The log of one session. Used on the link server's event loop only."""

    def __init__(self) -> None:
        self._files: Any = None
        self._pending: list[str] = []
        self._closed = False

    def open(self, files: Any) -> None:
        """Write through files, the session's FileWriter, from now on, with the records kept so far
        first."""
        if self._files is None:
            self._files = files
            for line in self._pending:
                files.put(FILE, line)
            self._pending.clear()

    def write(self, t_ns: int, event: str, **fields: Any) -> None:
        if self._closed:
            return
        record = {"t_ns": t_ns, "event": event, **fields}
        try:
            line = json.dumps(record, allow_nan=False, separators=(",", ":"), ensure_ascii=False)
        except (TypeError, ValueError):  # a value JSON cannot hold, from a malformed message
            line = json.dumps({"t_ns": t_ns, "event": event, "unloggable": repr(fields)[:4000]},
                              separators=(",", ":"), ensure_ascii=False)
        line += "\n"
        if self._files is None:
            self._pending.append(line)
        else:
            self._files.put(FILE, line)

    def close(self) -> None:
        """The end of the session is through on the link, and the session closes its files next:
        nothing more is logged."""
        self._closed = True
