# When the cases were frozen

The cases were frozen in a private working repository before any AI agent run on them. Its history holds account names, so it is not published; the commit hashes below are from that repository and cannot be checked from here. What can be checked here is each views hash: fetch_views.py rebuilds the agent's inputs from the PR links, and a PR not edited since the freeze hashes the same.

| File | Commit | Committed at | sha256 of the file at that commit | views_sha256 (agent inputs) |
|---|---|---|---|---|
| cases.json | 9913a2d | 2026-12-03T15:00:32-05:00 | 0dd207c24410d62a3860b947ce7b3827bdbeed2b340e13ec4180af82b17983ff | e309e93ad8dd3366799f0a948f903d152aadfb49922fb77e24f89b823b8318c7 |
| cases_hard.json | 427a58c | 2026-12-03T17:32:31-05:00 | 813f1a2d218beaeb2410329278c019aa4d61f89c05f41ddc1a704867ecf9e9eb | c9c6ce5d84580abd2069de237c9c52aae07024c608518ce0a803cfb3b1bef030 |

cases.json was frozen together with the AI agent's prompt (prompt.md) and the results plan, before the first run. cases_hard.json was frozen after the main runs and before any run on group H.

The copies here differ from the frozen files in two ways: cases.json drops the cache_dir field (the name of a private cache folder), and cases_hard.json's rule text points to evidence.csv instead of a private script. The cases, labels and views hashes are unchanged.
