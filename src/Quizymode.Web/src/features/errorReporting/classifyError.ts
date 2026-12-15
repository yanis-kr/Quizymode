/**
 * Coarse, best-effort classification of a front-end error (#1092). It reads only stack frames and
 * URLs, never the meaning of the message, and it never decides whether a report is sent.
 */

export type ClientErrorOrigin = "app" | "third-party" | "extension" | "injected" | "unknown";

export interface ClassificationInput {
  source: "boundary" | "window" | "promise";
  /** Raw error name and message; used only to find the header line of a V8 stack. */
  name: string;
  message: string;
  /** Raw stack, before sanitizing and truncating. */
  stack?: string;
  /** `ErrorEvent.filename`, used only when the stack has no frames. */
  filename?: string;
  /** URL of a script or stylesheet that failed to load. */
  resourceUrl?: string;
}

const EXTENSION_SCHEME = /^(?:(?:chrome|moz|safari(?:-web)?|ms-browser|edge)-extension|webkit-masked-url):/i;
const ANY_EXTENSION_URL = /\b(?:(?:chrome|moz|safari(?:-web)?|ms-browser|edge)-extension|webkit-masked-url):\/\//i;
const HTTP_URL = /^https?:\/\//i;
const SCRIPT_PATH = /\.(?:m?js|tsx?)$/i;
const POSITION = /(?::\d+){1,2}$/;
const URL_OR_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const BARE_URL = /^[a-z][a-z0-9+.-]*:\/\/\S*$/i;

type FrameKind = "app" | "extension" | "third-party" | "injected";

export function classifyOrigin(input: ClassificationInput): ClientErrorOrigin {
  if (input.resourceUrl !== undefined) {
    return classifyResource(input.resourceUrl);
  }

  const frames = frameKinds(input);
  if (frames.length > 0) {
    if (frames.includes("app")) {
      return "app";
    }
    if (frames.includes("extension")) {
      return "extension";
    }
    return frames.includes("third-party") ? "third-party" : "injected";
  }

  if (input.filename) {
    return classifyLocation(input.filename);
  }

  return input.source === "boundary" ? "app" : "unknown";
}

function classifyResource(resourceUrl: string): ClientErrorOrigin {
  const url = new URL(resourceUrl, window.location.href);
  if (EXTENSION_SCHEME.test(url.protocol)) {
    return "extension";
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return "unknown";
  }
  return url.origin === window.location.origin ? "app" : "third-party";
}

function frameKinds({ name, message, stack }: ClassificationInput): FrameKind[] {
  if (!stack) {
    return [];
  }

  // V8 starts the stack with "Name: message", which may span lines; WebKit and Firefox have no header.
  const header = message ? `${name}: ${message}` : name;
  const body = stack.startsWith(header) ? stack.slice(header.length) : stack;

  return body
    .split("\n")
    .map((line) => frameKind(line.trim()))
    .filter((kind): kind is FrameKind => kind !== null);
}

/** The kind of one stack line, or null when the line is not a frame. */
function frameKind(line: string): FrameKind | null {
  if (line.startsWith("at ")) {
    const rest = line.slice(3).replace(/^async /, "");
    // Eval'd code is not one of our bundles, whatever script called eval.
    if (rest.includes("eval at ")) {
      return ANY_EXTENSION_URL.test(rest) ? "extension" : "injected";
    }
    const open = rest.lastIndexOf(" (");
    return classifyLocation(open >= 0 && rest.endsWith(")") ? rest.slice(open + 2, -1) : rest);
  }

  if (line === "[native code]") {
    return "injected";
  }

  // A bare URL first: its path may itself contain "@" (a versioned package on a CDN).
  if (BARE_URL.test(line)) {
    return classifyLocation(line);
  }

  // WebKit and Firefox: "name@location", "name@" (no URL) or "@location".
  const at = line.indexOf("@");
  if (at < 0) {
    return null;
  }

  const location = line.slice(at + 1);
  return location === "" || location === "[native code]" || URL_OR_SCHEME.test(location) || POSITION.test(location)
    ? classifyLocation(location)
    : null;
}

function classifyLocation(location: string): FrameKind {
  if (EXTENSION_SCHEME.test(location)) {
    return "extension";
  }
  if (!HTTP_URL.test(location)) {
    return "injected";
  }

  let url: URL;
  try {
    url = new URL(location.replace(POSITION, ""));
  } catch {
    return "injected";
  }

  if (url.origin !== window.location.origin) {
    return "third-party";
  }

  // A frame on our own document URL is code injected into the page, not one of our scripts.
  return SCRIPT_PATH.test(url.pathname.replace(POSITION, "")) ? "app" : "injected";
}
