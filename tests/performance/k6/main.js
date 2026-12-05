// k6 entry point. The launcher (Run-PerfTest.mjs) supplies the validated configuration; k6 never decides targets or limits.
// PERF_CONFIG: non-secret run configuration (JSON). PERF_AUTH_HEADER: the Authorization value, minted outside k6 (secret).
// PERF_RAW_SUMMARY: where handleSummary writes k6's raw summary for the launcher's allowlisted report.
import http from "k6/http";
import { makeRunner } from "./scenarios.js";

const cfg = JSON.parse(__ENV.PERF_CONFIG);
const authHeader = __ENV.PERF_AUTH_HEADER || "";

http.setResponseCallback(http.expectedStatuses(200));

export const options = {
  scenarios: { perf: cfg.executor },
  thresholds: cfg.thresholds,
  userAgent: cfg.userAgent,
  maxRedirects: 0,
  insecureSkipTLSVerify: cfg.insecureTls === true,
  summaryTrendStats: ["avg", "min", "med", "max", "p(50)", "p(95)", "p(99)"],
  noConnectionReuse: false,
};

export const run = makeRunner(cfg, authHeader);

export function handleSummary(data) {
  return { [__ENV.PERF_RAW_SUMMARY]: JSON.stringify(data) };
}
