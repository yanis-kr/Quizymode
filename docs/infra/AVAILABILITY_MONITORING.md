# Availability monitoring (#1055)

Quizymode has two external health checks (Grafana Cloud Synthetic Monitoring) and four alert rules. They exist because request metrics cannot see a total outage (finding of the #1053 report), so time-based availability had no source.

## What exists

| Piece | Where | Notes |
|---|---|---|
| Check `quizymode-api-health` | `infra/grafana/synthetic-checks.json` | `GET {API}/health`, expects 200 and body `Healthy` |
| Check `quizymode-web` | same file | `GET https://www.quizymode.com/`, expects 200 and the `<div id="root"` app shell |
| Alert rules `qm-avail-1` to `qm-avail-4` | `infra/grafana/availability-alerts.rules.yml` | group `quizymode-availability`, folder `Quizymode`, email contact point `quizymode-support` |
| Apply workflow | `.github/workflows/grafana-alerts.yml`, input `group=availability` | modes `dry-run`, `check`, `apply` |

Alerts: `QuizymodeApiProbeFailing` and `QuizymodeWebProbeFailing` (critical: every probe location failed for 5 minutes), `QuizymodeApiServerErrors` (warning: over 5 percent of API responses are 5xx for 5 minutes), `QuizymodeProbeMetricsAbsent` (warning: a check stopped reporting for 15 minutes, so the probe alerts cannot fire).

## Cost

Test executions = probes x checks x (43,200 minutes / frequency in minutes). Two checks, two probe locations, every 3 minutes: 2 x 2 x 14,400 = **57,600 executions per 30-day month** (59,520 in a 31-day month), one execution per probe run (each takes under a minute). The free allowance is 100,000 included check executions per month (`grafanacloud_org_sm_included_check_executions`); the billable counter `grafanacloud_org_sm_billable_check_executions` must stay at 0. Verified 2026-12-13 in the stack's usage metrics: included 100,000, billable 0. The two checks add about 136 active series to the stack's 1,762. Do not raise the frequency or add probe locations without redoing this sum: at 1 minute from 2 locations the total would be 172,800, above the allowance.

## One-time setup (owner)

1. In Grafana Cloud open Synthetics and initialize Synthetic Monitoring if the home page asks (the plugin is installed, but its backend returned an error to the API on 2026-12-09, so it is probably not initialized yet). Initializing creates the SM access token inside Grafana; nothing goes in the repo.
2. Create the two checks from `infra/grafana/synthetic-checks.json` (type HTTP, job name exactly as listed, the same target, frequency, timeout, valid status and body regexp, the two probe locations).
3. Wait about 10 minutes, then confirm `probe_success{job="quizymode-api-health"}` and `probe_success{job="quizymode-web"}` return 1 in Explore.
4. Run the "Grafana alert rules" workflow with `group=availability`, `mode=dry-run`, read the diff, then `mode=apply`, then `mode=check` (must pass). Apply the rules after the checks exist, otherwise `QuizymodeProbeMetricsAbsent` fires.

## Time-based availability for a period

Probe success ratio across both locations (use the web check for the frontend and the API check for the API):

```promql
avg_over_time(max(probe_success{job="quizymode-api-health"})[30d:1m])
```

Grafana Cloud metrics keep about 13 days on this stack, so run the query at least every 10 days and record the result (for example in the #1053-style report); a 30-day figure needs the recorded values, not one query. Treat a result as an estimate: 3-minute probes cannot see an outage shorter than the interval.

## When an alert fires

1. Open `https://www.quizymode.com/` and `{API}/health` yourself. If both answer, it is probably a probe-location problem; check the other location in Synthetic Monitoring.
2. API down: Lightsail console, container service deployment state and logs (the deployments list shows `FAILED` or `ACTIVATING`); `docs/infra/LIGHTSAIL.md`. A very recent deploy points to the deploy; roll back with the `Rollback` workflow.
3. Web down: CloudFront distribution status, S3 bucket, and the last `deploy-ui` job (`docs/infra/S3_CLOUDFRONT.md`).
4. 5xx rate: Grafana logs for the 5xx routes, database connection pool errors (Supabase), and recent deploys.
5. `QuizymodeProbeMetricsAbsent`: the check was disabled, renamed or deleted, or Synthetic Monitoring is down; restore the check with the exact job name.

Verification of the alerts without taking production down: temporarily point a copy of a check at a path that returns 404 on a non-production target, or use `promtool test rules infra/grafana/tests/availability-alerts.test.yml` (runs in CI).
