"""A disk that fails or holds a write, for the tests of the session folder's files: Disk stands in
for open(), so it holds for whatever code writes a file, on whatever thread."""
import builtins
import errno
import threading
import time
from pathlib import Path


class Disk:
    """The disk under the files named (by their path in the session folder). From the moment `full`
    is set every write to them fails, or, with `buffered`, only the flush after it, as when a few
    lines still fit into the file object's buffer; while `gone` is set they cannot be opened;
    `hold_s` makes the next write wait that long, once. `threads` holds the threads that wrote to
    them."""

    def __init__(self, monkeypatch, *names):
        self.full = self.buffered = self.gone = False
        self.hold_s = 0.0
        self.threads = set()
        real_open = builtins.open

        def fake_open(file, *args, **kwargs):
            ours = isinstance(file, (str, Path)) and any(
                Path(file).as_posix().endswith(f"/{name}") for name in names)
            if ours and self.gone:
                raise FileNotFoundError(errno.ENOENT, "the drive is gone", str(file))
            handle = real_open(file, *args, **kwargs)
            return _File(self, handle) if ours else handle

        monkeypatch.setattr(builtins, "open", fake_open)

    def touch(self):
        self.threads.add(threading.current_thread())
        hold_s, self.hold_s = self.hold_s, 0.0
        if hold_s:
            time.sleep(hold_s)
        if self.full:
            raise OSError(errno.ENOSPC, "No space left on device")


class _File:
    def __init__(self, disk, handle):
        self._disk, self._handle = disk, handle

    def write(self, data):
        if not self._disk.buffered:
            self._disk.touch()
        return self._handle.write(data)

    def flush(self):
        self._disk.touch()
        self._handle.flush()

    def __getattr__(self, name):
        return getattr(self._handle, name)
