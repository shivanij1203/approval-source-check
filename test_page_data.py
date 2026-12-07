"""Scene 2's tiles against the data. Run with `python test_page_data.py` or `pytest test_page_data.py`.

The page embeds one record per case in index.html. These tests read that record and check it against
labels.csv and results.csv: 87 tiles, one per case_id, each in the right lane, with each method's call,
and the per-tab counts the line under the tabs reports.
"""
import csv
import json
import re
import unittest
from pathlib import Path

HERE = Path(__file__).parent
TAB_COLUMNS = (("Standard check", ("standard_test",)),
               ("Wording rule", ("text_rule",)),
               ("60-second rule", ("timing_60s",)),
               ("AI agent", ("agent_call_run1", "agent_call_run2", "agent_call_run3")))
TAB_COUNTS = [[0, 0], [17, 3], [16, 6], [17, 0]]   # caught of the 17, flagged of the 60 real reviews
LANE = {"E": "E", "P": "R", "H": "R", "C": "C"}
CONFIG_COUNTS = [[0, 0], [0, 2], [0, 0], [8, 2]]   # missing evidence, exception on the 10 config cases, per tab


def page_data() -> dict:
    page = (HERE / "index.html").read_text()
    found = re.search(r'<script type="application/json" id="case-data">(.*?)</script>', page, re.S)
    if not found:
        raise AssertionError("index.html has no case-data block")
    return json.loads(found.group(1).replace("<\\/", "</"))


def rows(name: str) -> list[dict]:
    with open(HERE / name, newline="") as f:
        return list(csv.DictReader(f))


def flags(case: dict, tab: int) -> bool:
    """The rule scene-cases.js uses: an author-triggered case is flagged when the call is an exception,
    any other case when the call is not a pass."""
    call = case["calls"][tab]
    return call == "Exception" if case["lane"] == "E" else call != "Pass"


class SceneData(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = page_data()
        cls.cases = cls.data["cases"]
        cls.labels = {r["case_id"]: r for r in rows("labels.csv")}
        cls.results = {r["case_id"]: r for r in rows("results.csv")}

    def test_87_particles_one_per_case_id(self):
        ids = [c["id"] for c in self.cases]
        self.assertEqual(len(ids), 87)
        self.assertEqual(len(set(ids)), 87)
        self.assertEqual(set(ids), set(self.labels))

    def test_each_particle_matches_its_label(self):
        for c in self.cases:
            label = self.labels[c["id"]]
            self.assertEqual(c["url"], label["pr_url"], c["id"])
            self.assertEqual(c["repo"], label["repo"], c["id"])
            self.assertEqual(c["lane"], LANE[label["group"][0]], c["id"])
            self.assertEqual(c["url"], f"https://github.com/{c['repo']}/pull/{c['n']}", c["id"])

    def test_lane_sizes(self):
        sizes = {lane: sum(c["lane"] == lane for c in self.cases) for lane in "ERC"}
        self.assertEqual(sizes, {"E": 17, "R": 60, "C": 10})

    def test_seconds_and_calls_come_from_results(self):
        for c in self.cases:
            r = self.results[c["id"]]
            secs = r["seconds_author_event_to_approval"]
            self.assertEqual(c["s"], int(float(secs)) if secs else None, c["id"])
            for tab, (_, columns) in enumerate(TAB_COLUMNS):
                self.assertEqual({r[col] for col in columns}, {c["calls"][tab]}, (c["id"], tab))

    def test_per_tab_counts(self):
        self.assertEqual(self.data["methods"], [name for name, _ in TAB_COLUMNS])
        self.assertEqual(self.data["counts"], TAB_COUNTS)
        for tab, (caught, flagged) in enumerate(TAB_COUNTS):
            self.assertEqual(sum(c["lane"] == "E" and flags(c, tab) for c in self.cases), caught, tab)
            self.assertEqual(sum(c["lane"] == "R" and flags(c, tab) for c in self.cases), flagged, tab)

    def test_config_lane_counts_per_tab(self):
        """The config lane's live count reports each method's calls, read straight from results.csv."""
        config = [r for r in self.results.values() if r["case_id"] in {c["id"] for c in self.cases if c["lane"] == "C"}]
        self.assertEqual(len(config), 10)
        for tab, (_, columns) in enumerate(TAB_COLUMNS):
            calls = [r[columns[0]] for r in config]
            counts = [calls.count("Missing evidence"), calls.count("Exception")]
            self.assertEqual(counts, CONFIG_COUNTS[tab], TAB_COLUMNS[tab][0])
            page = [sum(c["lane"] == "C" and c["calls"][tab] == call for c in self.cases) for call in ("Missing evidence", "Exception")]
            self.assertEqual(page, CONFIG_COUNTS[tab], TAB_COLUMNS[tab][0])

    def test_ai_agent_config_calls_and_disputed(self):
        config = {c["id"]: c for c in self.cases if c["lane"] == "C"}
        calls = {cid: c["calls"][3] for cid, c in config.items()}
        self.assertEqual(sorted(cid for cid, call in calls.items() if call == "Exception"), ["case-066", "case-067"])
        self.assertEqual(sum(call == "Missing evidence" for call in calls.values()), 8)
        self.assertEqual(sorted(cid for cid, c in config.items() if "disputed" in c), ["case-066", "case-067"])

    def test_timed_and_untimed(self):
        timed = [c for c in self.cases if c["s"] is not None]
        self.assertEqual(len(timed), 54)
        self.assertTrue(all(c["s"] >= 1 for c in timed))


if __name__ == "__main__":
    unittest.main()
