"""The shared vectors of the trial table (test/frontend/task/fixtures/splitmix64.json), drawn in Python: the file is what
its second implementation makes, and what that draws is what a scientist has asked for (ADR-0005 F8). The compiler, which is
in TypeScript, is held to the same file by test/frontend/compiler/trials.test.ts."""
import importlib.util
import json
from pathlib import Path

import pytest

FIXTURES = Path(__file__).parents[1] / "frontend" / "task" / "fixtures"
VECTORS = json.loads((FIXTURES / "splitmix64.json").read_text(encoding="utf-8"))

_spec = importlib.util.spec_from_file_location("make_vectors", FIXTURES / "make_vectors.py")
make_vectors = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(make_vectors)


def longest_run(values):
    longest = run = 0
    for i, value in enumerate(values):
        run = run + 1 if i and json.dumps(value) == json.dumps(values[i - 1]) else 1
        longest = max(longest, run)
    return longest


@pytest.mark.parametrize("name", VECTORS["tables"])
def test_a_table_is_what_python_draws_for_it(name):
    vector = VECTORS["tables"][name]
    table = make_vectors.expand(vector["trials"])
    assert table["trials"][:12] == vector["first"] and table["trials"][-1] == vector["last"]
    assert (len(table["trials"]), make_vectors.canonical_hash(table)) == (vector["count"], vector["sha256"])


@pytest.mark.parametrize("name", ["runs", "tight", "alone"])
def test_no_value_comes_more_often_in_a_row_than_asked_for(name):
    trials = VECTORS["tables"][name]["trials"]
    wishes = {factor: wish["maxRun"] for factor, wish in trials["factors"].items() if "maxRun" in wish}
    longest = {factor: 0 for factor in wishes}
    for seed in range(50):
        rows = make_vectors.expand({**trials, "seed": seed})["trials"]
        for factor in wishes:
            longest[factor] = max(longest[factor], longest_run([row["factors"][factor] for row in rows]))
    assert wishes and longest == wishes  # as many as are allowed do come
