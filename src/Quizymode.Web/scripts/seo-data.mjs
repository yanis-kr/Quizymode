// Shared data helpers for the sitemap and the static promoted pages (#723). Only node: built-ins and repo files, so
// scripts/tests can import this without installing packages. No side effects on import.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export const SITE_URL = "https://www.quizymode.com";

const SCOPE_PATTERN = /^[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+$/;
const SCOPE_KEYS = ["description", "h1", "scope", "title"];

/** The promoted scopes of seo/promoted-scopes.json (shared with the app); throws on a malformed or repeated entry. */
export function loadPromotedScopes(webRoot) {
  const entries = JSON.parse(readFileSync(join(webRoot, "seo", "promoted-scopes.json"), "utf8"));
  const seen = new Set();
  for (const entry of entries) {
    const keys = Object.keys(entry).sort();
    if (keys.join() !== SCOPE_KEYS.join() || keys.some((key) => typeof entry[key] !== "string" || !entry[key].trim())) {
      throw new Error(`promoted-scopes.json: each entry needs exactly the non-empty strings ${SCOPE_KEYS.join(", ")}`);
    }
    if (!SCOPE_PATTERN.test(entry.scope)) throw new Error(`promoted-scopes.json: bad scope "${entry.scope}"`);
    if (seen.has(entry.scope)) throw new Error(`promoted-scopes.json: scope "${entry.scope}" is listed twice`);
    seen.add(entry.scope);
  }
  return entries;
}

function jsonFiles(directory) {
  return readdirSync(directory, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => join(directory, name));
}

const repoPath = (repoRoot, file) => relative(repoRoot, file).replaceAll("\\", "/");

/** Every seed item as { item, file }, files in name order and items in file order. */
export function loadSeedItems(repoRoot) {
  return jsonFiles(join(repoRoot, "data", "seed-source", "items")).flatMap((file) =>
    JSON.parse(readFileSync(file, "utf8")).map((item) => ({ item, file: repoPath(repoRoot, file) })),
  );
}

/** The repo public collections as { collection, file }. */
export function loadPublicCollections(repoRoot) {
  return jsonFiles(join(repoRoot, "data", "seed-source", "collections", "public")).map((file) => ({
    collection: JSON.parse(readFileSync(file, "utf8")),
    file: repoPath(repoRoot, file),
  }));
}

export const isPublic = (item) => item.isPrivate !== true;

export const topicScope = (item) => `${item.category}/${item.navigationKeyword1}/${item.navigationKeyword2}`;

/** Same result as collectionNameToSlug in src/utils/collectionPath.ts, the form in-app links use. */
export function collectionNameToSlug(name) {
  const normalized = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, "+");

  return normalized || "collection";
}

/** Escapes text for HTML content, attribute values and XML. */
export function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export const today = () => new Date().toISOString().slice(0, 10);

const DATED_PATHS = ["data/seed-source", "docs/quizymode_taxonomy.yaml", "src/Quizymode.Web/src/features"];

/**
 * Returns lastMod(repoPaths): the newest commit date (YYYY-MM-DD) of any of the files or folders, else today (no git,
 * or an unknown path). One git log pass, read on first use. A shallow clone reports the dates it has.
 */
export function createGitLastMod(repoRoot, loggedPaths = DATED_PATHS) {
  let dates;
  const readDates = () => {
    const result = new Map();
    try {
      const log = execFileSync("git", ["log", "--no-renames", "--format=%x01%cs", "--name-only", "--", ...loggedPaths], {
        cwd: repoRoot,
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
      });
      let date = "";
      for (const line of log.split(/\r?\n/)) {
        if (line.startsWith("\u0001")) date = line.slice(1);
        else if (line && !((result.get(line) ?? "") >= date)) result.set(line, date);
      }
    } catch {
      // No git or no history: every path falls back to today.
    }
    return result;
  };

  return (wanted) => {
    dates ??= readDates();
    let newest = "";
    for (const [file, date] of dates) {
      if (date > newest && wanted.some((path) => file === path || file.startsWith(`${path}/`))) newest = date;
    }
    return newest || today();
  };
}
