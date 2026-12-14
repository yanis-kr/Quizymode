/**
 * LLM model audit on the AI providers page (#1086). The API is stubbed: the admin's saved model, the findings the banner
 * reads, and the audit run result are fixed per test. The e2e-ci web build signs in as the DevTest identity, so each test
 * serves that identity as an admin.
 */
import { test, expect } from "../fixtures";
import type { Page, Route } from "@playwright/test";

const VIEWER_MODULE = [
  "export const parseDevTestUser = () => window.__qmViewer.identity;",
  "export const devTestIdentity = () => window.__qmViewer.identity;",
  "export const devTestAuthorization = () => window.__qmViewer.header;",
].join("\n");

const SAVED_AT = "2026-12-13T08:00:00Z";
const RUN_AT = "2026-12-14T09:30:00Z";

function providers(openaiModel: string) {
  return {
    vendors: [
      { vendor: "Gemini", keyConfigured: true, model: "gemini-3.5-flash-lite" },
      { vendor: "Groq", keyConfigured: true, model: "openai/gpt-oss-120b" },
      { vendor: "Cerebras", keyConfigured: true, model: "gpt-oss-120b" },
      { vendor: "OpenRouter", keyConfigured: true, model: "google/gemma-4-31b-it:free" },
      { vendor: "OpenAI", keyConfigured: true, model: openaiModel },
    ],
    routes: { free: ["Gemini", "OpenAI"], premium: ["OpenAI", "Gemini"] },
    monthlySectionBudget: 1000,
    monthlySectionsUsed: 0,
  };
}

interface Stub {
  openaiModel: string;
  findings: Array<{ id: string; vendor: string; model: string; kind: string; firstSeenUtc: string; lastSeenUtc: string }>;
  lastSuccessfulAuditUtc: string | null;
  /** Response for the next save or run; the stub keeps the server-side model and findings in step with them. */
  saveChecks?: unknown[];
  runResponse?: unknown;
  runStatus?: number;
}

async function viewAsAdmin(page: Page): Promise<void> {
  await page.addInitScript(
    (value) => Object.assign(window, { __qmViewer: value }),
    { identity: { userId: "ci-admin", isAdmin: true }, header: "DevTest ci-admin admin" },
  );
  await page.route(/\/src\/api\/devTestAuth\.ts(\?.*)?$/, (route) =>
    route.fulfill({ status: 200, contentType: "text/javascript", body: VIEWER_MODULE }),
  );
}

async function stubApi(page: Page, stub: Stub): Promise<{ runs: number; saves: unknown[] }> {
  const calls = { runs: 0, saves: [] as unknown[] };
  await page.route("**/*", async (route: Route) => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith("/api/")) return route.fallback();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    const method = route.request().method();

    if (url.pathname.endsWith("/api/admin/llm-providers") && method === "GET") return json(providers(stub.openaiModel));
    if (url.pathname.endsWith("/api/admin/llm-providers") && method === "PUT") {
      const body = route.request().postDataJSON() as { vendors: Array<{ vendor: string; model: string }> };
      calls.saves.push(body);
      const openai = body.vendors.find((entry) => entry.vendor === "OpenAI");
      if (openai) stub.openaiModel = openai.model;
      // The server resolves findings for a model that is no longer configured (AC 13.12).
      stub.findings = stub.findings.filter((f) => !(f.vendor === "OpenAI" && f.model !== stub.openaiModel));
      return json({ ...providers(stub.openaiModel), modelChecks: stub.saveChecks ?? [] });
    }
    if (url.pathname.endsWith("/api/admin/llm-providers/attempts")) return json({ attempts: [] });
    if (url.pathname.endsWith("/api/admin/llm-providers/usage"))
      return json({ days: 30, sinceUtc: "2026-11-14T00:00:00Z", rows: [], topUsers: [] });
    if (url.pathname.endsWith("/api/admin/llm-model-findings"))
      return json({ findings: stub.findings, lastSuccessfulAuditUtc: stub.lastSuccessfulAuditUtc });
    if (url.pathname.endsWith("/api/admin/llm-model-audit/run") && method === "POST") {
      calls.runs += 1;
      return json(stub.runResponse, stub.runStatus ?? 200);
    }
    // Other API calls the app makes on load (user settings and the like) get an empty settings object.
    return json({ settings: {} });
  });
  return calls;
}

const GPT5_NANO_FINDING = {
  id: "11111111-1111-4111-8111-111111111111",
  vendor: "OpenAI",
  model: "gpt-5-nano",
  kind: "ModelMissing",
  firstSeenUtc: "2026-12-10T00:00:00Z",
  lastSeenUtc: "2026-12-12T00:00:00Z",
};

test.describe("LLM model audit (#1086)", () => {
  test("AC 13.15 runs the audit on demand and shows the last successful audit time", async ({ page }) => {
    await viewAsAdmin(page);
    const calls = await stubApi(page, {
      openaiModel: "gpt-6-luna",
      findings: [],
      lastSuccessfulAuditUtc: SAVED_AT,
      runResponse: {
        newFindings: 0,
        resolved: 1,
        emailSent: false,
        complete: true,
        lastSuccessfulAuditUtc: RUN_AT,
        vendors: [
          { vendor: "OpenAI", model: "gpt-6-luna", result: "Present", reason: null },
          { vendor: "Groq", model: "openai/gpt-oss-120b", result: "CheckFailed", reason: "Unauthorized (HTTP 401)" },
        ],
      },
    });

    await page.goto("/admin/ai-providers");
    await expect(page.getByTestId("model-audit-last-success")).toHaveText(new Date(SAVED_AT).toLocaleString());
    await page.getByRole("button", { name: "Run model audit now" }).click();

    const result = page.getByTestId("model-audit-result");
    await expect(result).toContainText("0 new finding(s), 1 resolved.");
    await expect(result).toContainText("OpenAI: gpt-6-luna is in the vendor's model list.");
    await expect(result).toContainText("could not verify openai/gpt-oss-120b (Unauthorized (HTTP 401))");
    expect(calls.runs).toBe(1);
  });

  test("AC 13.15 says a rate-limited manual run is refused with the cooldown message", async ({ page }) => {
    await viewAsAdmin(page);
    await stubApi(page, {
      openaiModel: "gpt-6-luna",
      findings: [],
      lastSuccessfulAuditUtc: SAVED_AT,
      runStatus: 429,
      runResponse: { error: "The model audit was run recently. Please wait before running it again." },
    });

    await page.goto("/admin/ai-providers");
    await page.getByRole("button", { name: "Run model audit now" }).click();

    await expect(page.getByText("The model audit was run recently. Please wait before running it again.")).toBeVisible();
  });

  test("AC 13.12 and AC 13.16 changing the model clears the old warning at once, without a sign-out", async ({ page }) => {
    await viewAsAdmin(page);
    await stubApi(page, {
      openaiModel: "gpt-5-nano",
      findings: [GPT5_NANO_FINDING],
      lastSuccessfulAuditUtc: SAVED_AT,
      saveChecks: [{ vendor: "OpenAI", model: "gpt-6-luna", result: "Present", reason: null }],
    });

    await page.goto("/admin/ai-providers");
    const banner = page.getByRole("alert");
    await expect(banner).toContainText("A configured LLM model was not found in its vendor's model list.");
    await expect(banner).toContainText("gpt-5-nano");

    await page.getByLabel("Model for OpenAI").fill("gpt-6-luna");
    await page.getByRole("button", { name: "Save settings" }).click();

    await expect(page.getByText("AI provider settings saved.")).toBeVisible();
    await expect(page.getByText("OpenAI: gpt-6-luna is in the vendor's model list.")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("AC 13.13 a failed vendor check is reported as unverified, not as a missing model", async ({ page }) => {
    await viewAsAdmin(page);
    await stubApi(page, {
      openaiModel: "gpt-5-nano",
      findings: [GPT5_NANO_FINDING],
      lastSuccessfulAuditUtc: SAVED_AT,
      saveChecks: [{ vendor: "OpenAI", model: "gpt-6-luna", result: "CheckFailed", reason: "Unauthorized (HTTP 401)" }],
    });

    await page.goto("/admin/ai-providers");
    await page.getByLabel("Model for OpenAI").fill("gpt-6-luna");
    await page.getByRole("button", { name: "Save settings" }).click();

    const status = page.getByRole("status").filter({ hasText: "AI provider settings saved." });
    await expect(status).toContainText("could not verify gpt-6-luna (Unauthorized (HTTP 401))");
    await expect(status).toContainText("This is not a missing model");
  });
});
