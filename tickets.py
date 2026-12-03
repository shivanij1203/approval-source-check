"""Ticket export, added after the frozen plan: each case as a ServiceNow-style change record.

Usage:
    python3 tickets.py [VIEWS_DIR]

VIEWS_DIR defaults to inputs; the public set passes . after fetch_views.py.

Reads cases.json, cases_hard.json, inputs/views.json and inputs/views_hard.json. Writes
inputs/tickets.csv (every case) and inputs/tickets.json (case id to that case's one-row CSV
text, which is all the AI agent sees in the ticket form). Both hold account names, so they
stay under inputs/, which git ignores.

Fields: number, short_description, requested_by, approved_by, approval_time, implemented_by,
work_notes. Work notes list every timeline event as "time | actor | event | text". The check
results and linked issues of the GitHub form are left out, since the record has no field for them.
"""

import csv
import io
import json
import os
import random
import sys

FIELDS = ["number", "short_description", "requested_by", "approved_by", "approval_time",
          "implemented_by", "work_notes"]
FIRST_NUMBER = 30001
SEED = 20261205  # change numbers are shuffled, so a number does not hint at the case group


def stamp(iso: str) -> str:
    return iso.replace("T", " ").replace("Z", "")


def work_notes(view: dict) -> str:
    lines = []
    for e in view["timeline"]:
        text = e.get("text") or ""
        line = f"{stamp(e['at'])} | {e.get('actor') or 'unknown'} | {e['type'].replace('_', ' ')}"
        lines.append(f"{line} | {text}" if text else line)
        if e.get("edited_at"):
            lines.append(f"{stamp(e['edited_at'])} | {e.get('actor') or 'unknown'} | comment edited")
    return "\n".join(lines)


def record(view: dict, index: int) -> dict:
    author = view["author"]["login"]
    approvals = [a for a in view["approvals"] if a["login"] and a["login"] != author]
    return {
        "number": f"CHG{FIRST_NUMBER + index:07d}",
        "short_description": view["title"],
        "requested_by": author or "",
        "approved_by": "; ".join(a["login"] for a in approvals),
        "approval_time": "; ".join(stamp(a["approved_at"]) for a in approvals),
        "implemented_by": (view.get("merged_by") or {}).get("login") or "",
        "work_notes": work_notes(view),
    }


def as_csv(rows: list[dict]) -> str:
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue()


def all_views(views_dir: str) -> list[tuple[str, dict]]:
    pairs = []
    for cases_path, views_name in (("cases.json", "views.json"), ("cases_hard.json", "views_hard.json")):
        views_path = os.path.join(views_dir, views_name)
        with open(cases_path) as f:
            cases = json.load(f)["cases"]
        with open(views_path) as f:
            views = json.load(f)
        pairs += [(c["case_id"], views[c["case_id"]]) for c in cases]
    return pairs


def main(views_dir: str = "inputs") -> None:
    pairs = all_views(views_dir)
    numbers = random.Random(SEED).sample(range(len(pairs)), len(pairs))
    rows = {case_id: record(view, n) for n, (case_id, view) in zip(numbers, pairs)}
    with open(os.path.join(views_dir, "tickets.csv"), "w") as f:
        f.write(as_csv(list(rows.values())))
    with open(os.path.join(views_dir, "tickets.json"), "w") as f:
        json.dump({case_id: as_csv([row]) for case_id, row in rows.items()}, f, indent=1)
    print(f"{len(rows)} change records")


if __name__ == "__main__":
    main(*sys.argv[1:2])
