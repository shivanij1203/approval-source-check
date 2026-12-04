"""Write the page's two tables into index.html as static HTML, computed from the data files.

Usage:
    python3 build_page.py

Reads author_triggered.csv (the 17 author-triggered changes), results.csv (every
method's call on every case) and search_totals.json (the repo search's totals). Draws the
funnel and the method chart as inline SVG. Replaces the rows of <tbody id="method-rows"> and
<tbody id="change-rows"> in index.html, and fails if a number or link the page's text
states no longer matches the data.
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


TRIG_COLOR, INK, RED, EMPTY = "#b45309", "#151515", "#c62828", "#b9b9b5"
CHART_NAMES = ("Standard check", "Wording rule", "60-second rule", "AI agent")  # METHOD_ROWS, in order


def funnel_svg(search: dict) -> str:
    """Three bars, left to right. The last two are to scale with each other, the first is a different unit."""
    projects, changes, confirmed = search["projects"], search["merged_changes"], search["confirmed"]
    width, base, col, tall, mid = 360, 150, 104, 110, 78
    gap = (width - 3 * col) / 2
    low = max(mid * confirmed / changes, 3)
    bars = ((projects, "projects", tall, "#d6d6d1"), (changes, "changes", mid, "#d6d6d1"),
            (confirmed, "confirmed", low, TRIG_COLOR))
    parts = []
    for i, (n, label, h, fill) in enumerate(bars):
        x = i * (col + gap)
        parts.append(f'<rect class="fbar" x="{x:.0f}" y="{base - h:.1f}" width="{col}" height="{h:.1f}" fill="{fill}"/>'
                     f'<text class="fnum" x="{x:.0f}" y="{base - h - 10:.1f}" data-to="{n}">{n:,}</text>'
                     f'<text class="flabel" x="{x:.0f}" y="{base + 22}">{label}</text>')
    alt = (f"Funnel. {projects} projects searched, {changes:,} merged changes, "
           f"{confirmed} author-triggered approvals confirmed.")
    return (f'<svg class="chart funnel" viewBox="0 0 {width} 180" role="img" aria-labelledby="funnel-alt">'
            f'<title id="funnel-alt">{alt}</title>{"".join(parts)}</svg>')


def method_svg(counts: dict, caught_of: int, reviews: int) -> str:
    """One row per method. A square per author-triggered change, filled when caught, then a red square per real review flagged."""
    step, size, inset, row_h = 14, 11, 8, 50
    most_flagged = max(f for _, f in counts.values())
    width = max(360, inset * 2 + caught_of * step + 8 + most_flagged * step)
    parts, alt = [], []
    for i, ((label, _), name) in enumerate(zip(METHOD_ROWS, CHART_NAMES)):
        caught, flagged = counts[label]
        last = i == len(METHOD_ROWS) - 1
        y0 = i * row_h + (10 if last else 0) + 6
        if last:
            parts.append(f'<rect x="0" y="{y0 - 6}" width="{width}" height="{row_h - 2}" rx="6" fill="#f5f5f2"/>')
        weight = ' font-weight="700"' if last else ""
        flag_text = f'<tspan fill="{RED}"> {flagged} flagged</tspan>' if flagged else ""
        parts.append(f'<text class="mname" x="{inset}" y="{y0 + 12}"{weight}>{name}</text>'
                     f'<text class="mcount" x="{width - inset}" y="{y0 + 12}" text-anchor="end"{weight}>{caught} caught{flag_text}</text>')
        for k in range(caught_of):
            fill = f'fill="{INK}"' if k < caught else f'fill="#fff" stroke="{EMPTY}"'
            parts.append(f'<rect x="{inset + k * step + .5}" y="{y0 + 22.5}" width="{size - 1}" height="{size - 1}" {fill}/>')
        start = inset + caught_of * step + 8
        for j in range(flagged):
            parts.append(f'<rect x="{start + j * step + .5}" y="{y0 + 22.5}" width="{size - 1}" height="{size - 1}" fill="{RED}"/>')
        alt.append(f"{name} caught {caught} of {caught_of} and flagged {flagged} of {reviews} real reviews.")
    height = len(METHOD_ROWS) * row_h + 14
    return (f'<svg class="chart methods-chart" viewBox="0 0 {width} {height}" role="img" aria-labelledby="methods-alt">'
            f'<title id="methods-alt">{" ".join(alt)}</title>{"".join(parts)}</svg>')


def check_chart_text(page: str, search: dict, found: dict, disputed: int) -> None:
    """The chart titles and notes state numbers. Each must match the data."""
    wants = {"funnel title": f'{search["projects"]} projects, {search["merged_changes"]:,} changes, {search["confirmed"]} confirmed.',
             "method title": f'Who catches the {found["author_triggered"]}, and who flags real reviewers.',
             "method note": f'It also got {found["agent_config_right"]} of {found["config"]} config cases. {disputed} are '}
    missing = [k for k, v in wants.items() if v not in page]
    if missing:
        raise SystemExit(f"index.html chart text no longer matches the data: {missing}")


def put_marked(page: str, name: str, body: str) -> str:
    page, n = re.subn(rf"(<!-- build:{name} -->).*?(<!-- /build:{name} -->)", lambda m: f"{m.group(1)}{body}{m.group(2)}",
                      page, flags=re.S)
    if n != 1:
        raise SystemExit(f"index.html needs exactly one build:{name} marker pair")
    return page


def put(page: str, tbody_id: str, body: str) -> str:
    pattern = rf'(<(?:tbody|div class="strip") id="{tbody_id}">).*?(</(?:tbody|div)>(?=\s*<figcaption>|\s*</table>))'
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
    search = read_json("search_totals.json")
    if search["confirmed"] != found["author_triggered"]:
        raise SystemExit(f"the search confirmed {search['confirmed']}, results.csv has {found['author_triggered']} author-triggered")
    disputed = sum(r["note"].startswith("disputed") for r in results)
    check_chart_text(page, search, found, disputed)
    page = put_marked(page, "funnel", funnel_svg(search))
    page = put_marked(page, "methods", method_svg(counts, found["author_triggered"], found["real_reviews"]))
    with open("index.html", "w") as f:
        f.write(page)
    print(f"index.html: {len(changes)} changes, method table {counts}")


if __name__ == "__main__":
    main()
