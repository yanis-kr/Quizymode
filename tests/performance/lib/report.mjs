// Allowlisted reports. summary.json and summary.md are built field by field from k6's raw summary: no headers, tokens, URLs with
// queries, response bodies or private fixture data can reach them, whatever k6 or the target emitted.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WORKLOAD_VERSION } from "../k6/catalog.js";

const round = (n, digits = 2) => (Number.isFinite(n) ? Number(n.toFixed(digits)) : null);
const val = (raw, name, stat, fallback = 0) => raw.metrics?.[name]?.values?.[stat] ?? fallback;
const thresholdsOf = (raw, name) => Object.entries(raw.metrics?.[name]?.thresholds ?? {}).map(([expression, t]) => ({ metric: name, expression, ok: t.ok === true }));

/** One executed k6 run (a smoke, a baseline or one load step) from its raw summary. */
export function buildStepResult(raw, { entryKeys, rate, durationSeconds, vus, exitCode }) {
  const seconds = Math.max((raw.state?.testRunDurationMs ?? 0) / 1000, 0.001);
  const scenarios = entryKeys.map((key) => {
    const tag = `{endpoint:${key}}`;
    const requests = val(raw, `http_reqs${tag}`, "count");
    const failures = {
      transport: val(raw, `perf_fail_transport${tag}`, "count"),
      http: val(raw, `perf_fail_http${tag}`, "count"),
      content: val(raw, `perf_fail_content${tag}`, "count"),
    };
    const d = `http_req_duration${tag}`;
    return {
      key, requests, requestsPerSecond: round(requests / seconds),
      p50Ms: round(val(raw, d, "p(50)")), p95Ms: round(val(raw, d, "p(95)")), p99Ms: round(val(raw, d, "p(99)")),
      failures,
      httpErrorRate: requests > 0 ? round((failures.transport + failures.http) / requests, 4) : null,
      contentFailureRate: requests > 0 ? round(failures.content / requests, 4) : null,
      thresholds: [d, `http_reqs${tag}`, `perf_fail_content${tag}`, `perf_fail_http${tag}`, `perf_fail_transport${tag}`].flatMap((m) => thresholdsOf(raw, m)),
    };
  });
  const requests = val(raw, "http_reqs", "count");
  const thresholds = [...scenarios.flatMap((s) => s.thresholds), ...thresholdsOf(raw, "http_req_failed"), ...thresholdsOf(raw, "dropped_iterations")];
  return {
    requestedRate: rate, plannedSeconds: durationSeconds, observedSeconds: round(seconds),
    requests, requestsPerSecond: round(requests / seconds),
    httpFailedRate: round(val(raw, "http_req_failed", "rate"), 4),
    failures: {
      transport: scenarios.reduce((n, s) => n + s.failures.transport, 0),
      http: scenarios.reduce((n, s) => n + s.failures.http, 0),
      content: scenarios.reduce((n, s) => n + s.failures.content, 0),
    },
    droppedIterations: val(raw, "dropped_iterations", "count"),
    vus: { configuredMax: vus, observedMax: val(raw, "vus_max", "max", val(raw, "vus", "max", null)) },
    scenarios, thresholds,
    thresholdsPassed: thresholds.every((t) => t.ok),
    zeroSamples: requests === 0 || scenarios.some((s) => s.requests === 0),
    exitCode,
  };
}

/** Result status: failure classes stay separate, a run without samples is a failure, an abort is never "passed". */
export function stepStatus(step, { aborted }) {
  if (aborted) return "aborted";
  if (step.zeroSamples) return "no-samples";
  if (!step.thresholdsPassed || step.exitCode !== 0) return "threshold-failed";
  return "passed";
}

export function buildSummary({ config, manifest, steps, window, k6Version, appVersion, abort, exitCode, health }) {
  const results = steps.map((s) => ({ ...s.step, status: stepStatus(s.step, { aborted: s.aborted }), aborted: s.aborted }));
  const passing = results.filter((r) => r.status === "passed");
  const reported = config.profile === "load" ? (passing.at(-1) ?? results[0]) : results[0];
  const status = abort.aborted ? "aborted" : results.length === 0 ? "no-samples" : (results.every((r) => r.status === "passed") ? "passed" : results.find((r) => r.status !== "passed").status);
  return {
    schemaVersion: 1,
    runId: config.runId,
    profile: config.profile,
    workloadVersion: WORKLOAD_VERSION,
    status,
    exitCode,
    aborted: abort.aborted,
    abortReason: abort.reason,
    window,
    target: { kind: config.target.kind, host: config.target.host },
    app: { version: appVersion ?? null, health: health ?? null },
    k6: { version: k6Version ?? null },
    generator: { platform: process.platform, cpus: os.cpus().length, memoryGb: round(os.totalmem() / 2 ** 30, 1) },
    fixtures: { seedRevision: manifest.seedRevision, counts: manifest.counts },
    auth: { mode: config.auth.mode },
    inputs: { ...config.inputs },
    overall: reported ? {
      requests: reported.requests, requestsPerSecond: reported.requestsPerSecond, requestedRate: reported.requestedRate,
      httpFailedRate: reported.httpFailedRate, failures: reported.failures, droppedIterations: reported.droppedIterations, vus: reported.vus,
    } : null,
    scenarios: reported?.scenarios.map(({ thresholds: _t, ...rest }) => rest) ?? [],
    thresholds: reported?.thresholds ?? [],
    steps: config.profile === "load" ? results.map((r) => ({
      requestedRate: r.requestedRate, status: r.status, requests: r.requests, achievedRate: r.requestsPerSecond,
      droppedIterations: r.droppedIterations, failures: r.failures, thresholdsPassed: r.thresholdsPassed,
    })) : undefined,
    highestPassingRate: config.profile === "load" ? (passing.at(-1)?.requestedRate ?? null) : undefined,
    reachedConfiguredCeiling: config.profile === "load" ? (results.length === config.inputs.steps.length && results.every((r) => r.status === "passed")) : undefined,
  };
}

export function renderMarkdown(s) {
  const rows = s.scenarios.map((x) => `| ${x.key} | ${x.requests} | ${x.requestsPerSecond} | ${x.p50Ms} | ${x.p95Ms} | ${x.p99Ms} | ${x.failures.transport} / ${x.failures.http} / ${x.failures.content} |`);
  const lines = [
    `# Performance run ${s.runId}`, "",
    `- Status: **${s.status}** (k6 exit code ${s.exitCode})${s.aborted ? `, aborted: ${s.abortReason}` : ""}`,
    `- Profile: ${s.profile} (workload v${s.workloadVersion}), target: ${s.target.kind} ${s.target.host}`,
    `- Window (UTC): ${s.window.startUtc} to ${s.window.endUtc}`,
    `- App version: ${s.app.version ?? "unknown"}, k6: ${s.k6.version ?? "unknown"}, fixtures: ${s.fixtures.seedRevision}`,
    `- Auth: ${s.auth.mode}`, "",
  ];
  if (s.overall) {
    lines.push(`- Requests: ${s.overall.requests}, achieved ${s.overall.requestsPerSecond}/s (requested ${s.overall.requestedRate}/s), dropped iterations: ${s.overall.droppedIterations}`,
      `- VUs: configured max ${s.overall.vus.configuredMax}, observed max ${s.overall.vus.observedMax ?? "n/a"}`,
      `- Failures (transport / HTTP / content): ${s.overall.failures.transport} / ${s.overall.failures.http} / ${s.overall.failures.content}`, "");
  }
  lines.push("| Scenario | Requests | Req/s | p50 ms | p95 ms | p99 ms | Failures (transport / HTTP / content) |", "|---|---|---|---|---|---|---|", ...rows, "");
  if (s.steps) {
    lines.push("## Load steps", "", "| Requested/s | Status | Achieved/s | Dropped | Failures (transport / HTTP / content) |", "|---|---|---|---|---|",
      ...s.steps.map((x) => `| ${x.requestedRate} | ${x.status} | ${x.achievedRate} | ${x.droppedIterations} | ${x.failures.transport} / ${x.failures.http} / ${x.failures.content} |`), "",
      `Highest step meeting thresholds: ${s.highestPassingRate ?? "none"}. ${s.reachedConfiguredCeiling ? "The run reached its configured ceiling before saturation." : "The run stopped before the configured ceiling."}`, "");
  }
  const failed = s.thresholds.filter((t) => !t.ok);
  lines.push("## Thresholds", "", failed.length === 0 ? "All thresholds passed." : `${failed.length} failed:`, ...failed.map((t) => `- ${t.metric}: ${t.expression}`), "");
  return `${lines.join("\n")}\n`;
}

/** Replaces secret values and token-shaped strings. Used for every line the launcher prints or saves from k6. */
export function redact(text, secrets = []) {
  let out = String(text);
  for (const s of secrets) if (s && String(s).length >= 4) out = out.split(String(s)).join("[redacted]");
  return out
    .replace(/(authorization:?\s*)(bearer|devtest)\s+\S+/gi, "$1[redacted]")
    .replace(/\b(bearer|devtest)\s+[A-Za-z0-9._~+/=-]{6,}/gi, "$1 [redacted]")
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, "[redacted-jwt]");
}

export function writeReports(dir, summary, secrets = []) {
  const json = JSON.stringify(summary, null, 2);
  const md = renderMarkdown(summary);
  for (const secret of secrets) {
    if (secret && String(secret).length >= 4 && (json.includes(secret) || md.includes(secret))) throw new Error("report contained a secret value; not written");
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "summary.json"), `${json}\n`);
  fs.writeFileSync(path.join(dir, "summary.md"), md);
  return { json: path.join(dir, "summary.json"), md: path.join(dir, "summary.md") };
}
