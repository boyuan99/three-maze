"""Test vectors of the trial table's randomness (ADR-0005 F8; plan item TS-12): writes
splitmix64.json next to this file.

    python test/frontend/task/fixtures/make_vectors.py

This is a second implementation, written from the text of ADR-0005 F8 and from the order of draws
that src/compiler/trials.ts documents, with Python's own integers and floats; it shares no code with
the TypeScript one. test/frontend/task/splitmix64.test.ts and test/frontend/compiler/trials.test.ts
compare the TypeScript side with its output, and a Python port (phase 2's ctx.rng) can be tested
against the same file. The outputs were checked against the reference code (splitmix64.c at
prng.di.unimi.it) transcribed with native 64-bit arithmetic, on 2026-12-24.
"""
import hashlib
import json
from pathlib import Path

TWO_64 = 2 ** 64


class SplitMix64:
    def __init__(self, seed):
        self.state = seed

    def next(self):
        self.state = (self.state + 0x9E3779B97F4A7C15) % TWO_64
        z = self.state
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) % TWO_64
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) % TWO_64
        return z ^ (z >> 31)

    def fraction(self):
        return (self.next() >> 11) / 2 ** 53

    def uniform(self, a, b):
        return a + (b - a) * self.fraction()

    def below(self, n):
        while True:
            x = self.next()
            if x < TWO_64 - TWO_64 % n:
                return x % n

    def shuffle(self, items):
        items = list(items)
        for i in reversed(range(1, len(items))):
            j = self.below(i + 1)
            items[i], items[j] = items[j], items[i]
        return items


def in_a_row(value, drawn):
    """How often a value has come in a row at the end of a list."""
    count = 0
    while count < len(drawn) and same(drawn[-1 - count], value):
        count += 1
    return count


def same(a, b):
    """Whether two values are one in JSON: to Python True is 1, too."""
    return isinstance(a, bool) == isinstance(b, bool) and a == b


def draw_in_runs(values, most, n, rng, before):
    """A balancedShuffle with a maxRun; `before`: what it has drawn for the blocks before this one."""
    def fits(count, trials, run):
        return count <= most * (trials - count + 1) - run

    kinds = [v for i, v in enumerate(values) if not any(same(v, w) for w in values[:i])]
    kind_of = [next(i for i, w in enumerate(kinds) if same(v, w)) for v in values]
    left = [n // len(values) * kind_of.count(i) for i in range(len(kinds))]
    drawn, over = list(before), list(kind_of)
    for _ in range(n % len(values)):
        may = [i for i, k in enumerate(over) if fits(left[k] + 1, n, in_a_row(kinds[k], drawn))]
        left[over.pop(may[rng.below(len(may))])] += 1
    for trials in range(n, 0, -1):
        may = [k for k in range(len(kinds))
               if left[k] > 0 and in_a_row(kinds[k], drawn) < most
               and all(fits(left[j], trials - 1, 0) for j in range(len(kinds)) if j != k)]
        number, total = rng.below(sum(left[k] for k in may)), 0
        for k in may:
            total += left[k]
            if total > number:
                break
        left[k] -= 1
        drawn.append(kinds[k])
    return drawn[len(before):]


def draw(factor, n, rng, before):
    """The values of one factor for the n trials of one block."""
    if "uniform" in factor:
        low, high = factor["uniform"]
        return [low if low == high else rng.uniform(low, high) for _ in range(n)]
    if "choice" in factor:
        values = factor["choice"]
        weights = factor.get("weights", [1] * len(values))
        possible = [i for i, w in enumerate(weights) if w > 0]
        if len(possible) == 1:
            return [values[possible[0]]] * n
        drawn = []
        for _ in range(n):
            u = rng.fraction() * sum(weights)
            total, pick = 0, possible[-1]
            for i, w in enumerate(weights):
                total += w
                if u < total:
                    pick = i
                    break
            drawn.append(values[pick])
        return drawn
    values = factor["balancedShuffle"]
    if len(values) == 1:
        return values * n
    if "maxRun" in factor:
        return draw_in_runs(values, factor["maxRun"], n, rng, before)
    filled = values * (n // len(values))
    left = list(values)
    for _ in range(n % len(values)):
        filled.append(left.pop(rng.below(len(left))))
    return rng.shuffle(filled)


def expand(trials):
    rng, rows = SplitMix64(trials["seed"]), []
    for block in trials["blocks"]:
        n = block["trials"]
        columns = {}
        for name in sorted(trials.get("factors", {})):  # ids are ASCII: code points are characters
            columns[name] = draw(trials["factors"][name], n, rng, [row["factors"][name] for row in rows])
        for i in range(n):
            rows.append({
                "trial": len(rows) + 1, "block": block["id"], "params": block.get("params", {}),
                "factors": {name: column[i] for name, column in columns.items()},
            })
    return {"seed": trials["seed"], "trials": rows}


def canonical_hash(value):
    text = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def first(n, call):
    return [call() for _ in range(n)]


def generator_vectors(seed):
    return {
        "seed": seed,
        # as decimal text: JSON numbers are doubles in JavaScript
        "next": [str(x) for x in first(8, SplitMix64(seed).next)],
        "fraction": first(8, SplitMix64(seed).fraction),
        "uniform": [
            {"a": a, "b": b, "values": first(8, lambda r=SplitMix64(seed): r.uniform(a, b))}
            for a, b in ((2, 4), (-0.1, 0.1), (1e6, 1e6 + 1))
        ],
        "below": [
            {"n": n, "values": first(12, lambda r=SplitMix64(seed): r.below(n))}
            for n in (1, 2, 3, 6, 10, 1000, 2 ** 32 + 1, 2 ** 53)
        ],
        "shuffle": SplitMix64(seed).shuffle(range(20)),
    }


def rejection_vector():
    """A seed whose first output below(n) rejects, for the n that rejects most often: 1 in 2,049."""
    n = TWO_64 // 2049 + 1
    limit = TWO_64 - TWO_64 % n
    seed = next(s for s in range(100_000) if SplitMix64(s).next() >= limit)
    rng = SplitMix64(seed)
    return {
        "seed": seed, "n": n, "rejected": str(SplitMix64(seed).next()),
        "values": first(4, lambda: rng.below(n)),
    }


TABLES = {
    # every kind of factor, two blocks, remainders, and factors that need no randomness; the
    # factors are not in id order here, and by character code Texture comes first, not last
    "mixed": {
        "seed": 1234567,
        "factors": {
            "side": {"choice": ["left", "right", "none"], "weights": [2, 1, 0]},
            "iti": {"uniform": [2, 4]},
            "Texture": {"balancedShuffle": [0.25, 0.5, 1]},
            "fixed": {"choice": ["only"]},
            "delay": {"uniform": [1.5, 1.5]},
            "odour": {"choice": ["a", "b", "c"]},
        },
        "blocks": [
            {"id": "early", "trials": 7, "params": {"rule": "any", "reward": 70}},
            {"id": "late", "trials": 5},
        ],
    },
    # a T-maze alternation session (the scene-format design's example, section 3)
    "alternation": {
        "seed": 20261006,
        "factors": {"itiDuration": {"uniform": [2, 4]}},
        "blocks": [
            {"id": "shaping", "trials": 10, "params": {"rewardRule": "any"}},
            {"id": "alternation", "trials": 110, "params": {"rewardRule": "alternate"}},
        ],
    },
    # 10% probe trials, exact in the first block; the second leaves a remainder of 5
    "probes": {
        "seed": 9007199254740991,
        "factors": {
            "probe": {"balancedShuffle": [True] + [False] * 9},
            "iti": {"uniform": [1, 3]},
        },
        "blocks": [{"id": "main", "trials": 100}, {"id": "tail", "trials": 25}],
    },
    # no side more than three times in a row, also from one block to the next; how many draws that
    # takes, the factor behind it shows
    "runs": {
        "seed": 59435,
        "factors": {
            "side": {"balancedShuffle": ["left", "right"], "maxRun": 3},
            "wait": {"uniform": [2, 4]},
        },
        "blocks": [{"id": "early", "trials": 21}, {"id": "main", "trials": 100}],
    },
    # the least that a list of values allows: one probe in four with never more than three others in a
    # row, and blocks that no copy of the list fills
    "tight": {
        "seed": 3,
        "factors": {"probe": {"balancedShuffle": [False, True, False, False], "maxRun": 3}},
        "blocks": [{"id": f"b{i}", "trials": n} for i, n in enumerate((10, 1, 1, 3, 6, 2, 1, 40))],
    },
    # no value twice in a row; a number, a truth and a text that a language may take for the same
    "alone": {
        "seed": 11,
        "factors": {"cue": {"balancedShuffle": [1, True, "1", 0.5], "maxRun": 1}},
        "blocks": [{"id": "a", "trials": 7}, {"id": "b", "trials": 1}, {"id": "c", "trials": 30}],
    },
}


def main():
    vectors = {
        "$comment": "Written by make_vectors.py, an independent Python implementation of ADR-0005 "
                    "F8 and of the order of draws of src/compiler/trials.ts. Do not edit.",
        "generator": [generator_vectors(seed) for seed in (0, 1234567, 2 ** 53 - 1)],
        "rejection": rejection_vector(),
        "tables": {},
    }
    for name, trials in TABLES.items():
        table = expand(trials)
        rows = table["trials"]
        vectors["tables"][name] = {
            "trials": trials, "count": len(rows), "first": rows[:12], "last": rows[-1],
            "sha256": canonical_hash(table),
        }
    target = Path(__file__).with_name("splitmix64.json")
    target.write_text(json.dumps(vectors, indent=1) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
