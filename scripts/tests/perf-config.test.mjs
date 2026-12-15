// #998: k6 performance testing. Configuration, guard matrix, content checks and reports (no k6, no network).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  APPROVALS, ConfigError, PRODUCTION_LIMITS, buildExecutor, buildThresholds, classifyTarget, parseArgs, resolveConfig, sanitizeRunId,
} from "../../tests/performance/lib/config.mjs";
import { DAILY_PER_SLOT, dailyQuestionText, loadManifest, verifyFixtures, verifyManifestShape } from "../../tests/performance/lib/fixtures.mjs";
import { buildStepResult, buildSummary, redact, renderMarkdown, writeReports } from "../../tests/performance/lib/report.mjs";
import { ENTRIES, WORKLOAD_VERSION, dailyHistory, encodeHistory, entriesFor, pickEntry, buildRequest, totalWeight } from "../../tests/performance/k6/catalog.js";
import { classify } from "../../tests/performance/k6/checks.js";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const manifest = loadManifest();
const PROD = "https://api.example.test";
const verifiedApprovals = {
  production: { origins: [PROD], prerequisites: { deployedVersionProbe: true, internalFlag: true, auditExclusion: true, isolatedControl: true, productionConfigEvidence: true } },
};
const prodEnv = { PERF_BEARER_TOKEN: "tok-0123456789", PERF_EXPECTED_VERSION: "3.230.0" };
const code = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof ConfigError, `expected ConfigError, got ${e}`); return e.code; } assert.fail("expected the input to be rejected"); };
const local = (extra = {}) => resolveConfig({ target: "http://127.0.0.1:8082", ...extra });
const prod = (extra = {}, env = prodEnv, approvals = verifiedApprovals) =>
  resolveConfig({ target: PROD, profile: "smoke", allowProduction: true, ...extra }, { env, approvals });

test("AC #998 AC2: smoke, baseline and load are selectable and carry their own defaults", () => {
  assert.equal(local().profile, "smoke");
  const b = local({ profile: "baseline" });
  assert.equal(buildExecutor(b).executor, "constant-arrival-rate");
  const l = local({ profile: "load" });
  assert.deepEqual(l.inputs.steps, [5, 10, 15, 20]);
  assert.equal(buildExecutor(local()).executor, "per-vu-iterations");
  assert.throws(() => local({ profile: "stress" }), /profile must be one of/);
});

test("AC #998 AC2: valid VU, rate, duration and threshold inputs are applied", () => {
  const c = local({ profile: "baseline", vus: "30", rate: "12", duration: "90s", p95Ms: "500", errorRate: "0.02" });
  assert.deepEqual([c.inputs.vus, c.inputs.rate, c.inputs.duration, c.inputs.p95Ms, c.inputs.errorRate], [30, 12, 90, 500, 0.02]);
  const t = buildThresholds(c);
  assert.deepEqual(t["http_req_duration{endpoint:search}"], [{ threshold: "p(95)<500", abortOnFail: true, delayAbortEval: "10s" }]);
  assert.equal(t["perf_fail_content{endpoint:search}"][0].threshold, "count==0");
  assert.deepEqual(t["http_reqs{endpoint:search}"], ["count>0"]);
  const ex = buildExecutor(c);
  assert.equal(ex.rate, 12);
  assert.equal(ex.maxVUs, 30);
  assert.equal(ex.duration, "90s");
});

test("AC #998 AC2: invalid inputs are rejected before any run", () => {
  for (const extra of [{ vus: "0" }, { vus: "1.5" }, { rate: "-1" }, { duration: "soon" }, { duration: "0" }, { p95Ms: "0" }, { errorRate: "2" }, { maxRequests: "x" }]) {
    assert.equal(code(() => local({ profile: "baseline", ...extra })), "invalid-input", JSON.stringify(extra));
  }
  assert.equal(code(() => parseArgs(["--bogus", "1"])), "invalid-input");
  assert.equal(code(() => resolveConfig({})), "invalid-input");
  assert.equal(code(() => local({ profile: "load", steps: "10,5" })), "invalid-input");
});

test("AC #998 AC2: argv parsing maps options and flags", () => {
  const raw = parseArgs(["--profile", "baseline", "--target=http://localhost:8082", "--rate", "5", "--validate-only"]);
  assert.deepEqual(raw, { profile: "baseline", target: "http://localhost:8082", rate: "5", validateOnly: true });
});

test("AC #998 AC2: a run must cover every scenario and stay inside the rate limiters", () => {
  assert.equal(code(() => local({ profile: "baseline", rate: "1", duration: "10s" })), "insufficient-samples");
  assert.equal(code(() => local({ profile: "baseline", rate: "40", duration: "60s" })), "rate-limit");
  assert.equal(code(() => local({ profile: "load", steps: "25", stepDuration: "30s" })), "rate-limit");
  // Raising the global limit on a disposable stack does not lift the search limit; only a supplied raised search limit does (#1006).
  assert.equal(code(() => local({ profile: "load", steps: "60", stepDuration: "30s", rateLimitsRaised: true })), "rate-limit");
  assert.equal(code(() => local({ profile: "load", steps: "60", stepDuration: "30s", rateLimitsRaised: true, searchLimit: "120" })), "rate-limit");
  assert.ok(local({ profile: "load", steps: "60", stepDuration: "30s", rateLimitsRaised: true, searchLimit: "600" }));
  assert.equal(code(() => local({ profile: "baseline", rate: "35", duration: "60s", searchLimit: "600" })), "rate-limit"); // global 80% still applies
  assert.equal(code(() => local({ profile: "baseline", rate: "10", duration: "60s", searchLimit: "0" })), "invalid-input");
  assert.ok(local({ profile: "baseline", rate: "10", duration: "60s" }));
});

test("AC #998 AC3: unknown targets, bad URLs and redirect following are rejected", () => {
  assert.equal(code(() => resolveConfig({ target: "https://example.com" })), "unknown-target");
  assert.equal(code(() => resolveConfig({ target: "http://example.com" })), "insecure-url");
  assert.equal(code(() => resolveConfig({ target: "ftp://localhost" })), "invalid-input");
  assert.equal(code(() => resolveConfig({ target: "http://user:pw@localhost:8082" })), "invalid-input");
  assert.equal(code(() => resolveConfig({ target: "http://localhost:8082/api?x=1" })), "invalid-input");
  assert.equal(code(() => local({ redirects: "5" })), "redirects-not-allowed");
  assert.equal(local({ redirects: "0" }).redirects, 0);
  // Only exact approved production origins qualify: a look-alike host or http scheme does not.
  assert.equal(code(() => classifyTarget(`${PROD}.evil.test`, verifiedApprovals)), "unknown-target");
  assert.equal(code(() => classifyTarget("http://api.example.test", verifiedApprovals)), "insecure-url");
  assert.equal(classifyTarget(PROD, verifiedApprovals).kind, "production");
});

test("AC #998 AC3: production is disabled by default and cannot be enabled from the command line", () => {
  assert.equal(APPROVALS.production.origins.length, 0);
  assert.equal(code(() => resolveConfig({ target: PROD, profile: "smoke", allowProduction: true }, { env: prodEnv })), "unknown-target");
});

test("AC #998 AC3: production guard matrix", () => {
  assert.equal(code(() => prod({ allowProduction: false })), "production-not-opted-in");
  assert.equal(code(() => prod({ profile: "baseline" })), "production-profile");
  assert.equal(code(() => prod({ profile: "load" })), "production-profile");
  assert.equal(code(() => prod({ redirects: "1" })), "production-redirects");
  assert.equal(code(() => prod({ vus: "2" })), "production-bounds");
  assert.equal(code(() => prod({ rate: "2" })), "production-bounds");
  assert.equal(code(() => prod({ duration: "61s" })), "production-bounds");
  assert.equal(code(() => prod({ maxRequests: "61" })), "production-bounds");
  assert.equal(code(() => prod({ maxRequests: "5" })), "production-bounds");
  assert.equal(code(() => prod({ p95Ms: "5000" })), "production-override");
  assert.equal(code(() => prod({ errorRate: "0.5" })), "production-override");
  assert.equal(code(() => prod({ k6: "/tmp/fake-k6" })), "production-override");
  assert.equal(code(() => prod({ insecure: true })), "production-override");
  assert.equal(code(() => prod({ rateLimitsRaised: true })), "production-override");
  assert.equal(code(() => prod({ searchLimit: "600" })), "production-override");
  assert.equal(code(() => prod({}, {})), "missing-credentials");
  assert.equal(code(() => prod({}, { PERF_BEARER_TOKEN: "  ", PERF_EXPECTED_VERSION: "3.230.0" })), "missing-credentials");
  assert.equal(code(() => prod({}, { PERF_BEARER_TOKEN: "tok-0123456789" })), "missing-expected-version");
  // The PERF_K6 environment variable is an override too: it cannot swap the k6 binary for a production run.
  assert.equal(code(() => prod({}, { ...prodEnv, PERF_K6: "/tmp/evil-k6" })), "production-override");
  assert.equal(prod({}, { ...prodEnv, PERF_K6: "" }).production, true);
  assert.equal(prod().expectedVersion, "3.230.0");
});

test("AC #998 AC3: unverified production prerequisites keep production disabled", () => {
  for (const missing of ["deployedVersionProbe", "internalFlag", "auditExclusion", "isolatedControl", "productionConfigEvidence"]) {
    const approvals = { production: { origins: [PROD], prerequisites: { ...verifiedApprovals.production.prerequisites, [missing]: false } } };
    assert.equal(code(() => prod({}, prodEnv, approvals)), "production-unverified", missing);
  }
});

test("AC #998 AC3: an approved production smoke stays inside the aggregate bounds", () => {
  const c = prod();
  assert.equal(c.production, true);
  assert.equal(c.auth.mode, "bearer");
  assert.equal(c.inputs.vus, 1);
  assert.ok(c.inputs.rate <= PRODUCTION_LIMITS.ratePerSecond);
  assert.ok(c.inputs.duration <= PRODUCTION_LIMITS.durationSeconds);
  // The sequence plus the health probe fit the 60 request ceiling and the 60 second window at 1 request per second.
  assert.ok(c.plannedRequests + 0 <= PRODUCTION_LIMITS.maxRequests);
  assert.ok(c.plannedRequests / c.inputs.rate <= c.inputs.duration);
  assert.equal(c.target.insecureTls, false);
  assert.equal(c.entryKeys.includes("items_large"), false, "no large page against production");
  assert.equal(c.inputs.p95Ms, PRODUCTION_LIMITS.p95Ms);
  // Production safety thresholds abort on the first breach.
  assert.equal(buildThresholds(c)["http_req_duration{endpoint:search}"][0].abortOnFail, true);
});

test("AC #998: TLS verification is skipped only for a local https target", () => {
  assert.equal(resolveConfig({ target: "https://localhost:8082" }).target.insecureTls, true);
  assert.equal(resolveConfig({ target: "http://localhost:8082" }).target.insecureTls, false);
  assert.equal(prod().target.insecureTls, false);
});

test("AC #998: local runs use the non-admin DevTest identity and need no secret", () => {
  const c = local();
  assert.deepEqual([c.auth.mode, c.auth.userId], ["devtest", "perf-user"]);
  assert.notEqual(c.auth.userId, c.auth.setupAdminId);
});

test("AC #998: run ids are sanitised to the token alphabet and 40 characters", () => {
  assert.equal(sanitizeRunId("a b/c\\d"), "a-b-c-d");
  assert.equal(sanitizeRunId("x".repeat(80)).length, 40);
  assert.equal(sanitizeRunId(""), "local");
});

test("AC #998: the workload reads only: no analytics or mutation routes, versioned fixtures", () => {
  const all = ENTRIES.flatMap((e) => buildRequest(e, { ...manifest, runtime: {} }, 3).path);
  for (const p of all) assert.ok(!/analytics|page-view|client-errors|feedback|ratings|comments/i.test(p), p);
  const keys = ENTRIES.map((e) => e.key);
  for (const required of ["categories", "taxonomy", "featured", "item_by_id", "search", "collections_discover", "collection_detail", "collection_items", "my_collections", "items_random", "items_nav", "items_keyword"]) {
    assert.ok(keys.includes(required), required);
  }
  const sizes = ENTRIES.filter((e) => e.key.startsWith("items_p")).map((e) => buildRequest(e, manifest).query.pageSize);
  assert.deepEqual(sizes, [10, 25, 50]);
  assert.equal(buildRequest(ENTRIES.find((e) => e.key === "items_random"), manifest).query.isRandom, true);
  // pageSize above 100 exists only in the smoke profile and never against production.
  assert.ok(entriesFor("smoke").some((e) => e.large));
  assert.ok(!entriesFor("baseline").some((e) => e.large));
  assert.ok(!entriesFor("smoke", { production: true }).some((e) => e.large));
  // The weighted pick is deterministic and covers every entry once per cycle.
  const entries = entriesFor("baseline");
  const cycle = new Set(Array.from({ length: totalWeight(entries) }, (_, n) => pickEntry(entries, n).key));
  assert.equal(cycle.size, entries.length);
});

test("AC #998: the fixture manifest verifies against the checked-in seed source and fails on drift", () => {
  assert.deepEqual(verifyManifestShape(manifest), []);
  verifyFixtures(manifest, repoRoot);
  const drifted = structuredClone(manifest);
  drifted.items[0].question = "changed";
  assert.throws(() => verifyFixtures(drifted, repoRoot), /item-drift/);
  const broken = structuredClone(manifest);
  broken.search.itemId = "00000000-0000-4000-8000-000000000000";
  assert.throws(() => verifyFixtures(broken, repoRoot), /search\.itemId/);
});

// ---- content checks: HTTP 200 with the wrong content must fail ------------------------------------------------------------
const entry = (key) => ENTRIES.find((e) => e.key === key);
const fx = { ...manifest, runtime: {} };
const page = (items, extra = {}) => JSON.stringify({ items, totalCount: items.length, page: 1, pageSize: 10, totalPages: 1, ...extra });
const item = (f) => ({ id: f.id, category: f.category, question: f.question, correctAnswer: "a", incorrectAnswers: ["b"], keywords: f.keywords.map((name) => ({ name })) });
const trivia = manifest.items.filter((i) => i.category === "trivia");

function run(key, status, body, n = 0) {
  const req = buildRequest(entry(key), fx, n);
  return classify(entry(key), status, body, req, fx);
}

test("AC #998 AC1: a correct items page passes and the same shape with wrong content fails", () => {
  const ok = page(trivia.slice(0, 10).map(item), { totalCount: 15, totalPages: 2 });
  assert.equal(run("items_p10", 200, ok).cls, "ok");
  const wrongCategory = page(trivia.slice(0, 10).map((f) => ({ ...item(f), category: "history" })), { totalCount: 15, totalPages: 2 });
  assert.deepEqual(run("items_p10", 200, wrongCategory), { cls: "content", reasons: ["category-filter"] });
  assert.ok(run("items_p10", 200, page([], { totalCount: 0, totalPages: 0 })).reasons.includes("too-few-items"));
  const foreign = page([{ ...item(trivia[0]), id: "99999999-9999-4999-8999-999999999999" }, ...trivia.slice(1, 10).map(item)], { totalCount: 15, totalPages: 2 });
  assert.ok(run("items_p10", 200, foreign).reasons.includes("item-not-in-fixture"));
  assert.ok(run("items_p10", 200, ok.replace('"pageSize":10', '"pageSize":11')).reasons.includes("page-size-echo"));
});

test("AC #998 AC1: failure classes are separate (transport, HTTP, content)", () => {
  assert.equal(run("categories", 0, "").cls, "transport");
  assert.deepEqual(run("categories", 500, "{}"), { cls: "http", reasons: ["status-500"] });
  assert.deepEqual(run("categories", 429, ""), { cls: "http", reasons: ["status-429"] });
  assert.equal(run("categories", 200, "<html>").cls, "content");
  assert.equal(run("categories", 200, JSON.stringify({ categories: [] })).cls, "content");
  assert.equal(run("categories", 200, JSON.stringify({ categories: [{ category: "Trivia", count: manifest.category.itemCount }] })).cls, "ok");
});

test("AC #998 AC1: random pages are validated against the fixture and filters, not for difference", () => {
  const a = page(trivia.slice(0, 10).map(item), { totalCount: 15, totalPages: 2 });
  assert.equal(run("items_random", 200, a).cls, "ok");
  assert.equal(run("items_random", 200, a).cls, "ok", "an identical second sample is fine");
  const out = page([item(manifest.items.find((i) => i.category !== "trivia")), ...trivia.slice(0, 9).map(item)], { totalCount: 15, totalPages: 2 });
  assert.ok(run("items_random", 200, out).reasons.includes("category-filter"));
});

test("AC #998 AC1: filter, search, item and collection checks use fixture content", () => {
  const nav = trivia.filter((f) => f.nav1 === "general");
  assert.equal(run("items_nav", 200, page(nav.map(item))).cls, "ok");
  assert.equal(run("items_nav", 200, page(trivia.slice(0, 5).map(item))).cls === "ok", trivia.slice(0, 5).every((f) => f.nav1 === "general"));
  const kw = trivia.filter((f) => f.keywords.includes("weird-animals"));
  assert.equal(run("items_keyword", 200, page(kw.map(item))).cls, "ok");
  assert.ok(run("items_keyword", 200, page(kw.map((f) => ({ ...item(f), keywords: [] })))).reasons.includes("keyword-filter"));
  const f0 = manifest.items[4];
  assert.equal(run("item_by_id", 200, JSON.stringify(item(f0)), 4).cls, "ok");
  assert.equal(run("item_by_id", 200, JSON.stringify({ ...item(f0), question: "x" }), 4).cls, "content");
  assert.equal(run("search", 200, JSON.stringify({ groups: { items: { results: [{ id: manifest.search.itemId }] } } })).cls, "ok");
  assert.equal(run("search", 200, JSON.stringify({ groups: { items: { results: [] } } })).cls, "content");
  const col = manifest.publicCollection;
  assert.equal(run("collections_discover", 200, JSON.stringify({ items: [{ id: col.id, name: col.name, itemCount: col.itemIds.length }] })).cls, "ok");
  assert.equal(run("collections_discover", 200, JSON.stringify({ items: [{ id: col.id, name: "Other", itemCount: 5 }] })).cls, "content");
  assert.equal(run("collection_detail", 200, JSON.stringify({ id: col.id, name: col.name, isPublic: true, itemCount: 5 })).cls, "ok");
  assert.equal(run("collection_detail", 200, JSON.stringify({ id: col.id, name: col.name, isPublic: false, itemCount: 5 })).cls, "content");
  const members = col.itemIds.map((id) => item(manifest.items.find((i) => i.id === id)));
  assert.equal(run("collection_items", 200, page(members, { pageSize: 50 })).cls, "ok");
  assert.equal(run("collection_items", 200, page(members.slice(1), { pageSize: 50 })).cls, "content");
  assert.equal(run("my_collections", 200, JSON.stringify({ collections: [{ id: "x", name: manifest.privateCollection.name, isPublic: false, itemCount: 1 }] })).cls, "ok");
  assert.equal(run("my_collections", 200, JSON.stringify({ collections: [{ id: "x", name: manifest.privateCollection.name, isPublic: true, itemCount: 1 }] })).cls, "content");
});

test("AC #998: check failure codes never contain response content", () => {
  const secretText = "SECRET-QUESTION-TEXT";
  const bad = page([{ ...item(trivia[0]), question: secretText }]);
  const result = run("items_p10", 200, bad);
  assert.ok(!JSON.stringify(result).includes(secretText));
});

// ---- reports -----------------------------------------------------------------------------------------------------------
function rawFor(keys, { slowKey, count = 10, zeroKey } = {}) {
  const metrics = { http_reqs: { values: { count: count * keys.length } }, http_req_failed: { values: { rate: 0 } }, vus_max: { values: { max: 4 } }, dropped_iterations: { values: { count: 2 }, thresholds: { "count<=5": { ok: true } } } };
  for (const key of keys) {
    const c = key === zeroKey ? 0 : count;
    metrics[`http_reqs{endpoint:${key}}`] = { values: { count: c }, thresholds: { "count>0": { ok: c > 0 } } };
    metrics[`http_req_duration{endpoint:${key}}`] = { values: { "p(50)": 10.123, "p(95)": key === slowKey ? 2000 : 30.456, "p(99)": 41.9 }, thresholds: { "p(95)<800": { ok: key !== slowKey } } };
    metrics[`perf_fail_content{endpoint:${key}}`] = { values: { count: key === slowKey ? 1 : 0 } };
    metrics[`perf_fail_http{endpoint:${key}}`] = { values: { count: 0 } };
    metrics[`perf_fail_transport{endpoint:${key}}`] = { values: { count: 0 } };
  }
  return { metrics, state: { testRunDurationMs: 10_000 } };
}

test("AC #998 AC2: the summary carries per-scenario p50/p95/p99, throughput, error rates and separate failure classes", () => {
  const config = local({ profile: "baseline", rate: "10", duration: "10s", runId: "r1" });
  config.entryKeys.length; // frozen config is readable
  const step = buildStepResult(rawFor(config.entryKeys, { slowKey: "search" }), { entryKeys: config.entryKeys, rate: 10, durationSeconds: 10, vus: 50, exitCode: 99 });
  const summary = buildSummary({ config, manifest, steps: [{ step, aborted: false }], window: { startUtc: "a", endUtc: "b" }, k6Version: "2.4.0", appVersion: "9.9.9", abort: { aborted: false, reason: null }, exitCode: 99 });
  const s = summary.scenarios.find((x) => x.key === "search");
  assert.deepEqual([s.p50Ms, s.p95Ms, s.p99Ms, s.requests, s.requestsPerSecond], [10.12, 2000, 41.9, 10, 1]);
  assert.deepEqual(s.failures, { transport: 0, http: 0, content: 1 });
  assert.equal(s.contentFailureRate, 0.1);
  assert.equal(summary.status, "threshold-failed");
  assert.equal(summary.overall.droppedIterations, 2);
  assert.deepEqual(summary.overall.vus, { configuredMax: 50, observedMax: 4 });
  assert.deepEqual(summary.thresholds.filter((t) => !t.ok).map((t) => t.metric), ["http_req_duration{endpoint:search}"]);
  const md = renderMarkdown(summary);
  assert.match(md, /\| search \| 10 \| 1 \| 10.12 \| 2000 \| 41.9 \| 0 \/ 0 \/ 1 \|/);
  assert.match(md, /Status: \*\*threshold-failed\*\*/);
});

test("AC #998 AC2: a run with no required samples is a failure, never a pass", () => {
  const config = local({ profile: "baseline", rate: "10", duration: "10s" });
  const step = buildStepResult(rawFor(config.entryKeys, { zeroKey: "search" }), { entryKeys: config.entryKeys, rate: 10, durationSeconds: 10, vus: 50, exitCode: 0 });
  assert.equal(step.zeroSamples, true);
  const summary = buildSummary({ config, manifest, steps: [{ step, aborted: false }], window: {}, abort: { aborted: false, reason: null }, exitCode: 0 });
  assert.equal(summary.status, "no-samples");
  const empty = buildSummary({ config, manifest, steps: [], window: {}, abort: { aborted: false, reason: null }, exitCode: 0 });
  assert.equal(empty.status, "no-samples");
});

test("AC #998 AC2: load steps report the highest passing step and the configured ceiling", () => {
  const config = local({ profile: "load", steps: "5,10,15", stepDuration: "30s" });
  const mk = (rate, opts) => ({ step: buildStepResult(rawFor(config.entryKeys, opts), { entryKeys: config.entryKeys, rate, durationSeconds: 30, vus: 100, exitCode: opts?.slowKey ? 99 : 0 }), aborted: false });
  const args = (steps, exitCode = 0) => ({ config, manifest, steps, window: {}, abort: { aborted: false, reason: null }, exitCode });
  const ceiling = buildSummary(args([mk(5), mk(10), mk(15)]));
  assert.equal(ceiling.highestPassingRate, 15);
  assert.equal(ceiling.reachedConfiguredCeiling, true);
  const saturated = buildSummary(args([mk(5), mk(10, { slowKey: "search" })], 99));
  assert.equal(saturated.highestPassingRate, 5);
  assert.equal(saturated.reachedConfiguredCeiling, false);
  assert.match(renderMarkdown(saturated), /Highest step meeting thresholds: 5/);
});

test("AC #998 AC3: redaction removes tokens and headers, and a leaking report is refused", () => {
  const token = "abcDEF0123456789token";
  const out = redact(`Authorization: Bearer ${token} and DevTest perf-user and eyJhbGciOiJI.eyJzdWIiOiIx.sig plus raw ${token}`, [token]);
  assert.ok(!out.includes(token));
  assert.ok(!/perf-user|eyJhbGci/.test(out));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "perf-report-"));
  try {
    const config = local({ profile: "baseline", rate: "10", duration: "10s", runId: token });
    const step = buildStepResult(rawFor(config.entryKeys), { entryKeys: config.entryKeys, rate: 10, durationSeconds: 10, vus: 50, exitCode: 0 });
    const summary = buildSummary({ config, manifest, steps: [{ step, aborted: false }], window: {}, abort: { aborted: false, reason: null }, exitCode: 0 });
    assert.throws(() => writeReports(dir, summary, [token]), /secret/);
    assert.deepEqual(fs.readdirSync(dir), [], "nothing is written when a secret is present");
    const ok = buildSummary({ config: { ...config, runId: "safe-id" }, manifest, steps: [{ step, aborted: false }], window: {}, abort: { aborted: false, reason: null }, exitCode: 0 });
    writeReports(dir, ok, [token]);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["summary.json", "summary.md"]);
    const text = fs.readFileSync(path.join(dir, "summary.json"), "utf8");
    assert.ok(!/authorization|bearer |devtest perf|"question"|correctAnswer/i.test(text));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- #1109 AC9: the read-only daily_questions entry ---------------------------------------------------------------------
const guid = (n) => `${String(n).padStart(8, "0")}-0000-4000-8000-${(0xabc00000 + n).toString(16).padStart(12, "0")}`;

test("AC #1109 AC9b: encodeHistory matches the API vectors and 200 ids give 1,067 characters", () => {
  assert.equal(encodeHistory(["a3f6d595-fccc-4387-979f-c053eaca7827"]), "6sp4Jw");
  assert.equal(encodeHistory(["57b0b625-841b-4e47-8dd8-f6777cfaab98"]), "fPqrmA");
  assert.equal(encodeHistory(["ffffffff-ffff-ffff-ffff-ffffffffffff"]), "_____w");
  assert.equal(encodeHistory(["00000000-0000-0000-0000-000000000000"]), "AAAAAA");
  assert.equal(encodeHistory(["8F9B8C14-8D30-4D94-9B20-4C7BB7F7F511"]), "t_f1EQ");
  assert.equal(encodeHistory(["a3f6d595-fccc-4387-979f-c053eaca7827", "57b0b625-841b-4e47-8dd8-f6777cfaab98"]), "6sp4J3z6q5g");
  assert.equal(encodeHistory(Array.from({ length: 200 }, (_, i) => guid(i))).length, 1067);
});

test("AC #1109 AC9b: daily_questions is a read-only GET with two lists and a bumped workload version", () => {
  const e = ENTRIES.find((x) => x.key === "daily_questions");
  assert.ok(e && !e.auth && !e.smokeOnly && !e.large && e.weight > 0);
  assert.ok(WORKLOAD_VERSION >= 2);
  const req = buildRequest(e, { ...manifest, runtime: {} });
  assert.equal(req.path, "/daily-questions");
  assert.deepEqual(Object.keys(req.query).sort(), ["answered", "seen"]);
  assert.ok(/^[A-Za-z0-9_-]+$/.test(req.query.seen) && /^[A-Za-z0-9_-]+$/.test(req.query.answered));
  // Provisioned lists are used as given.
  const full = { seen: "A".repeat(1067), answered: "B".repeat(1067) };
  assert.deepEqual(dailyHistory({ ...manifest, runtime: { dailyQuestions: full } }), full);
  // Allowed in production smoke (read-only), and the production request ceiling is unchanged.
  assert.ok(entriesFor("smoke", { production: true }).some((x) => x.key === "daily_questions"));
  assert.equal(PRODUCTION_LIMITS.maxRequests, 60);
  assert.ok(entriesFor("smoke", { production: true }).length + PRODUCTION_LIMITS.probeRequests <= PRODUCTION_LIMITS.maxRequests);
  assert.doesNotThrow(() => prod());
});

test("AC #1109 AC9b: the daily_questions check needs HTTP 200 with five questions in slot order", () => {
  const slotItemIds = [1, 2, 3, 4, 5].map((s) => [guid(s * 10), guid(s * 10 + 1)]);
  const runtime = { dailyQuestions: { seen: "x", answered: "y", slotItemIds } };
  const q = (id) => ({ id, question: "q", correctAnswer: "a", incorrectAnswers: ["b"], collections: [] });
  const body = (ids) => JSON.stringify({ items: ids.map(q) });
  const check = (status, text, rt = runtime) => classify(entry("daily_questions"), status, text, {}, { ...manifest, runtime: rt });
  const good = slotItemIds.map((ids) => ids[0]);
  assert.equal(check(200, body(good)).cls, "ok");
  assert.equal(check(200, body(good), {}).cls, "ok", "without a provisioned pool only the shape is checked");
  assert.equal(check(500, "").cls, "http");
  assert.ok(check(200, body(good.slice(1))).reasons.includes("daily-count"));
  assert.ok(check(200, body([...good].reverse())).reasons.includes("slot-order"));
  assert.ok(check(200, body([good[0], good[0], ...good.slice(2)])).reasons.includes("duplicate-item"));
  assert.ok(check(200, JSON.stringify({ items: "x" })).reasons.includes("daily-shape"));
});

test("AC #1109 AC9: pool question text is deterministic per run and unique", () => {
  const a = Array.from({ length: DAILY_PER_SLOT }, (_, i) => dailyQuestionText("run-a", 1000 + i));
  assert.equal(new Set(a).size, DAILY_PER_SLOT);
  assert.equal(dailyQuestionText("run-a", 1000), a[0]);
  assert.notEqual(dailyQuestionText("run-b", 1000), a[0]);
});
