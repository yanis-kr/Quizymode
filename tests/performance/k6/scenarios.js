// k6 workload runner: one request per iteration (baseline, load) or the whole sequence once (smoke).
// Reads only; never calls analytics or mutation routes. Response bodies are classified in memory and never logged.
import http from "k6/http";
import exec from "k6/execution";
import { sleep } from "k6";
import { Counter } from "k6/metrics";
import { buildRequest, entriesFor, pickEntry, toQueryString } from "./catalog.js";
import { classify } from "./checks.js";

// Failure classes are counted separately: transport (no response), HTTP (unexpected status), content (HTTP 200, wrong data).
export const failTransport = new Counter("perf_fail_transport");
export const failHttp = new Counter("perf_fail_http");
export const failContent = new Counter("perf_fail_content");

const PRODUCTION_STOP = new Set([0, 401, 403, 429]);

export function makeRunner(cfg, authHeader) {
  const entries = entriesFor(cfg.profile, { production: cfg.production });
  const fx = { ...cfg.fixtures, runtime: cfg.runtime };
  let sent = 0;

  function abort(reason) {
    console.error(`PERF_ABORT:${reason}`);
    exec.test.abort(`perf-abort ${reason}`);
  }

  function call(entry, n) {
    if (sent >= cfg.maxRequests) abort("request-ceiling");
    sent += 1;
    const req = buildRequest(entry, fx, n);
    const headers = { Accept: "application/json", "X-Run-Id": cfg.runId };
    if (entry.auth) headers.Authorization = authHeader;
    const res = http.get(`${cfg.baseUrl}${req.path}${toQueryString(req.query)}`, {
      headers, redirects: 0, tags: { endpoint: entry.key }, responseCallback: http.expectedStatuses(200),
    });
    const result = classify(entry, res.status, res.body, req, fx);
    const tags = { endpoint: entry.key };
    if (result.cls === "transport") failTransport.add(1, tags);
    else if (result.cls === "http") failHttp.add(1, tags);
    else if (result.cls === "content") failContent.add(1, tags);
    if (cfg.production && (PRODUCTION_STOP.has(res.status) || res.status >= 500)) abort(`production-status-${res.status}`);
  }

  return function run() {
    if (cfg.profile === "smoke") {
      entries.forEach((entry, i) => {
        call(entry, i);
        sleep(1 / cfg.inputs.rate);
      });
      return;
    }
    const n = exec.scenario.iterationInTest;
    call(pickEntry(entries, n), n);
  };
}
