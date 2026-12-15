# API performance tests (k6)

Repeatable, read-only API performance tests built on [Grafana k6](https://k6.io) (open source). They measure response
latency (p50/p95/p99), throughput, HTTP/transport/content error rates and the highest sustained load step observed for a
defined, versioned workload. Interpretation of results and optimisation hypotheses live in [FINDINGS.md](FINDINGS.md);
measured runs are recorded in [BASELINES.md](BASELINES.md). Acceptance criteria: AC 7.20 in `docs/AC.md` (#998).

## What runs

`Run-PerfTest.mjs` is the single implementation (`Run-PerfTest.ps1` is a thin wrapper, the GitHub workflow calls the same
file). It validates the input and guards (no traffic), verifies the fixture manifest, probes `/health`, provisions the local
fixtures, then runs k6 (`k6/main.js`) and writes `summary.json` and `summary.md` (allowlisted fields only).

| File | Purpose |
|---|---|
| `lib/config.mjs` | profiles, input validation, target allowlist, production guard, thresholds |
| `lib/fixtures.mjs`, `fixtures/manifest.json` | fixture manifest (the `data/seed-dev` seed), verified against `data/seed-source` before traffic; local setup |
| `lib/report.mjs` | allowlisted reports and secret redaction |
| `k6/catalog.js`, `k6/checks.js` | versioned workload and pure content checks (also unit tested in Node) |
| `k6/scenarios.js`, `k6/main.js` | the k6 script |

Workload (v2): `GET /categories`, `/taxonomy`, `/featured`, `/items` (page sizes 10, 25, 50; category, navigation and
keyword filters; `isRandom=true`), `/items/{id}`, `/search`, `/collections/discover`, `/collections/{id}`, the public
collection's items, `GET /daily-questions` with two full 1,067-character `seen` and `answered` lists (200 id suffixes each) and the authenticated `GET /collections` as `perf-user`. Smoke adds one `pageSize=150` probe (the large-page
limiter only counts pages above 100: 60 per 10 minutes). No analytics or mutation routes are called by the measured workload.
Bump `WORKLOAD_VERSION` in `k6/catalog.js` whenever the workload changes, and only compare runs of the same version.

## Profiles and inputs

| Profile | Executor | Purpose |
|---|---|---|
| `smoke` | one VU runs the whole sequence once, paced by `--rate` (requests per second) | correctness probe: status, shape, fixture content |
| `baseline` | `constant-arrival-rate`: `--rate` iterations/s for `--duration`, up to `--vus` VUs | fixed, comparable regression run |
| `load` | one `constant-arrival-rate` run per step in `--steps` (iterations/s), each `--step-duration` | bounded steps, reports the highest step that met its thresholds |

Options: `--profile`, `--target`, `--vus`, `--rate`, `--duration` (`90`, `90s`, `2m`), `--steps 5,10,15,20`, `--step-duration`,
`--p95-ms` (per-scenario p95 threshold), `--error-rate`, `--max-requests`, `--run-id`, `--out-dir`, `--k6 <path>`,
`--rate-limits-raised`, `--validate-only` (guards only, no requests). Unknown options are rejected.

VUs versus arrival rate: `baseline` and `load` use an open model (a fixed arrival rate), so latency growth does not slow the offered
load. k6 reuses up to `--vus` VUs; if every VU is busy when an iteration is due, k6 skips it and counts a **dropped iteration**.
The report shows the **requested** rate next to the **achieved** requests/s and the dropped-iteration count; dropped iterations
above 1% fail a threshold, because the generator or target could not keep up and the run is no longer the requested workload.
Keep the same profile, rate, duration, VU limit, thresholds and workload version for regression comparisons.

Rate limits: the workload must stay inside the existing limiters, per partition (one IP for anonymous reads): global 2400/min,
search 120/min, large pages 60/10 min. The launcher rejects a run whose iteration rate exceeds 80% of the global limit or whose
search share exceeds 80% of the search limit (about 23 iterations/s at the current weights). On a **disposable** stack the global
limit can be raised (`RateLimits__Global__PermitLimit`, as `performance.yml` does) and `--rate-limits-raised` passed. The search
limit (`RateLimits:Search`, default 120 per 60 s) is honoured only when the API runs in the Development environment; Production and
every other environment ignore it. On a disposable Development stack set `RateLimits__Search__PermitLimit` and pass the same value as
`--search-limit <per minute>` (never accepted against production); without it a search share above 80% of 120/min is rejected.

Thresholds (defaults): p95 per scenario (smoke 1500 ms, baseline 800 ms, load 1000 ms), HTTP/transport error rate (smoke 0, others 1%),
content failures always 0, at least one sample for every scenario, dropped iterations at most 1%. Baseline, load and production runs
abort early on a sustained latency or error breach. A run with no required samples fails (exit 4 when k6 exits 0).

Exit codes: the k6 exit code when k6 fails (99 threshold, 108 script abort), 2 rejected input or guard (before any request),
3 setup, fixture, k6 or health failure, 4 no samples.

## Install and run (PowerShell)

1. Install k6 2.4.0 (the version CI pins): `winget install --id GrafanaLabs.k6 --version 2.4.0` (Windows),
   `brew install k6` or the [release archive](https://github.com/grafana/k6/releases/tag/v2.4.0). Node 22+ is required.
2. Start a disposable Development stack with the DevTest scheme (never point it at a shared database):

   ```powershell
   docker run -d --name qm-perf-pg -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=quizymode -p 5432:5432 postgres:16
   $env:ASPNETCORE_ENVIRONMENT = 'Development'
   $env:Authentication__DevTest__Enabled = 'true'
   $env:ASPNETCORE_URLS = 'https://127.0.0.1:8082'
   $env:ConnectionStrings__PostgreSQL = 'Host=127.0.0.1;Port=5432;Database=quizymode;Username=postgres;Password=postgres'
   dotnet run --no-launch-profile --project src/Quizymode.Api/Quizymode.Api.csproj -c Release
   ```

   Setting `ConnectionStrings__PostgreSQL` explicitly stops a user-secrets connection string from pointing the run at another database. Use `127.0.0.1`, not `localhost`, for the database and for `--target` on Windows: `localhost` tries IPv6 `::1` first and stalls about 2 s before falling back, which produced spurious early aborts on the abort-on-fail p95 thresholds.
3. Run:

   ```powershell
   ./tests/performance/Run-PerfTest.ps1 --profile smoke --target https://127.0.0.1:8082
   ./tests/performance/Run-PerfTest.ps1 --profile baseline --target https://127.0.0.1:8082 --rate 10 --duration 2m
   ./tests/performance/Run-PerfTest.ps1 --profile load --target https://127.0.0.1:8082 --steps 5,10,15,20 --step-duration 30s
   ```

   Reports land in `tests/performance/results/<run-id>/` (git-ignored) unless `--out-dir` is given. Run smoke first as the
   warm-up, then record baselines (see BASELINES.md).

The launcher creates `perf-user`'s private fixture collection and flags `perf-user` internal through the DevTest admin identity
`perf-setup-admin`, outside the measured workload. The same setup builds the daily pool (it overwrites the five starter-quiz slot assignments and does not restore them, so run it only against a throwaway database, and the launcher prints a warning): about 1,000 public items in five admin-owned private collections assigned to the five starter slots (`PUT admin/starter-quiz/slots/{slot}`), so `daily_questions` has a real pool; the measured workload only reads (`GET /daily-questions`). Against production the entry uses 40 + 40 manifest item ids instead (read-only, inside the unchanged request ceiling). DevTest exists only in a Development host with
`Authentication:DevTest:Enabled=true`.

## GitHub Actions

`.github/workflows/performance.yml` runs only on `workflow_dispatch`: never on push, pull request, release, deploy or schedule, and
nothing depends on it. It starts a runner-local Postgres and API (as the `e2e` job in `ci.yml` does, without Playwright or Vite),
installs k6 2.4.0 with a checksum check, runs the launcher and uploads `summary.json` and `summary.md` with `if: always()`.
The k6 exit status fails the job. Once the workflow is on the default branch:

```bash
gh workflow run performance.yml -f profile=smoke
gh workflow run performance.yml -f profile=baseline -f rate=10 -f duration=2m -f p95_ms=800
gh workflow run performance.yml -f profile=load -f steps=5,10,15,20 -f step_duration=30s
gh workflow run performance.yml -f profile=smoke -f p95_ms=1        # deliberate threshold failure
gh run list --workflow performance.yml --limit 5
gh run download <run-id> -n perf-summary-<run-id>-1
```

Or use Actions, Performance (k6), Run workflow. Hosted runners are shared and noisy: compare baselines recorded on the same runner
class, and treat the first run after a cold start separately.

## prod-stress profile (explicit opt-in, authorized stepped production run)

A separate, self-contained path (`lib/prod-stress.mjs`, no k6) for finding the first degraded step on production. It targets only the
exact origin in `STRESS_APPROVALS` and does not change `APPROVALS.production`, so smoke production stays blocked. It reads nothing from
the environment: both flags are mandatory and there is no env bypass. Anonymous `GET`s only (categories, taxonomy, featured, items with
page sizes 10/25/50 and random, item by id, collections discover); never `/search`, auth, mutation or analytics routes. Pre-flight is
3 requests (`/health` must be Healthy, `/categories`, one `/items` page to learn a category and item ids). Steps default to
5,10,15,20,25,30 requests/s for 60 s each: 300+600+900+1200+1500+1800 = 6300 workload requests, 6303 including pre-flight (the enforced
ceiling). The top step is 1800/min, 75% of the 2400/min per-IP global limit. Abort on the first 429, 5xx, transport error, 401/403 or an
unexpected status, or p95 above `--p95-ms` (default 1000). The report lists the UTC window (for Grafana), highest passing step, first
degraded step and abort reason. Exit: 0 all steps passed, 1 aborted, 2 rejected, 3 pre-flight failed.

```powershell
./tests/performance/Run-PerfTest.ps1 --profile prod-stress --target https://container-service-1.g3tzw2psg9dm4.us-east-1.cs.amazonlightsail.com --allow-production-stress --run-id stress-20261205a --confirm-run-id stress-20261205a --acknowledge-supabase-egress --egress-budget-mb 200
```

Add `--validate-only` to check the guards without sending anything: it prints the planned request count, the byte budget and the
egress note. Rehearse against a local API first by changing `--target`.

### Supabase egress (Free plan)

Production runs on the Supabase Free plan: 5 GB of egress per billing cycle. A project over quota can be restricted, and its
requests then return HTTP 402, which takes the whole site down, not just the test. The 2026-12 cycle used about 5.6 GB (112%), with a
daily peak near 1.1 GB, and prod-stress is the only high-volume production traffic (#1029).

- A non-local target is rejected (exit 2, zero requests) unless both `--acknowledge-supabase-egress` and `--egress-budget-mb <1..500>`
  are passed (MB = 1,000,000 bytes). No environment variable stands in for either. Local targets need neither.
- The runner counts response bytes (status line, headers and body) per step and for the run. When the total reaches the budget it
  aborts at once with reason `egress-budget` (the step is reported as `aborted`, not degraded). `summary.json` and `summary.md` show
  bytes per step, pre-flight bytes and the total.
- Client bytes only approximate Supabase egress: what the API reads from the database differs from what it returns to the client,
  and Supabase counts database, pooler and storage egress separately. Treat the budget as a guard, not a measurement.
- Before a run, open Supabase Dashboard, Usage, and check the cycle's egress so far and the days left. Do not run in the last week of
  a cycle or when the cycle is already above about 60%. After the run, check Usage again and record both readings in FINDINGS.md.
- Prefer non-production targets: the local Aspire stack (`--target https://localhost:8082`) or the runner-local `performance.yml`
  workflow (which has no production option, AC 7.20.9). Use production only when the question needs production.

## Production guardrails (production is DISABLED)

`lib/config.mjs` allows production only as an opted-in `smoke` run (`--allow-production`) with an exact approved HTTPS origin, no
redirects, 1 VU, at most 1 request per second, 60 seconds, a hard ceiling of 60 requests including the health probe, fixed
thresholds that abort on the first breach, no k6/threshold/insecure overrides, and a short-lived Cognito bearer token for a
pre-provisioned non-admin account in `PERF_BEARER_TOKEN` (missing token: exit 2 before any request). The approved-origin list and the
four prerequisite flags are constants in `APPROVALS`; today the list is empty, so any production target is rejected as unknown.
Before enabling production, verify and then record each prerequisite: the account is flagged internal; its email is covered by
`AuditLogs:ExcludedEmails` (#977); synthetic traffic stays out of audience reports (ordinary-traffic control on an isolated
stack); read-only production configuration evidence. Any Actions production path additionally needs a protected environment with
maintainer approval and serialized dispatches. Unexpected 401/403, 429 or availability failures stop production traffic at once.
The API now exposes the deployed version (#1007): every response of `GET /health` and `GET /alive` that passes
the host filter carries `X-Quizymode-Version` (major.minor.patch, no build metadata), including the startup gate's 503. A request
the host filter refuses (for example `/alive` on an unlisted host) gets 400 with no header, because the host check runs first
(AC 7.12.13). That is the deployed-version
probe a production run can use, but it is not wired into the launcher and production smoke stays disabled: the approved-origin
list is still empty and enabling production remains the separate enablement work above.

## Traffic classification

Every request sends `User-Agent: ... QuizymodeE2E/k6` (recognised by `TrafficClassifier`, so hits are `automated`) and
`X-Run-Id: <run id>` (the run id is `perf-<UTC time>-<random>` or `--run-id`, limited to `[A-Za-z0-9._-]` and 40 characters). The
authenticated user-upsert middleware still runs on `GET /collections`; `perf-user` is flagged internal, which excludes it from
analytics reports. Operational telemetry (Grafana, logs) still sees the traffic, which is what correlation in FINDINGS.md relies on.

## Audit-report exclusion

Internal-user exclusion (analytics) works from the `perf-user` flag the setup sets. The admin audit-report exclusion is a separate
mechanism: it needs a configured email in `AuditLogs:ExcludedEmails` (#977). The DevTest identity `perf-user` has no email, so on the
isolated stack its activity appears in audit logs unless that setting covers it; for a real account (production), the email must be
configured and verified first. See [EVIDENCE.md](EVIDENCE.md) for the classification evidence recorded so far.

## Tests

```bash
node --test scripts/tests/perf-config.test.mjs scripts/tests/perf-runner.test.mjs
```

The tests use a fake k6 executable and a fake local API (zero outbound requests on rejection); one test runs the real k6 against
the fake API when k6 is installed.
