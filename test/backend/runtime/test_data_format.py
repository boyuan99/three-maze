"""docs/data-format-v1.md documents exactly the tables and logs the recorder writes
(threemaze/record/formats.py): every column with its type and whether it may be empty, every log
field and whether it is always present, every field of session.json
(schema/session-v1.schema.json), the format version, and the code of every alarm. And its examples
of reading a session work: the first of them, with which the page begins, and those that go on from
it."""
import ast
import json
import re
from pathlib import Path
from types import SimpleNamespace

import pytest

from threemaze.record import FileWriter, SessionRecorder, formats, read_table

REPO = Path(__file__).resolve().parents[3]
DOC = REPO / "docs" / "data-format-v1.md"
SESSION_SCHEMA = REPO / "schema" / "session-v1.schema.json"
MANY = {"raw_": "raw_<j>_counts", "lick_": "lick_<c>"}   # columns of which there are several


def examples():
    """The Python of the page, in its order."""
    return re.findall(r"```python\n(.*?)```", DOC.read_text(encoding="utf-8"), re.DOTALL)


def documented():
    """{file: [(name, second cell)]} from the first table under each '## N. <file>' or '### <file>'
    heading."""
    tables, current, done = {}, None, set()
    for line in DOC.read_text(encoding="utf-8").splitlines():
        heading = re.match(r"^(?:## \d+\.|###) (\S+)$", line)
        if heading:
            current = heading.group(1)
            continue
        if current is None or current in done:
            continue
        row = re.match(r"^\| `([^`]+)` \| ([^|]+) \|", line)
        if row:
            tables.setdefault(current, []).append((row.group(1), row.group(2).strip()))
        elif current in tables and not line.startswith("|"):
            done.add(current)
    return tables


def table_cells(spec):
    cells = []
    for column in spec.columns:
        name = next((many for prefix, many in MANY.items() if column.name.startswith(prefix)), column.name)
        cells.append((name, column.kind + (", may be empty" if column.optional else "")))
    return list(dict.fromkeys(cells))


@pytest.mark.parametrize("spec", formats.TABLE_SPECS.values(), ids=lambda spec: spec.file)
def test_every_column_is_documented(spec):
    assert documented()[spec.file] == table_cells(spec)


def test_samples_columns_are_documented():
    assert documented()[formats.SAMPLES] == table_cells(formats.samples_spec(3, 2))


@pytest.mark.parametrize("spec", formats.LOG_SPECS.values(), ids=lambda spec: spec.file)
def test_every_log_field_is_documented(spec):
    fields = documented()[spec.file]
    assert [name for name, _ in fields] == list(spec.names)
    for field, (name, present) in zip(spec.fields, fields):
        assert (present == "always") == field.required, name


def test_every_session_json_field_is_documented():
    schema = json.loads(SESSION_SCHEMA.read_text(encoding="utf-8"))
    assert [name for name, _ in documented()["session.json"]] == list(schema["properties"])


def test_the_format_version_is_the_documented_one():
    [status] = [line for line in DOC.read_text(encoding="utf-8").splitlines()
                if line.startswith("- Status: ")]
    assert f"`format_version` `{formats.FORMAT_VERSION}`" in status


def test_the_example_reads_a_session_that_ended_in_the_middle_of_a_trial(tmp_path, capsys):
    """The path of every trial (section 11), also of one that ended at the sample that started it.
    The one still open at the end has none that ends."""
    recorder = SessionRecorder(FileWriter(tmp_path), n_axes=3)

    def event(kind, trial, seq, **fields):
        recorder.motion_event({"kind": kind, "trial": trial, "block": None, "world": "hallway",
                               "seq": seq, "epoch": 0, "t_dev_us": 4000 * seq, **fields})

    for seq in range(21):
        recorder.poses({"world": "hallway", "poses": [
            {"seq": seq, "epoch": 0, "t_dev_us": 4000 * seq, "x": 0, "feet_y": 0, "z": -1.5 * seq,
             "yaw": 0, "contact": False, "airborne": False}]})
        if seq == 2:
            event("trial_start", 1, seq)
        elif seq == 10:
            event("trial_end", 1, seq, outcome="rewarded", values={})
            event("trial_start", 2, seq)
            event("trial_end", 2, seq, outcome="skipped", values={})
            event("trial_start", 3, seq)
    recorder.close()
    [example] = [code for code in examples() if "poses = " in code]
    exec(example, {"session": SimpleNamespace(pose=read_table(tmp_path / "pose.tsv"),
                                              trials=read_table(tmp_path / "trials.tsv"))})
    assert capsys.readouterr().out.splitlines() == [
        "1 hallway {'hallway'} 8 -4.5 -15.0 rewarded", "2 hallway set() 0 skipped"]


# --- alarms --------------------------------------------------------------------------------------

def alarm_codes(path):
    """The code of every alarm that a module of the runtime raises: a call of raise_alarm() or
    _alarm() names it, or hands on the fields that it was given."""
    codes = set()
    for call in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
        if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Attribute) \
                or call.func.attr not in ("raise_alarm", "_alarm"):
            continue
        named = [k.value for k in call.keywords if k.arg == "code"]
        for fields in (node for node in ast.walk(call) if isinstance(node, ast.Dict)):
            named += [v for k, v in zip(fields.keys, fields.values)
                      if isinstance(k, ast.Constant) and k.value == "code"]
        hands_on = [name for name in ast.walk(call) if isinstance(name, ast.Name)
                    and name.id == "fields"]
        assert named or hands_on, f"{path.name}:{call.lineno}: an alarm without a code"
        codes |= {node.value for node in named}
    return codes


def test_every_alarm_has_a_code_and_the_page_lists_them_all():
    raised = set().union(*(alarm_codes(path) for path in (REPO / "threemaze").rglob("*.py")))
    text = DOC.read_text(encoding="utf-8")
    table = text[text.index("**The alarms by their codes.**"):].split("\n\n")[1]
    listed = [code for row in table.splitlines()[2:]
              for code in re.findall(r"`(\w+)`", row.split("|")[1])]
    assert len(raised) > 10 and sorted(listed) == sorted(raised)
