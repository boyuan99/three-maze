"""The guard of a running session (plan item DPR-11; ADR-0002, Rig runtime; link protocol, B2 and S4):
nothing gives water while nobody hears of the motion worker, which runs the experiment, or while the
ball is silent.

    guard = Guard(water, clock)          # with the session's other parts, when it is armed
    guard.start()                        # it runs: from now on a thread of its own watches
    guard.heard(t_ns)                    # at every message of the motion worker
    guard.keep_closed(SAMPLES_SILENT)    # the ball is silent, and is heard again:
    guard.let_open(SAMPLES_SILENT)
    guard.stop()                         # for good: the end of the session has the valve closed

When nothing has been heard of the motion worker for LIMIT_NS, the valve is closed at once, in the
middle of a pulse too, and nothing opens it until the worker is heard again. What becomes of the trial
is decided on the event loop, which knows the trials (threemaze/link/server.py); closing the valve does
not wait for that.

It has a thread of its own because the event loop, which takes the messages, can be held up itself: by a
handler that takes long, or by a computer that has too much to do. The valve then closes on time all the
same, because this thread comes before those of other programs and does not wait long for the others of
this one (threemaze/core/priority.py). Two things can still make it late: a long call into C that keeps all
of Python waiting, and Windows, if it gives this whole program no processor. When it goes on after such a
pause it closes the valve before anything else.
"""
import logging
import threading
import time
from typing import Any

from ..core.priority import come_first
from ..link.validate import WATCHDOG_MS
from ..record.formats import SAMPLES_SILENT, WORKER_SILENT

log = logging.getLogger("threemaze.runtime.guard")

LIMIT_NS = WATCHDOG_MS * 1_000_000   # ADR-0002
NAP_S = 0.05             # it looks at least so often: nobody wakes it

# Why the valve is kept closed: what the record says of a pulse that this has cut short, and an operator
# who asks for one meanwhile is told
SENTENCES = {
    WORKER_SILENT: "The valve is kept closed as long as nothing is heard of the motion worker.",
    SAMPLES_SILENT: "The valve is kept closed as long as no sample comes from the motion device."}


class Guard:
    def __init__(self, water: Any, clock: Any):
        self._water, self._clock = water, clock
        self._lock = threading.Lock()              # held for a moment only, never while a device is told
        self._heard_ns: int | None = None          # None: there is no motion worker to hear of yet
        self._reasons: list[str] = []              # why the valve is kept closed now
        self._has_to_close = False                 # ... and it has not been told so yet
        self._is_over = False                      # for good, also if that is said before it has started

    def start(self) -> None:
        with self._lock:
            if self._heard_ns is not None:         # a pause while the session was armed is over
                self._heard_ns = self._clock.now_ns()
        threading.Thread(target=self._watch, name="guard", daemon=True).start()

    def stop(self) -> None:
        with self._lock:
            self._is_over = True

    # --- on the event loop: these never wait for the valve ---------------------------------------

    def heard(self, t_ns: int) -> None:
        """The motion worker has said something, whatever it is."""
        with self._lock:
            self._heard_ns = t_ns
            self._let_open(WORKER_SILENT)

    def keep_closed(self, reason: str) -> None:
        with self._lock:
            self._keep_closed(reason)

    def let_open(self, reason: str) -> None:
        with self._lock:
            self._let_open(reason)

    def _keep_closed(self, reason: str) -> None:
        if reason not in self._reasons:
            self._reasons.append(reason)
            self._has_to_close = True
            self._water.hold(SENTENCES[self._reasons[0]])

    def _let_open(self, reason: str) -> None:
        if reason in self._reasons:
            self._reasons.remove(reason)
            if self._reasons:
                self._water.hold(SENTENCES[self._reasons[0]])
            else:
                self._water.release()

    # --- the thread --------------------------------------------------------------------------------

    def _watch(self) -> None:
        come_first()
        while True:
            nap_s = NAP_S
            with self._lock:
                if self._is_over:
                    return
                if self._heard_ns is not None and WORKER_SILENT not in self._reasons:
                    left_ns = self._heard_ns + LIMIT_NS - self._clock.now_ns()
                    if left_ns < 0:
                        self._keep_closed(WORKER_SILENT)
                    # Up to the moment in which it has been silent for longer than that
                    nap_s = min(nap_s, max(0, left_ns) / 1e9 + 1e-4)
                closes, self._has_to_close = self._has_to_close, False
            try:
                if not closes:
                    self._water.look_for_answer()
                    time.sleep(nap_s)
                    continue
                self._water.close_held()
            except Exception:  # noqa: BLE001 - a mistake there must not leave the valve without a guard
                log.exception("the guard could not close the valve")
