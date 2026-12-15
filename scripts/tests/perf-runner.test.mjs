// #998: the launcher end to end with a fake k6 executable and a fake local API (no real k6 or database needed), plus the
// workflow contract. One test runs the real k6 against the fake API when k6 is installed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VERSION_HEADER, childBaseEnv, normalizeVersion } from "../../tests/performance/Run-PerfTest.mjs";
import { startFakeApi } from "./fixtures/perf/fake-api.mjs";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const launcher = path.join(repoRoot, "tests", "performance", "Run-PerfTest.mjs");
const fakeK6 = path.join(import.meta.dirname, "fixtures", "perf", "fake-k6.mjs");

function launch(args, env = {}) {
  let child;
  const done = new Promise((resolve) => {
    child = spawn(process.execPath, [launcher, ...args], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", (c) => (out += c));
    child.on("close", (code) => resolve({ code, out }));
  });
  done.child = child;
  return done;
}

async function withRun(options, fn) {
  const api = await startFakeApi(options.api);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "perf-run-"));
  try { return await fn({ api, dir }); } finally { await api.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}

const baselineArgs = (api, dir, extra = []) => ["--profile", "baseline", "--target", api.origin, "--rate", "10", "--duration", "10s", "--run-id", "perf-test-1", "--out-dir", dir, "--k6", fakeK6, ...extra];
const readSummary = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "summary.json"), "utf8"));

test("AC #998 AC2: a passing run exits 0 and writes allowlisted JSON and Markdown summaries", async () => {
  await withRun({}, async ({ api, dir }) => {
    const { code, out } = await launch(baselineArgs(api, dir));
    assert.equal(code, 0, out);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["summary.json", "summary.md"]);
    const s = readSummary(dir);
    assert.equal(s.status, "passed");
    assert.equal(s.runId, "perf-test-1");
    assert.equal(s.k6.version, "2.4.0");
    assert.equal(s.scenarios.length, 16);
    assert.ok(JSON.stringify(s.scenarios).includes("daily_questions"));
    for (const sc of s.scenarios) assert.ok(sc.p50Ms > 0 && sc.p95Ms > 0 && sc.p99Ms > 0 && sc.requests > 0 && "requestsPerSecond" in sc && "httpErrorRate" in sc);
    assert.match(fs.readFileSync(path.join(dir, "summary.md"), "utf8"), /\| search \|/);
  });
});

test("AC #998 AC2: a controlled failing threshold exits nonzero and says which scenario failed", async () => {
  await withRun({}, async ({ api, dir }) => {
    const { code, out } = await launch(baselineArgs(api, dir), { PERF_TEST_MODE: "threshold" });
    assert.equal(code, 99, out);
    const s = readSummary(dir);
    assert.equal(s.status, "threshold-failed");
    assert.equal(s.aborted, false);
    assert.deepEqual(s.thresholds.filter((t) => !t.ok).map((t) => t.metric), ["http_req_duration{endpoint:search}"]);
  });
});

test("AC #998 AC2: a controlled abort stops early and still leaves a partial report", async () => {
  await withRun({}, async ({ api, dir }) => {
    const { code } = await launch(baselineArgs(api, dir, ["--duration", "60s"]), { PERF_TEST_MODE: "abort" });
    assert.equal(code, 99);
    const s = readSummary(dir);
    assert.equal(s.status, "aborted");
    assert.equal(s.aborted, true);
    assert.equal(s.abortReason, "production-status-429");
    assert.ok(s.overall.requests > 0, "partial samples are kept");
  });
});

test("AC #998 AC2: a k6 run that leaves no raw summary is a failure with a no-samples report", async () => {
  await withRun({}, async ({ api, dir }) => {
    const { code } = await launch(baselineArgs(api, dir), { PERF_TEST_MODE: "no-summary" });
    assert.equal(code, 4, "no samples is a failure even though k6 exited 0");
    assert.equal(readSummary(dir).status, "no-samples");
  });
});

test("AC #998 AC2: zero samples for a required scenario is a failure even when k6 exits 0", async () => {
  await withRun({}, async ({ api, dir }) => {
    const { code, out } = await launch(baselineArgs(api, dir), { PERF_TEST_MODE: "nosamples" });
    assert.equal(code, 4, out);
    assert.equal(readSummary(dir).status, "no-samples");
  });
});

test("AC #998 AC2: load runs one k6 run per step and reports the highest passing step", async () => {
  await withRun({}, async ({ api, dir }) => {
    const args = ["--profile", "load", "--target", api.origin, "--steps", "5,10", "--step-duration", "30s", "--run-id", "perf-test-2", "--out-dir", dir, "--k6", fakeK6];
    const { code, out } = await launch(args);
    assert.equal(code, 0, out);
    const s = readSummary(dir);
    assert.deepEqual(s.steps.map((x) => x.requestedRate), [5, 10]);
    assert.equal(s.highestPassingRate, 10);
    assert.equal(s.reachedConfiguredCeiling, true);
  });
});

test("AC #998 AC3: rejected inputs make zero outbound requests", async () => {
  await withRun({}, async ({ api, dir }) => {
    const cases = [
      ["--redirects", "3"], ["--vus", "0"], ["--profile", "baseline", "--rate", "500", "--duration", "10s"], ["--profile", "bogus"], ["--bogus", "1"],
      ["--profile", "baseline", "--rate", "1", "--duration", "5s"],
    ];
    for (const extra of cases) {
      const { code, out } = await launch(["--target", api.origin, "--out-dir", dir, "--k6", fakeK6, ...extra]);
      assert.equal(code, 2, `${extra.join(" ")}: ${out}`);
      assert.match(out, /rejected \(/);
    }
    // Unknown and production targets are rejected by the allowlist; production cannot be enabled from the command line.
    for (const target of ["https://example.com", "http://example.com", "https://api.quizymode.com"]) {
      const { code, out } = await launch(["--target", target, "--allow-production", "--out-dir", dir]);
      assert.equal(code, 2, out);
    }
    assert.deepEqual(api.log, [], "no request reached the target");
    assert.deepEqual(fs.readdirSync(dir), []);
  });
});

test("AC #998 AC3: an unhealthy target stops the run before the workload", async () => {
  await withRun({ api: { healthy: false } }, async ({ api, dir }) => {
    const run = launch(baselineArgs(api, dir));
    await new Promise((r) => setTimeout(r, 2500));
    // The local probe retries for about a minute; until then only /health is touched and no fixture or workload request is sent.
    assert.ok(api.log.length >= 1 && api.log.every((r) => r.path === "/health"));
    run.child.kill();
    await run;
  });
});

test("AC #998 AC3/AC4: setup marks perf-user internal, every request is classified as k6 traffic and no analytics route is called", async () => {
  await withRun({}, async ({ api, dir }) => {
    const { code, out } = await launch(baselineArgs(api, dir));
    assert.equal(code, 0, out);
    assert.equal(api.state.internal, true);
    assert.ok(api.log.length > 0);
    for (const r of api.log) {
      assert.match(r.ua, /(?:^|\s)QuizymodeE2E\/k6$/);
      assert.ok(!/analytics|page-view|client-errors/.test(r.path), r.path);
    }
    for (const r of api.log.filter((x) => x.path !== "/health")) assert.equal(r.runId, "perf-test-1");
    const writes = api.log.filter((r) => r.method !== "GET").map((r) => `${r.method} ${r.path.replace(/[0-9a-f-]{36}/g, ":id")}`);
    // Setup only (admin): the daily pool is five rounds of items, collection, members and slot (AC #1109 AC9), all before any workload read.
    const pool = [1, 2, 3, 4, 5].flatMap((slot) => ["POST /items/bulk", "POST /collections", "POST /collections/:id/items/bulk", `PUT /admin/starter-quiz/slots/${slot}`]);
    assert.deepEqual(writes, ["POST /collections", "POST /collections/:id/items", "PUT /admin/users/:id/internal", ...pool]);
    assert.equal(api.state.pool.slots.length, 5);
  });
});

test("AC #998 AC3: secrets and sensitive text never reach launcher output or reports", async () => {
  await withRun({}, async ({ api, dir }) => {
    const { out } = await launch(baselineArgs(api, dir), { PERF_TEST_MODE: "leak", PERF_BEARER_TOKEN: "super-secret-token-value" });
    assert.ok(!out.includes("DevTest perf-user"), "the auth header is redacted from k6 output");
    assert.ok(!out.includes("super-secret-token-value"));
    const text = fs.readFileSync(path.join(dir, "summary.json"), "utf8") + fs.readFileSync(path.join(dir, "summary.md"), "utf8");
    assert.ok(!/perf-user|super-secret|Authorization/i.test(text));
  });
});

test("AC #998 AC3: k6 gets an environment allowlist, so an unrelated secret never reaches it", async () => {
  const env = childBaseEnv({ PATH: "/bin", HOME: "/h", UNRELATED_SECRET: "planted-secret-value", PERF_BEARER_TOKEN: "tok", AWS_SECRET_ACCESS_KEY: "k" });
  assert.deepEqual(Object.keys(env).sort(), ["HOME", "PATH"]);
  await withRun({}, async ({ api, dir }) => {
    const { code, out } = await launch(baselineArgs(api, dir), { PERF_TEST_MODE: "leak-env", UNRELATED_SECRET: "planted-secret-value", PERF_BEARER_TOKEN: "tok-planted" });
    assert.equal(code, 0, out);
    assert.ok(!out.includes("planted-secret-value") && !out.includes("tok-planted"));
    assert.ok(!fs.readFileSync(path.join(dir, "summary.json"), "utf8").includes("planted"));
  });
});

test("AC #998 AC3: the deployed-version probe compares the health response version with the expected version", () => {
  assert.equal(VERSION_HEADER, "x-quizymode-version");
  assert.equal(normalizeVersion("v3.230.0+abc123"), "3.230.0");
  assert.notEqual(normalizeVersion("3.229.1"), normalizeVersion("3.230.0"));
});

// ---- real k6 against a fake API ---------------------------------------------------------------------------------------
const realK6 = process.platform === "win32" && fs.existsSync("C:\\Program Files\\k6\\k6.exe") ? "C:\\Program Files\\k6\\k6.exe"
  : spawnSync("k6", ["version"]).status === 0 ? "k6" : null;

test("AC #998 AC1: real k6 smoke passes on correct content and fails on HTTP 200 with wrong content", { skip: realK6 ? false : "k6 is not installed" }, async () => {
  for (const [corrupt, expected] of [[false, 0], [true, 99]]) {
    await withRun({ api: { content: true, corrupt } }, async ({ api, dir }) => {
      const { code, out } = await launch(["--profile", "smoke", "--target", api.origin, "--rate", "50", "--run-id", "perf-real", "--out-dir", dir, "--k6", realK6]);
      assert.equal(code, expected, out);
      const s = readSummary(dir);
      assert.equal(s.status, corrupt ? "threshold-failed" : "passed");
      if (corrupt) {
        assert.ok(s.scenarios.some((x) => x.failures.content > 0), "wrong content with HTTP 200 is a content failure");
        assert.equal(s.scenarios.every((x) => x.failures.http === 0 && x.failures.transport === 0), true);
      }
    });
  }
});

// ---- workflow contract -------------------------------------------------------------------------------------------------
const workflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "performance.yml"), "utf8").replace(/\r/g, "");

/** Top-level keys under `on:` (two-space indent) of a workflow text. */
function triggers(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^on:\s*$/.test(l));
  assert.ok(start >= 0, "an `on:` block exists");
  const out = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const m = /^ {2}([A-Za-z_]+):/.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

test("AC #998 AC5: the performance workflow has only workflow_dispatch and read-only permissions", () => {
  assert.deepEqual(triggers(workflow), ["workflow_dispatch"]);
  assert.match(workflow, /^permissions:\n {2}contents: read\n/m);
  const perms = [...workflow.matchAll(/^\s*permissions:\n((?:\s+[a-z-]+: \w+\n)+)/gm)].map((m) => m[1]);
  for (const block of perms) assert.deepEqual([...block.matchAll(/([a-z-]+): (\w+)/g)].map((m) => `${m[1]}:${m[2]}`), ["contents:read"]);
  assert.ok(!/\bsecrets\./.test(workflow), "no secrets are used");
  assert.ok(!/pull_request|push:|schedule|workflow_run|workflow_call|release:|deployment/.test(triggers(workflow).join(" ")));
  assert.match(workflow, /timeout-minutes: \d+/);
  assert.match(workflow, /K6_VERSION: "2\.4\.0"/);
  assert.match(workflow, /if: always\(\)/);
  assert.match(workflow, /RateLimits__Search__PermitLimit: \$\{\{ env\.SEARCH_LIMIT \}\}/, "the disposable Development stack raises the search limit (#1006)");
  assert.match(workflow, /--search-limit "\$\{SEARCH_LIMIT\}"/, "the launcher is told the same raised search limit");
  assert.ok(!/path: api\.log/.test(workflow), "the raw API log is not uploaded");
  assert.ok(!/environment:/.test(workflow), "no production environment is wired");
  assert.ok(!/api\.quizymode|quizymode\.com/i.test(workflow), "no production target is wired");
});

test("AC #998 AC5: no other workflow depends on the performance workflow", () => {
  const dir = path.join(repoRoot, ".github", "workflows");
  for (const f of fs.readdirSync(dir).filter((x) => /\.ya?ml$/.test(x) && x !== "performance.yml")) {
    assert.ok(!/performance\.yml|Performance \(k6\)/.test(fs.readFileSync(path.join(dir, f), "utf8")), f);
  }
});
