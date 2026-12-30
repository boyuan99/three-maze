"""The motion statistics of a session (plan item MOT-14; threemaze/record/statistics.py): what each
number counts, on motion whose numbers one can do in one's head; that the tables give the same to the
last digit; and that they stand in the record of a session that has ended, and only there."""
import math
import random
import time

import pytest

from test_recorder import rec, sample  # noqa: F401 (rec is a fixture)
from test_session_record import record_of, valid
from threemaze.record import read_table, statistics_of
from threemaze.runtime import Session, TaskSource

U32 = 1 << 32


def pose(seq, x=0.0, z=0.0, *, epoch=0, contact=False):
    return {"seq": seq, "epoch": epoch, "t_dev_us": 4000 * seq, "x": x, "feet_y": 0.0, "z": z,
            "yaw": 0.0, "contact": contact, "airborne": False}


def poses(*items):
    return {"world": "hallway", "poses": list(items)}


def test_what_each_number_counts(rec):
    recorder = rec()
    # 5 cm forward and to the left, 5 cm back, 2 lost, then 13 cm in the time of three samples
    recorder.sample(sample(0, d=[3, 4, 0.5], dt_us=50_000))
    recorder.sample(sample(1, d=[-5, 0, 0], dt_us=50_000))
    recorder.sample(sample(4, d=[12, -5, 0], dt_us=150_000, gap=2))
    recorder.sample(sample(5, d=[0, 0, 0], dt_us=50_000))
    recorder.sample(sample(6, d=[1, 0, 0], dt_us=50_000))
    # The agent goes 5 cm, is put elsewhere, and goes 10 cm there; twice it meets a wall
    recorder.poses(poses(pose(0), pose(1, 3, -4, contact=True)))
    recorder.poses(poses(pose(4, 103, -4, epoch=1, contact=True), pose(5, 103, 6, epoch=1)))
    assert recorder.statistics.summary() == {
        "samples": 5, "gaps": 1, "samples_lost": 2, "poses": 4, "distance_cm": 24.0, "path_cm": 15.0,
        "max_speed_cm_per_s": 100.0, "max_speed_seq": 0, "wall_contact_us": 200_000}


def test_a_pose_and_a_sample_without_each_other_do_not_mix_up_the_times(rec):
    """The motion worker refuses a sample that is not after the last one, and gives no pose; a sample
    that the recorder refuses has a pose and no row."""
    recorder = rec()
    for seq, dt_us in ((U32 - 2, 1000), (U32 - 1, 2000), (0, 4000), (2, 8000)):
        recorder.sample(sample(seq, dt_us=dt_us))
    recorder.poses(poses(pose(U32 - 1, contact=True), pose(0), pose(1, contact=True),
                         pose(2, contact=True)))
    assert recorder.statistics.summary()["wall_contact_us"] == 2000 + 8000


def test_a_session_without_a_sample_has_no_fastest_one(rec):
    assert rec().statistics.summary() == {
        "samples": 0, "gaps": 0, "samples_lost": 0, "poses": 0, "distance_cm": 0.0, "path_cm": 0.0,
        "max_speed_cm_per_s": None, "max_speed_seq": None, "wall_contact_us": 0}


@pytest.mark.parametrize("seed", range(5))
def test_the_tables_give_the_same_numbers_to_the_last_digit(rec, seed):
    rng, recorder = random.Random(seed), rec()
    seq, epoch, x, z = 0, 0, 0.0, 0.0
    for _ in range(500):
        gap = rng.choice((0,) * 20 + (3,))
        seq += 1 + gap
        d = [rng.gauss(0, 1), rng.gauss(0, 0.3), rng.gauss(0, 0.01)]
        recorder.sample(sample(seq, d=d, gap=gap, dt_us=4000 * (1 + gap)))
        epoch += rng.random() < 0.01
        x, z = x + d[0], z + d[1]
        if rng.random() < 0.95:
            recorder.poses(poses(pose(seq, x, z, epoch=epoch, contact=rng.random() < 0.2)))
    recorder.close()
    summary = recorder.statistics.summary()
    samples, went = (read_table(recorder.folder / name).rows for name in ("samples.tsv", "pose.tsv"))
    assert statistics_of(samples, went) == summary
    assert summary["distance_cm"] == pytest.approx(
        math.fsum(math.hypot(r["d_fwd_cm"], r["d_left_cm"]) for r in samples), rel=1e-12)


def test_they_stand_in_the_record_of_a_session_that_is_over(sim_rig_path, tmp_path):
    session = Session()
    session.configure(sim_rig_path, data_root=tmp_path)
    session.set_task(TaskSource("declarative", "proc"))
    folder = session.arm()
    session.start()
    assert valid(record_of(folder))["statistics"] is None
    time.sleep(0.2)
    session.stop()
    record = valid(record_of(folder))
    rows = read_table(folder / "samples.tsv").rows
    assert record["statistics"] == statistics_of(rows, []) and rows
    # The simulated ball runs ahead at 16 counts of 0.0349 cm in every sample of 50 ms
    assert record["statistics"]["max_speed_cm_per_s"] == pytest.approx(16 * 0.0349 / 0.05)
    assert record["statistics"]["poses"] == 0      # nobody was there to make them
