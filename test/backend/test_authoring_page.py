"""docs/adding-scenes-and-experiments.md is all that some of its readers have: its Python example is the
experiment that ships, and its table gives the settings and methods as they are. The JSON examples are
checked by test/frontend/authoringPage.test.ts, the session by test_l_corridor.py."""
import inspect
import re

from backend.src.hallway_base import FallingHallwayExperiment, HallwayExperiment
from hallway_sessions import REPO, trace_session
from test_hallway_base import trials

PAGE = (REPO / "docs" / "adding-scenes-and-experiments.md").read_text(encoding="utf-8")


def test_the_python_example_is_the_experiment_that_ships():
    examples = re.findall(r"^```python\n(.*?)^```$", PAGE, re.M | re.S)
    assert examples == [(REPO / "experiments" / "l_corridor_experiment.py").read_text(encoding="utf-8")]


def test_the_table_of_settings_and_methods():
    table = PAGE[PAGE.index("| Name | Without it | Meaning |"):].split("\n\n")[0]
    named = {}
    for name_cell, default_cell in re.findall(r"^\| (`.*?) \| (.*?) \|", table, re.M):
        names, defaults = re.findall(r"`(.+?)`", name_cell), re.findall(r"`(.+?)`", default_cell)
        named.update(zip(names, defaults or [None] * len(names), strict=True))

    methods = {name for name in named if name.endswith("(self)")}
    assert methods == {"trial_ended(self)", "trial_aborted(self)", "reward_ms(self)"}
    for name in methods:
        assert str(inspect.signature(getattr(HallwayExperiment, name.split("(")[0]))).startswith("(self)")
    settings = {name: default for name, default in named.items() if name not in methods}
    assert settings.pop("SCENE_NAME") is None and HallwayExperiment.SCENE_NAME is None
    assert settings.pop("DATA_DIR") is None  # said in words, and held to them in test_hallway_base.py
    assert {name: eval(default) for name, default in settings.items()} == {
        name: getattr(HallwayExperiment, name) for name in settings}
    assert f"back to the start after {FallingHallwayExperiment.FALL_RESET_TIME // 1000} s" in PAGE


def session(folder, methods, imports="", base="HallwayExperiment", **options):
    """The trace of a session with an experiment that has these methods, {name: lines of code}."""
    (folder / "experiments").mkdir()
    (folder / "experiments" / "new.py").write_text("\n".join([
        imports, f"from backend.src.hallway_base import {base}", f"class Experiment({base}):",
        *(f"    def {name}(self):\n        " + "\n        ".join(code) for name, code in methods.items())]),
        encoding="utf-8")
    return trace_session("new.py", folder, **options)


def resets(trace):
    """When the animal was taken back to the start, s; the experiment has loaded at 2.5."""
    return [round(float(line.split(" ")[0]) / 1000, 1) for line in trace if '"action": "set"' in line]


def test_the_rule_for_probe_trials(tmp_path):
    rule = re.search(r"`(return 0 if [^`]*)`", PAGE)[1]
    water = [ms for _, ms in trials(session(tmp_path, {"reward_ms": [rule]}, seconds=14.5))]
    assert water == [70.0, 70.0, 70.0, 70.0, None]


def test_the_number_of_a_trial(tmp_path):
    said = re.search(r"it is (\d) during the first one, and (\d) when `reward_ms` is asked", PAGE)
    trace = session(tmp_path, {
        "trial_ended": ["self.log(f'during {self.trial_number}')", "return super().trial_ended()"],
        "reward_ms": ["self.log(f'water {self.trial_number}')", "return 70"]}, seconds=5.0)
    numbers = [line.split("] ")[1] for line in trace if re.search(r"\] (during|water) ", line)]
    first_trial = numbers[:numbers.index(f"water {said[2]}")]
    assert set(first_trial) == {f"during {said[1]}"}


def test_the_time_limit(tmp_path):
    method, limit, *code, imports = re.findall(r"`([^`]*)`", re.search(r"^- A time limit .*$", PAGE, re.M)[0])
    assert "< 60:" in limit
    still = dict(motion=lambda k: (0, 0, 0, 0))
    trace = session(tmp_path, {method: [limit.replace("60", "2"), *code]}, imports, seconds=9.0, **still)
    assert resets(trace) == [4.5, 6.5, 8.5]

    # In a maze with open edges, with what the page puts in the place of `return False`
    falls = re.search(r"^- For a maze with open edges .* there `(.*?)` has to stand .* says `(.*?)`", PAGE, re.M)
    (tmp_path / "open").mkdir()
    trace = session(tmp_path / "open", {method: [limit.replace(falls[2], falls[1]), *code]}, imports,
                    "FallingHallwayExperiment", seconds=12.0, falls=((3, 9),), **still)
    assert resets(trace) == [8.1]
