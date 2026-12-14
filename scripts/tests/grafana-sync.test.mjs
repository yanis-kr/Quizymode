// AC 7.9.18 to 7.9.22: the repo rules convert to Grafana rules and the diff finds drift (#1020).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { RULE_GROUPS, buildGroup, diffGroups, durationSeconds, main, parseRules, splitExpr } from "../grafana/sync-media-alerts.mjs";

const text = readFileSync("infra/grafana/media-alerts.rules.yml", "utf8");
const clone = (value) => JSON.parse(JSON.stringify(value));

test("the repo file converts to ten rules; the dropped qm-media-9 is not reused", () => {
  const group = buildGroup(text);
  assert.equal(group.title, "quizymode-media");
  assert.equal(group.interval, 60);
  assert.equal(group.rules.length, 10);
  assert.deepEqual(group.rules.map((r) => r.uid), [1, 2, 3, 4, 5, 6, 7, 8, 10, 11].map((n) => `qm-media-${n}`));
  assert.ok(!group.rules.some((r) => r.title === "QuizymodeMediaWithdrawal"));
  assert.equal(group.rules[0].title, "QuizymodeMediaCleanupFailure");
  assert.equal(group.rules[0].keep_firing_for, "20m");
  for (const rule of group.rules) {
    assert.equal(rule.labels.service, "quizymode");
    assert.equal(rule.noDataState, "OK");
    assert.ok(rule.annotations.runbook_url && rule.annotations.dashboard_url, `${rule.title} annotations`);
  }
});

test("comparisons become thresholds; >=, <= and == keep PromQL bool", () => {
  assert.deepEqual(splitExpr("a > 5"), { expr: "a", evaluator: { type: "gt", params: [5] } });
  assert.deepEqual(splitExpr("a < 2"), { expr: "a", evaluator: { type: "lt", params: [2] } });
  assert.deepEqual(splitExpr("sum(x[5m]) >= 5"), { expr: "sum(x[5m]) >= bool 5", evaluator: { type: "gt", params: [0] } });
  assert.deepEqual(splitExpr("sum(x) == 0"), { expr: "sum(x) == bool 0", evaluator: { type: "gt", params: [0] } });
  assert.deepEqual(splitExpr("absent(m)"), { expr: "absent(m)", evaluator: { type: "gt", params: [0] } });
});

test("a group equal to the repo has no drift, ignoring server-set fields", () => {
  const desired = buildGroup(text);
  const live = clone(desired);
  for (const rule of live.rules) Object.assign(rule, { id: 1, updated: "2026-12-06T00:00:00Z", orgID: 1, provenance: "" });
  assert.deepEqual(diffGroups(desired, live), []);
});

test("drift is reported for a changed window, a removed rule, an extra rule and the interval", () => {
  const desired = buildGroup(text);
  const live = clone(desired);
  live.rules[0].data[0].model.expr = live.rules[0].data[0].model.expr.replace("[35m]", "[15m]");
  live.rules.splice(5, 1);
  live.rules.push({ ...clone(live.rules[0]), uid: "qm-media-99", title: "Extra" });
  live.interval = 300;
  const differences = diffGroups(desired, live);
  assert.ok(differences.some((d) => d.includes("qm-media-1") && d.includes("expr")));
  assert.ok(differences.some((d) => d.includes("qm-media-6") && d.includes("missing in Grafana")));
  assert.ok(differences.some((d) => d.includes("qm-media-99") && d.includes("only in Grafana")));
  assert.ok(differences.some((d) => d.includes("group interval")));
});

test("keep_firing_for 0s and absent are the same", () => {
  const desired = buildGroup(text);
  const live = clone(desired);
  live.rules[1].keep_firing_for = "0s";
  assert.deepEqual(diffGroups(desired, live), []);
});

test("parseRules and durationSeconds reject malformed input", () => {
  assert.throws(() => parseRules("groups:\n"), /group name/);
  assert.equal(durationSeconds("1m"), 60);
  assert.equal(durationSeconds("6h"), 21600);
  assert.throws(() => durationSeconds("soon"));
});

test("an explicit uid comment wins, and a duplicate uid is rejected", () => {
  const rule = (name, suffix) => ["      - alert: " + name + suffix, "        expr: m > 1", "        for: 1m", ""].join("\n");
  const head = ["groups:", "  - name: g", "    interval: 1m", "    rules:", ""].join("\n");
  assert.equal(parseRules(head + rule("A", " # uid: qm-media-10")).rules[0].uid, "qm-media-10");
  assert.throws(() => parseRules(head + rule("A", " # uid: qm-media-2") + rule("B", "")), /share a uid/);
});

test("main refuses to run without a token", async () => {
  await assert.rejects(() => main([], {}, () => {}), /GRAFANA_ALERTING_TOKEN is not set/);
});

test("main --check exits 1 on drift and 0 without, and --apply writes once then verifies", async () => {
  const desired = buildGroup(text);
  const drifted = clone(desired);
  drifted.rules[0].for = "1m";
  const calls = [];
  let state = drifted;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(`${init.method} ${new URL(url).pathname}`);
    if (init.method === "PUT") {
      assert.equal(init.headers["X-Disable-Provenance"], "true");
      state = JSON.parse(init.body);
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(state) };
  };
  try {
    const lines = [];
    assert.equal(await main(["--check"], { GRAFANA_ALERTING_TOKEN: "t" }, (l) => lines.push(l)), 1);
    assert.equal(await main([], { GRAFANA_ALERTING_TOKEN: "t" }, () => {}), 0);
    assert.ok(!calls.some((c) => c.startsWith("PUT")), "dry run never writes");
    assert.equal(await main(["--apply"], { GRAFANA_ALERTING_TOKEN: "t" }, () => {}), 0);
    assert.equal(calls.filter((c) => c.startsWith("PUT")).length, 1);
    assert.equal(await main(["--check"], { GRAFANA_ALERTING_TOKEN: "t" }, () => {}), 0);
    assert.ok(lines.join("\n").includes("QuizymodeMediaCleanupFailure"));
    assert.ok(!lines.join("\n").includes("Bearer"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

// AC 7.9.25 to 7.9.29 (#1055): the availability rules file converts, with its own uid prefix and group.
const availabilityText = readFileSync("infra/grafana/availability-alerts.rules.yml", "utf8");

test("the availability file converts to four rules in group quizymode-availability with qm-avail uids", () => {
  const group = buildGroup(availabilityText, RULE_GROUPS.availability.uidPrefix);
  assert.equal(group.title, "quizymode-availability");
  assert.deepEqual(group.rules.map((r) => r.uid), ["qm-avail-1", "qm-avail-2", "qm-avail-3", "qm-avail-4"]);
  assert.deepEqual(group.rules.map((r) => r.title), [
    "QuizymodeApiProbeFailing", "QuizymodeWebProbeFailing", "QuizymodeApiServerErrors", "QuizymodeProbeMetricsAbsent"
  ]);
  assert.equal(group.rules[0].data[0].model.expr, 'max(probe_success{job="quizymode-api-health"}) == bool 0');
  assert.equal(group.rules[2].data[1].model.conditions[0].evaluator.params[0], 0.05);
  for (const rule of group.rules) {
    assert.equal(rule.labels.service, "quizymode");
    assert.ok(rule.annotations.runbook_url.includes("AVAILABILITY_MONITORING.md#when-an-alert-fires"));
  }
});

test("the two check definitions match the job names the rules read", () => {
  const checks = JSON.parse(readFileSync("infra/grafana/synthetic-checks.json", "utf8")).checks;
  assert.deepEqual(checks.map((c) => c.job), ["quizymode-api-health", "quizymode-web"]);
  for (const check of checks) {
    assert.ok(availabilityText.includes(`job="${check.job}"`), `${check.job} is used by a rule`);
    assert.equal(check.frequencyMs, 180000);
    assert.equal(check.probes.length, 2);
    assert.ok(check.target.startsWith("https://"));
  }
  // Test executions per 30 days must stay within the budget in docs/infra/AVAILABILITY_MONITORING.md.
  const executions = checks.reduce((sum, c) => sum + c.probes.length * (43200 / (c.frequencyMs / 60000)), 0);
  assert.equal(executions, 57600);
});

test("a group that does not exist yet (404) is treated as empty: dry-run writes nothing, apply creates it", async () => {
  const desired = buildGroup(availabilityText, RULE_GROUPS.availability.uidPrefix);
  const calls = [];
  let created = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push(`${init.method} ${new URL(url).pathname}`);
    if (init.method === "PUT") {
      created = JSON.parse(init.body);
      return { ok: true, status: 202, text: async () => "" };
    }
    if (created === null) return { ok: false, status: 404, text: async () => '{"message":"NotFound"}' };
    return { ok: true, status: 200, text: async () => JSON.stringify(created) };
  };
  try {
    const lines = [];
    assert.equal(await main(["--group", "availability"], { GRAFANA_ALERTING_TOKEN: "t" }, (l) => lines.push(l)), 0);
    assert.ok(!calls.some((c) => c.startsWith("PUT")), "dry run never writes");
    assert.ok(lines.join("\n").includes("qm-avail-1 QuizymodeApiProbeFailing: missing in Grafana"), "dry run lists the rules to create");
    assert.equal(await main(["--apply", "--group", "availability"], { GRAFANA_ALERTING_TOKEN: "t" }, () => {}), 0);
    assert.equal(calls.filter((c) => c.startsWith("PUT")).length, 1);
    assert.equal(created.rules.length, desired.rules.length);
    assert.equal(await main(["--check", "--group", "availability"], { GRAFANA_ALERTING_TOKEN: "t" }, () => {}), 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("main --group availability reads the availability group, and an unknown group is rejected", async () => {
  await assert.rejects(() => main(["--group", "nope"], { GRAFANA_ALERTING_TOKEN: "t" }, () => {}), /Unknown group/);
  const desired = buildGroup(availabilityText, RULE_GROUPS.availability.uidPrefix);
  const urls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    urls.push(new URL(url).pathname);
    return { ok: true, status: 200, text: async () => JSON.stringify(desired) };
  };
  try {
    assert.equal(await main(["--check", "--group", "availability"], { GRAFANA_ALERTING_TOKEN: "t" }, () => {}), 0);
    assert.ok(urls[0].endsWith("/rule-groups/quizymode-availability"));
  } finally {
    globalThis.fetch = realFetch;
  }
});
