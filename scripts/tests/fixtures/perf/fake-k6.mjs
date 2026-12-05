// Stand-in for the k6 executable. Behaviour comes from PERF_TEST_MODE: pass, threshold, abort, nosamples, leak, hang-secret.
// It writes a raw summary in k6's handleSummary shape to PERF_RAW_SUMMARY, like the real script does.
import fs from "node:fs";

const [command] = process.argv.slice(2);
if (command === "version") {
  process.stdout.write("k6.exe v2.4.0 (commit/fake, go1.26.11, windows/amd64)\n");
  process.exit(0);
}
const cfg = JSON.parse(process.env.PERF_CONFIG);
const mode = process.env.PERF_TEST_MODE ?? "pass";
const entryKeys = cfg.entryKeys;
const planned = Number.parseFloat(cfg.executor.duration ?? cfg.executor.maxDuration);
const metrics = { http_reqs: { values: { count: 0, rate: 0 } }, http_req_failed: { values: { rate: 0 } }, vus_max: { values: { max: 3 } }, dropped_iterations: { values: { count: 0 } } };
let total = 0;
for (const key of entryKeys) {
  const count = mode === "nosamples" && key === "search" ? 0 : 10;
  total += count;
  const slow = mode === "threshold" && key === "search";
  metrics[`http_reqs{endpoint:${key}}`] = { values: { count }, thresholds: { "count>0": { ok: count > 0 } } };
  metrics[`http_req_duration{endpoint:${key}}`] = { values: { "p(50)": 12.5, "p(95)": slow ? 2500 : 40, "p(99)": slow ? 3000 : 55 }, thresholds: { "p(95)<1000": { ok: !slow } } };
  metrics[`perf_fail_content{endpoint:${key}}`] = { values: { count: 0 }, thresholds: { "count==0": { ok: true } } };
  metrics[`perf_fail_http{endpoint:${key}}`] = { values: { count: 0 }, thresholds: { "count<=0": { ok: true } } };
  metrics[`perf_fail_transport{endpoint:${key}}`] = { values: { count: 0 }, thresholds: { "count==0": { ok: true } } };
}
metrics.http_reqs.values.count = total;
const aborted = mode === "abort";
const raw = { metrics, state: { testRunDurationMs: (aborted ? 2 : planned) * 1000 } };
if (mode === "leak-env") process.stderr.write(`env-probe ${process.env.UNRELATED_SECRET ?? ""}${process.env.PERF_BEARER_TOKEN ?? ""}
`);
if (mode === "leak" || mode === "hang-secret") {
  process.stderr.write(`time=x level=warning msg="Request Failed" Authorization: ${process.env.PERF_AUTH_HEADER}\n`);
}
if (mode !== "no-summary") fs.writeFileSync(process.env.PERF_RAW_SUMMARY, JSON.stringify(raw));
if (aborted) { process.stderr.write("PERF_ABORT:production-status-429\n"); process.exit(99); }
process.exit(mode === "threshold" ? 99 : 0);
