"""What ran, in session.json and beside it (plan item DPR-08b): the experiment file, copied byte for
byte and held against what the scene shows; what the operator said of the animal; the code that moved
the agent and what it was made from, from the motion worker's hello; and a reason for everything that
the record does not know."""
import asyncio
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

import jsonschema
import pytest

from fakedisk import Disk
from test_process import CLOCK, READY, InProcess
from test_session_record import motion_hello, record_of, valid
from threemaze.config import (Chosen, ExperimentFileError, SubjectError, check_subject,
                              load_experiment, load_rig, load_subject)
from threemaze.config import subject as subject_module
from threemaze.config.subject import SCHEMA_PATH as SUBJECT_SCHEMA
from threemaze.record.session import mark_crashed
from threemaze.record.unknown import OPEN
from threemaze.runtime import Session, SessionError, TaskSource, process as process_module

REPO = Path(__file__).resolve().parents[3]
SHIPPED = REPO / "public" / "experiments" / "context-random" / "context-random.experiment.json"


def sha256(data):
    return hashlib.sha256(data).hexdigest()


@pytest.fixture
def experiment(tmp_path):
    """experiment(text) -> the file proc.experiment.json: the tests' runtime runs it by that name."""
    def write(raw=SHIPPED.read_bytes()):
        path = tmp_path / "designs" / "proc.experiment.json"
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(raw)
        return path
    return write


# --- the experiment file --------------------------------------------------------------------------

def test_the_experiment_file_is_copied_byte_for_byte_with_its_hash(sim_rig_path, tmp_path, experiment):
    # A byte order mark and Windows line ends: the same experiment, and another file
    raw = b"\xef\xbb\xbf" + SHIPPED.read_bytes().replace(b"\n", b"\r\n")
    path = experiment(raw)
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path / "data")
    session.set_task(TaskSource("declarative", "proc", load_experiment(path, "proc")))
    path.write_bytes(b"{}")        # edited after the session was set up: the session keeps what it read
    folder = session.arm()
    session.abort("test over")
    assert (folder / "experiment.json").read_bytes() == raw
    assert (folder / "experiment.json.sha256").read_text() == f"{sha256(raw)}  experiment.json\n"
    record = valid(record_of(folder))
    assert record["experiment"] == {"source": str(path.resolve()), "copy": "experiment.json",
                                    "sha256": sha256(raw)}
    assert "experiment" not in record["unknown"]


def test_without_the_file_the_record_says_that_nobody_gave_it(sim_rig_path, tmp_path):
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    folder = session.arm()
    session.abort("test over")
    record = valid(record_of(folder))
    assert record["experiment"] is None and "--experiment-file" in record["unknown"]["experiment"]
    assert not list(folder.glob("experiment.json*"))


@pytest.mark.parametrize("name, content, says", [
    ("other.experiment.json", "{}", "its file is other.experiment.json, not proc.experiment.json"),
    ("proc.json", "{}", "its file is proc.json, not proc.experiment.json"),
    ("proc.experiment.json", '{"format": ', "is not JSON"),
    ("proc.experiment.json", '["three-maze-experiment"]', "is not an experiment file"),
    ("proc.experiment.json", '{"format": "three-maze-rig"}', "is not an experiment file"),
])
def test_a_file_that_cannot_be_the_experiments_is_refused(tmp_path, name, content, says):
    path = tmp_path / name
    path.write_text(content, encoding="utf-8")
    with pytest.raises(ExperimentFileError, match=re.escape(says)):
        load_experiment(path, "proc")


@pytest.mark.parametrize("file, says", [
    ("nowhere/proc.experiment.json", "No such file"), ("proc.json", "not proc.experiment.json")])
def test_process_an_experiment_file_that_cannot_be_used_exits_with_code_2(runtimes, tmp_path, file,
                                                                          says):
    runtime = runtimes(tmp_path / "data", "--experiment-file", str(tmp_path / file))
    assert runtime.exit_code() == process_module.EXIT_USAGE
    text = runtime.raw.decode("utf-8")
    assert "cannot configure the session" in text and says in text and "Traceback" not in text
    assert not (tmp_path / "data").exists()


def ready(**hashes):
    """The ready report of a scene that has loaded these assets."""
    report = json.loads(READY)
    report["data"]["assets"] = [{"id": name, "sha256": value} for name, value in hashes.items()]
    return json.dumps(report)


@pytest.mark.parametrize("shown, says", [
    ("same", None), ("edited", "was changed while the session was being started"),
    ("none", "does not say which experiment file it shows")])
def test_process_a_scene_that_shows_another_file_ends_the_session_before_its_first_sample(
        run, tmp_path, experiment, shown, says):
    """Somebody saves the experiment while the session is being started, say: the runtime has read it
    before, the scene after that. The folder would then have an experiment that did not run."""
    path = experiment()
    hashes = {"same": {"experiment": sha256(path.read_bytes())}, "none": {"sky": "ab" * 32},
              "edited": {"experiment": sha256(path.read_bytes() + b"\n")}}[shown]

    async def main():
        runtime = InProcess(tmp_path / "data", arguments=("--experiment-file", str(path)))
        running = asyncio.create_task(runtime.run())
        await runtime.until("armed")
        await runtime.client(ready(**hashes), CLOCK)
        await runtime.until("running" if says is None else "aborted")
        runtime.request_shutdown(process_module.SHUTDOWN)
        return runtime, await running

    runtime, code = run(main(), timeout=20)
    record = valid(runtime.record())
    assert code == 0 and (runtime.session.dir / "experiment.json").read_bytes() == path.read_bytes()
    if says is None:
        assert record["status"] == "complete"
        return
    assert record["status"] == "aborted" and says in record["abort_reason"]
    assert [s["state"] for s in record["states"]] == ["configured", "armed", "aborted"]
    assert record["recording"]["files"]["samples.tsv"]["rows"] == 0


# --- the animal -----------------------------------------------------------------------------------

ANIMAL = {"id": "m12 (小鼠)", "sex": "female", "birth": "2026-08-31", "weight_g": 24.5,
          "notes": "left eye closed", "strain": {"line": "B6", "backcross": 7}, "implant": None}


def test_process_the_animal_comes_from_a_file_and_stands_in_the_record_only(runtimes, tmp_path):
    """Fields that schema/subject-v1.schema.json does not know are kept as they are. The launcher may
    delete the file as soon as the port is there, and no log says anything of the animal."""
    file = tmp_path / "animal.json"
    file.write_text(json.dumps(ANIMAL), encoding="utf-8")
    runtime = runtimes(tmp_path / "data", "--subject-file", str(file))
    runtime.port()
    file.unlink()
    runtime.wait_for(": running")
    runtime.shutdown()
    assert runtime.exit_code() == 0
    record = valid(runtime.record())
    assert record["subject"] == ANIMAL and "subject" not in record["unknown"]
    texts = {path.name: path.read_text(encoding="utf-8") for path in runtime.folder.rglob("*")
             if path.is_file()} | {"the log": runtime.raw.decode("utf-8")}
    del texts["session.json"]
    assert len(texts) > 10 and not [name for name, text in texts.items() if "m12" in text]


def test_process_an_animal_that_cannot_be_used_exits_with_code_2(runtimes, tmp_path):
    file = tmp_path / "animal.json"
    file.write_text('{"id": "m12", "weight_g": "25 g"}', encoding="utf-8")
    runtime = runtimes(tmp_path / "data", "--subject-file", str(file))
    assert runtime.exit_code() == process_module.EXIT_USAGE
    text = runtime.raw.decode("utf-8")
    assert "weight_g is not of type 'number'" in text and "Traceback" not in text
    assert "25 g" not in text and "m12" not in text   # what was typed is nobody's business
    assert not (tmp_path / "data").exists()


@pytest.mark.parametrize("subject, says", [
    ({}, "'id' is a required property"), ({"id": " "}, "id is not a name in one line"),
    ({"id": "m12\n"}, "is not a name in one line"), ({"id": 12}, "id is not of type 'string'"),
    ({"id": "m12", "birth": "31.8.2026"}, "birth is not a date as year, month and day"),
    ({"id": "m12", "sex": "F"}, "sex is none of female, male, unknown"),
    ({"id": "m12", "weight_g": 0}, "weight_g has to be more than 0"),
    ({"id": "m12", "score": float("nan")}, "not JSON compliant"), (["m12"], "it is not of type 'object'"),
])
def test_a_description_that_cannot_be_used_is_refused_in_words(subject, says):
    with pytest.raises(SubjectError, match=re.escape(says)) as refused:
        check_subject(subject)
    assert not re.search(r"'F'|31\.8|\b12\b", str(refused.value))   # it goes into a log, too


def test_a_field_that_somebody_adds_is_held_to_its_rules_in_words(monkeypatch):
    """Whoever adds one to the schema writes no code for it."""
    schema = json.loads(SUBJECT_SCHEMA.read_text(encoding="utf-8"))
    schema["properties"]["score"] = {"title": "Score", "type": "integer", "maximum": 5}
    monkeypatch.setattr(subject_module, "_validator",
                        lambda: jsonschema.Draft202012Validator(schema))
    assert check_subject({"id": "m12", "score": 5})
    with pytest.raises(SubjectError, match="score breaks the rule maximum: 5"):
        check_subject({"id": "m12", "score": 6})


def test_a_file_that_is_not_json_is_refused(tmp_path):
    file = tmp_path / "animal.json"
    file.write_text("id: m12", encoding="utf-8")
    with pytest.raises(SubjectError, match="it is not JSON"):
        load_subject(file)


def test_the_list_of_the_fields_serves_a_form_too():
    schema = json.loads(SUBJECT_SCHEMA.read_text(encoding="utf-8"))
    jsonschema.Draft202012Validator.check_schema(schema)
    assert schema["required"] == ["id"] and "additionalProperties" not in schema
    assert list(schema["properties"]) == ["id", "sex", "birth", "weight_g", "notes"]
    assert all(field["title"] for field in schema["properties"].values())
    # How long an answer holds. What does not say it is asked for each time
    assert {name: field["asked"] for name, field in schema["properties"].items() if "asked" in field} == {
        "sex": "once", "birth": "once", "weight_g": "daily"}


def test_the_animal_is_named_before_the_session_is_armed(sim_rig_path, tmp_path):
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    folder = session.arm()
    with pytest.raises(SessionError, match="before the session is armed"):
        session.set_subject(ANIMAL)
    session.abort("test over")
    record = valid(record_of(folder))
    assert record["subject"] is None and "nobody said which animal" in record["unknown"]["subject"]


# --- the computer --------------------------------------------------------------------------------

def test_process_the_displays_and_the_graphics_card_come_from_a_file(runtimes, tmp_path):
    info = {"schema": "three-maze/rig-info@1", "displays": [{"id": 1, "refresh_hz": 60}]}
    file = tmp_path / "info.json"
    file.write_text(json.dumps(info), encoding="utf-8")
    runtime = runtimes(tmp_path / "data", "--rig-info-file", str(file))
    runtime.port()
    file.unlink()
    runtime.wait_for(": armed")
    runtime.shutdown()
    assert runtime.exit_code() == 0
    record = valid(runtime.record())
    assert record["rig_info"] == info and "rig_info" not in record["unknown"]


@pytest.mark.parametrize("content", [None, "{", "[]", '{"schema": "another"}'])
def test_a_session_does_not_fail_for_what_nobody_can_say_of_the_computer(tmp_path, content, caplog):
    file = tmp_path / "info.json"
    if content is not None:
        file.write_text(content, encoding="utf-8")
    assert process_module.rig_info_in(str(file)) is None and "does not say anything" in caplog.text
    assert process_module.rig_info_in(None) is None


# --- what the motion worker says of itself --------------------------------------------------------

def test_the_code_that_moves_the_agent_and_what_it_was_made_from(sim_rig_path, tmp_path):
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    folder = session.arm()
    hello = motion_hello(session.session_id)
    session.client_hello(hello, 42)
    session.abort("test over")
    record = valid(record_of(folder))
    assert record["motion"] == hello["motion"] and record["motion"]["core"]
    assert record["compiled"] == hello["compiled"] and record["compiled"]["trials"]["seed"] == 54752
    assert record["settings"] == {"rewardMs": 50} and "settings" not in record["unknown"]


@pytest.mark.parametrize("settings, unknown", [
    ({}, None), (None, "the motion worker did not say what the operator had chosen")])
def test_a_session_that_starts_as_its_file_says_is_not_one_of_which_nobody_knows(
        sim_rig_path, tmp_path, settings, unknown):
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    folder = session.arm()
    hello = motion_hello(session.session_id)
    del hello["settings"]
    session.client_hello(hello | ({} if settings is None else {"settings": settings}), 42)
    session.abort("test over")
    record = valid(record_of(folder))
    assert record["settings"] == settings and record["unknown"].get("settings") == unknown


@pytest.mark.parametrize("trials, expected, unknown", [
    (None, None, {"compiled.trials": "the experiment plans no trials, and leaves nothing to chance"}),
    ({"planned": 3, "sha256": "ab" * 32}, {"planned": 3, "seed": None, "sha256": "ab" * 32},
     {"compiled.trials.seed": "nothing in the experiment is drawn by chance"})])
def test_an_experiment_that_leaves_nothing_to_chance_has_no_seed_and_the_record_says_why(
        sim_rig_path, tmp_path, trials, expected, unknown):
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    folder = session.arm()
    hello = motion_hello(session.session_id)
    del hello["compiled"]["trials"]
    if trials is not None:
        hello["compiled"]["trials"] = trials
    session.client_hello(hello, 42)
    session.abort("test over")
    record = valid(record_of(folder))
    assert record["compiled"]["trials"] == expected
    assert {k: v for k, v in record["unknown"].items() if k.startswith("compiled")} == unknown


# --- what is not known ----------------------------------------------------------------------------

#: A null here says that there was none: it is not something that nobody knows. Or somebody else says it
NONE = re.compile(r"abort_reason|states\.\d+\.reason|render\.fallback_reason|(devices|subject)\..*")
HASH = re.compile(r"recording\.files\.(.*)\.sha256")


def nulls(value, path=""):
    if value is None:
        yield path[1:]
    elif isinstance(value, (dict, list)):
        for key, item in value.items() if isinstance(value, dict) else enumerate(value):
            yield from nulls(item, f"{path}.{key}")


def every_null_has_its_reason(record):
    missing = {path for path in nulls(valid(record)) if not NONE.fullmatch(path)}
    # Why a file has no hash, the errors say
    failed = {HASH.fullmatch(path)[1] for path in missing if HASH.fullmatch(path)}
    assert failed == {e.partition(": ")[0] for e in (record["recording"] or {}).get("errors", ())}
    assert set(record["unknown"]) == {path for path in missing if not HASH.fullmatch(path)}
    return record["unknown"]


@pytest.mark.parametrize("told", [False, True], ids=["nothing-told", "all-told"])
def test_every_null_of_the_record_has_its_reason_at_every_stage(sim_rig_path, tmp_path, monkeypatch,
                                                               experiment, told):
    if told:
        monkeypatch.setenv("THREEMAZE_BUILD_KIND", "rig")
        monkeypatch.setenv("THREEMAZE_DIST_SHA256", "9e" * 32)
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path / "data")
    file = load_experiment(experiment(), "proc") if told else None
    session.set_task(TaskSource("declarative", "proc", file))
    if told:
        session.set_subject(ANIMAL)
        session.rig_info = {"schema": "three-maze/rig-info@1"}
    folder = session.arm()
    armed = every_null_has_its_reason(record_of(folder))
    assert armed["client"] == armed["render"] == armed["recording"] == OPEN
    assert ("experiment" in armed) == ("subject" in armed) == ("build.kind" in armed) == (not told)
    if not told:   # and will not be, however long one waits
        assert armed["subject"] == "nobody said which animal it was (--subject-file)"
    if told:
        session.client_hello(motion_hello(session.session_id), 1)
        session.recorder.render_report(json.loads(READY)["data"], 2)
    session.start()
    assert "clock.start" not in every_null_has_its_reason(record_of(folder))
    session.stop()
    over = every_null_has_its_reason(record_of(folder))
    assert OPEN not in over.values()
    assert ("client" in over) == ("motion" in over) == ("render" in over) == (not told)


def test_a_file_that_a_full_disk_has_cut_off_has_no_hash_and_the_record_says_why(
        sim_rig_path, tmp_path, monkeypatch):
    disk = Disk(monkeypatch, "events.jsonl")
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    session.arm()
    disk.full = True
    session.start()
    session.stop()
    record = record_of(session.dir)
    every_null_has_its_reason(record)
    events = record["recording"]["files"]["events.jsonl"]
    assert events["sha256"] is None and events["dropped"] > 0


def test_what_a_session_that_was_never_armed_does_not_know(tmp_path):
    """Its files were never opened: the data root is no folder."""
    rig = json.loads((REPO / "rigs" / "sim.json").read_text(encoding="utf-8"))
    rig["devices"]["valve"]["hbMs"] = 100     # which rule H5 of the device protocol refuses
    path = tmp_path / "rig.json"
    path.write_text(json.dumps(rig), encoding="utf-8")
    session = Session()
    session.configure(path, data_root=tmp_path / "data")
    session.set_task(TaskSource("declarative", "proc"))
    with pytest.raises(Exception, match="cannot arm"):
        session.arm()
    reasons = every_null_has_its_reason(record_of(session.dir))
    assert reasons["recording"] == "the session ended before its files were opened"
    assert reasons["clock.start"] == "the session never ran"


def test_a_checkout_without_git_and_the_record_of_a_crash(sim_rig_path, tmp_path, monkeypatch):
    monkeypatch.setattr("threemaze.record.session._command", lambda args, cwd: None)
    child = subprocess.run([sys.executable, "-c", (
        "import os, sys; sys.path.insert(0, sys.argv[1])\n"
        "from threemaze.runtime import Session, TaskSource\n"
        "s = Session(); s.configure(sys.argv[2], data_root=sys.argv[3], session_id='ses-killed')\n"
        "s.set_task(TaskSource('declarative', 'proc')); s.arm(); os._exit(3)"),
        str(REPO), str(sim_rig_path), str(tmp_path)], capture_output=True, text=True)
    assert child.returncode == 3, child.stderr
    folder = tmp_path / "ses-killed"
    assert mark_crashed(folder, detected_by="ses-next")
    reasons = every_null_has_its_reason(record_of(folder))
    assert reasons["recording"] == reasons["clock.stop"] == "the runtime ended before this was known"
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    folder = session.arm()
    session.abort("test over")
    assert "git could not tell" in every_null_has_its_reason(record_of(folder))[
        "runtime.three_maze.git_commit"]


# --- what a folder tells of people ----------------------------------------------------------------

def strings(value, path=""):
    if isinstance(value, str):
        yield path[1:], value
    elif isinstance(value, (dict, list)):
        for key, item in value.items() if isinstance(value, dict) else enumerate(value):
            yield from strings(item, f"{path}.{key}")


def test_the_page_lists_every_place_where_a_folder_can_have_the_name_of_a_person(
        sim_rig_data, tmp_path, monkeypatch):
    """In a path, as the name of a computer, or because somebody wrote it: whoever gives a folder away
    has to know. Every free text of a rig file and of an experiment's head is filled in."""
    home = tmp_path / "Dr-Who"
    home.mkdir()
    monkeypatch.setattr("socket.gethostname", lambda: "Dr-Who-PC")
    (home / "ball.tsv").write_text("forward_cm\tleft_cm\tdyaw_rad\n1\t0\t0\n", encoding="utf-8")
    sim_rig_data["devices"]["ball"]["trajectory"] = {"kind": "samples", "file": str(home / "ball.tsv")}
    sim_rig_data["dataRoot"] = str(home)
    sim_rig_data["description"] = "Dr-Who's rig"
    sim_rig_data["calibration"]["ball"]["note"] = "measured by Dr-Who"
    sim_rig_data["backend"] = {"command": [str(home / "python")], "cwd": str(home),
                               "env": {"HOME": str(home)}}
    (home / "rig.json").write_text(json.dumps(sim_rig_data), encoding="utf-8")
    experiment = json.loads(SHIPPED.read_bytes())
    experiment["meta"] = {"title": "Dr-Who's maze", "description": "Written by Dr-Who."}
    (home / SHIPPED.name).write_text(json.dumps(experiment), encoding="utf-8")
    session = Session()
    session.configure(load_rig(home / "rig.json", Chosen(data_root=str(home / "chosen"))))
    session.set_subject({"id": "m12", "notes": "Dr-Who's favourite"})
    session.rig_info = {"schema": "three-maze/rig-info@1", "host": "Dr-Who-PC"}
    name = SHIPPED.name.removesuffix(".experiment.json")
    session.set_task(TaskSource("declarative", name, load_experiment(home / SHIPPED.name, name)))
    folder = session.arm()
    session.client_hello(motion_hello(session.session_id), 1)
    session.operator_request({"client": "monitor-1", "id": "c1", "outcome": "done",
                              "action": {"note": {"text": "Dr-Who was here"}}}, 2)
    session.start()
    session.stop()

    page = (REPO / "docs" / "data-format-v1.md").read_text(encoding="utf-8")
    [table] = re.findall(r"\| File \| Fields \| What they tell \|\n\|---\|---\|---\|\n((?:\|.*\n)+)", page)
    listed = {(file, field) for row in table.splitlines() for _, file, fields, *_ in [row.split("|")]
              for file in re.findall("`([^`]+)`", file) for field in re.findall("`([^`]+)`", fields)}
    found = set()
    for path in folder.rglob("*"):
        text = path.read_text(encoding="utf-8") if path.is_file() else ""
        if "Dr-Who" not in text:
            continue
        file = re.sub(r"^sim/.*(?=\.jsonl)", "sim/<device>", path.relative_to(folder).as_posix())
        documents = [text] if path.suffix == ".json" else text.splitlines()
        places = {re.sub(r"^(devices|calibration)\.\w+", r"\1.<device>", place) for document in documents
                  for place, value in strings(json.loads(document)) if "Dr-Who" in value}
        found |= {(file, next((field for of, field in listed if of == file
                               and f"{place}.".startswith(f"{field}.")), place)) for place in places}
    assert found == listed
