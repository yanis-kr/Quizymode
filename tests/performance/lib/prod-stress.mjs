// The opt-in `prod-stress` profile: a stepped, anonymous, read-only arrival-rate ramp against ONE exact approved production
// origin to find the first degraded step. Pure Node (no k6), so every guard and abort rule is unit-tested against a fake server.
// resolveStressConfig never touches the network: a rejected run has sent zero requests. Nothing is read from the environment,
// so no env variable can widen a bound or stand in for the explicit flags.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { RATE_LIMITS } from "../k6/catalog.js";
import { ConfigError, E2E_TOKEN, USER_AGENT, newRunId, sanitizeRunId } from "./config.mjs";

/** Exact approved origin for this profile only. APPROVALS.production (smoke) stays empty and blocked. */
export const STRESS_APPROVALS = Object.freeze({ origins: Object.freeze(["https://container-service-1.g3tzw2psg9dm4.us-east-1.cs.amazonlightsail.com"]) });

export const STRESS_LIMITS = Object.freeze({
  maxRatePerSecond: 30, // 1800/min = 75% of the 2400/min per-IP global limit
  maxSteps: 10,
  minStepSeconds: 10,
  maxStepSeconds: 120,
  maxTotalRequests: 10_000,
  preflightRequests: 3, // /health, /categories, /items?category=<first>&pageSize=10
  maxPageSize: 50, // the large-page limiter only counts pages above 100; stay well below
  maxInFlight: 100,
  defaultSteps: Object.freeze([5, 10, 15, 20, 25, 30]),
  defaultStepSeconds: 60,
  defaultP95Ms: 1000,
  // Supabase Free plan: 5 GB egress per cycle. A non-local run must name a byte budget in this range (MB = 1,000,000 bytes).
  minEgressBudgetMb: 1,
  maxEgressBudgetMb: 500,
});

const BYTES_PER_MB = 1_000_000;
export const EGRESS_NOTE = "client-counted response bytes (headers and body) only approximate Supabase egress; check Supabase Usage before and after the run";

/** Anonymous GET workload, round-robin. No /search, no auth routes, no mutation or analytics routes, page sizes at most 50. */
export const STRESS_WORKLOAD = Object.freeze([
  "categories", "taxonomy", "featured", "items_p10", "items_p25", "items_p50", "items_random", "item_by_id", "collections_discover",
]);

export function buildStressRequest(key, fx, n) {
  const c = fx.category;
  switch (key) {
    case "categories": return { path: "/categories", query: {} };
    case "taxonomy": return { path: "/taxonomy", query: {} };
    case "featured": return { path: "/featured", query: {} };
    case "items_p10": return { path: "/items", query: { category: c, page: 1, pageSize: 10 } };
    case "items_p25": return { path: "/items", query: { category: c, page: 1, pageSize: 25 } };
    case "items_p50": return { path: "/items", query: { category: c, page: 1, pageSize: 50 } };
    case "items_random": return { path: "/items", query: { category: c, isRandom: true, page: 1, pageSize: 10 } };
    case "item_by_id": return { path: `/items/${fx.itemIds[n % fx.itemIds.length]}`, query: {} };
    case "collections_discover": return { path: "/collections/discover", query: {} };
    default: throw new Error(`unknown stress entry ${key}`);
  }
}

const reject = (code, message) => { throw new ConfigError(code, message); };
const OPTIONS = { "--target": "target", "--steps": "steps", "--step-duration": "stepDuration", "--p95-ms": "p95Ms", "--run-id": "runId", "--confirm-run-id": "confirmRunId", "--out-dir": "outDir", "--profile": "profile", "--redirects": "redirects", "--max-requests": "maxRequests", "--egress-budget-mb": "egressBudgetMb" };
const FLAGS = { "--allow-production-stress": "allowProductionStress", "--validate-only": "validateOnly", "--insecure": "insecure", "--acknowledge-supabase-egress": "acknowledgeSupabaseEgress" };

export function parseStressArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    if (FLAGS[name]) { raw[FLAGS[name]] = true; continue; }
    if (!OPTIONS[name]) reject("invalid-input", `unknown option ${name.slice(0, 40)}`);
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
    if (value === undefined) reject("invalid-input", `${name} needs a value`);
    raw[OPTIONS[name]] = value;
  }
  return raw;
}

const number = (v, name, min, max, integer = false) => {
  const n = Number(String(v).trim());
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) reject("invalid-input", `${name} must be ${integer ? "an integer " : ""}between ${min} and ${max}`);
  return n;
};

export function resolveStressConfig(raw, approvals = STRESS_APPROVALS) {
  if (raw.profile !== "prod-stress") reject("invalid-input", "profile must be prod-stress");
  if (!raw.allowProductionStress) reject("production-not-opted-in", "prod-stress needs --allow-production-stress");
  if (raw.insecure) reject("production-override", "--insecure is not allowed");
  if (raw.redirects !== undefined && Number(raw.redirects) !== 0) reject("production-redirects", "redirects must stay 0");
  if (raw.target === undefined) reject("invalid-input", "target is required");
  let url;
  try { url = new URL(String(raw.target)); } catch { return reject("invalid-input", "target must be an absolute URL"); }
  if (url.username || url.password || (url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) reject("invalid-input", "target must be a bare origin");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!local && url.protocol !== "https:") reject("insecure-url", "non-local targets must use HTTPS");
  if (!local && !approvals.origins.includes(url.origin)) reject("unknown-target", "target is not the approved prod-stress origin");
  if (local && url.protocol !== "http:" && url.protocol !== "https:") reject("invalid-input", "target must be http or https");

  // Supabase Free-plan egress guard (#1029): a non-local run needs both flags; a local run needs neither.
  if (!local && (!raw.acknowledgeSupabaseEgress || raw.egressBudgetMb === undefined)) {
    reject("egress-not-acknowledged", "non-local prod-stress needs --acknowledge-supabase-egress and --egress-budget-mb <1..500> (Supabase Free plan: 5 GB egress per cycle)");
  }
  const egressBudgetMb = raw.egressBudgetMb === undefined ? null : number(raw.egressBudgetMb, "egress-budget-mb", STRESS_LIMITS.minEgressBudgetMb, STRESS_LIMITS.maxEgressBudgetMb);

  if (raw.runId === undefined || raw.confirmRunId === undefined) reject("run-id-confirmation", "--run-id and --confirm-run-id are both required");
  const runId = sanitizeRunId(raw.runId);
  if (runId !== raw.runId || raw.confirmRunId !== raw.runId) reject("run-id-confirmation", "--confirm-run-id must exactly equal --run-id");

  const L = STRESS_LIMITS;
  const list = raw.steps === undefined ? [...L.defaultSteps] : String(raw.steps).split(",").map((s) => number(s, "steps entry", 1, L.maxRatePerSecond));
  if (list.length < 1 || list.length > L.maxSteps) reject("invalid-input", `steps must list 1 to ${L.maxSteps} rates`);
  if (list.some((s, i) => i > 0 && s <= list[i - 1])) reject("invalid-input", "steps must be strictly increasing");
  const stepSeconds = raw.stepDuration === undefined ? L.defaultStepSeconds : number(String(raw.stepDuration).replace(/s$/, ""), "step-duration", L.minStepSeconds, L.maxStepSeconds);
  const p95Ms = raw.p95Ms === undefined ? L.defaultP95Ms : number(raw.p95Ms, "p95-ms", 50, 5000);
  const planned = list.map((rate) => Math.round(rate * stepSeconds));
  const ceiling = planned.reduce((a, b) => a + b, 0) + L.preflightRequests;
  if (ceiling > L.maxTotalRequests) reject("production-bounds", `the plan needs ${ceiling} requests; the hard maximum is ${L.maxTotalRequests}`);
  const maxRequests = raw.maxRequests === undefined ? ceiling : number(raw.maxRequests, "max-requests", 1, ceiling, true);
  if (maxRequests < ceiling) reject("production-bounds", `max-requests ${maxRequests} is below the planned ${ceiling}`);
  if (list[list.length - 1] * 60 > RATE_LIMITS.globalPerMinute * 0.8) reject("rate-limit", "top step exceeds 80% of the global limit");

  return Object.freeze({
    profile: "prod-stress", origin: url.origin, local, https: url.protocol === "https:", runId, steps: Object.freeze(list), stepSeconds,
    plannedPerStep: Object.freeze(planned), preflightRequests: L.preflightRequests, maxRequests, p95Ms,
    outDir: raw.outDir ?? null, validateOnly: Boolean(raw.validateOnly),
    egressBudgetMb, egressBudgetBytes: egressBudgetMb === null ? null : Math.round(egressBudgetMb * BYTES_PER_MB),
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const percentile = (sorted, p) => (sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]);

function makeClient(config, counter) {
  const url = new URL(config.origin);
  const lib = url.protocol === "https:" ? https : http;
  const agent = new lib.Agent({ keepAlive: true, maxSockets: STRESS_LIMITS.maxInFlight });
  const send = (p, query = {}) => {
    // The hard ceiling is enforced here, before the socket is opened: no code path can send request number maxRequests + 1.
    if (counter.sent >= config.maxRequests) return Promise.resolve({ status: 0, ms: 0, text: "", bytes: 0, ceiling: true });
    // Likewise no request is sent once the received bytes reach the egress budget.
    if (config.egressBudgetBytes != null && counter.bytes >= config.egressBudgetBytes) return Promise.resolve({ status: 0, ms: 0, text: "", bytes: 0, egress: true });
    counter.sent++;
    const target = new URL(p, config.origin);
    for (const [k, v] of Object.entries(query)) target.searchParams.set(k, String(v));
    const start = performance.now();
    return new Promise((resolve) => {
      const req = lib.request(target, {
        method: "GET", agent, timeout: 15000, rejectUnauthorized: true,
        headers: { "User-Agent": USER_AGENT, Accept: "application/json", "X-Run-Id": config.runId },
      }, (res) => {
        const chunks = [];
        let bytes = headerBytes(res);
        counter.bytes += bytes;
        res.on("data", (c) => { chunks.push(c); bytes += c.length; counter.bytes += c.length; });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, ms: performance.now() - start, text: Buffer.concat(chunks).toString("utf8"), bytes }));
      });
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", () => resolve({ status: 0, ms: performance.now() - start, text: "", bytes: 0 }));
      req.end();
    });
  };
  return { send, close: () => agent.destroy() };
}

/** Size of the status line and headers as received (raw names and values), the part of a response the body count misses. */
export function headerBytes(res) {
  let n = Buffer.byteLength(`HTTP/${res.httpVersion} ${res.statusCode} ${res.statusMessage ?? ""}\r\n\r\n`);
  const raw = res.rawHeaders ?? [];
  for (let i = 0; i + 1 < raw.length; i += 2) n += Buffer.byteLength(raw[i]) + Buffer.byteLength(raw[i + 1]) + 4;
  return n;
}

function classify(status) {
  if (status === 200) return null;
  if (status === 429) return "rate-limited-429";
  if (status >= 500) return "server-error";
  if (status === 0) return "transport-error";
  if (status === 401 || status === 403) return `auth-${status}`;
  return `unexpected-${status}`;
}

/** Runs the ramp. Returns the allowlisted result; never throws on target behaviour. */
export async function runStress(config, { log = () => {} } = {}) {
  const counter = { sent: 0, bytes: 0 };
  const budget = config.egressBudgetBytes ?? null;
  const overBudget = () => budget !== null && counter.bytes >= budget;
  const client = makeClient(config, counter);
  const result = { runId: config.runId, profile: "prod-stress", target: new URL(config.origin).host, window: { startUtc: new Date().toISOString(), endUtc: null }, steps: [], highestPassingStep: null, firstDegradedStep: null, abortReason: null, requestsSent: 0, maxRequests: config.maxRequests, bytesReceived: 0, preflightBytes: 0, egressBudgetBytes: budget, egressNote: EGRESS_NOTE, status: "passed" };
  const finish = (reason) => {
    result.window.endUtc = new Date().toISOString();
    result.abortReason = reason;
    result.requestsSent = counter.sent;
    result.bytesReceived = counter.bytes;
    if (reason) result.status = "aborted";
    client.close();
    return result;
  };

  try {
    const health = await client.send("/health");
    if (overBudget()) return finish("egress-budget");
    if (classify(health.status) === "rate-limited-429") return finish("rate-limited-429");
    if (health.status !== 200 || !/healthy/i.test(health.text)) return finish("preflight-unhealthy");
    const cats = await client.send("/categories");
    if (overBudget()) return finish("egress-budget");
    const catErr = classify(cats.status);
    if (catErr) return finish(`preflight-${catErr}`);
    let category;
    try { category = JSON.parse(cats.text).categories.find((c) => typeof c.category === "string" && c.count > 0)?.category; } catch { /* handled below */ }
    if (!category) return finish("preflight-no-category");
    const page = await client.send("/items", { category, page: 1, pageSize: 10 });
    if (overBudget()) return finish("egress-budget");
    const pageErr = classify(page.status);
    if (pageErr) return finish(`preflight-${pageErr}`);
    let itemIds;
    try { itemIds = JSON.parse(page.text).items.map((i) => i.id).filter((id) => /^[0-9a-f-]{36}$/i.test(String(id))); } catch { /* handled below */ }
    if (!itemIds || itemIds.length === 0) return finish("preflight-no-items");
    const fx = { category, itemIds };
    result.preflightBytes = counter.bytes;

    let n = 0;
    for (const [index, rate] of config.steps.entries()) {
      const total = config.plannedPerStep[index];
      const latencies = [];
      const step = { step: index + 1, ratePerSecond: rate, plannedRequests: total, requests: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, errors: 0, bytes: 0, status: "passed" };
      let abort = null;
      let inFlight = 0;
      const pending = new Set();
      const onResult = (res) => {
        inFlight--;
        step.requests++;
        step.bytes += res.bytes ?? 0;
        if (overBudget()) abort ??= "egress-budget";
        const err = classify(res.status);
        if (err) { step.errors++; abort ??= err; }
        else latencies.push(res.ms);
        // Any 5xx or transport error aborts at once (stricter than a burst rule).
        if (!abort && latencies.length >= 20 && step.requests % 10 === 0) {
          const sorted = [...latencies].sort((a, b) => a - b);
          if (percentile(sorted, 95) > config.p95Ms) abort = "p95-breach";
        }
      };
      const t0 = performance.now();
      for (let i = 0; i < total && !abort; i++) {
        const due = t0 + (i * 1000) / rate;
        const wait = due - performance.now();
        if (wait > 0) await sleep(wait);
        if (abort) break;
        if (inFlight >= STRESS_LIMITS.maxInFlight) { abort = "generator-saturated"; break; }
        const req = buildStressRequest(STRESS_WORKLOAD[n % STRESS_WORKLOAD.length], fx, n);
        n++;
        inFlight++;
        const p = client.send(req.path, req.query).then((res) => { pending.delete(p); if (res.ceiling) { inFlight--; abort ??= "request-ceiling"; } else if (res.egress) { inFlight--; abort ??= "egress-budget"; } else onResult(res); });
        pending.add(p);
      }
      await Promise.race([Promise.all(pending), sleep(16000)]);
      const sorted = [...latencies].sort((a, b) => a - b);
      step.p50Ms = Math.round(percentile(sorted, 50));
      step.p95Ms = Math.round(percentile(sorted, 95));
      step.p99Ms = Math.round(percentile(sorted, 99));
      if (!abort && step.p95Ms > config.p95Ms) abort = "p95-breach";
      if (abort === "egress-budget") {
        // A spent budget says nothing about the server: the step is aborted, not degraded.
        step.status = "aborted";
        result.steps.push(step);
        log(`step ${step.step} (${rate}/s) aborted: egress budget reached (${counter.bytes} bytes)`);
        return finish(abort);
      }
      if (abort) {
        step.status = "degraded";
        result.firstDegradedStep ??= step.step;
        result.steps.push(step);
        log(`step ${step.step} (${rate}/s) degraded: ${abort}`);
        return finish(abort);
      }
      result.highestPassingStep = { step: step.step, ratePerSecond: rate };
      result.steps.push(step);
      log(`step ${step.step} (${rate}/s) passed: ${step.requests} requests, p95 ${step.p95Ms} ms`);
    }
    return finish(null);
  } catch {
    return finish("runner-error");
  }
}

export function renderStressMarkdown(r) {
  const lines = [
    `# prod-stress ${r.runId}`, "", `- Status: ${r.status}${r.abortReason ? ` (${r.abortReason})` : ""}`, `- Window (UTC): ${r.window.startUtc} to ${r.window.endUtc}`,
    `- Requests: ${r.requestsSent} of ${r.maxRequests}`,
    `- Response bytes: ${r.bytesReceived} total (pre-flight ${r.preflightBytes}); budget ${r.egressBudgetBytes ?? "none"}`,
    `- Note: ${r.egressNote ?? EGRESS_NOTE}`,
    `- Highest passing step: ${r.highestPassingStep ? `${r.highestPassingStep.ratePerSecond}/s (step ${r.highestPassingStep.step})` : "none"}`,
    `- First degraded step: ${r.firstDegradedStep ?? "none"}`, "", "| Step | Rate/s | Requests | Bytes | p50 ms | p95 ms | p99 ms | Errors | Status |", "|---|---|---|---|---|---|---|---|---|",
    ...r.steps.map((s) => `| ${s.step} | ${s.ratePerSecond} | ${s.requests} | ${s.bytes ?? 0} | ${s.p50Ms} | ${s.p95Ms} | ${s.p99Ms} | ${s.errors} | ${s.status} |`), "",
  ];
  return lines.join("\n");
}

export function writeStressReports(result, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "summary.json"), `${JSON.stringify(result, null, 2)}\n`);
  fs.writeFileSync(path.join(outDir, "summary.md"), renderStressMarkdown(result));
}

export { E2E_TOKEN, newRunId };

/** CLI entry: exit 2 rejected before any request, 3 pre-flight failure, 1 aborted mid-ramp, 0 every step passed. */
export async function stressMain(argv, { log = (l) => process.stdout.write(`[perf] ${l}\n`), approvals = STRESS_APPROVALS, repoOutBase } = {}) {
  let config;
  try { config = resolveStressConfig(parseStressArgs(argv), approvals); } catch (e) {
    if (e instanceof ConfigError) { log(`rejected (${e.code}): ${e.message}`); return 2; }
    throw e;
  }
  const total = config.plannedPerStep.reduce((a, b) => a + b, 0);
  log(`run ${config.runId}: prod-stress ${config.local ? "local" : "production"} ${new URL(config.origin).host}; steps ${config.steps.join(",")} x ${config.stepSeconds}s; ${total} workload + ${config.preflightRequests} pre-flight = ${config.maxRequests} requests max`);
  log(`egress budget: ${config.egressBudgetMb === null ? "none (local target)" : `${config.egressBudgetMb} MB (${config.egressBudgetBytes} bytes); the run aborts with egress-budget when received bytes reach it`}`);
  log(`note: ${EGRESS_NOTE}`);
  if (config.validateOnly) { log(`configuration is valid (validate-only, no requests sent; planned ${config.maxRequests} requests, byte budget ${config.egressBudgetBytes ?? "none"})`); return 0; }
  const result = await runStress(config, { log });
  writeStressReports(result, config.outDir ?? path.join(repoOutBase ?? path.resolve(import.meta.dirname, ".."), "results", config.runId));
  log(`response bytes ${result.bytesReceived}${result.egressBudgetBytes === null ? "" : ` of budget ${result.egressBudgetBytes}`}`);
  log(`window ${result.window.startUtc} to ${result.window.endUtc}; highest passing step ${result.highestPassingStep ? `${result.highestPassingStep.ratePerSecond}/s` : "none"}; first degraded step ${result.firstDegradedStep ?? "none"}; abort reason ${result.abortReason ?? "none"}`);
  if (result.abortReason?.startsWith("preflight")) return 3;
  return result.abortReason ? 1 : 0;
}
