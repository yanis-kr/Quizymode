# Measured baselines

Findings and optimisation hypotheses are in [FINDINGS.md](FINDINGS.md) (correlation steps for Grafana, Lightsail and Supabase). How to run: [README.md](README.md).

Scope: every number below was measured on one **local Debug stack** (disposable Development API and Postgres on the same machine as the k6 generator). It says nothing about production or any hosted environment, and production is not measured (it is disabled, see README.md). Compare only runs with the same workload version (v1), profile, rate, duration, VU limit and thresholds.

Artifacts: `summary.json` and `summary.md` for each run exist only as gitignored local files under `tests/performance/results/<run-id>/` on the machine that ran them. They are not published and there are no artifact links. The figures below are copied from those files.

## Environment (all runs)

| Field | Value |
|---|---|
| UTC window | 2026-12-05 15:05Z to 15:25Z |
| App version / commit | 3.230.0 on commit 80867ced, dirty working tree (this change set uncommitted) |
| k6 / Node | k6 2.4.0 / Node 25.2.1 |
| Generator and target host | one machine: Intel i5-10210U, 8 logical CPUs, 15.8 GB RAM, Windows 11 (k6 and the API shared it) |
| Target build | Debug build, Development environment, DevTest scheme on, `https://127.0.0.1:8082` (local TLS, verification skipped) |
| Database | Postgres 16.16 in Docker on the same host |
| Seed | `seed-dev:be524dc13512` (`fixtures/manifest.json`) |
| Dataset in the DB | 69 items, 12 categories, 5 collections (1 public fixture collection, `perf-user`'s private fixture collection and 3 automatic Default Collections). The manifest's 5 categories are the fixture's checked subset, not the database total |
| Workload / thresholds | workload v1; per-scenario p95 under 800 ms (baseline) or 1000 ms (load), error rate 1%, content failures 0, dropped iterations at most 1% |
| Auth mix | 14 anonymous read scenarios and 1 authenticated scenario (`my_collections`, `GET /collections` as DevTest `perf-user`, non-admin, flagged internal in setup); about 6.5% of requests are authenticated |
| Warm-up | a smoke run at 15:17Z, immediately before the baselines, on an API that had already served earlier runs (not freshly started) |

## Smoke (`smoke1`, 15:05Z, cold first pass)

16 requests in one sequence (including the pageSize 150 probe), 0 transport, HTTP and content failures. Single cold requests: 11 to 125 ms (`items_p10` 124.8 ms, `categories` 99.0 ms, `items_p50` 11.3 ms). One sample each, so no percentile meaning.

## Baseline runs (10 iterations/s, 2 minutes, up to 50 VUs, 0 dropped iterations)

| Run | Window (UTC) | Requests | Achieved/s | Failures (transport / HTTP / content) | Dropped | VUs seen |
|---|---|---|---|---|---|---|
| `baselineA1` | 15:17:20 to 15:19:20 | 1200 | 10.00 | 0 / 0 / 0 | 0 | 5 |
| `baselineA2` | 15:19:20 to 15:21:20 | 1201 | 10.01 | 0 / 0 / 0 | 0 | 5 |

Per-scenario latency in ms (A1 / A2 as p50, p95, p99; requests in brackets):

| Scenario | A1 p50 | A1 p95 | A1 p99 | A2 p50 | A2 p95 | A2 p99 | Requests A1 / A2 |
|---|---|---|---|---|---|---|---|
| categories | 4.6 | 10.57 | 11.17 | 4.7 | 10.52 | 11.93 | 112 / 112 |
| taxonomy | 12.59 | 23.84 | 27.8 | 14.17 | 26.58 | 27.92 | 56 / 56 |
| featured | 16.33 | 26.15 | 27.61 | 17.22 | 26.52 | 29.11 | 56 / 56 |
| items_p10 | 11.89 | 22.05 | 23.66 | 11.29 | 21.5 | 22.04 | 140 / 140 |
| items_p25 | 14.24 | 23.06 | 24.01 | 11.12 | 22.48 | 23.25 | 84 / 84 |
| items_p50 | 13.2 | 22.39 | 23.55 | 11.93 | 22.41 | 23.75 | 56 / 56 |
| items_nav | 17.43 | 25.4 | 30.4 | 16.09 | 27.44 | 29.46 | 84 / 84 |
| items_keyword | 15.19 | 28.07 | 29.81 | 14.71 | 26.62 | 28.58 | 84 / 84 |
| items_random | 15.59 | 24.69 | 28.6 | 13.26 | 25.26 | 26.93 | 84 / 84 |
| item_by_id | 11.45 | 20.09 | 42.93 | 9.16 | 17.05 | 20.56 | 132 / 133 |
| search | 8.73 | 16.44 | 19.26 | 7.91 | 13.38 | 14.57 | 78 / 78 |
| collections_discover | 16.25 | 27.74 | 33.05 | 18.61 | 31.25 | 33.41 | 52 / 52 |
| collection_detail | 25.53 | 32.92 | 36.43 | 21.11 | 36.39 | 37.44 | 52 / 52 |
| collection_items | 14.93 | 26.74 | 26.86 | 14.28 | 25.01 | 27.84 | 52 / 52 |
| my_collections | 15.86 | 26.47 | 29.27 | 16.24 | 27.58 | 31.71 | 78 / 78 |

Like-for-like comparison: the two runs agree. Request counts differ by one (item_by_id, from the fixed iteration count), every scenario p95 is within about 5 ms across runs (largest gap: `collection_detail` 32.9 vs 36.4 ms, `taxonomy` 23.8 vs 26.6 ms), and every p95 is far below the 800 ms threshold. A p95 of 10 to 36 ms on a shared-host Debug build is the local noise floor, not a performance claim.

## Bounded load steps (`loadA1`, 15:21:34 to 15:23:34, steps 5/10/15/20 per second, 30 s each, up to 100 VUs)

| Requested/s | Achieved/s | Requests | Dropped | Met thresholds |
|---|---|---|---|---|
| 5 | 5.03 | 151 | 0 | yes |
| 10 | 10.03 | 301 | 0 | yes |
| 15 | 15.02 | 451 | 0 | yes |
| 20 | 20.00 | 600 | 0 | yes |

Highest step meeting thresholds: **20/s**. The run **reached its configured ceiling before saturation**: no failures of any class, no dropped iterations, at most 10 VUs in use. The ceiling is set by the launcher, not by the stack: the hard-coded search limiter (120/min) caps this workload at about 23 iterations/s, so steps 25 and 30 were rejected before any traffic (exit 2, rate-limit guard) and the saturation point of the stack is not measured. A load result at 20/s on this laptop-class local stack must not be read as a capacity number.

## Earlier aborted attempts

Four earlier baseline attempts (`baseline1` to `baseline4`, plus `aborted-localhost-baseline1`) ended in `threshold-abort` (k6 exit 99) within the first seconds, each on a different scenario's p95 (`items_keyword`; `items_nav` and `items_p50`; `featured` and `taxonomy`; `item_by_id`). Cause: they targeted `localhost`, and on Windows the first connection attempt to an IPv6 `::1` that nothing listens on stalls for about 2 s before falling back to IPv4. Those stalls pushed isolated requests over the abort-on-fail p95 threshold. The accepted runs target `127.0.0.1`, which avoids it (README step 2). The attempts carry no baseline meaning and their summaries are not used above.

## `daily_questions` (workload v2, #1109 AC9)

Workload v2 adds `GET /daily-questions` with two full 1,067-character lists (`seen` and `answered`, 200 four-byte id suffixes each, 40 per slot, real pool ids). The launcher setup (Development stack only) creates 1,000 public items in five admin-owned collections and assigns them to the five starter slots; the measured workload only reads. Numbers from v1 runs above are not comparable with v2 runs.

| Field | Value |
|---|---|
| Run | `d1109base3`, baseline 10/s for 2 minutes, UTC 2026-12-15 21:10:03 to 21:12:04 |
| Stack | disposable fresh Postgres 16 in Docker plus the Release API at 3.251.0 (worktree of #1109), same laptop-class machine as above, `https://127.0.0.1:8083`, DevTest scheme |
| Dataset | 1,083 items (83 seed items plus the 1,000-question pool, 200 per slot) |
| Result | status passed, 1,199 requests, 0 transport, HTTP and content failures, 1 dropped iteration |
| `daily_questions` | 52 requests, p50 17.56 ms, **p95 57.45 ms**, p99 96.57 ms (AC target: p95 under 500 ms) |

Run on a database that had already received several earlier pool setups (about 4,600 items, each setup adds 1,000), `featured` went to a 3 to 6 s p95 and aborted the baseline on its own 800 ms threshold. That is not a `daily_questions` result; each run should start from a fresh database (each setup adds another 1,000 items) and the `featured` growth with item count is worth its own finding.
