import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AxiosError, AxiosHeaders } from "axios";
import { ReportCollectionButton } from "./ReportCollectionButton";
import { feedbackApi } from "@/api/feedback";

vi.mock("@/api/feedback", () => ({ feedbackApi: { reportCollection: vi.fn() } }));
vi.mock("@/utils/pageViewTracking", () => ({ getPageViewSessionId: () => "sess-1" }));

const reportCollection = vi.mocked(feedbackApi.reportCollection);

function failure(status: number, data: unknown = {}) {
  return new AxiosError("failed", "ERR", undefined, undefined, {
    status,
    data,
    statusText: "",
    headers: {},
    config: { headers: new AxiosHeaders() },
  });
}

async function openDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReportCollectionButton collectionId="c1" />
    </QueryClientProvider>
  );
  await userEvent.click(screen.getByRole("button", { name: "Report collection" }));
  return screen.getByRole("dialog", { name: "Report collection" });
}

const reason = () => screen.getByLabelText("Reason");
const submit = () => screen.getByRole("button", { name: "Submit report" });

describe("ReportCollectionButton (#945)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    reportCollection.mockResolvedValue(undefined);
    window.history.replaceState({}, "", "/collections/c1?from=mail#top");
  });

  it("requires a reason of 1 to 4000 characters", async () => {
    await openDialog();

    expect(reason()).toHaveAttribute("maxlength", "4000");
    expect(submit()).toBeDisabled();
    await userEvent.type(reason(), "   ");
    expect(submit()).toBeDisabled();
    await userEvent.type(reason(), "x");
    expect(submit()).toBeEnabled();
  });

  it("sends the trimmed reason without query or fragment, confirms, and clears the reason", async () => {
    await openDialog();
    await userEvent.type(reason(), "  Copied from an exam  ");
    await userEvent.click(submit());

    expect(await screen.findByRole("status")).toHaveTextContent("Thanks. Your report was sent for review.");
    expect(reportCollection).toHaveBeenCalledTimes(1);
    expect(reportCollection).toHaveBeenCalledWith({
      type: "reportCollection",
      collectionId: "c1",
      currentUrl: `${window.location.origin}/collections/c1`,
      details: "Copied from an exam",
      sessionId: "sess-1",
    });

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Report collection" }));
    expect(reason()).toHaveValue("");
  });

  it.each([
    [429, {}, /Too many submissions/],
    [429, { detail: "Too many feedback submissions." }, /Too many feedback submissions\./],
    [500, {}, /could not submit/i],
  ])("keeps the typed reason and shows an error after a %i", async (status, data, message) => {
    reportCollection.mockRejectedValue(failure(status, data));
    const dialog = await openDialog();
    await userEvent.type(reason(), "Bad content");
    await userEvent.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(reason()).toHaveValue("Bad content");
    expect(screen.queryByText(/your report was sent/i)).not.toBeInTheDocument();

    // A click on the backdrop does not discard the text, and closing keeps it for next time.
    await userEvent.click(dialog.parentElement as HTMLElement);
    expect(reason()).toHaveValue("Bad content");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Report collection" }));
    expect(reason()).toHaveValue("Bad content");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("cannot be closed or sent twice while the report is on its way", async () => {
    reportCollection.mockReturnValue(new Promise<void>(() => {}));
    await openDialog();
    await userEvent.type(reason(), "Bad content");
    await userEvent.click(submit());

    expect(screen.getByRole("button", { name: "Sending..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Close report dialog" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(reportCollection).toHaveBeenCalledTimes(1);
  });
});
