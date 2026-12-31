"""What the control window says of a reward before a start (src/console/rewards.ts) is what the way of
water does with it: test/frontend/console/rewardCases.json has the cases for both."""
import json
import re
from pathlib import Path

import pytest
from test_water import Rig

CASES = json.loads((Path(__file__).resolve().parents[2] / "frontend/console/rewardCases.json")
                   .read_text(encoding="utf-8"))["cases"]
# The reasons of the page, and what the runtime says then
WORDS = {"calibration": "has no calibration", "beyond": "Nobody has measured how long",
         "long": r"safety\.reward\.maxPulseMs", "total": r"safety\.reward\.maxTotalMsPerSession",
         "short": "less than a microsecond"}


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_reward_forecast_the_runtime_does_what_the_page_has_said(tmp_path, case):
    limits = dict(zip(("maxPulseMs", "minIntervalMs", "maxTotalMsPerSession"), case["limits"],
                      strict=True))
    rig, size = Rig(tmp_path, limits=limits, points=case["points"]), case["size"]
    try:
        cmd_id, why_not = rig.ask(size.get("ms"), ul=size.get("ul"))
        if case["why"]:
            assert re.search(WORDS[case["why"]], why_not), why_not
            assert not rig.opened
        else:
            assert why_not is None
            assert rig.came_of(cmd_id)["width_us"] == round(case["ms"] * 1000)
    finally:
        rig.water.close()
        rig.recorder.close()
