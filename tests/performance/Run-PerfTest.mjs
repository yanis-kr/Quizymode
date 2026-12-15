#!/usr/bin/env node
// The single launcher (Run-PerfTest.ps1 and the performance workflow both call it). Order: validate and guard (no traffic),
// verify fixtures, check credentials, probe health, provision local fixtures, then run k6 once per step and write the reports.
// Exit codes: the k6 exit code when k6 fails; 2 rejected input or guard; 3 setup, fixture or probe failure; 4 no samples.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConfigError, PRODUCTION_LIMITS, USER_AGENT, buildExecutor, buildThresholds, parseArgs, resolveConfig } from "./lib/config.mjs";
import { devTestHeader, loadManifest, provisionLocalFixtures, verifyFixtures } from "./lib/fixtures.mjs";
import { stressMain } from "./lib/prod-stress.mjs";
import { request } from "./lib/http.mjs";
import { buildStepResult, buildSummary, redact, renderMarkdown, stepStatus, writeReports } from "./lib/report.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
/** The API does not expose its version today (no endpoint in docs/openapi); this header is what the probe reads once it does. */
export const VERSION_HEADER = "x-quizymode-version";
export const normalizeVersion = (v) => String(v).trim().replace(/^v/i, "").split("+")[0];
const log = (line) => process.stdout.write(`[perf] ${line}\n`);

function findK6(config, env) {
  // PERF_K6 is ignored for production (resolveConfig rejects it), so a production run can only use the default k6.
  const explicit = config.k6Path ?? (config.production ? null : env.PERF_K6);
  if (explicit) return explicit;
  const windows = "C:\\Program Files\\k6\\k6.exe";
  return process.platform === "win32" && fs.existsSync(windows) ? windows : "k6";
}

function k6Command(k6Path, args) {
  return /\.(mjs|js|cjs)$/.test(k6Path) ? { cmd: process.execPath, args: [k6Path, ...args] } : { cmd: k6Path, args };
}

const ENV_ALLOW = ["PATH", "Path", "HOME", "USERPROFILE", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy", "SSL_CERT_FILE", "PERF_TEST_MODE"];
/** k6 gets an allowlisted environment: unrelated secrets in the caller's environment never reach it. */
export function childBaseEnv(env) {
  return Object.fromEntries(ENV_ALLOW.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
}

function readAppVersion(env) {
  if (env.PERF_APP_VERSION) return env.PERF_APP_VERSION.slice(0, 40);
  try {
    return /<QuizymodeVersion>([^<]+)</.exec(fs.readFileSync(path.join(repoRoot, "Directory.Build.props"), "utf8"))?.[1] ?? null;
  } catch { return null; }
}

async function probeHealth(config, tries) {
  for (let i = 0; i < tries; i++) {
    const res = await request(config.target.origin, { path: "/health", insecureTls: config.target.insecureTls, runId: config.runId });
    if (res.status === 200 && /healthy/i.test(res.text)) return { requests: i + 1, healthy: true, version: String(res.headers?.[VERSION_HEADER] ?? "") };
    if (i + 1 < tries) await new Promise((r) => setTimeout(r, 2000));
  }
  return { requests: tries, healthy: false };
}

async function runK6({ k6Path, config, manifest, runtime, rate, durationSeconds, authHeader, rawPath, env, secrets, state }) {
  const perfConfig = {
    profile: config.profile, production: config.production, baseUrl: config.target.origin, runId: config.runId, userAgent: USER_AGENT,
    insecureTls: config.target.insecureTls, maxRequests: config.maxRequests, inputs: { rate: config.inputs.rate },
    executor: buildExecutor(config, rate, durationSeconds), thresholds: buildThresholds(config, rate, durationSeconds),
    fixtures: manifest, runtime, entryKeys: config.entryKeys,
  };
  const childEnv = { ...childBaseEnv(env), PERF_CONFIG: JSON.stringify(perfConfig), PERF_AUTH_HEADER: authHeader, PERF_RAW_SUMMARY: rawPath };
  const { cmd, args } = k6Command(k6Path, ["run", "--quiet", "--no-usage-report", "--no-color", path.join(here, "k6", "main.js")]);
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
    state.child = child;
    let abortReason = null;
    let shown = 0;
    const onData = (chunk) => {
      for (const line of chunk.toString("utf8").split(/\r?\n/)) {
        if (!line.trim()) continue;
        const m = /PERF_ABORT:([A-Za-z0-9._-]{1,60})/.exec(line);
        if (m) abortReason = m[1];
        // k6 warnings can carry request URLs and error text; only a bounded, redacted tail reaches the log.
        if (shown++ < 40) log(`k6: ${redact(line, secrets).slice(0, 300)}`);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", () => resolve({ exitCode: 3, abortReason, spawnFailed: true }));
    child.on("close", (code, signal) => { state.child = null; resolve({ exitCode: code ?? (signal ? 130 : 1), abortReason }); });
  });
}

export async function main(argv, env = process.env) {
  // The prod-stress profile is a separate, self-contained path: it reads nothing from the environment and never reaches k6.
  if (argv.some((a, i) => a === "--profile=prod-stress" || (a === "--profile" && argv[i + 1] === "prod-stress"))) {
    return stressMain(argv);
  }
  let config;
  try {
    config = resolveConfig(parseArgs(argv), { env });
  } catch (e) {
    if (e instanceof ConfigError) { log(`rejected (${e.code}): ${e.message}`); return 2; }
    throw e;
  }
  log(`run ${config.runId}: profile ${config.profile}, target ${config.target.kind} ${config.target.host}`);
  if (config.validateOnly) { log("configuration is valid (validate-only, no requests sent)"); return 0; }

  const manifest = loadManifest();
  try { verifyFixtures(manifest, repoRoot); } catch (e) { log(e.message); return 3; }

  const k6Path = findK6(config, env);
  const versionCmd = k6Command(k6Path, ["version"]);
  const version = spawnSync(versionCmd.cmd, versionCmd.args, { encoding: "utf8", env: childBaseEnv(env) });
  if (version.status !== 0) { log("k6 was not found; install k6 2.4.0 (see tests/performance/README.md)"); return 3; }
  const k6Version = /k6(?:\.exe)? v?(\d+\.\d+\.\d+)/.exec(version.stdout ?? "")?.[1] ?? null;

  const secrets = [];
  let authHeader = "";
  if (config.auth.mode === "bearer") { authHeader = `Bearer ${String(env.PERF_BEARER_TOKEN).trim()}`; secrets.push(String(env.PERF_BEARER_TOKEN).trim(), authHeader); }
  if (config.auth.mode === "devtest") { authHeader = devTestHeader(config.auth.userId); secrets.push(authHeader); }

  const health = await probeHealth(config, config.production ? 1 : 30);
  if (!health.healthy) { log("health probe failed; no workload was run"); return 3; }

  // The version rides on the health response, so it costs no extra request against the production budget.
  if (config.production && (!health.version || normalizeVersion(health.version) !== normalizeVersion(config.expectedVersion))) {
    log("deployed version could not be verified against PERF_EXPECTED_VERSION; no workload was run");
    return 3;
  }

  let runtime = {};
  if (config.auth.mode === "devtest") {
    log("setup overwrites the five starter-quiz slot assignments and is not undone: use a throwaway database only");
    try {
      runtime = await provisionLocalFixtures(config, manifest, { userHeader: authHeader, adminHeader: devTestHeader(config.auth.setupAdminId, true) });
    } catch (e) { log(redact(e.message, secrets)); return 3; }
  }
  if (config.production && PRODUCTION_LIMITS.probeRequests !== health.requests) { log("production probe budget mismatch"); return 3; }

  const outDir = config.outDir ?? path.join(here, "results", config.runId);
  fs.mkdirSync(outDir, { recursive: true });
  const plan = config.profile === "load"
    ? config.inputs.steps.map((rate) => ({ rate, durationSeconds: config.inputs.stepDuration }))
    : [{ rate: config.inputs.rate, durationSeconds: config.inputs.duration }];

  const state = { child: null, interrupted: false };
  const onSignal = () => { state.interrupted = true; state.child?.kill(); };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const windowStart = new Date();
  const steps = [];
  let exitCode = 0;
  const abort = { aborted: false, reason: null };
  for (const [i, { rate, durationSeconds }] of plan.entries()) {
    const rawPath = path.join(outDir, `k6-raw-${i + 1}.json`);
    log(`step ${i + 1}/${plan.length}: ${config.profile} at ${rate}/s for ${durationSeconds}s`);
    const result = await runK6({ k6Path, config, manifest, runtime, rate, durationSeconds, authHeader, rawPath, env, secrets, state });
    const raw = fs.existsSync(rawPath) ? JSON.parse(fs.readFileSync(rawPath, "utf8")) : null;
    // k6 runs on its own clock: a run that stopped well short of its planned duration with a failure was ended early on purpose.
    const observed = raw ? (raw.state?.testRunDurationMs ?? 0) / 1000 : 0;
    const early = result.exitCode !== 0 && config.profile !== "smoke" && observed < durationSeconds * 0.9;
    const aborted = state.interrupted || result.abortReason !== null || result.exitCode === 108 || early;
    if (aborted) { abort.aborted = true; abort.reason = state.interrupted ? "interrupted" : (result.abortReason ?? (early ? "threshold-abort" : "k6-abort")); }
    if (result.exitCode !== 0 && exitCode === 0) exitCode = result.exitCode;
    if (raw) {
      fs.rmSync(rawPath);
      steps.push({ step: buildStepResult(raw, { entryKeys: config.entryKeys, rate, durationSeconds, vus: config.inputs.vus, exitCode: result.exitCode }), aborted });
    } else {
      log("k6 produced no raw summary for this step (partial report is limited to the abort reason)");
    }
    if (aborted || result.exitCode !== 0) break;
  }

  const window = { startUtc: windowStart.toISOString(), endUtc: new Date().toISOString() };
  const summary = buildSummary({ config, manifest, steps, window, k6Version, appVersion: readAppVersion(env), abort, exitCode, health: "healthy" });
  const files = writeReports(outDir, summary, secrets);
  log(`wrote ${path.relative(process.cwd(), files.json) || files.json} and ${path.relative(process.cwd(), files.md) || files.md}`);
  process.stdout.write(redact(renderMarkdown(summary), secrets));

  if (exitCode !== 0) return exitCode;
  const statuses = steps.map((s) => stepStatus(s.step, { aborted: s.aborted }));
  if (steps.length === 0 || statuses.includes("no-samples")) { log("no required samples were collected: failure"); return 4; }
  return statuses.every((s) => s === "passed") ? 0 : 99;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`[perf] unexpected error: ${redact(e.message)}\n`); process.exit(1); });
}
