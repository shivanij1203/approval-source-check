"""What the AI agent sees for one pull request: only what an auditor would get, plus the PR timeline.

This module never reads workflow files, repo settings or our case labels. It
fetches public pull request data from GitHub and nothing else.

Fields:
    author, each approver's login and display name, approval times and review text,
    who merged and when, the check results summary, linked issues, and the timeline
    of comments, label events and reviews with actors and timestamps.
"""

import github_api as gh

BODY_CHARS = 400
QUERY = """
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      url title createdAt mergedAt
      author { login ... on User { name } }
      mergedBy { login ... on User { name } }
      closingIssuesReferences(first: 5) { nodes { url title } }
      commits(last: 1) { nodes { commit { statusCheckRollup {
        state
        contexts(first: 100) { nodes {
          __typename
          ... on CheckRun { name conclusion }
          ... on StatusContext { context state }
        } }
      } } } }
      timelineItems(first: 250, itemTypes: [ISSUE_COMMENT, PULL_REQUEST_REVIEW, LABELED_EVENT,
                                            UNLABELED_EVENT, READY_FOR_REVIEW_EVENT__EXTRA__]) {
        nodes {
          __typename
          ... on IssueComment { createdAt lastEditedAt body author { login } }
          ... on PullRequestReview { submittedAt state body author { login ... on User { name } } }
          ... on LabeledEvent { createdAt actor { login } label { name } }
          ... on UnlabeledEvent { createdAt actor { login } label { name } }
          ... on ReadyForReviewEvent { createdAt actor { login } }__EXTRA_NODE__
        }
      }
    }
  }
}
"""
# The frozen 67-case views were built without review requests. The hard negatives
# (added after the frozen plan) also need them, since a review request is an author event.
REQUEST_NODE = """
          ... on ReviewRequestedEvent { createdAt actor { login }
            requestedReviewer { ... on User { login } ... on Team { name } } }"""
FROZEN_QUERY = QUERY.replace("__EXTRA__", "").replace("__EXTRA_NODE__", "")
REQUEST_QUERY = QUERY.replace("__EXTRA__", ", REVIEW_REQUESTED_EVENT").replace("__EXTRA_NODE__", REQUEST_NODE)


def _login(node: dict | None) -> str | None:
    return (node or {}).get("login")


def _text(value: str | None) -> str:
    return " ".join((value or "").split())[:BODY_CHARS]


def _checks(pr: dict) -> dict:
    nodes = pr["commits"]["nodes"]
    rollup = (nodes[0]["commit"].get("statusCheckRollup") if nodes else None) or {}
    results: dict[str, int] = {}
    for c in (rollup.get("contexts") or {}).get("nodes", []):
        outcome = (c.get("conclusion") or c.get("state") or "PENDING").lower()
        results[outcome] = results.get(outcome, 0) + 1
    return {"overall": (rollup.get("state") or "none").lower(), "counts": results}


def _event(node: dict) -> dict | None:
    kind = node["__typename"]
    if kind == "IssueComment":
        out = {"type": "comment", "actor": _login(node.get("author")), "at": node["createdAt"],
               "text": _text(node.get("body"))}
        return {**out, "edited_at": node["lastEditedAt"]} if node.get("lastEditedAt") else out
    if kind == "PullRequestReview" and node.get("submittedAt"):
        return {"type": f"review_{node['state'].lower()}", "actor": _login(node.get("author")),
                "at": node["submittedAt"], "text": _text(node.get("body"))}
    if kind in ("LabeledEvent", "UnlabeledEvent"):
        verb = "label_added" if kind == "LabeledEvent" else "label_removed"
        return {"type": verb, "actor": _login(node.get("actor")), "at": node["createdAt"],
                "text": (node.get("label") or {}).get("name", "")}
    if kind == "ReviewRequestedEvent":
        reviewer = node.get("requestedReviewer") or {}
        return {"type": "review_requested", "actor": _login(node.get("actor")), "at": node["createdAt"],
                "text": reviewer.get("login") or reviewer.get("name") or ""}
    if kind == "ReadyForReviewEvent":
        return {"type": "ready_for_review", "actor": _login(node.get("actor")), "at": node["createdAt"], "text": ""}
    return None


def build_view(pr: dict) -> dict:
    """The agent's view from a GraphQL pullRequest node."""
    reviews = [n for n in pr["timelineItems"]["nodes"] if n["__typename"] == "PullRequestReview"]
    approvals = [{"login": _login(r.get("author")), "display_name": (r.get("author") or {}).get("name"),
                  "approved_at": r["submittedAt"], "review_text": _text(r.get("body"))}
                 for r in reviews if r.get("state") == "APPROVED" and r.get("submittedAt")]
    timeline = [e for e in (_event(n) for n in pr["timelineItems"]["nodes"]) if e]
    return {
        "pr_url": pr["url"], "title": pr["title"], "opened_at": pr["createdAt"],
        "author": {"login": _login(pr.get("author")), "display_name": (pr.get("author") or {}).get("name")},
        "approvals": approvals,
        "merged_by": {"login": _login(pr.get("mergedBy")), "display_name": (pr.get("mergedBy") or {}).get("name")},
        "merged_at": pr["mergedAt"],
        "checks": _checks(pr),
        "linked_issues": [i["url"] for i in pr["closingIssuesReferences"]["nodes"]],
        "timeline": sorted(timeline, key=lambda e: e["at"]),
    }


def fetch_view(pr_url: str, review_requests: bool = False) -> dict:
    owner, name, _, number = pr_url.removeprefix("https://github.com/").split("/")
    query = REQUEST_QUERY if review_requests else FROZEN_QUERY
    data = gh.graphql(query, {"owner": owner, "name": name, "number": int(number)})
    return build_view(data["repository"]["pullRequest"])
