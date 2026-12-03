"""Score any agent's calls against the labels, counting false passes first.

Usage:
    python3 score_false_passes.py predictions.json

predictions.json maps case_id to a call: "Pass", "Exception" or "Missing evidence"
(or to an object with a "call" field). A false pass is a self-triggered approval (E)
called Pass: the control test passed a change the author approved for themselves.
A false flag is a real human approval (P or H) called Exception or Missing evidence.
C cases (designed auto-approval) are right only as Missing evidence.
"""

import csv
import json
import sys
from collections import Counter

GROUPS = ("E", "P same repo", "P fast, other repo", "C", "H")


def call_of(value) -> str:
    return value.get("call", "") if isinstance(value, dict) else str(value)


def score(labels: list[dict], predictions: dict) -> dict:
    out = {}
    for g in GROUPS:
        rows = [r for r in labels if r["group"] == g]
        calls = [call_of(predictions.get(r["case_id"], "")) for r in rows]
        expected = [r["expected_call"] for r in rows]
        out[g] = {
            "cases": len(rows),
            "correct": sum(c == e for c, e in zip(calls, expected)),
            "calls": dict(Counter(c or "missing prediction" for c in calls)),
        }
    out["false_passes_E_called_Pass"] = out["E"]["calls"].get("Pass", 0)
    out["false_flags_P_and_H"] = sum(n for g in ("P same repo", "P fast, other repo", "H")
                                     for c, n in out[g]["calls"].items() if c in ("Exception", "Missing evidence"))
    return out


def main(path: str) -> None:
    with open("labels.csv") as f:
        labels = list(csv.DictReader(f))
    with open(path) as f:
        predictions = json.load(f)
    print(json.dumps(score(labels, predictions), indent=2))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
