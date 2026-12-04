"""Write the page's two tables into index.html as static HTML, computed from the data files.

Usage:
    python3 build_page.py

Reads author_triggered.csv (the 17 author-triggered changes) and results.csv (every
method's call on every case). Rewrites the HTML between the TABLE markers in index.html
and fails if a number written in the page's text no longer matches the data.
"""

import csv
import html
import re

CHANGES = ("<!-- CHANGES START -->", "<!-- CHANGES END -->")
METHODS = ("<!-- METHODS START -->", "<!-- METHODS END -->")
# Rows of the method table: label on the page, and how a method's call is read from results.csv.
METHOD_ROWS = (
    ('Standard &ldquo;someone else approved&rdquo; check', lambda r: [r["standard_test"]]),
    ("Rule on the approval&rsquo;s wording", lambda r: [r["text_rule"]]),
    ("Rule on timing (within 60 seconds)", lambda r: [r["timing_60s"]]),
    ("AI agent", lambda r: [r[f"agent_call_run{n}"] for n in (1, 2, 3)]),  # all 3 runs must agree
)
# Numbers the page's prose states; the build fails if the data says otherwise.
PROSE = {"author_triggered": 17, "real_reviews": 60, "test_set": 87,
         "agent_caught": 17, "agent_flagged": 0}


def read_csv(path: str) -> list[dict]:
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def change_rows(rows: list[dict]) -> str:
    out = []
    for r in rows:
        org, name = r["repo"].split("/")
        number = r["pr_url"].rsplit("/", 1)[1]
        action = "Added label" if "label" in r["author_action"] else "Commented LGTM"
        out.append(
            f'<tr><td class="repo"><span class="repo-org">{html.escape(org)}/</span>{html.escape(name)}</td>'
            f'<td><a href="{html.escape(r["pr_url"])}">#{number}</a></td>'
            f'<td class="date">{r["approved_at"][:10]}</td><td>{action}</td>'
            f'<td class="num">{int(r["seconds_author_event_to_approval"])}</td></tr>')
    return "\n".join(out)


def method_rows(results: list[dict]) -> tuple[str, dict]:
    triggered = [r for r in results if r["group"].startswith("E")]
    reviews = [r for r in results if r["group"][0] in "PH"]
    out, counts = [], {}
    for label, calls in METHOD_ROWS:
        caught = sum(all(c == "Exception" for c in calls(r)) for r in triggered)
        flagged = sum(any(c != "Pass" for c in calls(r)) for r in reviews)
        counts[label] = (caught, flagged)
        out.append(f'<tr><th scope="row">{label}</th><td class="num">{caught}</td><td class="num">{flagged}</td></tr>')
    return "\n".join(out), counts


def put(page: str, markers: tuple[str, str], body: str) -> str:
    start, end = markers
    page, n = re.subn(re.escape(start) + r".*?" + re.escape(end), lambda _: f"{start}\n{body}\n{end}", page, flags=re.S)
    if n != 1:
        raise SystemExit(f"index.html needs exactly one {start} block")
    return page


def main() -> None:
    changes = sorted(read_csv("author_triggered.csv"), key=lambda r: r["approved_at"])
    results = read_csv("results.csv")
    table, counts = method_rows(results)
    found = {"author_triggered": len(changes), "real_reviews": sum(r["group"][0] in "PH" for r in results),
             "test_set": len(results), "agent_caught": counts["AI agent"][0], "agent_flagged": counts["AI agent"][1]}
    wrong = {k: (PROSE[k], v) for k, v in found.items() if PROSE[k] != v}
    if wrong:
        raise SystemExit(f"the page's text no longer matches the data (stated, found): {wrong}")
    with open("index.html") as f:
        page = f.read()
    page = put(put(page, CHANGES, change_rows(changes)), METHODS, table)
    with open("index.html", "w") as f:
        f.write(page)
    print(f"index.html: {len(changes)} changes, method table {counts}")


if __name__ == "__main__":
    main()
