// Converts a repo rules file (media by default, availability with --group availability) to Grafana-managed alert rules and compares or applies them (#1020, #1055; AC 7.9.18 to 7.9.29).
// Node built-ins only (no YAML package). Usage: node scripts/grafana/sync-media-alerts.mjs [--group media|availability] [--check | --apply]
// Environment: GRAFANA_ALERTING_TOKEN (required, never printed), GRAFANA_URL (default https://yaniskr.grafana.net).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const FOLDER_UID = "quizymode";
export const DATASOURCE_UID = "grafanacloud-prom";
export const UID_PREFIX = "qm-media-";
/** The rule groups this script can sync. Each has its own rules file and its own uid prefix for rules without a `# uid:` comment. */
export const RULE_GROUPS = {
  media: { file: "media-alerts.rules.yml", uidPrefix: "qm-media-" },
  availability: { file: "availability-alerts.rules.yml", uidPrefix: "qm-avail-" }
};
const DEFAULT_URL = "https://yaniskr.grafana.net";

const DURATION_UNITS = { s: 1, m: 60, h: 3600 };

export function durationSeconds(text) {
  const match = /^(\d+)([smh])$/.exec(text.trim());
  if (!match) throw new Error(`Unsupported duration '${text}'.`);
  return Number(match[1]) * DURATION_UNITS[match[2]];
}

function parseFlowMap(text) {
  const inner = /^\{\s*(.*?)\s*\}$/.exec(text.trim());
  if (!inner) throw new Error(`Expected a flow map, got '${text}'.`);
  const result = {};
  for (const pair of inner[1].split(",")) {
    const [key, ...rest] = pair.split(":");
    if (key.trim()) result[key.trim()] = rest.join(":").trim();
  }
  return result;
}

/** Reads the single group in the rules file. A rule's uid is the `# uid: qm-media-<n>` comment on its alert line (promtool ignores comments), else qm-media-<position>. */
export function parseRules(text, uidPrefix = UID_PREFIX) {
  const group = { name: null, interval: null, rules: [] };
  let current = null;
  let inAnnotations = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line) || !line.trim()) continue;
    const groupName = /^\s{2}- name:\s*(\S+)/.exec(line);
    if (groupName) {
      group.name = groupName[1];
      continue;
    }
    const interval = /^\s{4}interval:\s*(\S+)/.exec(line);
    if (interval) {
      group.interval = interval[1];
      continue;
    }
    const alert = /^\s{6}- alert:\s*(\S+)(?:\s+#\s*uid:\s*(\S+))?/.exec(line);
    if (alert) {
      current = { alert: alert[1], uid: alert[2] ?? null, labels: {}, annotations: {} };
      group.rules.push(current);
      inAnnotations = false;
      continue;
    }
    if (!current) continue;
    const field = /^\s{8}(\w+):\s*(.*)$/.exec(line);
    if (field) {
      inAnnotations = field[1] === "annotations";
      if (field[1] === "labels") current.labels = parseFlowMap(field[2]);
      else if (["expr", "for", "keep_firing_for"].includes(field[1])) current[field[1]] = field[2].trim();
      continue;
    }
    const annotation = /^\s{10}(\w+):\s*(.*)$/.exec(line);
    if (annotation && inAnnotations) current.annotations[annotation[1]] = annotation[2].trim();
  }
  if (!group.name || !group.interval) throw new Error("The rules file has no group name or interval.");
  for (const rule of group.rules) {
    if (!rule.expr || !rule.for) throw new Error(`Rule ${rule.alert} needs expr and for.`);
  }
  const uids = group.rules.map((rule, index) => rule.uid ?? `${uidPrefix}${index + 1}`);
  if (new Set(uids).size !== uids.length) throw new Error("Two rules share a uid.");
  return group;
}

/** A trailing comparison against a number becomes the Grafana threshold; `>` maps directly, `>=`, `<=` and `==` use PromQL `bool` so the result stays exact. */
export function splitExpr(expr) {
  const match = /^(.*\S)\s+(>=|<=|==|>|<)\s+(-?\d+(?:\.\d+)?)$/.exec(expr.trim());
  if (!match) return { expr: expr.trim(), evaluator: { type: "gt", params: [0] } };
  const [, lhs, op, value] = match;
  const number = Number(value);
  if (op === ">") return { expr: lhs, evaluator: { type: "gt", params: [number] } };
  if (op === "<") return { expr: lhs, evaluator: { type: "lt", params: [number] } };
  return { expr: `${lhs} ${op} bool ${value}`, evaluator: { type: "gt", params: [0] } };
}

export function buildRule(rule, index, groupName, uidPrefix = UID_PREFIX) {
  const { expr, evaluator } = splitExpr(rule.expr);
  const relativeTimeRange = { from: 600, to: 0 };
  const result = {
    uid: rule.uid ?? `${uidPrefix}${index + 1}`,
    title: rule.alert,
    condition: "C",
    data: [
      {
        refId: "A",
        queryType: "",
        relativeTimeRange,
        datasourceUid: DATASOURCE_UID,
        model: { expr, instant: true, intervalMs: 1000, maxDataPoints: 43200, refId: "A" }
      },
      {
        refId: "C",
        queryType: "",
        relativeTimeRange,
        datasourceUid: "__expr__",
        model: {
          conditions: [{ evaluator, operator: { type: "and" }, query: { params: ["C"] }, reducer: { type: "last" } }],
          datasource: { type: "__expr__", uid: "__expr__" },
          expression: "A",
          intervalMs: 1000,
          maxDataPoints: 43200,
          refId: "C",
          type: "threshold"
        }
      }
    ],
    for: rule.for,
    labels: { service: "quizymode", ...rule.labels },
    annotations: rule.annotations,
    noDataState: "OK",
    execErrState: "Error",
    isPaused: false,
    folderUID: FOLDER_UID,
    ruleGroup: groupName
  };
  if (rule.keep_firing_for) result.keep_firing_for = rule.keep_firing_for;
  return result;
}

export function buildGroup(text, uidPrefix = UID_PREFIX) {
  const group = parseRules(text, uidPrefix);
  return {
    title: group.name,
    folderUid: FOLDER_UID,
    interval: durationSeconds(group.interval),
    rules: group.rules.map((rule, index) => buildRule(rule, index, group.name, uidPrefix))
  };
}

function sortedObject(value) {
  return Object.fromEntries(Object.entries(value ?? {}).sort(([a], [b]) => a.localeCompare(b)));
}

/** The fields this repo owns. Server-set fields (id, updated, provenance, orgID) are ignored. */
export function signature(rule) {
  const query = rule.data?.find((d) => d.refId === "A")?.model ?? {};
  const threshold = rule.data?.find((d) => d.refId === "C")?.model?.conditions?.[0]?.evaluator ?? {};
  const keep = rule.keep_firing_for && rule.keep_firing_for !== "0s" ? rule.keep_firing_for : "";
  return {
    title: rule.title,
    expr: query.expr,
    thresholdType: threshold.type,
    thresholdParams: JSON.stringify(threshold.params),
    for: rule.for,
    keep_firing_for: keep,
    labels: JSON.stringify(sortedObject(rule.labels)),
    annotations: JSON.stringify(sortedObject(rule.annotations)),
    noDataState: rule.noDataState,
    execErrState: rule.execErrState,
    isPaused: Boolean(rule.isPaused)
  };
}

/** Returns human-readable differences between the desired group and the live group; an empty list means no drift. */
export function diffGroups(desired, live) {
  const differences = [];
  if (desired.interval !== live.interval) differences.push(`group interval: live ${live.interval}s, repo ${desired.interval}s`);
  const liveByUid = new Map((live.rules ?? []).map((rule) => [rule.uid, rule]));
  for (const rule of desired.rules) {
    const liveRule = liveByUid.get(rule.uid);
    if (!liveRule) {
      differences.push(`${rule.uid} ${rule.title}: missing in Grafana (will be created)`);
      continue;
    }
    liveByUid.delete(rule.uid);
    const want = signature(rule);
    const have = signature(liveRule);
    for (const key of Object.keys(want)) {
      if (want[key] !== have[key]) differences.push(`${rule.uid} ${rule.title}: ${key}: live ${have[key]} -> repo ${want[key]}`);
    }
  }
  for (const rule of liveByUid.values()) differences.push(`${rule.uid} ${rule.title}: only in Grafana (will be removed)`);
  return differences;
}

/** Returns the parsed body, or null when allowMissing is set and Grafana answers 404 (the group does not exist yet). */
async function request(method, url, token, body, allowMissing = false) {
  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(method === "PUT" ? { "X-Disable-Provenance": "true" } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  if (allowMissing && response.status === 404) return null;
  if (!response.ok) throw new Error(`${method} ${new URL(url).pathname} failed: ${response.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

export async function main(argv, env, log = console.log) {
  const mode = argv.includes("--apply") ? "apply" : argv.includes("--check") ? "check" : "dry-run";
  const groupFlag = argv.indexOf("--group");
  const groupKey = groupFlag >= 0 ? argv[groupFlag + 1] : "media";
  const target = RULE_GROUPS[groupKey];
  if (!target) throw new Error(`Unknown group '${groupKey}'. Use one of: ${Object.keys(RULE_GROUPS).join(", ")}.`);
  const token = env.GRAFANA_ALERTING_TOKEN;
  if (!token) throw new Error("GRAFANA_ALERTING_TOKEN is not set.");
  const baseUrl = (env.GRAFANA_URL || DEFAULT_URL).replace(/\/$/, "");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const desired = buildGroup(readFileSync(join(root, "infra", "grafana", target.file), "utf8"), target.uidPrefix);
  const groupUrl = `${baseUrl}/api/v1/provisioning/folder/${desired.folderUid}/rule-groups/${desired.title}`;

  // A group that does not exist yet (first apply of a new group, #1055) reads as empty, so dry-run lists every rule as to be created.
  const live = (await request("GET", groupUrl, token, undefined, true)) ?? { title: desired.title, interval: null, rules: [] };
  const differences = diffGroups(desired, live);
  log(`Group ${desired.title}: ${desired.rules.length} rules in the repo, ${live.rules?.length ?? 0} live.`);
  if (differences.length === 0) log("No drift: live rules match the repo.");
  else for (const line of differences) log(`  ${line}`);

  if (mode === "check") return differences.length === 0 ? 0 : 1;
  if (mode === "dry-run" || differences.length === 0) return 0;

  await request("PUT", groupUrl, token, desired);
  const after = diffGroups(desired, await request("GET", groupUrl, token));
  if (after.length > 0) {
    log("Applied, but the read-back still differs:");
    for (const line of after) log(`  ${line}`);
    return 1;
  }
  log(`Applied ${differences.length} change(s); read-back matches the repo.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (error) => {
      console.error(error.message);
      process.exit(2);
    }
  );
}
