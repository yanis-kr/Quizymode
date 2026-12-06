# Agent Guide

This is the canonical agent-facing guide for the Quizymode repo. Keep it short, stable, and high-signal. Prefer linking to deeper docs rather than repeating them.

## Repo Summary

- Product: study and quiz application
- API: `.NET 10` ASP.NET Core Minimal API
- Web: React 19 + Vite SPA
- Local orchestration: Aspire AppHost
- Production web hosting: S3 + CloudFront
- Production API hosting: AWS Lightsail container
- Production database: Supabase Postgres
- Auth: AWS Cognito + AWS Amplify
- Edge: Cloudflare
- Observability: Grafana Cloud

## Canonical Documents

- Human overview: [README.md](./README.md)
- Behavior and contract intent: [docs/AC.md](./docs/AC.md)
- Generated API contract: [docs/openapi/quizymode-api.json](./docs/openapi/quizymode-api.json)
- Auth setup details: [docs/infra/COGNITO_SETUP.md](./docs/infra/COGNITO_SETUP.md)
- Observability setup: [docs/infra/GRAFANA_CLOUD_SETUP.md](./docs/infra/GRAFANA_CLOUD_SETUP.md)

When docs disagree, prefer:

1. source code
2. generated OpenAPI
3. `docs/AC.md`
4. root `README.md`
5. other docs

`docs/AC.md` is the source of truth for application behavior. When behavior, workflow, authorization, contract intent, or other user-visible logic changes, update `docs/AC.md` in the same change.

## Architecture Rules

- Prefer vertical slices under `src/Quizymode.Api/Features`.
- Keep `Program.cs` thin; put service/pipeline wiring under `StartupExtensions`.
- Use explicit mappings, not AutoMapper.
- Use FluentValidation for validation.
- Use minimal APIs, not MVC controllers.
- Use primary constructors where appropriate.
- Make types `internal sealed` by default unless there is a reason not to.
- Favor explicit typing. Use `var` only when the type is obvious.
- Shared reusable code belongs in `Shared/` or `Services/`, not random feature folders.

## Auth Facts

- The SPA currently uses Amplify user-pool APIs such as `signIn`, `signUp`, `confirmSignUp`, and `fetchAuthSession`.
- The SPA stores Cognito-issued JWTs and calls the API with `Authorization: Bearer <token>`.
- The API validates Cognito JWT bearer tokens and derives admin access from Cognito group claims.
- The current main sign-in flow is not Hosted UI PKCE.

## OpenAPI Rules

- The checked-in OpenAPI artifact is [docs/openapi/quizymode-api.json](./docs/openapi/quizymode-api.json).
- It is generated from the API project at build time.
- Runtime YAML exists in development at `/openapi/v1.yaml`.
- If API surface changes, regenerate and verify the artifact.

Verification command:

```powershell
.\scripts\verify-openapi.ps1 -Configuration Release
```

## Local Run Commands

Start local stack:

```bash
cd src/Quizymode.Api.AppHost
dotnet run
```

Start frontend:

```bash
cd src/Quizymode.Web
npm install
npm run dev
```

Useful checks:

```bash
dotnet test
```

```bash
dotnet build src/Quizymode.Api/Quizymode.Api.csproj --configuration Release
```

Cognito Pre sign-up Lambda tests (`infra/cognito-presignup/`, Node 22; run when that folder changes):

```bash
cd infra/cognito-presignup
npm ci
npm test
```

## Pre-Push Verification

Before pushing, run the repo pre-push verification workflow.

If available, invoke the `qm-prepush` skill (`$qm-prepush`). Otherwise, follow the same workflow from the repo-managed skill at [`.agent-skills/qm-prepush/SKILL.md`](./.agent-skills/qm-prepush/SKILL.md).

### PR findings

`main` requires the `CodeQL` check, so a new code-scanning alert blocks the merge. A PR is not ready while it has an open code-scanning alert it introduced or an unanswered review comment (including bot findings). Fix each one, add a test where one fits, and reply on the thread with the fixing commit. Do not dismiss an alert or resolve a thread without a fix unless the owner says so. The commands are in the pre-push skill, § After the PR is open.

## Batched / Epic Issue Workflow

To move through the backlog faster, related small/medium issues are bundled into a single `epic`-labeled GitHub issue and implemented together as one branch → one PR → one production deploy, instead of one PR per issue.

- An epic issue's body has a checklist of its sub-issues and lives under the same `area:` label as its sub-issues. A sub-issue is plain text in the checklist until it is about to be refined; file it then and replace the text with `- [ ] #124`. Do not file sub-issues ahead of need.
- When asked to work an epic, implement every unchecked sub-issue on one branch/worktree, running the normal specialist pipeline (architect → ux-designer → reviewer → coder → tester → reviewer final pass) across the combined scope.
- Validate each sub-issue locally and capture evidence per sub-issue (see § Issue Closure Evidence), but hold that evidence locally or in the PR description — do not attach it to the sub-issues yet, since they are not done until production confirms them.
- Bundles execute through `qm-bundle-ship` or `qm-bundle-autopilot` with two path-disjoint lanes, integrator-only version/AC/OpenAPI edits, filtered per-issue tests, and full gates once per release.
- When a release batch or bundle is active, a session that is not the integrator pushes issue branches only. It does not open a PR to main, bump the version, or edit docs/AC.md or the OpenAPI file; it writes AC text to .qm/ac-fragments/<issue>.md. The integrator assigns AC ids and the single version at integration and checks `gh pr list --base main --state open` before opening the release PR.
- Open exactly one PR for the whole epic. Do not merge or deploy without explicit user go-ahead, same as any other change, unless an approved bundle or the standing envelope authorises it.
- After merge and production deploy: verify each sub-issue in prod, then attach the evidence to each individual sub-issue and close it, then close the epic once every sub-issue is closed.
- If production reveals a defect in scope, file a **new** issue referencing the epic by number. Do not reopen a closed sub-issue to absorb a post-deploy regression.
- Grouping principle for new epics: prefer bundling by shared functional area/feature (e.g. "same report family," "same screen") over hitting a specific issue count — 2–3 medium issues or 5–7 small ones are both fine as long as they're genuinely related.

## Issue Closure Evidence

Do not close an issue or bug until its evidence is attached to the issue itself as an `Acceptance Evidence` comment. Evidence held only locally, in a chat transcript, or in the PR description does not count.

- **Screenshots where applicable.** Any change with a visible surface (pages, components, admin screens, error states, emails rendered in a browser) must include screenshots of the verified behavior — production after deploy when the issue is closed post-deploy, otherwise the environment that was tested. Cover the states the acceptance criteria name (e.g. desktop and mobile, empty/error/success, authorized vs. redirected).
- **Other forms of evidence where screenshots don't apply.** Backend, API, data, infra, or tooling changes attach the actual output instead: test run output (command plus pass/fail summary), `curl`/HTTP request and response status/body, relevant log lines, SQL query results, or CI run links. Paste the output in fenced blocks or collapsible `<details>` sections; trim noise but never edit results.
- Mixed changes need both: screenshots for the UI part and command/log output for the rest.
- **Hosting screenshots:** `gh` cannot upload attachments, so commit images under `issue-<n>/screenshots/` on an `evidence/<topic-or-date>` branch (never `main`), push it, and link them via `https://raw.githubusercontent.com/yanis-kr/Quizymode/<commit-sha>/issue-<n>/screenshots/<file>.png` (pin the SHA so links don't break), or embed them with `![alt](url)`. Never link a local file path.
- Never include secrets, tokens, connection strings, or real users' personal data in screenshots or pasted output — crop or redact first. This repo is public: admin-area screenshots are allowed, but redact real users' emails, names, user IDs, IP addresses, user agents, and free text they submitted (feedback, comments) before capturing. Test-account data does not need redaction.
- If evidence for a criterion can't be produced (e.g. needs an admin session that isn't available), say so explicitly as BLOCKED/NOT RUN in the comment and leave the issue open or get the user's explicit OK to close.

### Verification method per AC

Every AC in `docs/AC.md` carries `[verify: <method>]`. The method decides what counts as its evidence, and an issue closes when every one of its ACs has evidence by its tagged method.

| Method | Evidence that counts | Who runs it |
| --- | --- | --- |
| `unit` | Named test(s) and the CI run that passed them (link). | CI |
| `e2e` | Named Playwright test, CI run link, and the trace and screenshot artifacts of that run. | CI |
| `api` | HTTP request, status and body, against the environment named in the comment. | Agent |
| `sql` | Read-only query (READ ONLY transaction) and its result. Never print secrets. | Agent |
| `anon-ui` | Screenshot or page text of a signed-out browser session. | Agent |
| `signed-in-prod-ui` | Named Playwright test under `playwright/prod-verify/`, the Deploy run that passed it, and its screenshots (artifact `prod-verify-<sha>`). | Deploy workflow job `prod-verify` |

- **Signed-in ACs** are proven by a green CI run with the linked E2E test, its trace and screenshots (`e2e`). Prod does not need to repeat them.
- **Prod verification is a smoke check** (version, `/health`, anonymous pages, and read-only SQL or curl where an AC needs it). It does not re-prove ACs already covered in CI.
- **ACs that only exist on a deployed site** (Cognito, media storage, email, real data) are `signed-in-prod-ui`. The coder writes a spec in `playwright/prod-verify/` with `asUser`, `asAdmin` or `asAnon` from `roles.ts`. The Deploy job `prod-verify` signs in as the test user and the test admin from repository secrets and runs it after every deploy. Agents never type or read those credentials and do not start the prod sign-in themselves; they read the job's report. A skipped test is `BLOCKED`, not evidence.
- **Prod checks that write** (upload, create, approve, withdraw) never run on a deploy. Name the spec `playwright/prod-verify/*.write.spec.ts`; it runs only in the `prod-checklist` Playwright project, started by hand with `gh workflow run "Prod release checklist"` (AC 3.29). It may create only private data owned by the test accounts and must delete it at the end. Starting it needs the same confirmation as any other production write.
- **Test titles carry the AC id.** An `e2e` or `signed-in-prod-ui` test has `AC <id>` in its title (for example `AC 7.8.4 the API accepts ...`). This is what links a test to its AC.
- **The AC gate** (`node scripts/validation/ac-gate.mjs`, AC 7.10) enforces the two rules above. CI runs it on the ACs a PR adds or edits. Run it with `--issues <n,n>` before a release: an issue that fails does not ship.
- **Evidence is generated**, not written by hand, for test-based methods: `node scripts/validation/ac-evidence.mjs --issues <n,n> --report <results.json> --run-url <CI run>` writes the `Acceptance Evidence` comment per issue from the Playwright reports of the CI `e2e` job and the Deploy `prod-verify` job. Add `api`, `sql` and `anon-ui` evidence to the same comment by hand. Close an issue only when the script reports it complete or the remaining rows have that evidence.
- **A subjective check no test can make** (visual polish, wording) goes into one checklist comment per batch, grouped by screen, with the exact steps and the expected result. The owner replies "verified" to close those issues. This is the exception, not the default.
- **Wording:** a tag never changes what an AC says. Weakening an AC to make it verifiable is not allowed; if an AC is wrong, change it in a separate, reviewed change.
- **Untagged ACs** have no method and block closure of their issue until tagged. Tag the ACs an issue touches when the issue is refined.
- **ACs at refinement, not at filing.** An issue may be filed without ACs. Before it gets `status:ready`, its body must list draft ACs, each with an intended `[verify: <method>]`, or state `No behavior change (content/chore/epic)`. Canonical ACs are written to `docs/AC.md` in the implementing PR with `(#<issue>)`; issue-body drafts are not the source of truth. Release-gate an issue with no behavior change with `ac-gate.mjs --issues <n,n> --no-ac <n>` (AC 7.10.9).

## Change Rules

- Do not hand-edit generated OpenAPI unless the generation path is broken and you are explicitly repairing it.
- For repo-managed seed item JSON under `data/seed-source/items`, keep one semantic source file per `category/nav1/nav2` when the set has 100 or fewer items, named `<category>.<nav1>.<nav2>.json`. Split larger sets into 100-item chunks using padded suffixes (`.001`, `.002`, ...), and do not use ad hoc small numbered files such as `.2.json`.
- When moving, merging, or chunking repo-managed seed items, preserve `itemId` for the same logical item and update generated registries/indexes only through the generation/repair path.
- **Seed item keyword constraints (enforced by the API):** `navigationKeyword1`, `navigationKeyword2`, and every entry in `keywords[]` must match `^[a-zA-Z0-9\-]+$` and be ≤ 30 characters. Never use full phrases, question text, or multi-word slugs that exceed 30 characters as keywords. Keep keywords short and semantic (e.g. `"piece-of-cake"` not `"make-a-mountain-out-of-a-molehill"`).
- Do not duplicate large architecture or endpoint inventories across docs.
- Root `README.md` is the canonical human/AI entry point.
- Additional README files should be minimal and local in scope.
- Keep long-lived operational or reference detail under `docs/`.
- If code changes affect application behavior, keep `docs/AC.md` up to date in the same change.
- The canonical app semantic version lives in `Directory.Build.props` as `QuizymodeVersion`. For every completed change set, bump it locally and choose the bump type intentionally: `PATCH` for fixes/internal polish without new capabilities, `MINOR` for backward-compatible features or noticeable user-visible improvements, and `MAJOR` for breaking changes or major contract/workflow shifts.
- Keep `src/Quizymode.Web/package.json` and any surfaced version displays aligned with `QuizymodeVersion` when you bump the version.
- **Exemption (owner decision 2026-11-15, #688):** a change set that touches only `data/seed-source/items/**` and `data/seed-source/_registry/**` (item content fixes) does not bump `QuizymodeVersion` and does not edit `docs/AC.md`. CI runs the API tests and skips build and deploy for it (AC 7.11.5). Release it with `ac-gate.mjs --issues <n> --no-ac <n>`. The change reaches prod only through an admin seed-sync run at the merge SHA (preview first). That is a prod database write: it needs the owner's confirmation unless the issue records approval. Any other file in the change set removes the exemption.
- After each completed change, include a short commit title suggestion in the final response.

## Agent Environment Variables

### Local database (Aspire-managed Postgres, or a local prod replica)

| Variable | Typical value |
|---|---|
| `QM_AGENT_LOCAL_PGHOST` | `localhost` |
| `QM_AGENT_LOCAL_PGPORT` | `55432` |
| `QM_AGENT_LOCAL_PGDATABASE` | `quizymode` |
| `QM_AGENT_LOCAL_PGUSER` | `postgres` |
| `QM_AGENT_LOCAL_PGPASSWORD` | *(secret — never print)* |
| `QM_AGENT_LOCAL_PGSSLMODE` | `disable` |

These point at the local Postgres instance. The port may differ per machine and Aspire session.

### Local test user (Cognito account for automated flows)

| Variable | Value |
|---|---|
| `QM_AGENT_USER_TEST_UID` | `test-user@quizymode.com` |
| `QM_AGENT_USER_TEST_PWD` | *(secret — never print)* |

### Production database

| Variable | Purpose |
|---|---|
| `QM_AGENT_SUPADB_CS` | Default agent login: dedicated `qm_agent` role on the production DB (read/write DML on `public`, no DDL, session pooler) |
| `QM_AGENT_PROD_PG_CS` | The app's own `postgres` login, copied from SSM `/quizymode/prod/ConnectionStrings/PostgreSQL`. Only for tasks that need the app's rights |

Use `QM_AGENT_SUPADB_CS` unless a task needs more. Rotate either password, and keep these variables (and SSM for the prod login) in step, with the `qm-rotate-db-credentials` skill (`scripts/db/rotate-agent-credentials.ps1`). Variables are User-scope: restart shells after a rotation.

### Rules

- Never print secret values. Redact passwords, tokens, and connection strings from all output.
- Treat `QM_AGENT_SUPADB_CS` and `QM_AGENT_PROD_PG_CS` as production-sensitive. Default to read-only queries unless the user explicitly authorizes writes.
- Do not authenticate with the API container's own AWS credentials from the Lightsail environment. Read SSM with the owner's own AWS CLI profile.
- Prefer local repro over production whenever feasible.
- Do not execute writes against production without explicit user confirmation, unless the bundle's authorization block or the standing envelope grants the test-data writes it names.
- Store database snapshots, audits, and generated SQL outside the repo.

## What Agents Should Optimize For

- Minimize duplicated documentation.
- Prefer updating canonical files over adding new ones.
- Verify code and contract changes, not just prose.
- Keep outputs concise and decision-oriented.

## Content quality ledger (#726)

Seed reviews are recorded in `data/seed-source/_registry/quality/` and only count as evidence when the quote is in the cached source text. See `docs/content-quality.md`. Fetched source text is never committed (`.cache/content-quality/` is git-ignored).
