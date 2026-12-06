---
name: qm-rotate-db-credentials
description: Rotate the Quizymode agent DB password (qm_agent) or the prod DB login, and update the local QM_AGENT_* environment variables (and SSM for prod) in the same run. Use when the owner asks to rotate DB passwords or when a QM_AGENT_* connection string stops authenticating.
argument-hint: "[agent|prod|sync-prod]"
disable-model-invocation: true
---

# Rotate DB credentials

Arguments: `$ARGUMENTS`. Empty means `agent`.

Never print a password or connection string. Never put one in a command argument, a file in the repo, or a chat message. The helper keeps the new password in a user-private temp file and passes it to the browser through the clipboard only.

Helper: `scripts/db/rotate-agent-credentials.ps1` (`-Action prepare|finish|sync-prod`, `-Role agent|prod`). It verifies the new password with a read-only psql connection and persists nothing until that passes.

## Roles

| Role | DB login | Local variable | Also updates |
|---|---|---|---|
| `agent` | `qm_agent` (read/write DML on `public`, no DDL) | `QM_AGENT_SUPADB_CS` | nothing else |
| `prod` | `postgres` (the app's own login) | `QM_AGENT_PROD_PG_CS` | SSM `/quizymode/prod/ConnectionStrings/PostgreSQL` |

## Rotate `agent` (safe, no prod impact)

1. `powershell -File scripts/db/rotate-agent-credentials.ps1 -Action prepare -Role agent`. The `ALTER ROLE` statement is now on the clipboard.
2. In the user's signed-in Chrome (Claude in Chrome), open `https://supabase.com/dashboard/project/nrbrmtnesldywmgdwdfm/sql/new`. Wait for the editor to finish loading before touching the page. Do not type into the page: typing before the editor has focus triggers dashboard shortcuts. Click into the editor, press `ctrl+a`, then `ctrl+v`, then click the **Run** button (the "Grace period" banner shifts it down; find it with a screenshot at low scale). Never screenshot the editor at readable size while the password is in it.
3. Confirm "Success. No rows returned" in the results panel only (zoom on the results region), then clear the editor (`ctrl+a`, `Delete`).
4. `powershell -File scripts/db/rotate-agent-credentials.ps1 -Action finish -Role agent`. It must print `OK`.

## Rotate `prod` (breaks the API until redeployed: confirm first)

Rotating `postgres` invalidates the password the running API loaded from SSM at startup. Existing pooled connections may keep working, but any new connection fails until SSM holds the new value and the API restarts. This is an outward-facing prod change: ask the owner to confirm, in chat, before step 1.

1. `-Action prepare -Role prod`, then steps 2 and 3 as above (the statement targets `postgres`).
2. `-Action finish -Role prod` immediately. It writes SSM and `QM_AGENT_PROD_PG_CS` only after the new password connects.
3. Redeploy the API so it reloads SSM (rerun the Deploy workflow for the current main commit, or the owner's usual redeploy). Then check `/health` and one DB-backed read (for example `GET /search?q=algebra`) on prod.
4. If `finish` fails after the ALTER ran, fix SSM first and redeploy; do not leave prod on the old value.

## Sync only

If the local prod variable is stale but SSM is current, run `-Action sync-prod`. It changes nothing in prod.

## Report

Say which role was rotated, which variables or parameters changed (names only), and whether the connect check passed. Remind the user that shells started earlier keep the old value until restarted.
