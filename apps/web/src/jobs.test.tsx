import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { ADMIN, createFakeApi, MEMBER } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import { createAppRouter } from "./router.js";

type FakeApi = ReturnType<typeof createFakeApi>;

async function open(api: FakeApi, path = "/settings/jobs") {
  const history = createMemoryHistory({ initialEntries: [path] });
  const queryClient = new QueryClient();
  const router = createAppRouter({ api, queryClient }, history);
  await act(() => router.load());
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { user: userEvent.setup() };
}

const FAILED = {
  id: "j1",
  type: "library.sync",
  userName: "Bo",
  failedAt: "2026-11-10T04:02:00.000Z",
  error: "Steam did not answer",
};

beforeEach(() => setLanguage("en"));

describe("background jobs", () => {
  it("shows the counts and each failed job with whose it is", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.jobs.summary.mockResolvedValue({ queued: 12, running: 1, failed: [FAILED] });
    await open(api);

    expect(await screen.findByText("Queued: 12 · Running: 1")).toBeTruthy();
    expect(screen.getByText("Steam sync — Bo")).toBeTruthy();
    expect(screen.getByText("Steam did not answer")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Background jobs" })).toBeTruthy();
  });

  it("says so when nothing failed", async () => {
    await open(createFakeApi({ user: ADMIN }));

    expect(await screen.findByText("No failed jobs")).toBeTruthy();
  });

  it("queues a failed job again and tells the screen reader", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.jobs.summary
      .mockResolvedValueOnce({ queued: 0, running: 0, failed: [FAILED] })
      .mockResolvedValue({ queued: 1, running: 0, failed: [] });
    const { user } = await open(api);

    await user.click(await screen.findByRole("button", { name: "Retry: Steam sync — Bo" }));

    expect(api.admin.jobs.retry).toHaveBeenCalledWith({ id: "j1" });
    expect(await screen.findByText("No failed jobs")).toBeTruthy();
    expect(await screen.findByText("Job queued again")).toBeTruthy();
  });

  it("keeps the row and says so when the retry is refused", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.jobs.summary.mockResolvedValue({ queued: 0, running: 0, failed: [FAILED] });
    api.admin.jobs.retry.mockRejectedValue(new Error("down"));
    const { user } = await open(api);

    await user.click(await screen.findByRole("button", { name: "Retry: Steam sync — Bo" }));

    const row = screen.getByText("Steam sync — Bo").closest("li") as HTMLElement;
    expect(await within(row).findByText("Didn't work. Try again")).toBeTruthy();
  });

  it("keeps the list on screen when a refresh fails", async () => {
    const api = createFakeApi({ user: ADMIN });
    const second = { ...FAILED, id: "j2", userName: "Cy" };
    api.admin.jobs.summary
      .mockResolvedValueOnce({ queued: 0, running: 0, failed: [FAILED, second] })
      .mockRejectedValue(new Error("down"));
    const { user } = await open(api);

    await user.click(await screen.findByRole("button", { name: "Retry: Steam sync — Bo" }));

    await waitFor(() => {
      expect(api.admin.jobs.summary).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByText("Steam sync — Cy")).toBeTruthy();
    expect(screen.queryByText("Couldn't load.")).toBeNull();
    await waitFor(() => {
      const button = screen.getByRole("button", { name: "Retry: Steam sync — Bo" });
      expect(button.getAttribute("aria-disabled")).toBeNull();
    });
  });

  it("takes a job someone already retried as queued", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.jobs.summary
      .mockResolvedValueOnce({ queued: 0, running: 0, failed: [FAILED] })
      .mockResolvedValue({ queued: 1, running: 0, failed: [] });
    api.admin.jobs.retry.mockRejectedValue(new ORPCError("NOT_FAILED"));
    const { user } = await open(api);

    await user.click(await screen.findByRole("button", { name: "Retry: Steam sync — Bo" }));

    expect(await screen.findByText("No failed jobs")).toBeTruthy();
    expect(screen.queryByText("Didn't work. Try again")).toBeNull();
  });

  it("says the list is cut at 50", async () => {
    const api = createFakeApi({ user: ADMIN });
    const failed = Array.from({ length: 50 }, (_, index) => ({ ...FAILED, id: String(index) }));
    api.admin.jobs.summary.mockResolvedValue({ queued: 0, running: 0, failed });
    await open(api);

    expect(await screen.findByText("Showing the latest 50")).toBeTruthy();
  });

  it("offers to load again when the section fails", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.jobs.summary.mockRejectedValue(new Error("down"));
    await open(api);

    expect(await screen.findByText("Couldn't load.")).toBeTruthy();
  });

  it("names a job type it does not know by the type itself", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.jobs.summary.mockResolvedValue({
      queued: 0,
      running: 0,
      failed: [{ ...FAILED, type: "catalog.fetch", userName: null }],
    });
    await open(api);

    expect(await screen.findByText("catalog.fetch")).toBeTruthy();
  });

  it("shows a member no page", async () => {
    const api = createFakeApi({ user: MEMBER });
    await open(api);

    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    await waitFor(() => {
      expect(api.admin.jobs.summary).not.toHaveBeenCalled();
    });
  });
});
