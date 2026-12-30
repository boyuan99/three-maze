"""trials.tsv: one row per trial, built from the task's trial events and the reward requests and
their outcomes (ADR-0002, Rig runtime: "the trial results table built from events plus acks").

Inputs, as the recorder logs them (docs/data-format-v1.md, sections 5 to 7):

- events.jsonl records of kind trial_start and trial_end, with the stamp (seq, epoch, t_dev_us,
  world) and data.trial, the task's trial index, and data.block; trial_end also has data.outcome,
  which is null when the task started the next trial without ending this one, and data.values, what
  the experiment records of every trial; those of kind world_switch, for the world of a trial that
  never ends; all that an operator caused (data.source), for the trials that they had a part in; and
  trial_void, which the runtime itself says of a trial that does not count (threemaze/link/server.py);
- commands.jsonl records: a request with action reward or prime, its cmd_id and width_us (the
  commanded pulse width; none for a volume that nobody has measured); an outcome with the same
  cmd_id: done, truncated, refused, failed or unresolved, and width_us when the device or the
  runtime reported one.

A reward of the task belongs to the trial its request names (field trial); without one, to the
trial that is open, or, between two trials, to the trial that ended last. So a reward requested in
the sample that ends a trial counts for that trial whichever of the two actions the task dispatched
first. A request before the first trial belongs to none; it stays in commands.jsonl only. So does
the water of an operator (data.source), as no trial has earned it. But the trial that was open says
that they had a part in it, unless the valve did not open for them.

The world of a trial is the one it began in, a switch at its first sample included. trial_end names
it; a trial still open when the session ends has it from its start and that switch.

A trial's row is written once the trial has ended, the next trial has started and every reward of
the trial has an outcome; when the session ends, every remaining trial is written, an open trial
with ended = 0 and a reward without an outcome as unresolved. The first outcome of a request
counts; a later one (an acknowledgement after an unresolved outcome, device protocol v1 rule H8)
stays in commands.jsonl and changes nothing.

The table matches an outcome to a request recorded before it, so whoever sends a request records
it first: an outcome whose request was not recorded yet stays in commands.jsonl only, and the
request then counts as unresolved.

A stale event, one of an older epoch than the runtime's, changes nothing here (link protocol, V1).
"""
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from .formats import OUTCOMES, TRIALS_SPEC

MAX_WARNINGS = 20
TRIAL_EVENTS = ("trial_start", "trial_end", "world_switch")   # what the table is built from


@dataclass
class _Reward:
    width_us: int | None
    is_operators: bool = False        # or a flush of the line, which only they ask for
    is_reward: bool = True
    outcome: str | None = None
    delivered_us: int | None = None


@dataclass
class _Trial:
    index: int
    block: str | None
    world: str
    start: tuple[int, int, int, int]               # seq, epoch, t_dev_us, t_host_ns
    end: tuple[int, int, int, int] | None = None
    outcome: str | None = None
    values: Mapping[str, Any] = field(default_factory=dict)
    rewards: list[int] = field(default_factory=list)  # cmd_ids, of an operator's water too
    superseded: bool = False                          # a later trial has started
    operator: bool = False                            # one had a part in it
    void: str | None = None                           # why it does not count


class TrialTable:
    def __init__(self, emit: Callable[[str], None]):
        self._emit = emit
        self._trials: dict[int, _Trial] = {}     # trials whose row is not written yet
        self._written: set[int] = set()
        self._open: int | None = None            # the trial started last, while it is open
        self._last_ended: int | None = None      # the trial that ended last, until the next starts
        self._rewards: dict[int, _Reward] = {}   # cmd_id -> reward request
        self._holds: set[str] = set()            # what an operator holds: freeze, display
        self.rows = 0
        self.rewards_outside_trials = 0
        # For the control window's telemetry (threemaze/link/telemetry.py)
        self.trials_ended = 0         # trial_end events accepted
        self.rewards_requested = 0    # reward requests accepted
        self.rewards_done = 0         # of them, those whose outcome is done
        self.warnings: list[str] = []
        self.warning_count = 0

    def _warn(self, message: str) -> None:
        self.warning_count += 1
        if len(self.warnings) < MAX_WARNINGS:
            self.warnings.append(message)

    @staticmethod
    def _stamp(record: Mapping[str, Any]) -> tuple[int, int, int, int]:
        return record["seq"], record["epoch"], record["t_dev_us"], record["t_host_ns"]

    # --- inputs ----------------------------------------------------------------------------------

    def event(self, record: Mapping[str, Any]) -> None:
        kind, data = record["kind"], record.get("data") or {}
        if record.get("stale"):
            return
        is_operators = data.get("source") == "operator"
        if is_operators:
            if kind in ("freeze", "display") and "button" not in data:   # that is the task's own
                holds = data.get("freeze") is True or data.get("display") == "blank"
                (self._holds.add if holds else self._holds.discard)(kind)
            if self._open is not None:
                self._trials[self._open].operator = True
        if kind == "trial_void" and data["trial"] in self._trials:
            self._trials[data["trial"]].void = data["reason"]
        if kind not in TRIAL_EVENTS:
            return
        if kind == "world_switch":
            trial = self._trials.get(self._open)
            if trial is not None and trial.start[0] == record["seq"]:
                trial.world = data["to"]
            return
        index = data["trial"]
        if kind == "trial_start":
            if index in self._trials or index in self._written:
                self._warn(f"trial {index} started again at seq {record['seq']}; ignored")
                return
            if self._open is not None:
                self._warn(f"trial {index} started while trial {self._open} was open")
            for trial in self._trials.values():
                trial.superseded = True
            self._trials[index] = _Trial(index, data.get("block"), record["world"],
                                         self._stamp(record),
                                         operator=is_operators or bool(self._holds))
            self._open, self._last_ended = index, None
        else:
            trial = self._trials.get(index)
            if trial is None or trial.end is not None:
                self._warn(f"trial_end of trial {index} at seq {record['seq']}, which is not open;"
                           " ignored")
                return
            trial.end, trial.outcome = self._stamp(record), data["outcome"]
            trial.world, trial.values = record["world"], data.get("values", {})
            self.trials_ended += 1
            if self._open == index:
                self._open = None
            self._last_ended = index
        self._write_ready()

    def command(self, record: Mapping[str, Any]) -> None:
        kind, cmd_id = record["kind"], record["cmd_id"]
        if kind == "request" and record.get("action") in ("reward", "prime"):
            if cmd_id in self._rewards:
                self._warn(f"reward request cmd_id {cmd_id} seen twice; the second is ignored")
                return
            is_operators = (record.get("data") or {}).get("source") == "operator"
            reward = self._rewards[cmd_id] = _Reward(record.get("width_us"), is_operators,
                                                     record["action"] == "reward")
            self.rewards_requested += reward.is_reward
            index = self._open if is_operators else self._owner(record.get("trial"))
            if index is not None:
                self._trials[index].rewards.append(cmd_id)
            elif not is_operators:
                self.rewards_outside_trials += 1
        elif kind == "outcome":
            reward = self._rewards.get(cmd_id)
            if reward is None or reward.outcome is not None:
                return  # not a reward request, or a late outcome: commands.jsonl keeps it
            reward.outcome = record["outcome"]
            if reward.outcome == "done":
                self.rewards_done += reward.is_reward
            if reward.outcome in ("done", "truncated"):
                reward.delivered_us = record.get("width_us")
            self._write_ready()

    def _owner(self, named: int | None) -> int | None:
        if named is not None:
            if named in self._trials:
                return named
            self._warn(f"a reward names trial {named}, which is not started or already written;"
                       " counted outside trials")
            return None
        if self._open is not None:
            return self._open
        return self._last_ended

    # --- rows ------------------------------------------------------------------------------------

    def _write_ready(self) -> None:
        for index in [i for i, t in self._trials.items() if t.end is not None and t.superseded]:
            trial = self._trials[index]
            if all(self._rewards[c].outcome is not None for c in trial.rewards):
                self._write(trial)

    def close(self) -> None:
        """The session ends: write every trial that is left, in the order they started."""
        for trial in list(self._trials.values()):
            self._write(trial)

    def _write(self, trial: _Trial) -> None:
        water = [self._rewards[c] for c in trial.rewards]
        rewards = [one for one in water if not one.is_operators]
        by_operator = trial.operator or any(one.is_operators and one.outcome != "refused"
                                            for one in water)
        counts = {outcome: 0 for outcome in OUTCOMES}
        for reward in rewards:
            counts[reward.outcome or "unresolved"] += 1
        end = trial.end or (None, None, None, None)
        values = (trial.index, trial.block, trial.world, *trial.start, *end, trial.outcome,
                  trial.end is not None, by_operator, trial.void, len(rewards),
                  sum(r.width_us or 0 for r in rewards),
                  counts["done"], counts["truncated"], counts["refused"], counts["failed"],
                  counts["unresolved"], sum(r.delivered_us or 0 for r in rewards), trial.values)
        line = TRIALS_SPEC.row(values)
        del self._trials[trial.index]
        self._written.add(trial.index)
        if self._open == trial.index:
            self._open = None
        if self._last_ended == trial.index:
            self._last_ended = None
        self.rows += 1
        self._emit(line)
