"""Put the test set's real data into index.html, so the page is one file that works on its own.

Usage:
    python3 build_page.py

Reads results.csv (every case: label and each method's call), featured_case.json
(PR #106's events, for the screenshot caption) and author_triggered.csv (the table of
17 author-triggered changes). Rewrites the JSON block between the DATA markers in index.html. Every number
and event on the page is computed in the browser from this block.
"""

import csv
import json
import re

START, END = "<!-- DATA START -->", "<!-- DATA END -->"
REPO_URL = "https://github.com/shivanij1203/approval-source-check"
# The approving workflow of PR #106 at its merge commit (evidence.csv, case-006, masks the file name).
WORKFLOW_URL = "https://github.com/pappcorn/universe/blob/639e7306e50e6a3d9422ed6d434f4bdf61d6b998/.github/workflows/cris-approve.yml"
METHODS = {"standard": "standard_test", "name": "name_rule", "text": "text_rule",
           "t60": "timing_60s", "t30": "timing_30min", "agent": "agent_call_run1"}


def case(row: dict) -> dict:
    return {
        "id": row["case_id"], "url": row["pr_url"], "repo": row["repo"],
        "group": row["group"][0], "subgroup": row["group"], "expected": row["expected_call"],
        "calls": {key: row[col] for key, col in METHODS.items()},
        "agentRuns": [row[f"agent_call_run{n}"] for n in (1, 2, 3)],
        "ticketRuns": [row[f"agent_ticket_call_run{n}"] for n in (1, 2, 3)],
        "reason": row["agent_reason_run1"],
        "noText": [row[f"agent_no_review_text_call_run{n}"] for n in (1, 2, 3)],
        "note": row["note"],
        "gap": int(row["seconds_author_event_to_approval"]) if row["seconds_author_event_to_approval"] else None,
    }


def main() -> None:
    with open("results.csv") as f:
        cases = [case(r) for r in csv.DictReader(f)]
    with open("featured_case.json") as f:
        featured = json.load(f)
    with open("author_triggered.csv") as f:
        author_triggered = list(csv.DictReader(f))
    data = json.dumps({"repo": REPO_URL, "workflow": WORKFLOW_URL, "featured": featured, "cases": cases,
                       "authorTriggered": author_triggered}, ensure_ascii=False)
    data = data.replace("</", "<\\/")
    with open("index.html") as f:
        page = f.read()
    block = f'{START}\n<script id="data" type="application/json">{data}</script>\n{END}'
    page, count = re.subn(re.escape(START) + r".*?" + re.escape(END), lambda _: block, page, flags=re.S)
    if count != 1:
        raise SystemExit("index.html needs exactly one DATA block")
    with open("index.html", "w") as f:
        f.write(page)
    print(f"index.html: {len(cases)} cases embedded")


if __name__ == "__main__":
    main()
