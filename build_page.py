"""Write the page's two tables into index.html as static HTML, computed from the data files.

Usage:
    python3 build_page.py

Reads author_triggered.csv (the 17 author-triggered changes), results.csv (every
method's call on every case) and search_totals.json (the repo search's totals). Writes the
dot grid's numbers and draws the method chart as inline SVG. Replaces the rows of <tbody id="method-rows"> and
<tbody id="change-rows"> in index.html, and fails if a number or link the page's text
states no longer matches the data.
"""

import csv
import html
import json
import math
import re
from datetime import datetime, timedelta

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
NARROW, WIDE = 330, 1000  # px, the track widths the two stackings are made for; wider screens only spread them out
LOG_MAX = 6  # the axis runs from 1 second to 10**6 seconds, about 12 days
TICKS = ((1, "1 s", "1 s"), (10, "10 s", "10 s"), (60, "1 min", "1 m"), (3600, "1 hour", "1 h"),
         (86400, "1 day", "1 d"), (864000, "10 days", "10 d"))
BAND = (5, 15)  # seconds, the shaded band
LABEL_ZONE, DROP_MS = 54, 1300  # px above the dots for the band label; ms for the whole left to right drop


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
    for i, (r, x, yn, yw) in enumerate(zip(rows, xs, narrow, wide)):
        kind = "trig" if r["group"].startswith("E") else "review"
        org, repo = r["repo"].split("/")
        number = r["pr_url"].rsplit("/", 1)[1]
        say = (f"{org}/{repo} #{number}. {int(seconds(r)):,} seconds. {'Real review' if kind == 'review' else 'Author-triggered'}. "
               f"The AI agent said {runs(r)[0].lower()} in all 3 runs.")
        dots.append(f'<a class="dot {kind}" href="{html.escape(r["pr_url"])}" '
                    f'style="left:{x * 100:.2f}%;--yn:{yn:.1f}px;--yw:{yw:.1f}px;--d:{i * DROP_MS / len(rows):.0f}ms" '
                    f'aria-label="{html.escape(say)}" data-say="{html.escape(say)}"></a>')
    left, right = x_share(BAND[0]) * 100, x_share(BAND[1]) * 100
    ticks = "".join(f'<span class="tick" style="left:{x_share(s) * 100:.2f}%"><span class="long">{long}</span>'
                    f'<span class="short">{short}</span></span>' for s, long, short in TICKS)
    body = (f'<div class="secplot" style="--hn:{2 * half_n:.0f}px;--hw:{2 * half_w:.0f}px">'
            f'<div class="band" style="left:{left:.2f}%;width:{right - left:.2f}%"></div>'
            f'<p class="bandlabel" style="left:{left:.2f}%">{band["trig_in"]} of {band["trig"]} here'
            f'<span>{band["review_in"]} of {band["reviews"]} real reviews</span></p>'
            f'<div class="dots">{"".join(dots)}</div>'
            f'<div class="axis" aria-hidden="true">{ticks}</div></div>')
    return body, band


CHART_NAMES = ("Normal check", "Wording rule", "60-second rule", "AI agent")  # METHOD_ROWS, in order
FEATURED = "https://github.com/pappcorn/universe/pull/106"
PASS_ICON = ('<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" '
             'stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>')
FAIL_ICON = ('<svg class="ico" viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" fill="none" '
             'stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>')


def action_word(r: dict) -> str:
    return "label" if "label" in r["author_action"] else "comment"


def pr_name(r: dict) -> str:
    return f'{r["repo"]} #{r["pr_url"].rsplit("/", 1)[1]}'


def result_line(cls: str) -> str:
    return (f'<span class="{cls}"><span class="a pass">{PASS_ICON}PASS</span>'
            f'<span class="b false">{FAIL_ICON}FALSE PASS</span></span>')


def hero_ticket(changes: list[dict]) -> str:
    """The first screen: one real change, first as the normal check sees it, then as it happened."""
    r = next(r for r in changes if r["pr_url"] == FEATURED)
    secs = int(float(r["seconds_author_event_to_approval"]))
    approved = datetime.fromisoformat(r["approved_at"].replace("Z", "+00:00"))
    started = approved - timedelta(seconds=secs)
    act = action_word(r)
    doing = "adds a label" if act == "label" else "comments LGTM"
    summary = (f"{pr_name(r)}. The normal check says pass. The author {doing.replace('adds', 'added').replace('comments', 'commented')} "
               f"at {started:%H:%M:%S} UTC. {secs} seconds later another account approved. "
               f"The author&rsquo;s {act} set off the approval, so the pass is false.")
    return (f'<p class="vh">{summary}</p>'
            f'<div class="ticket" id="ticket" data-step="4" aria-hidden="true">'
            f'<p class="tstate"><span class="a">What the normal check sees</span><span class="b">What actually happened</span></p>'
            f'<dl class="tfields">'
            f'<div><dt>Change</dt><dd>{html.escape(pr_name(r))}</dd></div>'
            f'<div><dt>Requested by</dt><dd>The author</dd></div>'
            f'<div class="who"><dt>Approved by</dt><dd><span class="a">Someone else</span>'
            f'<span class="b">Another account, set off by the author</span></dd></div></dl>'
            f'<ol class="tsteps">'
            f'<li class="s1"><span class="mk act"></span><span class="tw">The author {doing}</span><span class="tt">{started:%H:%M:%S}</span></li>'
            f'<li class="s2"><span class="big" data-to="{secs}">{secs}</span><span class="unit">seconds</span></li>'
            f'<li class="s3"><span class="mk appr"></span><span class="tw">Another account approves</span><span class="tt">{approved:%H:%M:%S}</span></li>'
            f'</ol>{result_line("tresult")}</div>')


def dot_grid(search: dict) -> str:
    """A canvas that page.js fills with one dot per change searched. The numbers it draws come from these attributes."""
    projects, changes, confirmed = search["projects"], search["merged_changes"], search["confirmed"]
    alt = (f"Dot grid of {changes:,} changes merged in {projects} projects. "
           f"{confirmed} are author-triggered approvals, shown in purple. The rest are gray.")
    return (f'<canvas class="dotgrid" id="dot-grid" data-total="{changes}" data-hit="{confirmed}" '
            f'role="img" aria-label="{html.escape(alt)}"></canvas>')


def method_svg(counts: dict, caught_of: int, reviews: int) -> str:
    """One row per method. A circle per author-triggered change, filled when caught, then a red square per real review flagged."""
    step, rad, inset, row_h = 14, 5.2, 8, 50
    most_flagged = max(f for _, f in counts.values())
    width = max(360, inset * 2 + caught_of * step + 8 + most_flagged * step)
    parts, alt = [], []
    order = 0
    for i, ((label, _), name) in enumerate(zip(METHOD_ROWS, CHART_NAMES)):
        caught, flagged = counts[label]
        last = i == len(METHOD_ROWS) - 1
        y0 = i * row_h + (10 if last else 0) + 6
        if last:
            parts.append(f'<rect x="0" y="{y0 - 6}" width="{width}" height="{row_h - 2}" rx="6" class="hl"/>')
        weight = ' font-weight="700"' if last else ""
        flag_text = f'<tspan class="flagtext"> &#183; {flagged} real reviews flagged</tspan>' if flagged else ' &#183; 0 real reviews flagged'
        parts.append(f'<text class="mname" x="{inset}" y="{y0 + 12}"{weight}>{name}</text>'
                     f'<text class="mcount" x="{width - inset}" y="{y0 + 12}" text-anchor="end"{weight}>{caught} of {caught_of}{flag_text}</text>')
        cy = y0 + 28
        for k in range(caught_of):
            cls = "hit" if k < caught else "miss"
            delay = f' style="transition-delay:{order * 22}ms"' if cls == "hit" else ""
            order += cls == "hit"
            parts.append(f'<circle class="{cls}" cx="{inset + k * step + step / 2:.1f}" cy="{cy}" r="{rad}"{delay}/>')
        start = inset + caught_of * step + 8
        for j in range(flagged):
            parts.append(f'<rect class="flag" x="{start + j * step + step / 2 - rad:.1f}" y="{cy - rad:.1f}" width="{2 * rad:.1f}" '
                         f'height="{2 * rad:.1f}" rx="1" style="transition-delay:{order * 22}ms"/>')
            order += 1
        alt.append(f"{name} caught {caught} of {caught_of} and flagged {flagged} of {reviews} real reviews.")
    height = len(METHOD_ROWS) * row_h + 14
    return (f'<svg class="chart methods-chart narrow" viewBox="0 0 {width} {height}" role="img" aria-labelledby="methods-alt">'
            f'<title id="methods-alt">{" ".join(alt)}</title>{"".join(parts)}</svg>')


def method_svg_wide(counts: dict, caught_of: int, reviews: int) -> str:
    """The desktop method chart. Positions are in percent of the width, marks stay 22px."""
    row_h, rad, first, step, gap = 66, 11, 26.0, 2.95, 2.5
    parts, alt, order = [], [], 0
    for i, ((label, _), name) in enumerate(zip(METHOD_ROWS, CHART_NAMES)):
        caught, flagged = counts[label]
        last = i == len(METHOD_ROWS) - 1
        y0 = i * row_h + (12 if last else 0)
        cy = y0 + row_h / 2
        if last:
            parts.append(f'<rect x="0" y="{y0 + 4}" width="100%" height="{row_h - 8}" rx="12" class="hl"/>')
        weight = ' font-weight="700"' if last else ""
        flag_text = f'<tspan class="flagtext">{flagged} real reviews flagged</tspan>' if flagged else "0 real reviews flagged"
        parts.append(f'<text class="mname" x="1.2%" y="{cy - 3}"{weight}>{name}</text>'
                     f'<text class="mcount" x="1.2%" y="{cy + 17}">{caught} of {caught_of} &#183; {flag_text}</text>')
        for k in range(caught_of):
            cls = "hit" if k < caught else "miss"
            delay = f' style="transition-delay:{order * 22}ms"' if cls == "hit" else ""
            order += cls == "hit"
            parts.append(f'<circle class="{cls}" cx="{first + k * step:.2f}%" cy="{cy}" r="{rad}"{delay}/>')
        start_x = first + (caught_of - 1) * step + gap + step
        for j in range(flagged):
            parts.append(f'<svg x="{start_x + j * step:.2f}%" y="{cy - rad}" width="1" height="1" overflow="visible">'
                         f'<rect class="flag" x="{-rad}" y="0" width="{2 * rad}" height="{2 * rad}" rx="2" '
                         f'style="transition-delay:{order * 22}ms"/></svg>')
            order += 1
        alt.append(f"{name} caught {caught} of {caught_of} and flagged {flagged} of {reviews} real reviews.")
    height = len(METHOD_ROWS) * row_h + 14
    return (f'<svg class="chart methods-chart wide" width="100%" height="{height}" role="img" aria-labelledby="methods-alt-wide">'
            f'<title id="methods-alt-wide">{" ".join(alt)}</title>{"".join(parts)}</svg>')


def check_chart_text(page: str, search: dict, found: dict, disputed: int) -> None:
    """The chart titles and notes state numbers. Each must match the data."""
    wants = {"grid title": f'>{search["confirmed"]} of {search["merged_changes"]:,} changes in {search["projects"]} projects</h2>',
             "method title": f'Who catches the {found["author_triggered"]}, and who flags real reviewers.',

             "method note": f'It also got {found["agent_config_right"]} of {found["config"]} config cases. {disputed} are '}
    missing = [k for k, v in wants.items() if v not in page]
    if missing:
        raise SystemExit(f"index.html chart text no longer matches the data: {missing}")


def check_seconds_title(page: str, band: dict) -> None:
    """The title says author-triggered approvals landed in seconds and real reviews took minutes to days."""
    title = ">In this set, author-triggered approvals landed in seconds. Real reviews took minutes to days.</h2>"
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
    page = put(put(page, "method-rows", table), "change-rows", change_rows(changes))
    search = read_json("search_totals.json")
    if search["confirmed"] != found["author_triggered"]:
        raise SystemExit(f"the search confirmed {search['confirmed']}, results.csv has {found['author_triggered']} author-triggered")
    disputed = sum(r["note"].startswith("disputed") for r in results)
    check_chart_text(page, search, found, disputed)
    chart, band = seconds_chart(results)
    check_seconds_title(page, band)
    page = put_into(page, "figure", "seconds-chart", chart)
    page = put_into(page, "div", "grid-box", dot_grid(search))
    page = put_into(page, "aside", "hero-visual", hero_ticket(changes))
    page = put_into(page, "div", "methods-box", method_svg(counts, found["author_triggered"], found["real_reviews"]) +
                    method_svg_wide(counts, found["author_triggered"], found["real_reviews"]))
    with open("index.html", "w") as f:
        f.write(page)
    print(f"index.html: {len(changes)} changes, method table {counts}")


if __name__ == "__main__":
    main()
