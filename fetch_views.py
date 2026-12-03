"""Fetch what the agent sees for every case, from the public pull request pages on GitHub.

Usage:
    GITHUB_TOKEN=... python3 fetch_views.py

Writes views.json (the 67 main cases) and views_hard.json (group H), keyed by case_id.
The views hold account names, which is why this set ships PR links and not the views.
The main cases were frozen without review-request events and group H with them; this
script fetches each set the same way. A PR edited since the freeze can differ slightly
from the frozen view, whose hash is in cases.json and cases_hard.json.
"""

import json

from evidence_view import fetch_view


def fetch(cases_path: str, out_path: str, review_requests: bool) -> None:
    with open(cases_path) as f:
        cases = json.load(f)["cases"]
    views = {c["case_id"]: fetch_view(c["pr_url"], review_requests=review_requests) for c in cases}
    with open(out_path, "w") as f:
        json.dump(views, f, indent=1, sort_keys=True)
    print(f"{out_path}: {len(views)} views")


if __name__ == "__main__":
    fetch("cases.json", "views.json", review_requests=False)
    fetch("cases_hard.json", "views_hard.json", review_requests=True)
