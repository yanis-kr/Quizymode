// prod-stress profile: guards reject before any request, bounds are computed, aborts are immediate, search is excluded.
// Only fake local servers are used; nothing here contacts production.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { STRESS_APPROVALS, STRESS_LIMITS, STRESS_WORKLOAD, buildStressRequest, parseStressArgs, resolveStressConfig, runStress, stressMain } from "../../tests/performance/lib/prod-stress.mjs";
import { APPROVALS } from "../../tests/performance/lib/config.mjs";

const PROD = "https://container-service-1.g3tzw2psg9dm4.us-east-1.cs.amazonlightsail.com";
const ID = "9c536e25-e9e7-4356-b675-52d729469441";

async function fake(handler = () => 200) {
  const log = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    log.push({ path: url.pathname, query: url.search, ua: req.headers["user-agent"], runId: req.headers["x-run-id"], auth: req.headers.authorization });
    const status = handler(url, log.length);
    const body = url.pathname === "/health" ? "Healthy"
      : url.pathname === "/categories" ? JSON.stringify({ categories: [{ category: "trivia", count: 5 }] })
      : url.pathname === "/items" ? JSON.stringify({ items: [{ id: ID }] }) : "{}";
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { log, origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

const args = (target, extra = []) => ["--profile", "prod-stress", "--target", target, "--allow-production-stress", "--run-id", "stress-1", "--confirm-run-id", "stress-1", ...extra];
const quiet = { log: () => {} };

test("approved origin is only in the stress approvals; smoke production stays blocked", () => {
  assert.deepEqual([...STRESS_APPROVALS.origins], [PROD]);
  assert.deepEqual([...APPROVALS.production.origins], []);
});

test("defaults: 5..30 req/s, 60s steps, computed ceiling, under the global limit", () => {
  const c = resolveStressConfig(parseStressArgs(args(PROD)));
  assert.deepEqual([...c.steps], [5, 10, 15, 20, 25, 30]);
  assert.deepEqual([...c.plannedPerStep], [300, 600, 900, 1200, 1500, 1800]);
  assert.equal(c.maxRequests, 6300 + STRESS_LIMITS.preflightRequests);
  assert.ok(c.steps.at(-1) * 60 <= 2400 * 0.8);
});

test("rejections happen before any request", async () => {
  const api = await fake();
  try {
    const cases = [
      args(api.origin).filter((a) => a !== "--allow-production-stress"),
      ["--profile", "prod-stress", "--target", api.origin, "--allow-production-stress", "--run-id", "stress-1", "--confirm-run-id", "other"],
      ["--profile", "prod-stress", "--target", api.origin, "--allow-production-stress", "--run-id", "stress-1"],
      args(api.origin, ["--steps", "5,40"]),
      args(api.origin, ["--steps", "10,5"]),
      args(api.origin, ["--insecure"]),
      args(api.origin, ["--redirects", "1"]),
      args(api.origin, ["--step-duration", "600"]),
      args(api.origin, ["--bogus", "1"]),
      args("http://example.com"),
      args("https://example.com"),
      args(`${PROD}/health`),
      args(PROD.replace("https", "http")),
    ];
    for (const argv of cases) assert.equal(await stressMain(argv, quiet), 2, argv.join(" "));
    assert.equal(await stressMain(args(PROD), { ...quiet, approvals: { origins: [] } }), 2);
    assert.equal(api.log.length, 0);
  } finally { await api.close(); }
});

test("env cannot bypass the explicit flags", async () => {
  process.env.PERF_ALLOW_PRODUCTION_STRESS = "1";
  try { assert.equal(await stressMain(["--profile", "prod-stress", "--target", PROD, "--run-id", "x", "--confirm-run-id", "x"], quiet), 2); } finally { delete process.env.PERF_ALLOW_PRODUCTION_STRESS; }
});

test("validate-only on the approved origin sends nothing and exits 0", async () => {
  assert.equal(await stressMain(args(PROD, ["--validate-only"]), quiet), 0);
});

test("the workload excludes /search, auth, mutation routes and page sizes above 100", () => {
  const fx = { category: "trivia", itemIds: [ID] };
  for (const [n, key] of STRESS_WORKLOAD.entries()) {
    const r = buildStressRequest(key, fx, n);
    assert.ok(!r.path.startsWith("/search") && !r.path.startsWith("/analytics"), r.path);
    assert.ok(!r.query.pageSize || r.query.pageSize <= 50);
  }
  assert.ok(!STRESS_WORKLOAD.includes("search"));
});

test("a passing ramp sends exactly the planned requests with the traffic headers and no auth", async () => {
  const api = await fake();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stress-"));
  try {
    const code = await stressMain(args(api.origin, ["--steps", "10,20", "--step-duration", "10", "--out-dir", dir]), quiet);
    assert.equal(code, 0);
    assert.equal(api.log.length, 3 + 100 + 200);
    for (const r of api.log) { assert.match(r.ua, /QuizymodeE2E\/k6$/); assert.equal(r.runId, "stress-1"); assert.equal(r.auth, undefined); assert.ok(r.path !== "/search"); }
    assert.equal(api.log[0].path, "/health");
    const s = JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8"));
    assert.equal(s.highestPassingStep.ratePerSecond, 20);
    assert.equal(s.firstDegradedStep, null);
    assert.match(s.window.startUtc, /Z$/);
  } finally { await api.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

for (const [name, status, reason] of [["429", 429, "rate-limited-429"], ["500", 500, "server-error"], ["403", 403, "auth-403"], ["401", 401, "auth-401"]]) {
  test(`abort immediately on the first ${name}`, async () => {
    const api = await fake((url, n) => (n === 20 ? status : 200));
    try {
      const c = resolveStressConfig(parseStressArgs(args(api.origin, ["--steps", "20", "--step-duration", "10"])));
      const r = await runStress(c);
      assert.equal(r.abortReason, reason);
      assert.equal(r.firstDegradedStep, 1);
      assert.equal(r.highestPassingStep, null);
      assert.ok(api.log.length < 40, `sent ${api.log.length}`);
    } finally { await api.close(); }
  });
}

test("a transport failure aborts", async () => {
  const api = await fake();
  const c = resolveStressConfig(parseStressArgs(args(api.origin, ["--steps", "10", "--step-duration", "10"])));
  await api.close();
  const r = await runStress(c);
  assert.ok(r.abortReason.startsWith("preflight"));
  assert.equal(r.requestsSent, 1);
});

test("a p95 breach aborts and reports the highest passing step", async () => {
  // Slow only from request 150 on (second step).
  let count = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const delay = ++count > 150 ? 120 : 0;
    setTimeout(() => {
      res.writeHead(200);
      res.end(url.pathname === "/health" ? "Healthy" : url.pathname === "/categories" ? JSON.stringify({ categories: [{ category: "t", count: 1 }] }) : url.pathname === "/items" ? JSON.stringify({ items: [{ id: ID }] }) : "{}");
    }, delay);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const c = resolveStressConfig(parseStressArgs(args(`http://127.0.0.1:${server.address().port}`, ["--steps", "10,20", "--step-duration", "10", "--p95-ms", "50"])));
    const r = await runStress(c);
    assert.equal(r.abortReason, "p95-breach");
    assert.equal(r.highestPassingStep.ratePerSecond, 10);
    assert.equal(r.firstDegradedStep, 2);
  } finally { server.closeAllConnections(); server.close(); }
});

test("unhealthy pre-flight sends one request and no workload", async () => {
  const api = await fake((url) => (url.pathname === "/health" ? 503 : 200));
  try {
    const c = resolveStressConfig(parseStressArgs(args(api.origin)));
    const r = await runStress(c);
    assert.equal(r.abortReason, "preflight-unhealthy");
    assert.equal(api.log.length, 1);
  } finally { await api.close(); }
});

test("the hard request ceiling is enforced in the client", async () => {
  const api = await fake();
  try {
    const c = resolveStressConfig(parseStressArgs(args(api.origin, ["--steps", "10", "--step-duration", "10"])));
    const r = await runStress({ ...c, maxRequests: 50 });
    assert.equal(r.abortReason, "request-ceiling");
    assert.equal(api.log.length, 50);
  } finally { await api.close(); }
});
