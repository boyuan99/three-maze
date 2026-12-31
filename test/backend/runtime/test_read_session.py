"""Reading a session folder (threemaze/record/read.py): its columns as arrays with their units, whole
and in blocks; what the reader refuses, and in which words: a folder of another draft, one with a
file that was changed since the session, one that has no tables; and what it says of a session that
did not go as it should. The folder is that of a session with a task in two worlds on the simulated
rig (test_task_session.py)."""
import asyncio
import json
import re
import shutil
import subprocess
import sys

import numpy
import pytest

from test_data_format import examples
from test_process import REPO, InProcess
from test_task_session import play, two_worlds
from threemaze.record import (DataFileError, read_log, read_session, read_table, read as reader,
                              statistics_of)
from threemaze.record.formats import FORMAT_VERSION
from threemaze.record.session import SESSION_JSON, mark_crashed
from threemaze.runtime import Session, SessionError, TaskSource

FILES = ("samples.tsv", "pose.tsv", "frames.tsv", "trials.tsv", "events.jsonl", "commands.jsonl",
         "longtasks.jsonl")


@pytest.fixture(scope="module")
def played(tmp_path_factory):
    root = tmp_path_factory.mktemp("played")
    rig = json.loads((REPO / "rigs" / "sim.json").read_text(encoding="utf-8"))
    rig["devices"]["ball"]["periodUs"] = 4000
    (root / "rig.json").write_text(json.dumps(rig), encoding="utf-8")
    runtime = InProcess(root / "data", root / "rig.json")
    asyncio.run(asyncio.wait_for(play(runtime, two_worlds), 60))
    return runtime.session.dir


@pytest.fixture
def folder(played, tmp_path):
    """A copy that a test may damage."""
    return shutil.copytree(played, tmp_path / played.name)


def change_record(folder, **sections):
    record = json.loads((folder / SESSION_JSON).read_text(encoding="utf-8")) | sections
    (folder / SESSION_JSON).write_text(json.dumps(record), encoding="utf-8")


# --- what comes out -------------------------------------------------------------------------------

def test_a_session_is_its_record_its_copies_and_its_tables(played):
    session = read_session(str(played))
    assert session.record == json.loads((played / SESSION_JSON).read_text(encoding="utf-8"))
    assert session.rig["name"] == "sim" and session.experiment is None
    assert list(session.files) == [name.rpartition(".")[0] for name in FILES]
    assert session.pose.rows == read_table(played / "pose.tsv").rows and len(session.pose) > 50
    assert [e["kind"] for e in session.events][:2] == ["state", "ready"]
    assert list(session.events) == session.events.records == read_log(played / "events.jsonl").records
    assert session.events[0]["data"] == {"state": "armed"} and session.events[-1]["kind"] == "state"
    with pytest.raises(AttributeError, match="the session folder has no poses; it has samples, pose"):
        session.poses
    assert session.statistics == session.record["statistics"] == statistics_of(
        session.samples.rows, session.pose.rows)


def test_a_column_is_an_array_with_a_unit(played):
    session = read_session(played)
    pose, trials = session.pose, session.trials
    assert (pose["x_cm"].dtype, pose["t_host_ns"].dtype, pose["contact"].dtype) == (
        numpy.float64, numpy.int64, numpy.bool_)
    assert pose.units == {name: next((unit for unit in ("cm", "rad", "us", "ns")
                                      if name.endswith(f"_{unit}")), None) for name in pose.columns}
    for table in (session.samples, pose):
        for name in table.columns:
            assert table[name].tolist() == [row[name] for row in table.rows], name
    assert (pose["world"] == "open_field").sum() > 10
    assert session.samples["raw_1_counts"].dtype == numpy.int64
    # Trials that are not planned have no block, and one that the session cut short no end
    assert trials["block"].tolist() == ["warmup", "test", None, None]
    assert numpy.isnan(trials["end_seq"]).tolist() == [False, False, False, True]
    assert trials["end_seq"][0] == trials.rows[0]["end_seq"] and trials.rows[3]["end_seq"] is None
    assert trials["values"][0] == {"laps": 1, "contrast": None}
    # What pandas.DataFrame(dict(session.trials)) gets
    assert list(dict(trials)) == trials.columns and len(dict(trials)["trial"]) == len(trials) == 4
    assert len(session.frames["seq"]) == 0       # a table without rows has its columns all the same


def test_the_trials_come_in_their_order_whenever_their_rows_were_written(folder):
    """A trial whose reward has its outcome late gets its row after the next one. Whoever goes through the
    trials for what came before each would not think of that."""
    def written():
        return [row["trial"] for row in read_table(folder / "trials.tsv").rows]

    before, order = read_session(folder).trials, written()
    header, *rows = (folder / "trials.tsv").read_text(encoding="utf-8").splitlines(keepends=True)
    (folder / "trials.tsv").write_text("".join([header, *reversed(rows)]), encoding="utf-8", newline="\n")
    trials = read_session(folder, check=False).trials
    assert trials["trial"].tolist() == [1, 2, 3, 4] and trials.rows == before.rows
    assert [trials[name].tolist() for name in ("world", "ended")] == [
        before[name].tolist() for name in ("world", "ended")]
    assert written() == order[::-1]


@pytest.mark.parametrize("size", [1, 100, 5000])
def test_a_table_read_in_blocks_is_the_same(played, monkeypatch, size):
    whole = {name: read_table(played / name).rows for name in FILES[:4]}
    events = read_log(played / "events.jsonl").records
    monkeypatch.setattr(reader, "BLOCK_BYTES", size)
    assert {name: read_table(played / name).rows for name in FILES[:4]} == whole
    assert read_log(played / "events.jsonl").records == events


# --- what is refused ------------------------------------------------------------------------------

@pytest.mark.parametrize("cell, says", [
    ("1_000", "is not an integer"), ("+5", "is not an integer"), (" 5", "is not an integer"),
    ("05", "is not an integer"), ("\\u0665", "is not an integer"), ("5.0", "is not an integer"),
    ("", "seq: empty")])
def test_a_number_that_the_recorder_does_not_write_is_an_error_with_its_line(folder, monkeypatch,
                                                                             cell, says):
    monkeypatch.setattr(reader, "BLOCK_BYTES", 2000)
    lines = (folder / "pose.tsv").read_text(encoding="utf-8").split("\n")
    lines[40] = "\t".join([cell.encode().decode("unicode_escape"), *lines[40].split("\t")[1:]])
    (folder / "pose.tsv").write_text("\n".join(lines), encoding="utf-8", newline="\n")
    with pytest.raises(DataFileError, match=rf"pose\.tsv:41: .*{says}"):
        read_table(folder / "pose.tsv")


@pytest.mark.parametrize("column, cell", [("x_cm", "nan"), ("x_cm", "inf"), ("x_cm", "12,5"),
                                          ("contact", "2"), ("contact", "true"), ("world", "a b")])
def test_other_cells_too(folder, column, cell):
    header, *lines = (folder / "pose.tsv").read_text(encoding="utf-8").split("\n")
    cells = lines[7].split("\t")
    cells[header.split("\t").index(column)] = cell
    lines[7] = "\t".join(cells)
    (folder / "pose.tsv").write_text("\n".join([header, *lines]), encoding="utf-8", newline="\n")
    with pytest.raises(DataFileError, match=rf"pose\.tsv:9: {column}: '{cell}' is not "):
        read_table(folder / "pose.tsv")


@pytest.mark.parametrize("name", [*FILES, "rig.json", "link.jsonl", "raw/ball.tsv", "sim/valve.jsonl"])
def test_a_file_that_was_changed_since_the_session_is_named(folder, name):
    """One letter: a digit of a pose, say, that nobody would ever see."""
    path = folder / name
    data = path.read_bytes()
    at = max(data.rfind(digit) for digit in (b"1", b"2", b"3"))
    # Where there is none, as in a table without rows, a line more
    path.write_bytes(data + b"\n" if at < 0 else data[:at] + b"4" + data[at + 1:])
    with pytest.raises(DataFileError, match=rf": {re.escape(name)}: not as the session wrote it"):
        read_session(folder)
    if name in ("samples.tsv", "pose.tsv", "events.jsonl", "rig.json", "link.jsonl"):
        read_session(folder, check=False)


def test_a_folder_of_another_draft_or_with_nothing_in_it_is_refused_in_words(folder, tmp_path):
    with pytest.raises(DataFileError, match="is no session folder: it has no session.json"):
        read_session(tmp_path)
    (folder / "trials.tsv").unlink()
    with pytest.raises(DataFileError, match="trials.tsv: not as the session wrote it, but changed"):
        read_session(folder)
    with pytest.raises(DataFileError, match="has no trials.tsv: the session is complete"):
        read_session(folder, check=False)
    change_record(folder, format_version="1.0.0-draft.3")
    with pytest.raises(DataFileError, match=re.escape(f"is of data format 1.0.0-draft.3, and this"
                                                      f" reader is for {FORMAT_VERSION}")):
        read_session(folder)


def test_a_folder_of_an_older_draft_can_be_read_without_the_check(folder):
    """One of draft.5 has no hashes, and its record none of the sections that came later."""
    record = json.loads((folder / SESSION_JSON).read_text(encoding="utf-8"))
    for name in ("experiment", "motion", "compiled", "statistics", "unknown"):
        del record[name]
    for file in record["recording"]["files"].values():
        del file["sha256"]
    record["format_version"] = "1.0.0-draft.5"
    (folder / SESSION_JSON).write_text(json.dumps(record), encoding="utf-8")
    header, first, *_ = (folder / "trials.tsv").read_text(encoding="utf-8").splitlines(keepends=True)
    (folder / "trials.tsv").write_text(header + first, encoding="utf-8", newline="\n")
    session = read_session(folder, check=False)
    assert re.match(r"ses-proc, proc, no animal named\n.*\n  \S+ s, \d+ samples, 1 trial, worlds: ",
                    str(session))
    assert session.statistics["samples"] == len(session.samples) > 50


def test_a_session_has_the_tables_that_its_record_names(folder):
    """One that its rig had nothing for is not there, and nothing is missing."""
    recording = json.loads((folder / SESSION_JSON).read_text(encoding="utf-8"))["recording"]
    (folder / "longtasks.jsonl").unlink()
    with pytest.raises(DataFileError, match="has no longtasks.jsonl: the session is complete"):
        read_session(folder, check=False)
    del recording["files"]["longtasks.jsonl"]
    change_record(folder, recording=recording)
    session = read_session(folder)
    assert list(session.files) == ["samples", "pose", "frames", "trials", "events", "commands"]
    with pytest.raises(AttributeError, match="has no longtasks; it has samples, pose"):
        session.longtasks
    change_record(folder, recording=None, status="crashed")   # nobody could name them any more
    assert "longtasks" not in read_session(folder).files


def test_a_session_that_was_never_armed_has_no_tables(sim_rig_data, write_rig, tmp_path):
    sim_rig_data["devices"]["valve"]["hbMs"] = 100     # which rule H5 of the device protocol refuses
    session = Session()
    session.configure(write_rig(sim_rig_data), data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    with pytest.raises(SessionError):
        session.arm()
    with pytest.raises(DataFileError, match="has no samples.tsv.*: the session is aborted, arming"):
        read_session(session.dir)


# --- what it says of a session --------------------------------------------------------------------

def test_it_says_what_the_session_was_and_what_one_has_to_know(folder):
    first, *lines = str(read_session(folder)).splitlines()
    assert first == "ses-proc, proc, no animal named"
    assert re.fullmatch(r"  \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d UTC, complete: the task has ended"
                        r" \(maxDuration\)", lines[0])
    assert re.fullmatch(r"  \d\.\d s, \d+ samples, 4 trials, worlds: hallway, open_field", lines[1])
    assert re.fullmatch(r"  water: [\d.]+ ms, in \d rewards? of the task, 0 by hand", lines[2])
    assert len(lines) == 4 and lines[3].startswith("  ! alarm: ")
    change_record(folder, subject={"id": "m12"}, alarms=[])
    said = str(read_session(folder))
    assert said.startswith("ses-proc, proc, animal m12") and "!" not in said


def test_it_adds_up_the_water_of_the_animal(folder):
    """By the first outcome of each request, truncated pulses in it, a flush of the line not."""
    rows = []

    def asks(n, outcome, width_us, action="reward", ul=None, **data):
        rows.append({"src": "motion", "kind": "request", "cmd_id": n, "action": action, "data": data})
        rows.append({"src": "device", "kind": "outcome", "cmd_id": n, "outcome": outcome, "width_us": width_us,
                     "data": {} if ul is None else {"volume_ul": ul}})

    def water():
        (folder / "commands.jsonl").write_text(
            "".join(json.dumps({"t_host_ns": i, **row}) + "\n" for i, row in enumerate(rows)), encoding="utf-8")
        return read_session(folder, check=False).water

    asks(1, "done", 70_000, ul=4)
    asks(2, "truncated", 30_000, ul=1.5)
    asks(3, "done", 50_000, ul=3, source="operator")
    asks(4, "refused", None)
    asks(5, "done", 900_000, action="prime", source="operator")
    rows.append({**rows[1], "outcome": "failed"})   # a second word on the first changes nothing
    assert water() == {"rewards": 2, "by_hand": 1, "open_us": 150_000, "volume_ul": 8.5, "unknown": 0}
    asks(6, "done", 10_000)                         # beyond the calibration
    asks(7, "unresolved", None)
    assert water() == {"rewards": 3, "by_hand": 1, "open_us": 160_000, "volume_ul": None, "unknown": 1}


def test_it_says_what_is_missing_of_a_session_whose_runtime_was_killed(folder):
    """As a kill leaves it: running, no numbers at the end, and last lines that are cut off."""
    whole = read_session(folder)
    change_record(folder, status="running", state="running", recording=None, statistics=None,
                  alarms=[])
    for name, lost in (("samples.tsv", 2), ("pose.tsv", 3)):
        *lines, last = (folder / name).read_bytes().splitlines(keepends=True)[:1 - lost]
        (folder / name).write_bytes(b"".join(lines) + last[:-5])
    session = read_session(folder)
    assert session.problems[0].startswith("the session is still open, or its runtime was killed")
    assert mark_crashed(folder, detected_by="ses-next")
    session = read_session(folder)
    n = len(whole.samples)
    assert (len(session.samples), len(session.pose)) == (n - 2, n - 3)
    assert session.problems == [
        "the runtime was killed in the middle of the session: the last second may be missing",
        "the last line of samples.tsv was cut off, and is left out",
        "the last line of pose.tsv was cut off, and is left out", "1 sample has no pose"]
    # An hour of rows as dicts takes gigabytes, and this needs none of them
    assert not {"rows"} & {*vars(session.samples), *vars(session.pose)}
    assert session.record["statistics"] is None
    assert session.statistics == statistics_of(whole.samples.rows[:-2], whole.pose.rows[:-3])


def test_it_counts_the_losses_of_a_killed_session_itself(folder):
    header, *rows = (folder / "samples.tsv").read_text(encoding="utf-8").splitlines(keepends=True)
    gap = header.split("\t").index("gap")
    for at, lost in ((5, "2"), (9, "40")):
        cells = rows[at].split("\t")
        rows[at] = "\t".join([*cells[:gap], lost, *cells[gap + 1:]])
    (folder / "samples.tsv").write_text("".join([header, *rows]), encoding="utf-8", newline="\n")
    change_record(folder, status="crashed", recording=None, statistics=None, alarms=[])
    assert read_session(folder).problems[1:] == ["42 samples were lost on the way from the ball"]


def test_it_says_once_what_a_full_disk_did_not_take_and_how_much_that_is(folder):
    full = "OSError: [Errno 28] No space left on device"
    alarms = [{"t_host_ns": 1, "source": source, "reason": reason, "data": data} for source, reason, data in (
        ("recorder", f"pose.tsv can no longer be written: {full}", {"file": "pose.tsv"}),
        ("recorder", "a sample was not recorded", {}))]
    recording = json.loads((folder / SESSION_JSON).read_text(encoding="utf-8"))["recording"]
    recording["files"]["pose.tsv"] |= {"rows": 836, "dropped": 541, "sha256": None}
    recording["errors"] = [f"pose.tsv: {full}", "writer did not finish"]
    change_record(folder, alarms=alarms, recording=recording)
    assert read_session(folder).problems == [
        "alarm: a sample was not recorded", f"pose.tsv lacks 541 of 836 lines: {full}",
        "could not be written to its end: writer did not finish"]
    # A runtime that was killed after that wrote no errors down: its alarm is all there is
    change_record(folder, recording=None, status="crashed")
    assert f"alarm: pose.tsv can no longer be written: {full}" in read_session(folder).problems


def test_an_aborted_session_with_losses_says_so(folder):
    session = read_session(folder)
    numbers = session.record["statistics"] | {"samples_lost": 7}
    change_record(folder, status="aborted", abort_reason="the scene has gone (1001)", alarms=[],
                  statistics=numbers)
    assert read_session(folder).problems == [
        "the session was aborted: the scene has gone (1001)",
        "7 samples were lost on the way from the ball"]


def test_the_examples_of_the_page_run_one_after_another_on_a_session(played, capsys):
    """docs/data-format-v1.md begins with the lines that read a folder, and goes on from them."""
    first, *others = examples()
    folder = re.search(r'read_session\("(.*)"\)', first)[1]
    here = {}
    exec(first.replace(folder, played.as_posix()), here)
    said = capsys.readouterr().out.splitlines()
    assert said[0] == "ses-proc, proc, no animal named" and said[5:] == [
        "1 warmup hallway rewarded", "2 test open_field timeUp", "3 None open_field None",
        "4 None hallway None"]
    for example in others:
        exec(example, here)
    said = capsys.readouterr().out.splitlines()
    assert said[:3] == ["warmup 1 {'rewarded': 1}", "test 1 {'timeUp': 1}", "None 1 {None: 1}"]
    trial, way, speed = said[3].split()
    # The first trial has 20 samples of 4 ms, in which the simulated ball runs at 11.168 cm/s: that is one
    # or two of its counts, of 0.0349 cm each
    assert (trial, float(way)) == ("1", pytest.approx(20 * 0.004 * 11.168, abs=0.0349))
    assert float(speed) in (pytest.approx(0.0349 / 0.004), pytest.approx(2 * 0.0349 / 0.004))
    # Of three requests the task made one as the animal came into a zone
    [wait] = [line for line in said if " ms" in line]
    asked, known, outcome = re.fullmatch(r"1 reward ([\d.]+) ms, ([\d.]+) ms: (\w+)", wait).groups()
    assert 0 < float(asked) < float(known)
    assert outcome == next(c["outcome"] for c in read_log(played / "commands.jsonl") if "outcome" in c)


def test_the_examples_of_the_page_hold_for_a_session_that_a_kill_or_an_operator_has_upset(folder, capsys):
    """A request of an operator's before the first pose has no sample, the events of the last second have
    samples that never reached their table, and an outcome that came too late changes nothing."""
    def add(name, *records):
        with open(folder / name, "a", encoding="utf-8", newline="\n") as fh:
            fh.writelines(json.dumps(record) + "\n" for record in records)

    commands = read_log(folder / "commands.jsonl").records
    late = {"t_host_ns": 9 * 10 ** 17, "src": "device", "kind": "outcome", "cmd_id": 1, "outcome": "failed"}
    by_hand = {"t_host_ns": 5, "src": "operator", "kind": "request", "cmd_id": 90, "action": "reward",
               "width_us": 40000, "data": {"source": "operator"}}
    [asked, came_of_it, *_] = commands
    lost = {**asked, "cmd_id": 91, "seq": 4_000_000}
    add("commands.jsonl", late, by_hand, lost, {**late, "cmd_id": 91})
    add("events.jsonl", {"t_host_ns": 5, "src": "motion", "kind": "zone", "seq": 4_000_000, "epoch": 9,
                         "t_dev_us": 5, "world": "hallway",
                         "data": {"zone": "reward", "edge": "enter", "cause": "move"}})
    change_record(folder, status="crashed", recording=None, statistics=None)
    first, *others = examples()
    here = {}
    for example in [re.sub(r'read_session\(".*"\)', f'read_session("{folder.as_posix()}")', first), *others]:
        exec(example, here)
    waits = [line for line in capsys.readouterr().out.splitlines() if " ms" in line and "water:" not in line]
    assert len(waits) == 1 and waits[0].endswith(f": {came_of_it['outcome']}")


def test_it_needs_nothing_but_numpy(played):
    """Whoever analyses a session has a Python of their own, without what the runtime needs."""
    code = ("import sys\n"
            "for name in ('jsonschema', 'websockets', 'serial', 'nidaqmx'): sys.modules[name] = None\n"
            "sys.path.append(sys.argv[1])\n"
            "from threemaze.record import read_session\n"
            "print(len(read_session(sys.argv[2]).pose['x_cm']))")
    result = subprocess.run([sys.executable, "-c", code, str(REPO), str(played)],
                            capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert int(result.stdout) == len(read_table(played / "pose.tsv"))
