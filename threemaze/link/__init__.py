"""three-maze/link: the protocol between the rig runtime, the motion worker and monitors
(protocol/v1/SPEC.md).

    validate.py  the protocol's validator (plan item DPR-05a), twin of src/protocol/validate.js
    server.py    the runtime's WebSocket server: handshake, heartbeats, session state, the sample
                 stream to the motion worker, poses and events received and logged (DPR-06b), an
                 operator's commands (DPR-05b)
    stream.py    the ordered, lossless sample queue with its session alarm (DPR-06b)
    telemetry.py the numbers session.state carries to the control window every 100 ms (DPR-20), and
                 where the agent has been
    feed.py      what has happened in the session, for monitors that come and go
    receive.py   reading a client's frames as a tolerant receiver, with a fast path (DPR-06b)
    log.py       <session>/link.jsonl (DPR-06b)
"""
from .server import LinkServer

__all__ = ["LinkServer"]
