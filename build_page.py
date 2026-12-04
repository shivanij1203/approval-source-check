"""Write the page's two tables into index.html as static HTML, computed from the data files.

Usage:
    python3 build_page.py

Reads author_triggered.csv (the 17 author-triggered changes) and results.csv (every
method's call on every case). Replaces the rows of <tbody id="method-rows"> and
<tbody id="change-rows"> in index.html, and fails if a number or link the page's text
states no longer matches the data.
"""

import csv
import html
import math
import re

# Rows of the method table: label on the page, and how a method's call is read from results.csv.
METHOD_ROWS = (
    ('Standard &ldquo;someone else approved&rdquo; check', lambda r: [r["standard_test"]]),
    ("Rule on the approval&rsquo;s wording", lambda r: [r["text_rule"]]),
    ("Rule on timing (within 60 seconds)", lambda r: [r["timing_60s"]]),
    ("AI agent", lambda r: [r[f"agent_call_run{n}"] for n in (1, 2, 3)]),  # all 3 runs must agree
)
# Numbers the page's prose states; the build fails if the data says otherwise.
STATED = {"test_set": 87, "author_triggered": 17, "agent_caught": 17, "within_a_minute": 16,
          "real_reviews": 60, "ordinary_reviews": 40, "fast_reviews": 20, "agent_flagged": 0,
          "config": 10, "agent_config_right": 8, "wording_flagged": 3}


def read_csv(path: str) -> list[dict]:
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def runs(r: dict) -> list[str]:
    return [r[f"agent_call_run{n}"] for n in (1, 2, 3)]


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


def found_in_data(results: list[dict], changes: list[dict], counts: dict) -> dict:
    group = lambda g: [r for r in results if r["group"].startswith(g)]
    config = group("C")
    return {"test_set": len(results), "author_triggered": len(changes),
            "agent_caught": counts["AI agent"][0],
            "within_a_minute": sum(int(r["seconds_author_event_to_approval"]) < 60 for r in changes),
            "real_reviews": len(group("P")) + len(group("H")), "ordinary_reviews": len(group("P")),
            "fast_reviews": len(group("H")), "agent_flagged": counts["AI agent"][1],
            "config": len(config),
            "agent_config_right": sum(all(c == r["expected_call"] for c in runs(r)) for r in config),
            "wording_flagged": counts["Rule on the approval&rsquo;s wording"][1]}


def check_links(page: str, results: list[dict]) -> None:
    """Every PR the prose names must be the one the data says: the wording rule's flags and the disputed cases."""
    flagged = [r for r in results if r["group"][0] in "PH" and r["text_rule"] != "Pass"]
    disputed = [r for r in results if r["note"].startswith("disputed")]
    if any(runs(r) != ["Pass"] * 3 for r in flagged):
        raise SystemExit("the page says the AI agent passed every review the wording rule flagged")
    if [r["case_id"] for r in disputed] != ["case-066", "case-067"]:
        raise SystemExit(f"the page names cases 066 and 067 as disputed, the data has {[r['case_id'] for r in disputed]}")
    if any(runs(r) != ["Exception"] * 3 for r in disputed):
        raise SystemExit("the page says the AI agent called cases 066 and 067 an exception in all 3 runs")
    check_no_text_run(results)
    missing = [r["pr_url"] for r in flagged + disputed if f'href="{r["pr_url"]}"' not in page]
    if missing:
        raise SystemExit(f"index.html does not link these PRs its text names: {missing}")


def check_no_text_run(results: list[dict]) -> None:
    """The page says the run without the approval's wording flagged all 17 and passed all 40 ordinary reviews."""
    calls = lambda r: [r[f"agent_no_review_text_call_run{n}"] for n in (1, 2, 3)]
    for prefix, want, count in (("E", "Exception", STATED["author_triggered"]), ("P", "Pass", STATED["ordinary_reviews"])):
        rows = [r for r in results if r["group"].startswith(prefix)]
        if len(rows) != count or any(calls(r) != [want] * 3 for r in rows):
            raise SystemExit(f"the run without the approval's wording no longer gives {want} on all {count} {prefix} cases")


DOT = 14  # px, the dots' diameter
NOMINAL_WIDTH = 330  # px, the narrowest track; dots are stacked so none overlap at this width
LOG_MAX = 6  # the axis runs from 1 second to 10**6 seconds, about 12 days
TICKS = ((1, "1 s"), (10, "10 s"), (60, "1 min"), (3600, "1 hour"), (86400, "1 day"), (864000, "10 days"))


def x_share(seconds: float) -> float:
    return min(max(math.log10(max(seconds, 1)) / LOG_MAX, 0), 1)


def stack(xs: list[float]) -> list[float]:
    """A vertical offset for each dot, nearest the middle line first, so no two overlap."""
    placed, out = [], []
    for x in xs:
        px = x * NOMINAL_WIDTH
        for k in range(200):
            y = (k + 1) // 2 * (DOT / 2) * (1 if k % 2 else -1)
            if all((px - qx) ** 2 + (y - qy) ** 2 >= DOT ** 2 for qx, qy in placed):
                break
        placed.append((px, y))
        out.append(y)
    return out


def dot_row(name: str, kind: str, rows: list[dict]) -> str:
    rows = sorted(rows, key=lambda r: float(r["seconds_author_event_to_approval"]))
    xs = [x_share(float(r["seconds_author_event_to_approval"])) for r in rows]
    ys = stack(xs)
    half = max(abs(y) for y in ys) + DOT / 2 + 4
    dots = []
    for r, x, y in zip(rows, xs, ys):
        org, repo = r["repo"].split("/")
        number = r["pr_url"].rsplit("/", 1)[1]
        seconds = int(float(r["seconds_author_event_to_approval"]))
        call = runs(r)[0].lower()
        say = (f"{org}/{repo} #{number}. {seconds:,} seconds. {'Real review' if kind == 'review' else 'Author-triggered'}. "
               f"The AI agent said {call} in all 3 runs.")
        dots.append(f'<a class="dot {kind}" href="{html.escape(r["pr_url"])}" style="left:{x * 100:.2f}%;top:{half + y:.1f}px" '
                    f'aria-label="{html.escape(say)}" data-say="{html.escape(say)}"></a>')
    return (f'<div class="srow"><p class="sname">{name}</p>'
            f'<div class="track" style="height:{2 * half:.0f}px">{"".join(dots)}</div></div>')


def dot_strip(results: list[dict]) -> str:
    timed = [r for r in results if r["seconds_author_event_to_approval"]]
    triggered = [r for r in timed if r["group"].startswith("E")]
    reviews = [r for r in timed if r["group"][0] in "PH"]
    if any(runs(r) != [runs(r)[0]] * 3 for r in triggered + reviews):
        raise SystemExit("the dot strip says each case got the same AI agent call in all 3 runs")
    ticks = "".join(f'<span class="tick" style="left:{x_share(s) * 100:.2f}%">{label}</span>' for s, label in TICKS)
    return "\n".join([dot_row(f"{len(triggered)} author-triggered approvals", "trig", triggered),
                      dot_row(f"{len(reviews)} real reviews", "review", reviews),
                      f'<div class="axis" aria-hidden="true">{ticks}</div>'])


def put(page: str, tbody_id: str, body: str) -> str:
    pattern = rf'(<(?:tbody|div class="strip") id="{tbody_id}">).*?(</(?:tbody|div)>(?=\s*<p class="readout"|\s*</table>))'
    page, n = re.subn(pattern, lambda m: f"{m.group(1)}\n{body}\n{m.group(2)}", page, flags=re.S)
    if n != 1:
        raise SystemExit(f'index.html needs exactly one <tbody id="{tbody_id}">')
    return page


def main() -> None:
    changes = sorted(read_csv("author_triggered.csv"), key=lambda r: r["approved_at"])
    results = read_csv("results.csv")
    table, counts = method_rows(results)
    found = found_in_data(results, changes, counts)
    wrong = {k: (STATED[k], v) for k, v in found.items() if STATED[k] != v}
    if wrong:
        raise SystemExit(f"the page's text no longer matches the data (stated, found): {wrong}")
    with open("index.html") as f:
        page = f.read()
    check_links(page, results)
    page = put(put(page, "method-rows", table), "change-rows", change_rows(changes))
    page = put(page, "dot-strip", dot_strip(results))
    with open("index.html", "w") as f:
        f.write(page)
    print(f"index.html: {len(changes)} changes, method table {counts}")


if __name__ == "__main__":
    main()
