"""Reading a session folder (docs/data-format-v1.md, section 11).

    from threemaze.record import read_session
    session = read_session("data/ses-20261225T101500_rig-sim")
    print(session)                       # what it was, and what one has to know about it
    session.record["subject"]            # session.json
    session.pose["x_cm"]                 # a column of pose.tsv, as a numpy array
    session.pose.units["x_cm"]           # "cm"
    session.trials.rows[0]["outcome"]    # a row of trials.tsv, as a dict
    [e for e in session.events if e["kind"] == "zone"]       # events.jsonl

read_session() refuses a folder of another draft of the format, and one of which a file has been
changed since the session (session.json has the hash of each); check=False reads it all the same.
read_table() and read_log() read one file, also of a session that still runs.

The writer flushes about once a second, so a crash can leave a file whose last line has no line
end: the reader drops that line and sets `partial`. Any other damaged line is an error
(DataFileError, with the line number), and so is a table without its header row, which the
recorder writes before anything else. Values come back as they were written: in a row integers as
int, floats as the same double, booleans as bool, empty cells as None, JSON cells as dicts.
"""
import functools
import hashlib
import itertools
import json
import math
from collections.abc import Iterator, Sequence
from pathlib import Path
from typing import Any

from .formats import (EVENTS, FORMAT_VERSION, LOG_SPECS, POSES, SAMPLES, TABLE_SPECS, TRIALS,
                      table_spec)
from .session import SESSION_JSON
from .session_dir import EXPERIMENT_COPY, RIG_COPY
from .statistics import statistics_of
from .tables import Column, TableSpec, parse_cell, parse_json

BLOCK_BYTES = 1 << 24   # read at a time: an hour at 1,000 samples a second makes tables of 0.5 GB


class DataFileError(ValueError):
    """A folder, table or log that cannot be read: what, and the line."""


def _blocks(path: Path) -> Iterator[tuple[int, list[str], bool]]:
    """The lines of a file, without their line ends, in blocks: the number of the first one, the
    lines, and whether a last line without its line end was dropped."""
    number = 1
    with open(path, "rb") as fh:
        while lines := fh.readlines(BLOCK_BYTES):
            partial = not lines[-1].endswith(b"\n")   # only the last line of the file can be
            if partial:
                lines.pop()
            text = []
            for line in lines:
                try:
                    text.append(line.decode("utf-8").removesuffix("\n").removesuffix("\r"))
                except UnicodeDecodeError as exc:
                    raise DataFileError(f"{path}:{number + len(text)}: not UTF-8 ({exc})") from None
            yield number, text, partial
            number += len(lines)


# --- tables ---------------------------------------------------------------------------------------

class Table:
    """A table of the session folder. table["x_cm"] is a column as a numpy array, table.units["x_cm"]
    its unit, table.rows the rows as dicts, len(table) their number; dict(table) has all columns, as
    pandas.DataFrame takes them."""

    def __init__(self, path: Path, spec: TableSpec, values: list[list[Any]], partial: bool):
        self.path = path
        self.columns = list(spec.names)
        self.units = {column.name: column.unit for column in spec.columns}
        self.partial = partial       # a last line without its line end was dropped
        self._spec = {column.name: column for column in spec.columns}
        self._values = dict(zip(self.columns, values))

    def __len__(self) -> int:
        return len(next(iter(self._values.values())))

    def keys(self) -> list[str]:
        return self.columns

    def sort(self, name: str) -> None:
        """Put the rows in the order of a column."""
        order = sorted(range(len(self)), key=self._values[name].__getitem__)
        self._values = {column: [values[i] for i in order] if isinstance(values, list) else
                        values[order] for column, values in self._values.items()}
        self.__dict__.pop("rows", None)

    @functools.cached_property
    def rows(self) -> list[dict[str, Any]]:
        columns = [values if isinstance(values, list) else values.tolist()
                   for values in self._values.values()]
        return [dict(zip(self.columns, cells)) for cells in zip(*columns)]

    def __getitem__(self, name: str) -> Any:
        """A column as a numpy array: integers as int64, floats as the same doubles, booleans as
        bool. Of a column that can be empty, numbers as doubles, with nan for an empty cell; names
        and JSON objects as they are, with None for one."""
        import numpy   # not needed to run a session, whose package this is too
        values, column = self._values[name], self._spec[name]
        if not isinstance(values, list):
            return values
        if column.kind in ("int", "float", "number"):
            return numpy.array([math.nan if value is None else value for value in values],
                               dtype=float if column.optional else None)
        array = numpy.empty(len(values), dtype=object)
        array[:] = values
        return array


def _column(column: Column, cells: Sequence[str]) -> Any:
    """The values of a block of cells: an array of numbers or booleans where every cell has one, else
    a list. ValueError if one of them is not as the recorder writes it: parse_cell says which."""
    import numpy
    if column.optional or column.kind in ("number", "token"):
        known = {cell: parse_cell(column, cell) for cell in set(cells)}   # few, again and again
        return [known[cell] for cell in cells]
    if column.kind == "json":
        return [parse_cell(column, cell) for cell in cells]
    if column.kind == "int":
        values = list(map(int, cells))
        if list(map(str, values)) != list(cells):   # int() also takes 1_000, +5 and " 5"
            raise ValueError
        return numpy.array(values, dtype=numpy.int64)
    if column.kind == "float":
        array = numpy.array(list(map(float, cells)), dtype=float)
        if not numpy.isfinite(array).all():
            raise ValueError
        return array
    if not set(cells) <= {"0", "1"}:
        raise ValueError
    return numpy.array([cell == "1" for cell in cells], dtype=bool)


def _joined(blocks: Sequence[Any]) -> Any:
    if isinstance(blocks[0], list):
        return list(itertools.chain.from_iterable(blocks))
    import numpy
    return numpy.concatenate(blocks)


def _read_columns(path: Path, spec: TableSpec, number: int, lines: list[str]) -> list[Any]:
    """The columns of a block of rows, whose first line has this number."""
    rows = [line.split("\t") for line in lines]
    n = len(spec.columns)
    for i, cells in enumerate(rows):
        if len(cells) != n:
            raise DataFileError(f"{path}:{number + i}: {len(cells)} cells for {n} columns")
    columns = list(zip(*rows)) if rows else [()] * n
    try:
        return [_column(column, cells) for column, cells in zip(spec.columns, columns)]
    except (ValueError, OverflowError):   # find it, in the order of the lines
        for i, cells in enumerate(rows):
            try:
                for column, cell in zip(spec.columns, cells):
                    parse_cell(column, cell)
            except ValueError as exc:
                raise DataFileError(f"{path}:{number + i}: {exc}") from None
        raise


def read_table(path: str | Path) -> Table:
    """A table of the session folder, known by its file name: samples.tsv, pose.tsv, frames.tsv or
    trials.tsv."""
    path = Path(path)
    if path.name != SAMPLES and path.name not in TABLE_SPECS:
        raise DataFileError(f"{path}: not one of the tables {', '.join((SAMPLES, *TABLE_SPECS))}")
    blocks = _blocks(path)
    number, lines, partial = next(blocks, (1, [], False))
    if not lines:
        raise DataFileError(f"{path}: no header row")
    header = lines.pop(0).split("\t")
    try:
        spec = table_spec(path.name, header)
    except ValueError as exc:
        raise DataFileError(f"{path}:1: {exc}") from None
    if tuple(header) != spec.names:
        raise DataFileError(f"{path}:1: the header is not that of {spec.file} in this data format"
                            f" version: {header}")
    read = [_read_columns(path, spec, number + 1, lines)]
    for number, lines, partial in blocks:
        read.append(_read_columns(path, spec, number, lines))
    return Table(path, spec, [_joined(column) for column in zip(*read)], partial)


# --- logs -----------------------------------------------------------------------------------------

class Log:
    """A log of the session folder: its records as dicts, in the order they were written."""

    def __init__(self, path: Path, records: list[dict[str, Any]], partial: bool):
        self.path = path
        self.records = records
        self.partial = partial       # a last line without its line end was dropped

    def __len__(self) -> int:
        return len(self.records)

    def __iter__(self) -> Iterator[dict[str, Any]]:
        return iter(self.records)

    def __getitem__(self, place: int | slice) -> Any:
        return self.records[place]


def read_log(path: str | Path) -> Log:
    """A log of the session folder: one JSON object per line."""
    path = Path(path)
    known = LOG_SPECS.get(path.name)
    needed = [field.name for field in known.fields if field.required] if known is not None else []
    records, partial = [], False
    for number, lines, partial in _blocks(path):
        for i, text in enumerate(lines, number):
            try:
                record = parse_json(text)
            except ValueError as exc:
                raise DataFileError(f"{path}:{i}: not JSON ({exc})") from None
            if not isinstance(record, dict):
                raise DataFileError(f"{path}:{i}: not a JSON object")
            missing = [name for name in needed if name not in record]
            if missing:
                raise DataFileError(f"{path}:{i}: no {', '.join(missing)}")
            records.append(record)
    return Log(path, records, partial)


# --- a whole session ------------------------------------------------------------------------------

def _name(file: str) -> str:
    """samples.tsv -> samples"""
    return file.rpartition(".")[0]


def _water_words(water: dict[str, Any]) -> str:
    ul = water["volume_ul"]
    said = [f"{water['open_us'] / 1000:g} ms", *([] if ul is None else [f"{ul:g} \u00b5l"]),
            f"in {_many(water['rewards'], 'reward', 'rewards')} of the task", f"{water['by_hand']} by hand"]
    return ", ".join(said) + (f"; of {_many(water['unknown'], 'pulse', 'pulses')} more nobody knows how much came"
                              if water["unknown"] else "")


def _many(n: int, one: str, more: str) -> str:
    return f"{n} {one if n == 1 else more}"


class SessionFolder:
    """A session folder, read by read_session(). `record` is session.json, `rig` rig.json and
    `experiment` experiment.json (None if the folder has none); every table and log is an attribute
    by the name of its file: samples, pose, events, commands, trials, frames, longtasks. One that the
    session did not have is not there."""

    def __init__(self, path: Path, record: dict[str, Any], rig: dict[str, Any],
                 experiment: dict[str, Any] | None, files: dict[str, Table | Log]):
        self.path, self.record, self.rig, self.experiment = path, record, rig, experiment
        self.files = files

    def __getattr__(self, name: str) -> Table | Log:
        files = self.__dict__.get("files", {})
        if name in files:
            return files[name]
        raise AttributeError(f"the session folder has no {name}; it has {', '.join(files)}")

    @property
    def statistics(self) -> dict[str, Any]:
        """The motion statistics: those of the record or, if the runtime was killed before it could
        write them down, counted from the tables."""
        return self.record.get("statistics") or statistics_of(self.samples.rows, self.pose.rows)

    @property
    def water(self) -> dict[str, Any]:
        """All that the animal was given, by commands.jsonl: `rewards` of the task and those `by_hand` of an
        operator, how long the valve was open for them (`open_us`) and how much that was (`volume_ul`, None if
        the calibration does not tell it for each of them), and of how many pulses nobody knows how much came
        (`unknown`). A flush of the line is no water of the animal's."""
        requests, outcomes = {}, {}
        for line in self.commands:
            if line["kind"] == "request" and line["action"] == "reward":
                requests[line["cmd_id"]] = line
            elif line["kind"] == "outcome":
                outcomes.setdefault(line["cmd_id"], line)   # the first counts (section 6)
        given = [(requests[n], one, one.get("data") or {}) for n, one in outcomes.items()
                 if n in requests and one["outcome"] in ("done", "truncated")]
        volumes = [data.get("volume_ul") for _, _, data in given]
        by_hand = sum((asked.get("data") or {}).get("source") == "operator" for asked, _, _ in given)
        return {"rewards": len(given) - by_hand, "by_hand": by_hand,
                "open_us": sum(one.get("width_us", data.get("commanded_us", 0)) for _, one, data in given),
                "volume_ul": None if None in volumes else round(sum(volumes), 3),
                "unknown": len(requests) - sum(n in requests and one["outcome"] in ("done", "truncated", "refused")
                                               for n, one in outcomes.items())}

    @property
    def problems(self) -> list[str]:
        """What whoever uses these data has to know, a sentence each; nothing for a session that went
        as it should."""
        record, recording = self.record, self.record["recording"] or {}
        counted = record.get("statistics")   # a killed session has none, and all of them take a while
        lost = counted["samples_lost"] if counted else int(self.samples["gap"].sum())
        unmoved = len(self.samples) - len(self.pose)
        errors = recording.get("errors", ())
        told = {error.partition(": ")[0] for error in errors}   # files that have an alarm as well
        void = [str(trial["trial"]) for trial in self.trials.rows if trial.get("void")]
        # A row waits in memory until its trial and the pause after it are over (trials.py), and goes with
        # the runtime, however long ago the trial has ended
        has_row = {trial["trial"] for trial in self.trials.rows}
        no_row = dict.fromkeys(str(event["data"]["trial"]) for event in self.events
                               if event["kind"] == "trial_start" and not event.get("stale")
                               and event["data"]["trial"] not in has_row)
        said = {"running": ["the session is still open, or its runtime was killed: the last second may"
                            " be missing"],
                "crashed": ["the runtime was killed in the middle of the session: the last second may be"
                            " missing"],
                "aborted": [f"the session was aborted: {record['abort_reason']}"]}
        ran, started = record["runtime"]["three_maze"]["git_commit"], record["build"].get("git_commit")
        return [*said.get(record["status"], []),
                *([f"three-maze was updated while it ran: its pages, which moved and showed everything,"
                   f" are of commit {started[:8]}, the rig runtime of {ran[:8]}"]
                  if ran and started and ran != started else []),
                *(f"alarm: {alarm['reason']}" for alarm in record["alarms"]
                  if alarm["data"].get("file") not in told),
                *map(self._unwritten, errors),
                *(f"the last line of {file.path.name} was cut off, and is left out"
                  for file in self.files.values() if file.partial),
                *([_many(lost, "sample was", "samples were") + " lost on the way from the ball"]
                  if lost else []),
                *([_many(unmoved, "sample has", "samples have") + " no pose"]
                  if unmoved > 0 else []),
                *([f"trials.tsv lacks {_many(len(no_row), 'trial', 'trials')} that began:"
                   f" {', '.join(no_row)}. events.jsonl and commands.jsonl say what came of"
                   f" {'it' if len(no_row) == 1 else 'them'}"] if no_row else []),
                *([f"{_many(len(void), 'trial does', 'trials do')} not count (void): {', '.join(void)}"]
                  if void else [])]

    def _unwritten(self, error: str) -> str:
        """One of recording.errors, with the lines that the file does not have because of it."""
        name, _, why = error.partition(": ")
        file = self.record["recording"].get("files", {}).get(name)
        if file is None:
            return f"could not be written to its end: {error}"
        return f"{name} lacks {file['dropped']} of {_many(file['rows'], 'line', 'lines')}: {why}"

    def __str__(self) -> str:
        record, subject = self.record, self.record["subject"]
        ended = next((s["reason"] for s in record["states"] if s["state"] == "stopping"), None)
        t = self.samples["t_dev_us"]
        seconds = (t[-1] - t[0]) / 1e6 if len(t) else 0.0
        worlds = dict.fromkeys(self.pose["world"])
        return "\n".join([
            f"{record['session']}, {record['task']['ref']},"
            f" {'animal ' + subject['id'] if subject else 'no animal named'}",
            f"  {record['states'][0]['wall_utc'][:19]} UTC, {record['status']}"
            + (f": {ended}" if ended else ""),
            f"  {seconds:.1f} s, {_many(len(self.samples), 'sample', 'samples')},"
            f" {_many(len(self.trials), 'trial', 'trials')}, worlds: {', '.join(worlds) or 'none'}",
            *([f"  water: {_water_words(self.water)}"] if "commands" in self.files else []),
            *(f"  ! {problem}" for problem in self.problems)])


def _json_file(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_bytes().decode("utf-8-sig"))
    except ValueError as exc:
        raise DataFileError(f"{path}: not JSON ({exc})") from None
    if not isinstance(value, dict):
        raise DataFileError(f"{path}: not a JSON object")
    return value


def changed_files(folder: str | Path, record: dict[str, Any]) -> list[str]:
    """The files of a session folder that are not as the session wrote them, by the hashes in its
    record. Of a session whose runtime was killed only the two copies have a hash."""
    known = {name: entry["sha256"]
             for name, entry in ((record.get("recording") or {}).get("files") or {}).items()}
    for name, section in ((RIG_COPY, "rig"), (EXPERIMENT_COPY, "experiment")):
        known[name] = (record.get(section) or {}).get("sha256")

    def hash_of(path: Path) -> str | None:
        if not path.is_file():
            return None
        with open(path, "rb") as fh:
            return hashlib.file_digest(fh, "sha256").hexdigest()
    return [name for name, sha256 in known.items()
            if sha256 is not None and hash_of(Path(folder) / name) != sha256]


def read_session(folder: str | Path, *, check: bool = True) -> SessionFolder:
    """A whole session folder. With check, one of another draft of the data format is refused, and so
    is one with a file that has been changed since the session: DataFileError says which."""
    folder = Path(folder)
    if not (folder / SESSION_JSON).is_file():
        raise DataFileError(f"{folder} is no session folder: it has no {SESSION_JSON}")
    record = _json_file(folder / SESSION_JSON)
    if check:
        version = record.get("format_version")
        if version != FORMAT_VERSION:
            raise DataFileError(
                f"{folder} is of data format {version}, and this reader is for {FORMAT_VERSION}."
                " docs/data-format-v1.md says what other drafts lack; check=False reads what can be"
                " read of it")
        changed = changed_files(folder, record)
        if changed:
            raise DataFileError(f"{folder}: {', '.join(changed)}: not as the session wrote it, but"
                                " changed since, or gone. check=False reads what is there")
    copy = folder / EXPERIMENT_COPY
    readers = {**dict.fromkeys((SAMPLES, *TABLE_SPECS), read_table),
               **dict.fromkeys(LOG_SPECS, read_log)}
    # What else a session has can depend on its rig: its record names it all once the session is over
    needed = {SAMPLES, POSES, EVENTS, TRIALS, *((record.get("recording") or {}).get("files") or ())}
    there = [file for file in readers if (folder / file).is_file()]
    missing = [file for file in readers if file in needed and file not in there]
    if missing:
        raise DataFileError(f"{folder} has no {', '.join(missing)}: the session is"
                            f" {record.get('status')}"
                            + (f", {record['abort_reason']}" if record.get("abort_reason") else ""))
    files = {_name(file): readers[file](folder / file) for file in there}
    files[_name(TRIALS)].sort("trial")   # a row waits for the last outcome of its rewards
    return SessionFolder(folder, record, _json_file(folder / RIG_COPY),
                         _json_file(copy) if copy.is_file() else None, files)
