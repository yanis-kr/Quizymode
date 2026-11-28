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
