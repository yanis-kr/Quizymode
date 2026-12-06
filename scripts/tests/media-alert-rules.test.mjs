import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// AC 7.9.12 and 7.9.13: every media alert rule carries a runbook and a dashboard link. Node built-ins only (no YAML package).
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const rulesPath = join(root, "infra", "grafana", "media-alerts.rules.yml");
const opsPath = join(root, "docs", "infra", "MEDIA_OPERATIONS.md");

export function parseRules(text) {
  const rules = [];
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const alert = /^\s+- alert:\s*(\S+)/.exec(line);
    if (alert) {
      current = { name: alert[1], annotations: {} };
      rules.push(current);
      continue;
    }
    const annotation = /^\s+(runbook_url|dashboard_url|summary|description):\s*(.*)$/.exec(line);
    if (annotation && current) current.annotations[annotation[1]] = annotation[2].trim();
  }
  return rules;
}

export function githubAnchor(heading) {
  return heading.trim().toLowerCase().replace(/[^\w\s-]/g, "").replace(/\s/g, "-");
}

export function missingAnnotations(rules) {
  const problems = [];
  for (const rule of rules) {
    for (const key of ["runbook_url", "dashboard_url"]) {
      if (!rule.annotations[key]) problems.push(`${rule.name} lacks ${key}`);
    }
  }
  return problems;
}

test("every rule has runbook_url and dashboard_url", () => {
  const rules = parseRules(readFileSync(rulesPath, "utf8"));
  assert.ok(rules.length >= 10, `expected at least 10 rules, found ${rules.length}`);
  assert.deepEqual(missingAnnotations(rules), []);
});

test("the check fails when a rule lacks an annotation", () => {
  const broken = parseRules("  - alert: A\n    annotations:\n      summary: s\n      runbook_url: https://x\n");
  assert.deepEqual(missingAnnotations(broken), ["A lacks dashboard_url"]);
});

test("each runbook anchor matches a heading in MEDIA_OPERATIONS.md", () => {
  const anchors = new Set(
    readFileSync(opsPath, "utf8").split(/\r?\n/).filter((l) => /^#{1,6}\s/.test(l)).map((l) => githubAnchor(l.replace(/^#+\s*/, ""))),
  );
  for (const rule of parseRules(readFileSync(rulesPath, "utf8"))) {
    const url = rule.annotations.runbook_url ?? "";
    assert.match(url, /^https:\/\/github\.com\/yanis-kr\/Quizymode\/blob\/main\/docs\/infra\/MEDIA_OPERATIONS\.md#[\w-]+$/, rule.name);
    assert.ok(anchors.has(url.split("#")[1]), `${rule.name}: no heading for #${url.split("#")[1]}`);
  }
});

test("every dashboard_url points at the quizymode-media dashboard", () => {
  for (const rule of parseRules(readFileSync(rulesPath, "utf8"))) {
    assert.match(rule.annotations.dashboard_url ?? "", /^https:\/\/yaniskr\.grafana\.net\/d\/quizymode-media$/, rule.name);
  }
});

// AC 7.9.23: MEDIA_OPERATIONS.md states the live rule count and does not list qm-media-9 as live.
const numberWords = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15 };

export function docRuleProblems(docText, ruleCount) {
  const problems = [];
  const counts = [...docText.matchAll(/\b(\w+) rules in the Grafana folder\b/gi)].map((m) => numberWords[m[1].toLowerCase()] ?? Number(m[1]));
  if (counts.length === 0) problems.push("no rule count stated");
  for (const count of counts) if (count !== ruleCount) problems.push(`doc states ${count} rules, file has ${ruleCount}`);
  for (const sentence of docText.split(/(?<=\.)\s+/)) {
    if (/qm-media-9\b/.test(sentence) && !/retired|dropped|not reused/i.test(sentence)) problems.push("qm-media-9 named as a live rule");
  }
  if (/qm-media-1`? to `?qm-media-11\b/.test(docText)) problems.push("uid range qm-media-1 to qm-media-11 includes retired qm-media-9");
  return problems;
}

test("MEDIA_OPERATIONS.md rule count matches the rules file and qm-media-9 is retired", () => {
  const ruleCount = parseRules(readFileSync(rulesPath, "utf8")).length;
  assert.deepEqual(docRuleProblems(readFileSync(opsPath, "utf8"), ruleCount), []);
});

test("the doc check fails on a stale count or a live qm-media-9", () => {
  const stale = "Provisioned: eleven rules in the Grafana folder `Quizymode`, uids `qm-media-1` to `qm-media-11`.";
  assert.deepEqual(docRuleProblems(stale, 10), ["doc states 11 rules, file has 10", "uid range qm-media-1 to qm-media-11 includes retired qm-media-9"]);
  const live = "ten rules in the Grafana folder `Quizymode`. Rule `qm-media-9` alerts on withdrawals.";
  assert.deepEqual(docRuleProblems(live, 10), ["qm-media-9 named as a live rule"]);
});

// AC 7.9.24: the rules file header points at the grafana-alerts.yml workflow, not a hand edit.
test("rules file header points at the grafana-alerts.yml workflow", () => {
  const header = readFileSync(rulesPath, "utf8").split(/\r?\n/).filter((l) => l.startsWith("#")).join("\n");
  assert.match(header, /grafana-alerts\.yml/);
  assert.doesNotMatch(header, /Re-apply through the Grafana API or UI/);
});
