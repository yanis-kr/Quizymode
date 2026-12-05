import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("AC #997 security policy directs vulnerability reports to the private advisory form", () => {
  const policy = readFileSync(new URL("../../SECURITY.md", import.meta.url), "utf8");
  assert.ok(policy.includes("https://github.com/yanis-kr/Quizymode/security/advisories/new"));
  assert.match(policy, /private vulnerability reporting/i);
  assert.match(policy, /Keep vulnerability details out of public issues, pull requests and discussions/i);
});
