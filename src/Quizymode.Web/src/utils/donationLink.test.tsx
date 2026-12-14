import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import { installMemoryLocalStorage } from "@/test/memoryStorage";
import Layout from "@/components/Layout";
import AboutPage from "@/features/about/pages/AboutPage";
import { getDonationHost, resolveDonationUrl } from "./donationLink";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ isAuthenticated: false, logout: vi.fn(), username: null, email: null, isAdmin: false }),
}));
vi.mock("@/api/users", () => ({
  usersApi: { getCurrent: vi.fn(), getPolicyAcceptanceStatus: vi.fn() },
}));
vi.mock("@/api/learningLoop", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/learningLoop")>()),
  dailyQuizApi: { get: vi.fn() },
}));
vi.mock("@/api/starter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/starter")>()),
  starterApi: { getQuestions: vi.fn(() => Promise.reject(new Error("offline"))) },
}));
vi.mock("@/components/UserProfileModal", () => ({ default: () => null }));
vi.mock("@/features/feedback/components/FeedbackDialog", () => ({ default: () => null }));

const DONATION_URL = "https://ko-fi.com/example";

function renderShell(route = "/about"): HTMLElement {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[route]}>
          <Layout>
            {route === "/about" ? <AboutPage /> : <h1>Regular page</h1>}
          </Layout>
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  );
  return container;
}

function linksWithHref(root: HTMLElement, href: string): HTMLAnchorElement[] {
  return Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href]")).filter(
    (link) => link.getAttribute("href") === href,
  );
}

describe("donation link rendering (#971)", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    vi.stubGlobal("__ABOUT_HTML__", "<p>About body</p>");
    vi.stubGlobal("__APP_VERSION__", "0.0.0");
    vi.stubGlobal("__BUILD_LABEL__", "test");
    vi.stubGlobal("__BUILD_TIME__", "2026-01-01");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(["/featured", "/about"])("keeps the only donation link in the footer on %s, including with the menu open", (route) => {
    vi.stubEnv("VITE_DONATION_URL", DONATION_URL);
    const container = renderShell(route);
    const nav = screen.getByRole("navigation");
    expect(linksWithHref(nav, "/games")).toHaveLength(1);
    expect(linksWithHref(nav, DONATION_URL)).toHaveLength(0);

    const menu = within(nav).getByRole("button", { name: "Open main menu" });
    fireEvent.click(menu);
    expect(menu).toHaveAttribute("aria-expanded", "true");
    expect(linksWithHref(nav, "/games")).toHaveLength(2);
    expect(linksWithHref(nav, DONATION_URL)).toHaveLength(0);
    expect(within(nav).queryByRole("link", { name: /Ideas/ })).not.toBeInTheDocument();

    const footer = screen.getByRole("contentinfo");
    const link = within(footer).getByRole("link", { name: "Support Quizymode (opens ko-fi.com in a new tab)" });
    expect(linksWithHref(container, DONATION_URL)).toEqual([link]);
    expect(link).toHaveTextContent(/^Support Quizymode$/);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each(["", "   ", "http://ko-fi.com/example", "javascript:alert(1)", "not a url"])(
    "hides the footer link and About disclosure for blank or invalid value %j",
    (value) => {
      vi.stubEnv("VITE_DONATION_URL", value);
      const container = renderShell();
      expect(linksWithHref(container, value)).toHaveLength(0);
      expect(screen.queryByRole("link", { name: /support Quizymode/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/not tax-deductible/)).not.toBeInTheDocument();
    },
  );
});

describe("resolveDonationUrl", () => {
  it("returns undefined when the URL is unset or blank", () => {
    expect(resolveDonationUrl(undefined)).toBeUndefined();
    expect(resolveDonationUrl("")).toBeUndefined();
    expect(resolveDonationUrl("   ")).toBeUndefined();
  });

  it("accepts https URLs and trims whitespace", () => {
    expect(resolveDonationUrl("  https://ko-fi.com/quizymode  ")).toBe("https://ko-fi.com/quizymode");
  });

  it("rejects non-https and malformed URLs", () => {
    expect(resolveDonationUrl("http://ko-fi.com/quizymode")).toBeUndefined();
    expect(resolveDonationUrl("javascript:alert(1)")).toBeUndefined();
    expect(resolveDonationUrl("not a url")).toBeUndefined();
  });

  it("derives a host label without www", () => {
    expect(getDonationHost("https://www.ko-fi.com/quizymode")).toBe("ko-fi.com");
  });
});
