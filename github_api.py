"""Small GitHub client: REST and GraphQL with paging, retries and rate-limit waits.

The token is read from GITHUB_TOKEN and never printed.
"""

import os
import sys
import time

import requests

API = "https://api.github.com"
GRAPHQL = f"{API}/graphql"
MAX_TRIES = 5


class GitHubError(RuntimeError):
    pass


def _session():
    token = os.environ.get("GITHUB_TOKEN")
    if not token:
        sys.exit("GITHUB_TOKEN is not set.")
    s = requests.Session()
    s.headers.update({
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "approval-source-check",
    })
    return s


SESSION = _session()


def _wait_for_reset(resp):
    reset = int(resp.headers.get("X-RateLimit-Reset", time.time() + 60))
    retry_after = int(resp.headers.get("Retry-After", 0))
    pause = max(retry_after, reset - int(time.time()), 5) + 2
    print(f"  rate limited, waiting {pause}s", file=sys.stderr)
    time.sleep(min(pause, 900))


def request(method, url, **kwargs):
    for attempt in range(MAX_TRIES):
        try:
            resp = SESSION.request(method, url, timeout=60, **kwargs)
        except requests.RequestException as err:
            print(f"  network error ({err.__class__.__name__}), retrying", file=sys.stderr)
            time.sleep(2 ** attempt)
            continue
        limited = resp.status_code == 429 or (
            resp.status_code == 403 and resp.headers.get("X-RateLimit-Remaining") == "0")
        secondary = resp.status_code == 403 and "secondary rate limit" in resp.text.lower()
        if limited or secondary:
            _wait_for_reset(resp)
            continue
        if resp.status_code >= 500:
            time.sleep(2 ** attempt)
            continue
        return resp
    raise GitHubError(f"{method} {url} failed after {MAX_TRIES} tries")


def get(path, params=None, ok_missing=False):
    url = path if path.startswith("http") else f"{API}{path}"
    resp = request("GET", url, params=params)
    if ok_missing and resp.status_code in (404, 409, 410, 451):
        return None
    if resp.status_code != 200:
        raise GitHubError(f"GET {url} returned {resp.status_code}: {resp.text[:200]}")
    return resp.json()


def get_pages(path, params=None, key=None, limit=None):
    """Follow page numbers until an empty page, the optional limit, or the last page."""
    items, page = [], 1
    while True:
        data = get(path, {**(params or {}), "per_page": 100, "page": page})
        batch = data[key] if key else data
        items.extend(batch)
        if not batch or len(batch) < 100 or (limit and len(items) >= limit):
            return items[:limit] if limit else items
        page += 1


def graphql(query, variables):
    resp = request("POST", GRAPHQL, json={"query": query, "variables": variables})
    if resp.status_code != 200:
        raise GitHubError(f"GraphQL returned {resp.status_code}: {resp.text[:200]}")
    body = resp.json()
    if body.get("errors"):
        raise GitHubError(f"GraphQL errors: {body['errors'][:2]}")
    return body["data"]
