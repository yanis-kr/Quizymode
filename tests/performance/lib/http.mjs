// Minimal HTTP client for the launcher (probes and fixture setup). Never follows redirects; TLS verification is disabled only
// when the caller says the target is local. Responses return status and body text; callers must not log either.
import http from "node:http";
import https from "node:https";
import { USER_AGENT } from "./config.mjs";

export function request(origin, { method = "GET", path, query, headers = {}, body, insecureTls = false, runId, timeoutMs = 15000 }) {
  const url = new URL(path, origin);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v));
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const lib = url.protocol === "https:" ? https : http;
  return new Promise((resolve) => {
    const req = lib.request(url, {
      method,
      timeout: timeoutMs,
      rejectUnauthorized: !insecureTls,
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
        ...(runId ? { "X-Run-Id": runId } : {}),
        ...(payload !== undefined ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
        ...headers,
      },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", () => resolve({ status: 0, headers: {}, text: "" }));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}
