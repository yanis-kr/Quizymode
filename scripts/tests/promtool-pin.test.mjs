// AC 7.9.15 to 7.9.17: CI runs the media alert rule tests with a pinned promtool and the job gates release-ready (#1011).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { RELEASE_READY_NEEDS } from "../release/release-ready.mjs";

const workflow = fs.readFileSync(".github/workflows/ci.yml", "utf8");

function jobBlock(name) {
  const lines = workflow.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.ok(start >= 0, `job ${name} exists`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^  [a-z][\w-]*:\s*$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

const block = jobBlock("alert-rules");

test("promtool is pinned to a version of 2.42 or later and a SHA-256", () => {
  const version = /PROMETHEUS_VERSION: "(\d+)\.(\d+)\.(\d+)"/.exec(block);
  assert.ok(version, "pinned version");
  const [major, minor] = [Number(version[1]), Number(version[2])];
  assert.ok(major > 2 || (major === 2 && minor >= 42), "keep_firing_for needs promtool 2.42 or later");
  assert.match(block, /PROMETHEUS_SHA256: "[0-9a-f]{64}"/);
  assert.doesNotMatch(block, /releases\/latest|PROMETHEUS_VERSION: "(latest|main)"/);
});

test("the download is verified with sha256sum -c before it is unpacked", () => {
  const check = block.indexOf('sha256sum -c -');
  const unpack = block.indexOf("tar -xzf");
  assert.ok(check > 0 && unpack > check, "hash check, then unpack");
  assert.match(block, /set -euo pipefail/);
});

test("the job runs the rule tests and the scripted mutation check", () => {
  assert.match(block, /promtool test rules infra\/grafana\/tests\/media-alerts\.test\.yml/);
  assert.ok(block.includes(String.raw`sed 's/\[35m\]/[15m]/'`), "rewrites the [35m] window to [15m]");
  assert.ok(block.includes('if out="$(./promtool test rules'), "runs promtool on the mutant and expects it to fail");
  assert.ok(block.includes("alertname: QuizymodeMediaCleanupFailure"), "the failure must come from the CleanupFailure rule");
});

test("the job gates release-ready in the workflow and the script", () => {
  assert.match(jobBlock("release-ready"), /needs: \[[^\]]*\balert-rules\b[^\]]*\]/);
  assert.ok(RELEASE_READY_NEEDS.includes("alert-rules"));
});
