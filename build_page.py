"""Write the page's seconds chart and tables into index.html as static HTML, computed from the data files.

Usage:
    python3 build_page.py

Reads author_triggered.csv (the 17 author-triggered changes), results.csv (every
method's call on every case) and search_totals.json (the repo search's totals). Draws the seconds chart and
replaces the rows of <tbody id="method-rows">, <tbody id="method-rows-main"> and <tbody id="change-rows"> in
index.html, and fails if a number or link the page's text states no longer matches the data.
"""

import csv
import html
import json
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
# Scene 2's tabs, in METHOD_ROWS order, with the (caught of 17, flagged of 60) each tab shows.
TAB_NAMES = ("Standard check", "Wording rule", "60-second rule", "AI agent")
STATED_TABS = ((0, 0), (17, 3), (16, 6), (17, 0))
LANES = {"E": "E", "P": "R", "H": "R", "C": "C"}  # author-triggered, real reviews, config changes


def read_csv(path: str) -> list[dict]:
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def read_json(path: str) -> dict:
    with open(path) as f:
        return json.load(f)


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
NARROW, WIDE = 330, 1000  # px, the track widths the two stackings are made for; wider screens only spread them out
LOG_MAX = 6  # the axis runs from 1 second to 10**6 seconds, about 12 days
TICKS = ((1, "1 s", "1 s"), (10, "10 s", "10 s"), (60, "1 min", "1 m"), (3600, "1 hour", "1 h"),
         (86400, "1 day", "1 d"), (864000, "10 days", "10 d"))
BAND = (5, 15)  # seconds, the range the bracket under the dots marks


def x_share(seconds: float) -> float:
    return min(max(math.log10(max(seconds, 1)) / LOG_MAX, 0), 1)


def stack(xs: list[float], width: int) -> list[float]:
    """A vertical offset for each dot, nearest the middle line first, so no two overlap at this width."""
    placed, out = [], []
    for x in xs:
        px = x * width
        for k in range(400):
            y = (k + 1) // 2 * (DOT / 2) * (1 if k % 2 else -1)
            if all((px - qx) ** 2 + (y - qy) ** 2 >= DOT ** 2 for qx, qy in placed):
                break
        placed.append((px, y))
        out.append(y)
    return out


def seconds(r: dict) -> float:
    return float(r["seconds_author_event_to_approval"])


def seconds_chart(results: list[dict]) -> tuple[str, dict]:
    """Every timed case on one log axis. Author-triggered dots are filled, real reviews hollow."""
    timed = sorted((r for r in results if r["seconds_author_event_to_approval"]), key=seconds)
    triggered = [r for r in timed if r["group"].startswith("E")]
    reviews = [r for r in timed if r["group"][0] in "PH"]
    if any(runs(r) != [runs(r)[0]] * 3 for r in triggered + reviews):
        raise SystemExit("the chart says each case got the same AI agent call in all 3 runs")
    rows = triggered + reviews
    rows.sort(key=seconds)
    xs = [x_share(seconds(r)) for r in rows]
    narrow, wide = stack(xs, NARROW), stack(xs, WIDE)
    half_n = max(abs(y) for y in narrow) + DOT / 2 + 6
    half_w = max(abs(y) for y in wide) + DOT / 2 + 6
    inside = lambda r: BAND[0] <= seconds(r) <= BAND[1]
    band = {"trig_in": sum(map(inside, triggered)), "trig": len(triggered),
            "review_in": sum(map(inside, reviews)), "reviews": len(reviews),
            "fastest_review": min(seconds(r) for r in reviews), "slowest_review": max(seconds(r) for r in reviews)}
    dots = []
    for r, x, yn, yw in zip(rows, xs, narrow, wide):
        kind = "trig" if r["group"].startswith("E") else "review"
        org, repo = r["repo"].split("/")
        number = r["pr_url"].rsplit("/", 1)[1]
        say = (f"{org}/{repo} #{number}. {int(seconds(r)):,} seconds. {'Real review' if kind == 'review' else 'Author-triggered'}. "
               f"The AI agent said {runs(r)[0].lower()} in all 3 runs.")
        dots.append(f'<a class="dot {kind}" href="{html.escape(r["pr_url"])}" '
                    f'style="left:{x * 100:.2f}%;--yn:{yn:.1f}px;--yw:{yw:.1f}px" '
                    f'aria-label="{html.escape(say)}" data-say="{html.escape(say)}"></a>')
    left, right = x_share(BAND[0]) * 100, x_share(BAND[1]) * 100
    ticks = "".join(f'<span class="tick" style="left:{x_share(s) * 100:.2f}%"><span class="long">{long}</span>'
                    f'<span class="short">{short}</span></span>' for s, long, short in TICKS)
    body = (f'<div class="secplot" style="--hn:{2 * half_n:.0f}px;--hw:{2 * half_w:.0f}px">'
            f'<div class="dots">{"".join(dots)}</div>'
            f'<div class="bracket" style="left:{left:.2f}%;width:{right - left:.2f}%">'
            f'<span>{band["trig_in"]} of {band["trig"]}</span></div>'
            f'<div class="axis" aria-hidden="true">{ticks}</div></div>')
    return body, band


FEATURED = "https://github.com/pappcorn/universe/pull/106"


def case_data(results: list[dict], counts: dict) -> str:
    """Scene 2's particles: one per case, with its lane, seconds and each method's call."""
    tabs = [counts[label] for label, _ in METHOD_ROWS]
    if tuple(tabs) != STATED_TABS:
        raise SystemExit(f"scene 2's tab counts no longer match the data (stated, found): {STATED_TABS}, {tabs}")
    cases = []
    for r in results:
        calls = [fn(r) for _, fn in METHOD_ROWS]
        if any(len(set(c)) != 1 for c in calls):
            raise SystemExit(f"{r['case_id']}: a method's calls disagree across runs")
        org_repo, number = r["pr_url"].split("github.com/")[1].split("/pull/")
        secs = r["seconds_author_event_to_approval"]
        cases.append({"id": r["case_id"], "lane": LANES[r["group"][0]], "url": r["pr_url"], "repo": org_repo,
                      "n": int(number), "s": int(float(secs)) if secs else None, "calls": [c[0] for c in calls]})
        if r["note"].startswith("disputed"):
            cases[-1]["disputed"] = r["note"].split(":", 1)[1].strip()
    if len(cases) != STATED["test_set"] or len({c["id"] for c in cases}) != len(cases):
        raise SystemExit(f"scene 2 needs {STATED['test_set']} cases with distinct ids, found {len(cases)}")
    data = {"methods": list(TAB_NAMES), "counts": tabs, "cases": cases}
    return json.dumps(data, separators=(",", ":")).replace("</", "<\\/")


LEGEND = ("Author-triggered, caught", "Real review flagged", "Config, missing evidence", "Config, exception")


def check_legend(page: str) -> None:
    """Scene 2's legend sits outside the 3D view, so the static version shows it too, and names its four colours."""
    found = re.search(r'<p class="legend" id="cases-legend">(.*?)</p>', page, re.S)
    if not found or [k for k in LEGEND if f"</i>{k}</span>" not in found.group(1)]:
        raise SystemExit(f"scene 2's legend should name: {LEGEND}")
    if page.index('id="cases-legend"') < page.index('id="cases-fallback"'):
        raise SystemExit("scene 2's legend must come after the static version, outside it")


def check_live_line(page: str, counts: dict) -> None:
    """The line under the tabs starts on the standard check, before any script runs."""
    caught, flagged = counts[METHOD_ROWS[0][0]]
    line = f"Caught {caught} of {STATED['author_triggered']}. Flagged {flagged} of {STATED['real_reviews']} real reviews."
    if f'id="tab-line" aria-live="polite">{line}<' not in page:
        raise SystemExit(f"index.html's line under the tabs should start as: {line}")


def check_chain(page: str, changes: list[dict]) -> None:
    """Scene 1's times are PR #106's label and approval from its timeline, and their gap is the stated seconds."""
    events = read_json("featured_case.json")["events"]
    label = next(e for e in events if e["event"] == "label_added" and e["role"] == "the PR author")
    approval = next(e for e in events if e["event"] == "review_approved")
    at = lambda e: e["at"][11:19] + " UTC"
    gap = int(float(next(r for r in changes if r["pr_url"] == FEATURED)["seconds_author_event_to_approval"]))
    stamps = [int(e["at"][11:13]) * 3600 + int(e["at"][14:16]) * 60 + int(e["at"][17:19]) for e in (label, approval)]
    if stamps[1] - stamps[0] != gap or label["label"] != "ready-to-merge":
        raise SystemExit("PR #106's timeline no longer matches its stated seconds or label")
    pr_url = read_json("featured_case.json")["pr_url"]
    if f'id="chain-pr-link" href="{pr_url}"' not in page:
        raise SystemExit(f"scene 1's header should link to {pr_url}")
    for node, e in ((0, label), (3, approval)):
        if f'data-node="{node}" data-time="{at(e)}"' not in page:
            raise SystemExit(f"scene 1 node {node} should show {at(e)}")


def pr_data() -> str:
    """Scene 1's timeline, from PR #106's events in featured_case.json. Roles only; times are UTC clock times."""
    f = read_json("featured_case.json")
    events = f["events"]
    one = lambda kind: next(e for e in events if e["event"] == kind)
    opened, label, approval, merged = one("opened"), one("label_added"), one("review_approved"), one("merged")
    if opened["role"] != "the PR author" or label["role"] != "the PR author" or approval["role"] == "the PR author":
        raise SystemExit("PR #106's roles no longer match scene 1")
    secs = lambda e: int(e["at"][11:13]) * 3600 + int(e["at"][14:16]) * 60 + int(e["at"][17:19])
    between = [e for e in events if opened["at"] < e["at"] < label["at"]]
    if any(e["role"] != "an automated account" for e in between):
        raise SystemExit("PR #106 has a non-automated event before the label")
    org_repo, number = f["pr_url"].split("github.com/")[1].split("/pull/")
    data = {"repo": org_repo, "number": int(number), "title": f["short_description"], "opened": opened["at"][11:19],
            "comments": sum(e["event"] == "comment" for e in between),
            "reviews": sum(e["event"].startswith("review") for e in between),
            "label": label["label"], "labelAt": label["at"][11:19], "approvedAt": approval["at"][11:19],
            "mergedAt": merged["at"][11:19], "approvedAfter": secs(approval) - secs(label),
            "mergedAfter": secs(merged) - secs(label)}
    return json.dumps(data, separators=(",", ":")).replace("</", "<\\/")


def check_chart_text(page: str, search: dict, found: dict, disputed: int) -> None:
    """The chart titles and notes state numbers. Each must match the data."""
    wants = {"search note": f'These {search["confirmed"]} came from {search["merged_changes"]:,} changes in {search["projects"]} projects I picked',
             "method title": f'Who catches the {found["author_triggered"]}, and who flags real reviewers.',

             "method note": f'It also got {found["agent_config_right"]} of {found["config"]} config cases. {disputed} are '}
    missing = [k for k, v in wants.items() if v not in page]
    if missing:
        raise SystemExit(f"index.html chart text no longer matches the data: {missing}")


def check_seconds_title(page: str, band: dict) -> None:
    """The title says author-triggered approvals landed in seconds and real reviews took minutes to days."""
    title = ">In this set, author-triggered approvals landed in seconds. Real reviews took minutes to days.<"
    if title not in page:
        raise SystemExit("index.html no longer has the seconds chart title")
    if band["trig_in"] < band["trig"] - 1 or band["review_in"] != 0 or band["slowest_review"] >= 864000 * 1.2:
        raise SystemExit(f"the seconds chart title no longer fits the data: {band}")


def put_into(page: str, tag: str, element_id: str, body: str) -> str:
    """Replaces what is inside the one <tag id=element_id>. The body must not contain another </tag>."""
    if f"</{tag}>" in body:
        raise SystemExit(f"the content for #{element_id} contains </{tag}>")
    page, n = re.subn(rf'(<{tag}\b[^>]*\bid="{element_id}"[^>]*>).*?(</{tag}>)', lambda m: f"{m.group(1)}{body}{m.group(2)}",
                      page, flags=re.S)
    if n != 1:
        raise SystemExit(f'index.html needs exactly one <{tag} id="{element_id}">')
    return page


def put(page: str, tbody_id: str, body: str) -> str:
    pattern = rf'(<tbody id="{tbody_id}">).*?(</tbody>)'
    page, n = re.subn(pattern, lambda m: f"{m.group(1)}\n{body}\n{m.group(2)}", page, flags=re.S)
    if n != 1:
        raise SystemExit(f'index.html needs exactly one <tbody id="{tbody_id}">')
    return page


def main() -> None:
    changes = sorted(read_csv("author_triggered.csv"), key=lambda r: r["approved_at"])
    results = read_csv("results.csv")
    table, counts = method_rows(results)
    found = found_in_data(results, changes, counts)
    mismatched = {k: (STATED[k], v) for k, v in found.items() if STATED[k] != v}
    if mismatched:
        raise SystemExit(f"the page's text no longer matches the data (stated, found): {mismatched}")
    with open("index.html") as f:
        page = f.read()
    check_links(page, results)
    page = put(put(put(page, "method-rows", table), "method-rows-main", table), "change-rows", change_rows(changes))
    search = read_json("search_totals.json")
    if search["confirmed"] != found["author_triggered"]:
        raise SystemExit(f"the search confirmed {search['confirmed']}, results.csv has {found['author_triggered']} author-triggered")
    disputed = sum(r["note"].startswith("disputed") for r in results)
    check_chart_text(page, search, found, disputed)
    chart, band = seconds_chart(results)
    check_seconds_title(page, band)
    check_chain(page, changes)
    check_live_line(page, counts)
    check_legend(page)
    page = put_into(page, "figure", "seconds-chart", chart)
    page = put_into(page, "script", "case-data", case_data(results, counts))
    page = put_into(page, "script", "pr-data", pr_data())
    with open("index.html", "w") as f:
        f.write(page)
    print(f"index.html: {len(changes)} changes, method table {counts}")


if __name__ == "__main__":
    main()
