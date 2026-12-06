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

## Measured: production stepped read test (run stress-20261205a)

Window 2026-12-05T17:27:11Z to 17:32:04Z. Profile `prod-stress`: anonymous GETs, no search, 60 s steps at 5/10/15/20/25 req/s, one client IP. Target: production API (Lightsail container-service-1).

| Step req/s | Requests | p50 ms | p95 ms | p99 ms | Result |
|---|---|---|---|---|---|
| 5 | 300 | 56 | 195 | 288 | passed |
| 10 | 600 | 51 | 210 | 315 | passed |
| 15 | 900 | 67 | 201 | 249 | passed |
| 20 | 1200 | 86 | 231 | 284 | passed |
| 25 | 1231 (aborted) | 330 | 1248 | 2267 | p95 breach, 0 errors |

Highest passing step: 20 req/s. Latency knee: between 20 and 25 req/s. No errors, no 429s.

### Server-side correlation (Grafana, 60 s samples, approximate alignment)
- **DB pool:** `db_client_connection_count` rose 1 -> 5 and reached the pool maximum (`db_client_connection_max` = 5) at about 17:31:30Z, the start of step 5. `npgsql_pending_requests` hit 2 and thread-pool queue length 1 at the same time. Pool exhaustion coincides with the p95 breach.
- **Queries per request:** DB operations per minute were about 3.1k at 10/s, 4.5k at 20/s and 5.9k at 25/s: roughly 3.5 to 4 queries per HTTP request.
- **Mean DB operation time:** about 10 ms at 10/s, 12 ms at 20/s, 16 ms at 25/s, then about 41 ms in the following minute as the pool saturated.
- **CPU:** process CPU stayed at roughly 15-18% of one core (2 cores available) at 20 to 25 req/s. The API is not CPU-bound.

### Interpretation (supported, not yet proven)
The bottleneck is the database path, not the app CPU: a Npgsql pool capped at 5 connections combined with about 4 queries per request. Past about 20 req/s requests queue for a connection and latency climbs sharply with no errors.

### Follow-ups to evaluate (hypotheses until measured)
1. Raise the Npgsql max pool size, checking the Supabase pooler and connection limits first.
2. Reduce queries per request (batching, caching of taxonomy/categories/featured, which are near-static). **Done in part (#1005):** anonymous `GET /categories` (no search), anonymous `GET /taxonomy` and `GET /featured` are cached for 60 s per process (AC 8.5). Pool size stays 5; see `docs/infra/SUPABASE.md` § Pool size recommendation. The owner re-runs `prod-stress` after release (with the #1029 egress guard) and records the result here.
3. Check the Supabase Query Performance and pool dashboards for the same window (not available to this run).
4. Re-run the same `prod-stress` profile after each change and compare steps like for like.

Caveats: single client IP, 60 s steps, status and latency only (no content checks), client latency includes TLS and network from the test machine, Supabase-side telemetry not inspected.
