"""The writer thread: the only code that writes a session folder's tables and logs to disk: the
recorder's files, the link log and the devices' logs.

Callers hand it whole lines (put), from any thread; put never waits for the disk. The thread wakes
about once per flush interval (1 s, the experiment-data design's choice), writes every line that
waited, then flushes each file that got lines and fsyncs it. A crash of the process therefore loses
at most the lines of the last interval, and every file stays readable: a last line cut off by the
crash has no line end, and readers drop it (threemaze/record/read.py). create() has a file's header
on disk when it returns, so even a table without rows has one; a file that only put() names is made
with its first line. The lines of a file reach the disk in the order put was called, and an existing
file is never overwritten. A line of a log (.jsonl) goes to the operating system before any later line
of any file does: so a runtime that is killed leaves no pose behind without the action of an operator
that it came of, and what is there can still be run again (docs/data-format-v1.md, section 2).

A file that cannot be written (a full disk, a lost drive) is given up: the failure is recorded in
`errors` and reported once through on_error, on the writer thread, and the other files go on. Every
line of it that is not on the disk in the end is counted as dropped. on_error must not call close().
So that somebody can make room before that, tell_when_below() has the thread look at the disk now and
then.
"""
import hashlib
import logging
import os
import queue
import shutil
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, BinaryIO

FLUSH_INTERVAL_S = 1.0  # flush and fsync about every second (plan item DPR-07)
CLOSE_TIMEOUT_S = 10.0  # how long close() waits for the last lines to reach the disk
LOOK_S = 10.0           # from one look at the room on the disk to the next

log = logging.getLogger("threemaze.record")


def _encoded(line: str | bytes) -> bytes:
    """A line as UTF-8. Half of a surrogate pair, which a client's JSON can hold and UTF-8 cannot
    encode, is written as its escape."""
    return line if isinstance(line, bytes) else line.encode("utf-8", "backslashreplace")


class _File:
    def __init__(self, name: str, fh: BinaryIO | None = None):
        self.name = name
        self.fh = fh          # None until the thread has made the file
        self.dirty = False
        self.digest = hashlib.sha256()   # of what was written, the header included
        self.unsynced = 0     # bytes written since the last fsync
        self.lines = 0        # lines accepted by put
        self.dropped = 0      # lines not written because the file failed
        self.failed = False
        self.size = 0         # bytes that it has if all is written, the header included
        self.ends: list[int] = []   # where each line since the last fsync ends then


class FileWriter:
    def __init__(self, folder: str | Path, *, flush_interval_s: float = FLUSH_INTERVAL_S,
                 on_error: Callable[[str, Exception], None] | None = None):
        self.folder = Path(folder)
        self.flush_interval_s = flush_interval_s
        self.errors: list[str] = []
        self.late = 0  # put after close: lines dropped (the first one is logged)
        self.bytes_on_disk = 0  # of all files, without their headers; the thread alone writes it
        self._on_error = on_error
        self._least: tuple[int, Callable[[int], None]] | None = None   # tell_when_below
        self._look_at = 0.0   # when to look at the disk again (time.monotonic)
        self._files: dict[str, _File] = {}
        self._queue: queue.SimpleQueue[tuple[_File, str | bytes]] = queue.SimpleQueue()
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._closing = False
        self._closed = False
        self._thread = threading.Thread(target=self._run, name="session-writer", daemon=True)
        self._thread.start()

    # --- callers ---------------------------------------------------------------------------------

    def create(self, name: str, header: str | bytes = "") -> None:
        """Make a file of the folder now (name may hold a sub-folder), its header on disk when this
        returns; OSError if that fails."""
        fh = self._open(name)
        try:
            if header:
                fh.write(_encoded(header))
                fh.flush()
                os.fsync(fh.fileno())
        except BaseException:
            fh.close()
            raise
        file = _File(name, fh)
        file.digest.update(_encoded(header))
        file.size = len(_encoded(header))
        with self._lock:
            self._files[name] = file

    def put(self, name: str, line: str | bytes) -> bool:
        """Queue one line (ended by LF) for a file; False if it will not be written, because the file
        has failed (the line is counted as dropped) or the writer is closed (it is counted in `late`
        and, the first time, logged)."""
        with self._lock:
            if not self._closed:
                file = self._files.get(name)
                if file is None:
                    file = self._files[name] = _File(name)
                file.lines += 1
                self._queue.put((file, line))
                return not file.failed
            self.late += 1
            first = self.late == 1
        if first:
            log.warning("%s: a line for %s arrived after the files were closed; it is not"
                        " recorded, and neither is any later one", self.folder, name)
        return False

    def counts(self) -> dict[str, dict[str, Any]]:
        """Each file's lines accepted by put (rows) and, of them, those that it does not hold because
        it failed (dropped); once the files are closed also the SHA-256 of what is in it, None for one
        that failed: its last line may be cut off anywhere."""
        is_over = not self._thread.is_alive()
        return {name: {"rows": file.lines, "dropped": file.dropped,
                       "sha256": file.digest.hexdigest() if is_over and not file.failed else None}
                for name, file in list(self._files.items())}

    def close(self, timeout_s: float | None = CLOSE_TIMEOUT_S) -> bool:
        """Write what waits, flush, fsync and close every file. Idempotent. False if the thread
        did not finish within timeout_s."""
        self._closing = True
        self._wake.set()
        self._thread.join(timeout_s)
        return not self._thread.is_alive()

    def tell_when_below(self, least_bytes: int, on_low: Callable[[int], None]) -> None:
        """Call on_low(free bytes) once, on the writer thread, when the disk has less room than
        this."""
        self._least = (least_bytes, on_low)

    # --- the thread ------------------------------------------------------------------------------

    def _run(self) -> None:
        while not self._closed:
            self._wake.wait(self.flush_interval_s)
            self._write_waiting()
            self._sync()
            self._look_at_the_disk()
            if self._closing:
                with self._lock:  # a write that failed just now may have queued its own alarm
                    self._closed = self._queue.empty()
        for file in self._files.values():
            if file.fh is not None:
                try:
                    file.fh.close()
                except Exception as exc:  # noqa: BLE001 - the other files are still closed
                    self._fail(file, exc)
            if file.failed:
                file.dropped += self._lost_at_failure(file)

    def _lost_at_failure(self, file: _File) -> int:
        """Of the lines that were not on the disk for sure when a file failed, some may have got
        there: its size tells how many did not."""
        try:
            size = 0 if file.fh is None else (self.folder / file.name).stat().st_size
        except OSError:   # the drive is gone
            size = 0
        return sum(end > size for end in file.ends)

    def _open(self, name: str) -> BinaryIO:
        path = self.folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        return open(path, "xb")

    def _write_waiting(self) -> None:
        while not self._queue.empty():  # only this thread takes lines from it
            file, line = self._queue.get()
            if file.failed:
                file.dropped += 1
                continue
            data = _encoded(line)
            file.size += len(data)
            file.ends.append(file.size)
            try:
                if file.fh is None:
                    file.fh = self._open(file.name)
                file.fh.write(data)
                file.digest.update(data)
                file.dirty = True
                file.unsynced += len(data)
                if file.name.endswith(".jsonl"):
                    file.fh.flush()   # a table's lines leave the buffer whenever it is full
            except Exception as exc:  # noqa: BLE001 - the writer must outlive any one failure
                self._fail(file, exc)

    def _sync(self) -> None:
        for file in list(self._files.values()):
            if not file.dirty or file.failed:
                continue
            try:
                file.fh.flush()
                os.fsync(file.fh.fileno())
                file.dirty = False
                self.bytes_on_disk += file.unsynced
                file.unsynced = 0
                file.ends.clear()
            except Exception as exc:  # noqa: BLE001 - as above
                self._fail(file, exc)

    def _look_at_the_disk(self) -> None:
        now = time.monotonic()
        if self._least is None or now < self._look_at:
            return
        self._look_at, (least, on_low) = now + LOOK_S, self._least
        try:
            free = shutil.disk_usage(self.folder).free
        except OSError:   # it has gone, and the files will say so
            return
        if free < least:
            self._least = None
            on_low(free)

    def _fail(self, file: _File, exc: Exception) -> None:
        if file.failed:
            return
        file.failed = True
        message = f"{file.name}: {type(exc).__name__}: {exc}"
        self.errors.append(message)
        log.error("recording failed: %s", message)
        if self._on_error is not None:
            try:
                self._on_error(file.name, exc)
            except Exception:  # noqa: BLE001 - a failing callback must not stop the writer
                log.exception("on_error callback failed")
