import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import promotedScopePages from "../../seo/promoted-scopes.json";

/** Copy shared with the static page of a promoted scope (#723). */
export interface PromotedScopePage {
  title: string;
  description: string;
  h1: string;
}

// A Map, so inherited object keys such as "constructor" are not scopes.
const PROMOTED_SCOPE_PAGES: ReadonlyMap<string, PromotedScopePage> = new Map(
  promotedScopePages.map(({ scope, title, description, h1 }) => [scope, { title, description, h1 }]),
);

/** The data-file copy for a scope path such as "exams/aws/aif-c01", or null for every other scope. */
export function promotedScopePage(path: string): PromotedScopePage | null {
  return PROMOTED_SCOPE_PAGES.get(path) ?? null;
}

/** The index.html head values that a static promoted page replaced. */
export interface StaticHeadDefaults {
  title: string | undefined;
  meta: { name?: string; property?: string; content: string }[];
}

/**
 * Removes the title and the head tags marked with data-rh="true" in index.html and on static promoted pages (Helmet adds its own and
 * never removes these, which left two titles and descriptions in the head) and returns the app defaults: data-default on a
 * promoted page, else the tag's own content. A route without its own tags still has them. Null when none is marked.
 */
export function takeStaticHeadDefaults(head: HTMLHeadElement): StaticHeadDefaults | null {
  if (!head.querySelector('[data-rh="true"]')) return null;
  const nodes = Array.from(head.querySelectorAll('title, [data-rh="true"]'));

  const defaults: StaticHeadDefaults = { title: undefined, meta: [] };
  for (const node of nodes) {
    node.remove();
    const ownContent = node.tagName === "TITLE" ? node.textContent : node.getAttribute("content");
    const content = node.getAttribute("data-default") ?? ownContent;
    if (content === null) continue;
    if (node.tagName === "TITLE") {
      defaults.title = content;
    } else {
      const name = node.getAttribute("name");
      const property = node.getAttribute("property");
      defaults.meta.push({ ...(name ? { name } : {}), ...(property ? { property } : {}), content });
    }
  }
  return defaults;
}

/**
 * Removes the breadcrumb data of a static promoted page (marked data-static-ld with that page's address) on the first
 * route change away from it, so it does not describe other pages. Renders nothing.
 */
export function StaticBreadcrumbCleanup(): null {
  const { pathname } = useLocation();
  useEffect(() => {
    const current = pathname.replace(/\/$/, "");
    document.head.querySelectorAll("script[data-static-ld]").forEach((node) => {
      if (node.getAttribute("data-static-ld") !== current) node.remove();
    });
  }, [pathname]);
  return null;
}

/**
 * One-sentence landing descriptions for promoted scopes (#714, option a: a frontend map, no migration).
 * Keys are the URL path below /categories (for example "exams/aws/saa-c03"). Scopes not listed keep the
 * taxonomy text. Add a scope here only with reviewed copy. Scopes with a static page keep their copy in
 * seo/promoted-scopes.json instead (#723).
 */
const PROMOTED_SCOPE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "exams/aws/saa-c03": "Practice questions for the AWS Certified Solutions Architect Associate exam (SAA-C03).",
};

export function promotedScopeDescription(path: string): string | null {
  const page = promotedScopePage(path);
  if (page) return page.description;
  return Object.prototype.hasOwnProperty.call(PROMOTED_SCOPE_DESCRIPTIONS, path)
    ? PROMOTED_SCOPE_DESCRIPTIONS[path]
    : null;
}
