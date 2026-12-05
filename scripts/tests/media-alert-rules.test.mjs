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
  assert.ok(rules.length >= 11, `expected at least 11 rules, found ${rules.length}`);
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
