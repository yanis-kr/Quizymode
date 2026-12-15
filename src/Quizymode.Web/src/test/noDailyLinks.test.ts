/**
 * AC 3.13.19 (#1113): the web app has no link or path to the retired Daily quiz. `/daily` only appears as a redirect route in
 * App.tsx; every other source file must not name it, nor call the retired daily-quiz or admin daily-quiz API routes.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(process.cwd(), "src");
const ALLOWED = new Set(["App.tsx"]);

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

// "/daily" followed by anything but a word or hyphen character: /daily, /daily/archive, /daily?x, but not /daily-questions.
const DAILY_PATH = /["'`](?:https?:\/\/[^"'`/]+)?\/daily(?![\w-])/;
const RETIRED_API = /["'`]\/(?:admin\/)?daily-quiz/;

describe("the Daily quiz is retired (#1113)", () => {
  const files = sourceFiles(SRC).map((file) => ({ file, rel: path.relative(SRC, file).replace(/\\/g, "/") }));

  it("scans the web source", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("AC 3.13.19 no source file links to /daily (App.tsx keeps the redirect routes)", () => {
    const offenders = files
      .filter(({ rel }) => !ALLOWED.has(rel))
      .filter(({ file }) => DAILY_PATH.test(fs.readFileSync(file, "utf8")))
      .map(({ rel }) => rel);
    expect(offenders).toEqual([]);
  });

  it("AC 3.13.19 App.tsx only mentions /daily as redirects to /start", () => {
    const app = fs.readFileSync(path.join(SRC, "App.tsx"), "utf8");
    const routes = app.split("\n").filter((line) => DAILY_PATH.test(line));
    expect(routes.length).toBeGreaterThan(0);
    for (const line of routes) expect(line).toContain('<Navigate to="/start" replace />');
  });

  it("AC 3.13.20 the web app calls no daily-quiz or admin daily-quiz API route", () => {
    const offenders = files.filter(({ file }) => RETIRED_API.test(fs.readFileSync(file, "utf8"))).map(({ rel }) => rel);
    expect(offenders).toEqual([]);
  });
});
