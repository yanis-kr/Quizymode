// Run configuration: profiles, input validation, target allowlist, production guard and thresholds.
// Everything here is pure: resolveConfig never touches the network, so a rejected run has made zero outbound requests.
import { ENTRIES, RATE_LIMITS, entriesFor, searchLimitPerMinute, totalWeight } from "../k6/catalog.js";

export const PROFILES = Object.freeze(["smoke", "baseline", "load"]);
export const E2E_TOKEN = "QuizymodeE2E/k6";
export const USER_AGENT = `Mozilla/5.0 (compatible; QuizymodePerf) ${E2E_TOKEN}`;
export const PERF_USER_ID = "perf-user";
export const PERF_ADMIN_ID = "perf-setup-admin";

/** Hard production ceilings (#998). A run may be stricter, never looser. */
export const PRODUCTION_LIMITS = Object.freeze({ vus: 1, ratePerSecond: 1, durationSeconds: 60, maxRequests: 60, probeRequests: 1, p95Ms: 1500, errorRate: 0 });

/**
 * Production stays DISABLED. Origins are exact approved HTTPS API origins; every prerequisite must be recorded as verified
 * (internal flag, #977 audit exclusion, isolated ordinary-traffic control, read-only production config evidence).
 * This is deliberately a code constant, not an input: nothing on the command line or in the environment can widen it.
 */
export const APPROVALS = Object.freeze({
  production: Object.freeze({
    origins: Object.freeze([]),
    prerequisites: Object.freeze({ deployedVersionProbe: false, internalFlag: false, auditExclusion: false, isolatedControl: false, productionConfigEvidence: false }),
  }),
});

export class ConfigError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ConfigError";
    this.code = code;
  }
}

const reject = (code, message) => { throw new ConfigError(code, message); };

const DEFAULTS = Object.freeze({
  smoke: { vus: 1, rate: 2, duration: 60, p95Ms: 1500, errorRate: 0 },
  baseline: { vus: 50, rate: 10, duration: 120, p95Ms: 800, errorRate: 0.01 },
  load: { vus: 100, rate: 10, duration: 30, p95Ms: 1000, errorRate: 0.01, steps: [5, 10, 15, 20] },
});

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function parseDuration(value, name = "duration") {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const m = /^(\d+(?:\.\d+)?)(s|m)?$/.exec(String(value).trim());
  if (!m) reject("invalid-input", `${name} must look like 30, 30s or 2m`);
  return Number(m[1]) * (m[2] === "m" ? 60 : 1);
}

function num(value, name, min, max, { integer = false } = {}) {
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    reject("invalid-input", `${name} must be ${integer ? "an integer " : "a number "}between ${min} and ${max}`);
  }
  return n;
}

const OPTION_KEYS = {
  "--profile": "profile", "--target": "target", "--vus": "vus", "--rate": "rate", "--duration": "duration", "--steps": "steps",
  "--step-duration": "stepDuration", "--p95-ms": "p95Ms", "--error-rate": "errorRate", "--max-requests": "maxRequests", "--search-limit": "searchLimit",
  "--run-id": "runId", "--out-dir": "outDir", "--k6": "k6", "--redirects": "redirects",
};
const FLAG_KEYS = { "--allow-production": "allowProduction", "--insecure": "insecure", "--rate-limits-raised": "rateLimitsRaised", "--validate-only": "validateOnly" };

/** argv (after the script name) to a raw input object. Unknown options are rejected, never ignored. */
export function parseArgs(argv) {
  const raw = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    if (FLAG_KEYS[name]) { raw[FLAG_KEYS[name]] = true; continue; }
    if (!OPTION_KEYS[name]) reject("invalid-input", `unknown option ${name.slice(0, 40)}`);
    const value = eq > 0 ? arg.slice(eq + 1) : argv[++i];
    if (value === undefined) reject("invalid-input", `${name} needs a value`);
    raw[OPTION_KEYS[name]] = value;
  }
  return raw;
}

export function sanitizeRunId(value) {
  const cleaned = String(value ?? "").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 40);
  return cleaned.length > 0 ? cleaned : "local";
}

export function newRunId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return sanitizeRunId(`perf-${stamp}-${Math.random().toString(36).slice(2, 6)}`);
}

/** Classifies a target. Only loopback hosts and exact approved production origins are targets; everything else is unknown. */
export function classifyTarget(rawTarget, approvals = APPROVALS) {
  let url;
  try { url = new URL(String(rawTarget)); } catch { return reject("invalid-input", "target must be an absolute URL"); }
  if (url.username || url.password) reject("invalid-input", "target must not carry credentials");
  if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) reject("invalid-input", "target must be an origin without path, query or fragment");
  if (url.protocol !== "http:" && url.protocol !== "https:") reject("invalid-input", "target must be http or https");
  const origin = url.origin;
  if (LOCAL_HOSTS.has(url.hostname)) return { kind: "local", origin, host: url.host, https: url.protocol === "https:" };
  if (url.protocol !== "https:") reject("insecure-url", "non-local targets must use HTTPS");
  if (approvals.production.origins.includes(origin)) return { kind: "production", origin, host: url.host, https: true };
  return reject("unknown-target", "target is not an approved origin");
}

function parseSteps(value, name) {
  const list = Array.isArray(value) ? value : String(value).split(",");
  if (list.length < 1 || list.length > 10) reject("invalid-input", `${name} must list 1 to 10 rates`);
  const steps = list.map((s) => num(s, `${name} entry`, 0.1, 1000));
  if (steps.some((s, i) => i > 0 && s <= steps[i - 1])) reject("invalid-input", `${name} must be strictly increasing`);
  return steps;
}

/**
 * Validates raw input and returns the immutable run configuration, or throws ConfigError. `env` supplies credentials; only
 * presence is checked here. Order matters: every guard runs before anything could issue a request.
 */
export function resolveConfig(raw, { env = {}, approvals = APPROVALS } = {}) {
  const profile = raw.profile ?? "smoke";
  if (!PROFILES.includes(profile)) reject("invalid-input", `profile must be one of ${PROFILES.join(", ")}`);
  if (raw.target === undefined) reject("invalid-input", "target is required");
  const target = classifyTarget(raw.target, approvals);
  const production = target.kind === "production";
  const d = DEFAULTS[profile];

  if (raw.redirects !== undefined && Number(raw.redirects) !== 0) reject(production ? "production-redirects" : "redirects-not-allowed", "redirects must stay 0");
  if (production) enforceProductionOptIn(raw, profile, approvals, env);

  const vus = num(raw.vus ?? (production ? PRODUCTION_LIMITS.vus : d.vus), "vus", 1, 500, { integer: true });
  const rate = num(raw.rate ?? (production ? PRODUCTION_LIMITS.ratePerSecond : d.rate), "rate", 0.1, 1000);
  const duration = parseDuration(raw.duration ?? (production ? PRODUCTION_LIMITS.durationSeconds : d.duration));
  num(duration, "duration", 1, 3600);
  const p95Ms = num(raw.p95Ms ?? (production ? PRODUCTION_LIMITS.p95Ms : d.p95Ms), "p95-ms", 1, 60000);
  const errorRate = num(raw.errorRate ?? (production ? PRODUCTION_LIMITS.errorRate : d.errorRate), "error-rate", 0, 1);
  const entries = entriesFor(profile, { production });
  const probeRequests = production ? PRODUCTION_LIMITS.probeRequests : 0;
  const plannedRequests = profile === "smoke" ? entries.length + probeRequests : null;
  const maxRequests = num(raw.maxRequests ?? (profile === "smoke" ? (production ? PRODUCTION_LIMITS.maxRequests : 200) : 1_000_000), "max-requests", 1, 1_000_000, { integer: true });

  const steps = profile === "load" ? parseSteps(raw.steps ?? d.steps, "steps") : null;
  const stepDuration = profile === "load" ? num(parseDuration(raw.stepDuration ?? d.duration, "step-duration"), "step-duration", 1, 3600) : null;

  if (production) enforceProductionBounds({ vus, rate, duration, p95Ms, errorRate, maxRequests, plannedRequests, raw });
  if (plannedRequests !== null && plannedRequests > maxRequests) reject(production ? "production-bounds" : "invalid-input", "max-requests is lower than the requests the smoke profile makes");

  // #1006: RateLimits:Search raised on a disposable Development stack; it is the only way a search share above 80% of 120/min is accepted.
  const searchLimit = raw.searchLimit === undefined ? undefined : num(raw.searchLimit, "search-limit", 1, 1000000, { integer: true });
  if (searchLimit !== undefined && production) reject("production-override", "--search-limit is not allowed against production");

  const rates = profile === "smoke" ? [rate] : profile === "load" ? steps : [rate];
  const iterationsPerStep = profile === "load" ? stepDuration : duration;
  if (profile !== "smoke") {
    for (const r of rates) {
      if (r * iterationsPerStep < totalWeight(entries)) reject("insufficient-samples", `rate x duration must cover at least ${totalWeight(entries)} iterations so every scenario is sampled`);
      checkRateLimits(r, entries, Boolean(raw.rateLimitsRaised), searchLimit);
    }
  }

  const runId = sanitizeRunId(raw.runId ?? newRunId());
  const needsAuth = entries.some((e) => e.auth);
  let auth = { mode: "none" };
  if (needsAuth) {
    if (production) {
      if (!String(env.PERF_BEARER_TOKEN ?? "").trim()) reject("missing-credentials", "PERF_BEARER_TOKEN is required for authenticated production reads");
      if (!String(env.PERF_EXPECTED_VERSION ?? "").trim()) reject("missing-expected-version", "PERF_EXPECTED_VERSION is required to verify the deployed version before production traffic");
      auth = { mode: "bearer" };
    } else {
      auth = { mode: "devtest", userId: PERF_USER_ID, setupAdminId: PERF_ADMIN_ID };
    }
  }

  return Object.freeze({
    profile,
    target: Object.freeze({ ...target, insecureTls: target.kind === "local" && target.https }),
    runId,
    production,
    auth: Object.freeze(auth),
    redirects: 0,
    entryKeys: entries.map((e) => e.key),
    plannedRequests,
    maxRequests,
    inputs: Object.freeze({ vus, rate, duration, steps, stepDuration, p95Ms, errorRate, rateLimitsRaised: Boolean(raw.rateLimitsRaised), searchLimit }),
    k6Path: raw.k6 ?? null,
    expectedVersion: production ? String(env.PERF_EXPECTED_VERSION ?? "").trim() : null,
    outDir: raw.outDir ?? null,
    validateOnly: Boolean(raw.validateOnly),
  });
}

function enforceProductionOptIn(raw, profile, approvals, env) {
  if (!raw.allowProduction) reject("production-not-opted-in", "production needs --allow-production");
  if (profile !== "smoke") reject("production-profile", "only the smoke profile may run against production");
  if (env.PERF_K6 !== undefined && String(env.PERF_K6).trim() !== "") reject("production-override", "PERF_K6 cannot override k6 against production");
  if (raw.insecure) reject("production-override", "--insecure is not allowed against production");
  if (raw.k6 !== undefined) reject("production-override", "the k6 path cannot be overridden against production");
  if (raw.rateLimitsRaised) reject("production-override", "--rate-limits-raised is not allowed against production");
  if (raw.p95Ms !== undefined || raw.errorRate !== undefined) reject("production-override", "production thresholds are fixed");
  const missing = Object.entries(approvals.production.prerequisites).filter(([, ok]) => ok !== true).map(([name]) => name);
  if (missing.length > 0) reject("production-unverified", `production prerequisites are unverified: ${missing.join(", ")}`);
}

function enforceProductionBounds({ vus, rate, duration, maxRequests, plannedRequests }) {
  const L = PRODUCTION_LIMITS;
  if (vus > L.vus || rate > L.ratePerSecond || duration > L.durationSeconds || maxRequests > L.maxRequests) {
    reject("production-bounds", `production smoke is limited to ${L.vus} VU, ${L.ratePerSecond} request per second, ${L.durationSeconds}s and ${L.maxRequests} requests`);
  }
  // 1 request/s for the sequence plus probes must fit in the duration and the request ceiling.
  if (plannedRequests > L.maxRequests || plannedRequests / rate > duration) {
    reject("production-bounds", "the smoke sequence plus probes would exceed the production request or time ceiling");
  }
}

/** The profile must stay inside the limiter budget unless the operator acknowledges a disposable stack with raised limits. */
export function checkRateLimits(iterationsPerSecond, entries, raised, searchLimit) {
  const perMinute = iterationsPerSecond * 60;
  const safeGlobal = RATE_LIMITS.globalPerMinute * 0.8;
  if (!raised && perMinute > safeGlobal) reject("rate-limit", `${perMinute} requests/min exceeds 80% of the global limit (${RATE_LIMITS.globalPerMinute}/min); raise RateLimits on a disposable stack and pass --rate-limits-raised`);
  const total = totalWeight(entries);
  for (const e of entries) {
    // RateLimits:Search is honoured only by a Development API (#1006), so a higher share needs the raised limit supplied (--search-limit).
    const searchPerMinute = searchLimitPerMinute(searchLimit);
    if (e.search && perMinute * (e.weight / total) > searchPerMinute * 0.8) {
      reject("rate-limit", `the search share would exceed 80% of the search limit (${searchPerMinute}/min); on a disposable Development stack set RateLimits__Search__PermitLimit and pass --search-limit`);
    }
    if (e.large && perMinute * (e.weight / total) * 10 > RATE_LIMITS.largePagePer10Minutes) {
      reject("rate-limit", "large pages would exceed the large-page limit");
    }
  }
}

/** The k6 executor for one run (a load profile runs one executor per step, see Run-PerfTest). */
export function buildExecutor(config, rate = config.inputs.rate, durationSeconds = config.inputs.duration) {
  if (config.profile === "smoke") {
    return { executor: "per-vu-iterations", vus: 1, iterations: 1, maxDuration: `${Math.max(1, Math.ceil(durationSeconds))}s`, exec: "run" };
  }
  const maxVUs = config.inputs.vus;
  return {
    executor: "constant-arrival-rate", rate, timeUnit: "1s", duration: `${Math.ceil(durationSeconds)}s`,
    preAllocatedVUs: Math.min(maxVUs, Math.max(1, Math.ceil(rate / 2))), maxVUs, exec: "run",
  };
}

/** k6 thresholds. Content failures always fail; latency and error thresholds abort baseline, load and production runs early. */
export function buildThresholds(config, rate = config.inputs.rate, durationSeconds = config.inputs.duration) {
  const { p95Ms, errorRate } = config.inputs;
  const abort = config.profile !== "smoke" || config.production;
  const t = (threshold) => (abort ? { threshold, abortOnFail: true, delayAbortEval: "10s" } : threshold);
  const thresholds = { http_req_failed: [t(`rate<=${errorRate}`)] };
  for (const key of config.entryKeys) {
    thresholds[`http_req_duration{endpoint:${key}}`] = [t(`p(95)<${p95Ms}`)];
    thresholds[`http_reqs{endpoint:${key}}`] = ["count>0"];
    thresholds[`perf_fail_content{endpoint:${key}}`] = [{ threshold: "count==0", abortOnFail: abort && config.production }];
    thresholds[`perf_fail_http{endpoint:${key}}`] = [`count<=${errorRate === 0 ? 0 : Math.ceil(errorRate * Math.max(1, rate * durationSeconds))}`];
    thresholds[`perf_fail_transport{endpoint:${key}}`] = ["count==0"];
  }
  if (config.profile !== "smoke") thresholds.dropped_iterations = [`count<=${Math.floor(0.01 * rate * durationSeconds)}`];
  return thresholds;
}

export { ENTRIES };
