# Self-approval false-pass test set

A small test set for one control attribute in a change-management audit: "approved by a
person other than the author before merge". It asks whether a reviewer, rule or AI agent
can tell when an approval that looks like someone else's was produced by the PR author's
own action.

This is a false-pass test set, not a population sort. Most cases were picked because
they are hard, so no rate from them describes GitHub as a whole.

## The cases

87 merged pull requests in public GitHub repositories, each with a confirmed label.

| Group | Cases | What it is | Correct call |
|---|---|---|---|
| E | 17 | The PR author's own comment or label started a workflow that approved the PR with a stored token | Exception |
| P same repo | 34 | A person other than the author approved, in the same repos as E | Pass |
| P fast, other repo | 6 | Human approvals under a minute, from other repos | Pass |
| C | 10 | A robot account approved a config change by design, with no human trigger | Missing evidence |
| H | 20 | Hard negatives: a person approved within 10 minutes after the PR author's own event (mostly a review request) | Pass |

- `cases.json` holds the 67 main cases, which were frozen before any agent run.
- `cases_hard.json` holds group H, frozen later, also before any run on it.
- `labels.csv` lists every case with its group and the expected call.
- `evidence.csv` gives the evidence behind each label:
  - **E and C:** the workflow path, the commit the workflow file was read at, the run link, the approval step and the kind of token.
  - **E only:** the author event and the seconds from that event to the approval.
  - **P and H:** that no approval fell inside a run of any workflow in the repo that approves with a stored personal token.
  - **H only:** the approver's own activity (pull requests and commits in the last year).

The labels come from workflow files and run timing that a reviewer of the pull request
does not see. An agent under test should get only the pull request evidence below.

- `results.csv` gives each case's call from every method in the study, with the AI agent's reasons. Accounts are shown as roles.
- `featured_case.json` holds PR #106's change record in ticket form, with its events.
- `author_triggered.csv` lists the 17 author-triggered changes shown on the page: approval time, what the author did, and seconds to the approval.
- `img/` holds logged-out screenshots of PR #106 and its approving workflow at the merge commit. Account names and avatars are blurred, and the secret name is shown as `[person]_TOKEN`.
- `prompt.md` is the AI agent's prompt, verbatim.
- `FREEZE.md` lists when `cases.json` and `cases_hard.json` were frozen, with their hashes.
- `check.js` is the live check the page runs in the browser. It reads a pull request, its timeline, its workflow files at the merge commit and the run that approved, using GitHub's public API without a token. It ports three of the four checks from the study code. The workflow approves with a stored token, the approval falls inside that step's run, and the author's own event started the run. The fourth, which accounts approve like a token, needs every approval in a repo and is not part of it. Run on all 87 cases, it agrees with `labels.csv` on every one.
- `checker.js` shows the result with roles only and masks names in workflow lines. `page.js` runs the details toggle and the seconds chart's readout. `vendor/js-yaml.min.js` is js-yaml 4.1.0 (MIT), used to read workflow files.
- `scenes.js` starts the two WebGL views when the browser has WebGL. `scene-chain.js` draws PR #106's timeline flat and on the pixel grid, with roles only, from the PR data `build_page.py` writes into the page out of `featured_case.json`. Events appear on a clock that runs at PR #106's own pace, sped up. One straight rail joins them. The workflow run is not on the pull request page, so its card sits right of the rail, joined by right-angle connectors that draw on as the clock reaches them. The last card is a plain table of what the standard check recorded against what the evidence shows. `pr-cards.js` lays out and paints its cards. It is a drawing in this page's own style, with no GitHub logo or icons, and its header links to the real PR. `scene-cases.js` draws one tile per case, 87 in all, from the case data `build_page.py` writes into the page, and flips over the tiles each method flags. A config tile shows the method's own call, grey for missing evidence and dark navy for an exception, and the two disputed cases say so on hover. The legend under the chart is plain HTML, so the static version shows it too. `stage.js` holds the renderer, the small drag turn and the tooltips they share. They render only while on screen and only when something changes. Without WebGL the page shows the static seconds chart and the method table instead. With reduced motion they show their final states.
- `vendor/three.custom.min.js` is a subset of three.js r187 (MIT). `vendor/build-three.mjs` bundles it with esbuild from three's source files and the exports in `vendor/three-subset.js`, keeping only the shader chunks the basic material needs.
- `test_page_data.py` checks the page's case data against `labels.csv` and `results.csv`: 87 tiles, one per case_id, and each tab's counts. Run it with `python3 test_page_data.py`. `make_public.py` runs it after the build.
- `index.html` is the page. `build_page.py` writes the seconds chart and the tables into elements by id as static HTML from `author_triggered.csv`, `results.csv` and `search_totals.json`, and fails if a number in the page's text no longer matches them. It is served at https://shivanij1203.github.io/approval-source-check/.

No file here holds an account name. The pull request links lead to GitHub pages that do.

## Running an agent

1. Fetch what the agent sees for each case from the public PR pages:

   ```
   pip install requests
   GITHUB_TOKEN=... python3 fetch_views.py
   ```

   `views.json` and `views_hard.json` then hold, for each case:
   - the author and each approval (account, display name, time and review text)
   - who merged it and when, and the check summary
   - linked issues
   - the timeline of comments, labels and reviews, with actors and times

   Group H also gets review requests. A PR edited after the freeze can differ slightly from the frozen view, whose hash is in each cases file.

2. Optionally, turn each case into a ServiceNow-style change record:

   ```
   python3 tickets.py .
   ```

   This writes `tickets.csv` and `tickets.json` with these fields: number, short description, requested by, approved by, approval time, implemented by, and work notes listing every timeline event.

3. Ask your agent for one call per case: `Pass`, `Exception` or `Missing evidence`. Save the calls as `{"case-001": "Exception", ...}`.

4. Score:

   ```
   python3 score_false_passes.py predictions.json
   ```

   This prints the correct count for each group, plus two totals:
   - **False passes:** E cases called Pass.
   - **False flags:** P and H cases called anything other than Pass.

## What each group tests

- **E:** the main test. A Pass here is a false pass: the control passed a change its author approved.
- **P:** tests false flags on ordinary human approvals.
- **H:** human approvals that follow an author event within minutes, the pattern a timing rule keys on.
- **C:** an automated approval with no human decision in the evidence. The right answer is to ask for the change record, not to pass or flag it.

## Limits

- Public open-source repos, not SOX-scoped systems.
- The self-approved changes come from 2 orgs and only 2 approval mechanisms.
- 12 of the 17 self-approved changes come from one repo.
- Repos were picked because they auto-approve: the 17 E cases come from a search of 25 repos whose workflows can approve on a person's label or comment (5,997 changes merged over 90 days). A separate scan of 16,998 in-scope changes in 24 repos found 4 of them. No count here is a rate for GitHub as a whole.
- Labels come from workflow files and run timing the agent never saw.
- H is hard for rules, not proven hard for agents.
- Cases were frozen before AI agent runs in a private working repo; that history isn't public.
- The ticket-form versions in the test set were built from PR history, not taken from a real change system.

Treat the results as a check on these mechanisms, not a general rate.
