#!/usr/bin/env python3
"""Create and assign the five starter quiz collections through the public API (#1083).

Reads data/starter-quiz/initial-slots.json. The admin's Cognito ID token (the one the web app sends, not the access token) is read from an environment variable
(QM_ADMIN_TOKEN by default) and is never printed. Nothing is written without --apply.

    python scripts/init_starter_quiz.py --api-url https://api-host            # dry run
    python scripts/init_starter_quiz.py --api-url https://api-host --apply

The API serves its routes at the root: give the API's own address, without /api and not the web site's.

Per slot: an assigned slot is skipped (so removed questions are never restored); otherwise the caller's own
collection named "Starter Question n" is reused or created, the questions are added and it is assigned.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_FIXTURE = Path(__file__).resolve().parents[1] / "data" / "starter-quiz" / "initial-slots.json"
DEFAULT_TOKEN_VAR = "QM_ADMIN_TOKEN"
PAGE_SIZE = 100


class SetupError(Exception):
    pass


class Api:
    def __init__(self, base_url: str, token: str) -> None:
        self._base_url = base_url.rstrip("/")
        self._token = token

    def request(self, method: str, path: str, body: object | None = None) -> dict:
        request = urllib.request.Request(
            self._base_url + path,
            data=None if body is None else json.dumps(body).encode("utf-8"),
            method=method,
            headers={
                "Authorization": f"Bearer {self._token}",
                "Accept": "application/json",
                "Content-Type": "application/json",
                "User-Agent": "quizymode-starter-setup",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return json.loads(response.read().decode("utf-8"))
        except json.JSONDecodeError:
            raise SetupError(f"{method} {path} did not return JSON. Check that --api-url is the API, not the web site.") from None
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")[:500].replace(self._token, "***")
            raise SetupError(f"{method} {path} returned {error.code}: {detail}") from None
        except urllib.error.URLError as error:
            raise SetupError(f"{method} {path} failed: {error.reason}") from None


def member_ids(api: Api, collection_id: str) -> set[str]:
    ids: set[str] = set()
    page = 1
    while True:
        query = urllib.parse.urlencode({"collectionId": collection_id, "page": page, "pageSize": PAGE_SIZE})
        data = api.request("GET", f"/items?{query}")
        ids.update(item["id"].lower() for item in data["items"])
        if page >= data["totalPages"]:
            return ids
        page += 1


def run(api: Api, slots: list[dict], apply: bool) -> None:
    assigned = {slot["slot"]: slot for slot in api.request("GET", "/admin/starter-quiz")["slots"]}
    own = api.request("GET", "/collections")["collections"]

    # Check every name first, so a duplicate stops the run before anything is written.
    plan: list[tuple[dict, dict | None]] = []
    for slot in slots:
        number, name = slot["slot"], slot["name"]
        if assigned[number]["collectionId"] is not None:
            print(f"Slot {number}: already assigned to \"{assigned[number]['collectionName']}\", skipped.")
            continue
        matches = [collection for collection in own if collection["name"] == name]
        if len(matches) > 1:
            raise SetupError(f"You own {len(matches)} collections named \"{name}\". Keep one and run again.")
        match = matches[0] if matches else None
        in_use = {other["collectionId"] for other in assigned.values() if other["collectionId"] is not None}
        if match and (match["id"] in in_use or match["isPublic"]):
            raise SetupError(f"\"{name}\" is public or already used by another slot. Rename it and run again.")
        plan.append((slot, match))

    for slot, existing in plan:
        number, name = slot["slot"], slot["name"]
        wanted = [item_id.lower() for item_id in slot["itemIds"]]
        action = "reuse" if existing else "create"
        if not apply:
            print(f"Slot {number}: would {action} \"{name}\", add {len(wanted)} questions and assign it.")
            continue

        if existing:
            collection_id = existing["id"]
            present = member_ids(api, collection_id) & set(wanted)
        else:
            collection_id = api.request("POST", "/collections", {"name": name, "isPublic": False})["id"]
            present = set()

        missing = [item_id for item_id in wanted if item_id not in present]
        added = 0
        if missing:
            added = api.request("POST", f"/collections/{collection_id}/items/bulk", {"itemIds": missing})["addedCount"]
        # Bulk add silently drops ids it cannot add.
        if added + len(present) != len(wanted):
            raise SetupError(
                f"Slot {number}: {added} added and {len(present)} already present, expected {len(wanted)}. "
                "The slot was not assigned."
            )

        api.request("PUT", f"/admin/starter-quiz/slots/{number}", {"collectionId": collection_id})
        print(f"Slot {number}: {action}d \"{name}\", added {added}, already present {len(present)}, assigned.")

    if not apply:
        print("Dry run: nothing was changed. Run again with --apply.")
        return

    result = api.request("GET", "/admin/starter-quiz")
    if result["failingSlot"] is not None:
        raise SetupError(f"The preview fails at slot {result['failingSlot']}.")
    print(f"Preview succeeded with {len(result['preview'])} questions.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api-url", required=True, help="API base URL (no /api suffix)")
    parser.add_argument("--token-env", default=DEFAULT_TOKEN_VAR, help="environment variable holding the admin ID token")
    parser.add_argument("--fixture", type=Path, default=DEFAULT_FIXTURE)
    parser.add_argument("--apply", action="store_true", help="write changes (default is a dry run)")
    args = parser.parse_args()

    url = urllib.parse.urlparse(args.api_url)
    if url.scheme != "https" and url.hostname not in ("localhost", "127.0.0.1"):
        print("The API URL must use https (http is allowed for localhost only).", file=sys.stderr)
        return 2
    token = os.environ.get(args.token_env, "").strip()
    if not token:
        print(f"Set the {args.token_env} environment variable to an admin ID token.", file=sys.stderr)
        return 2

    slots = json.loads(args.fixture.read_text(encoding="utf-8"))["slots"]
    try:
        run(Api(args.api_url, token), slots, args.apply)
    except SetupError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
