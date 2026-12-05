# Performance findings (template)

Separate from the usage guide on purpose: this document records what the measurements show and what to do about it. Nothing
below is a finding until a run ID, a UTC window and evidence are filled in. Every hypothesis is **unmeasured** until then.

## How to correlate a k6 run with server telemetry

Every request carries `X-Run-Id` and a `QuizymodeE2E/k6` user agent. `summary.json` has the run ID and the UTC window
(`window.startUtc`, `window.endUtc`). Use that window (pad by one minute) in each tool:

1. **Grafana** (query the real Loki/Prometheus datasource UIDs with the datasource list first): HTTP request duration and error
   rate for the window, request logs filtered by the run ID or user agent token `QuizymodeE2E/k6`, traces for the slowest
   scenario, and the .NET runtime metrics (GC pauses, thread pool queue length, exceptions, connection pool). Compare the
   server-side p95 per route with the k6 per-scenario p95; a large gap points at the network or the generator.
2. **Lightsail container service**: CPU and memory utilisation for the window, container restarts and deployment events (a deploy
   inside the window invalidates the run). Note the service power and scale.
3. **Supabase**: Query Performance (slowest and most frequent queries in the window), connection pool utilisation (the API uses a
   small `MaxPoolSize`), slow query log, database CPU/memory, egress.
4. Record unavailable telemetry explicitly ("not available: reason") instead of leaving a gap.

Non-production runs against a disposable local stack have no Grafana, Lightsail or Supabase telemetry; use API logs and
`dotnet-counters`/`dotnet-trace` locally and say so.

## Hypotheses to test (all unmeasured)

| # | Hypothesis | Measure with | Status |
|---|---|---|---|
| H1 | `/search` runs three GIN queries per call and dominates p95 at its 120/min limit | per-scenario p95 for `search` vs others; Supabase slow queries | unmeasured |
| H2 | Filtered and random `/items` reads (category + nav + keyword, `isRandom=true`) have poor query plans as the table grows | `EXPLAIN (ANALYZE, BUFFERS)` of the generated SQL; p95 of `items_*` | unmeasured |
| H3 | Larger pages (`items_p50`, `items_large`) scale latency with page size through item mapping and keyword loading | p95 by page size | unmeasured |
| H4 | The authenticated user-upsert middleware adds a write to every authenticated GET | `my_collections` vs `collections_discover` p95; write counts in Supabase | unmeasured |
| H5 | The database connection pool (`MaxPoolSize=5` locally) is the first saturation point under load | load step where dropped iterations or p95 jump; pool utilisation | unmeasured |

## Findings

Copy this block per supported finding.

```
### F<n>: <title>
- Runs: <run IDs>, window <UTC start> to <UTC end>, app <version>/<commit>, k6 <version>, profile <profile>
- Observed evidence: <numbers from summary.json and Grafana/Lightsail/Supabase, with links>
- Interpretation: <what limits the result, and what was ruled out>
- Proposed follow-up: <optimisation or next measurement, as a new issue>
```

No findings yet.
