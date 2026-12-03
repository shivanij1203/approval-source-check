"""Put the test set's real data into index.html, so the page is one file that works on its own.

Usage:
    python3 build_page.py

Reads results.csv (every case: label, each method's call, the AI agent's reason with
roles instead of names) and featured_case.json (the opening change record and its
events). Rewrites the JSON block between the DATA markers in index.html. Every number
and event on the page is computed in the browser from this block.
"""

import csv
import json
import re

START, END = "<!-- DATA START -->", "<!-- DATA END -->"
REPO_URL = "https://github.com/shivanij1203/approval-source-check"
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
    data = json.dumps({"repo": REPO_URL, "featured": featured, "cases": cases}, ensure_ascii=False)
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
