import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, createFakeApi, MEMBER } from "./auth/fake-api.js";
import { setLanguage } from "./i18n.js";
import { ru } from "./locales/ru.js";
import { createAppRouter } from "./router.js";

type FakeApi = ReturnType<typeof createFakeApi>;

async function open(api: FakeApi, path: string) {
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

const DONE = {
  status: "done",
  total: 450,
  done: 450,
  imported: 447,
  missing: ["Gone Game", "Lost Game", "Old Game"],
  error: null,
  createdAt: "2026-12-07T10:00:00.000Z",
  finishedAt: "2026-12-07T10:05:00.000Z",
};

const RUNNING = {
  ...DONE,
  status: "running",
  done: 120,
  imported: 0,
  missing: [],
  finishedAt: null,
};

/** Russian forms beyond English's two, which the type of the strings doesn't list. */
const plural = (key: string) => (ru.data as unknown as Record<string, string>)[key] ?? "";

function jsonFile(text = '{"format":"mainquest-export","version":1}') {
  return new File([text], "export.json", { type: "application/json" });
}

function answer(status: number, body: unknown) {
  return vi.fn(() => Promise.resolve(Response.json(body, { status })));
}

beforeEach(() => setLanguage("en"));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("data section", () => {
  it("offers both exports as downloads", async () => {
    await open(createFakeApi({ user: MEMBER }), "/settings/data");

    const links = await screen.findAllByRole("link", { name: "Download" });
    expect(links.every((link) => link.hasAttribute("download"))).toBe(true);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/api/data/export.json",
      "/api/data/export.zip",
    ]);
    expect(screen.getByRole("heading", { level: 1, name: "Data" })).toBeTruthy();
  });

  it("uploads a file and follows the import", async () => {
    const api = createFakeApi({ user: MEMBER });
    api.data.importStatus.mockResolvedValue({ import: RUNNING });
    const fetch = answer(202, { import: { ...RUNNING, done: 0 } });
    vi.stubGlobal("fetch", fetch);
    api.data.importStatus.mockResolvedValueOnce({ import: null });
    const { user } = await open(api, "/settings/data");

    await user.click(await screen.findByRole("button", { name: "Choose file" }));
    const input = document.querySelector<HTMLInputElement>("input[type=file]");
    if (!input) throw new Error("No file input");
    await user.upload(input, jsonFile());

    expect(fetch).toHaveBeenCalledWith(
      "/api/data/import",
      expect.objectContaining({ method: "POST" }),
    );
    const row = screen.getByText("Import").closest("li") as HTMLElement;
    expect(await within(row).findByText("Import: 0 of 450 games")).toBeTruthy();
    expect(
      await within(row).findAllByText("Import: 120 of 450 games", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Choose file" })).toBeNull();
  });

  it("reads out how the import ended", async () => {
    const api = createFakeApi({ user: MEMBER });
    api.data.importStatus
      .mockResolvedValueOnce({ import: RUNNING })
      .mockResolvedValue({ import: DONE });
    await open(api, "/settings/data");

    const row = (await screen.findByText("Import")).closest("li") as HTMLElement;
    expect(
      await within(row).findAllByText(/Done December 7: 447 games/u, {}, { timeout: 4000 }),
    ).toBeTruthy();
    const spoken = screen.getAllByText("Done December 7: 447 games. 3 not found in IGDB");
    expect(spoken.some((element) => !row.contains(element))).toBe(true);
  });

  it("lists the games IGDB no longer has, and gives focus back", async () => {
    const api = createFakeApi({ user: MEMBER });
    api.data.importStatus.mockResolvedValue({ import: DONE });
    const { user } = await open(api, "/settings/data");

    expect(await screen.findByText(/Done December 7: 447 games/u)).toBeTruthy();
    const show = screen.getByRole("button", { name: "Show" });
    await user.click(show);
    const dialog = await screen.findByRole("dialog", { name: "Not found in IGDB" });
    expect(dialog.textContent).toContain("Lost Game");
    expect(document.activeElement?.textContent).toBe("Close");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(document.activeElement).toBe(show);
    });
  });

  it("says why the server turned the file away", async () => {
    const api = createFakeApi({ user: MEMBER });
    const { user } = await open(api, "/settings/data");
    const input = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>("input[type=file]");
      if (!found) throw new Error("No file input yet");
      return found;
    });

    vi.stubGlobal("fetch", answer(409, { code: "library_not_empty" }));
    await user.upload(input, jsonFile());
    expect(await screen.findByText("Import only works into an empty collection")).toBeTruthy();

    vi.stubGlobal("fetch", answer(400, { code: "newer_version" }));
    await user.upload(input, jsonFile());
    expect(
      await screen.findByText("The file comes from a newer MainQuest. Update the server"),
    ).toBeTruthy();

    vi.stubGlobal("fetch", answer(409, { code: "catalog_unconfigured" }));
    await user.upload(input, jsonFile());
    expect(await screen.findByText(/Catalog not set up\. An admin sets it up/u)).toBeTruthy();

    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );
    await user.upload(input, jsonFile());
    expect(await screen.findByText("Couldn't upload the file. Check the connection")).toBeTruthy();
  });

  it("sends the admin to the keys when the catalog is not set up", async () => {
    const { user } = await open(createFakeApi({ user: ADMIN }), "/settings/data");
    const input = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>("input[type=file]");
      if (!found) throw new Error("No file input yet");
      return found;
    });
    vi.stubGlobal("fetch", answer(409, { code: "catalog_unconfigured" }));
    await user.upload(input, jsonFile());

    const link = await screen.findByRole("link", { name: "Set it up" });
    expect(link.getAttribute("href")).toBe("/settings/keys");
  });

  it("names a failed import", async () => {
    const api = createFakeApi({ user: MEMBER });
    api.data.importStatus.mockResolvedValue({
      import: { ...DONE, status: "failed", error: "catalog_unavailable", missing: [] },
    });
    await open(api, "/settings/data");

    expect(await screen.findByText("Import failed: IGDB is not answering")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose file" })).toBeTruthy();
  });

  it("reads Russian plurals", async () => {
    await setLanguage("ru");
    const api = createFakeApi({ user: MEMBER });
    api.data.importStatus.mockResolvedValue({ import: { ...DONE, imported: 22 } });
    await open(api, "/settings/data");

    const day = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long" }).format(
      new Date(DONE.finishedAt),
    );
    const done = plural("done_few").replace("{{day}}", day).replace("{{count}}", "22");
    const missing = plural("missing_few").replace("{{count}}", "3");
    const row = (await screen.findByText(ru.data.import)).closest("li") as HTMLElement;
    expect(
      await within(row).findAllByText(
        (_, node) => node?.textContent === `${done}. ${missing} ${ru.data.showMissing}`,
      ),
    ).toBeTruthy();
  });
});

describe("backups section", () => {
  const COPY = {
    name: "manual-2026-12-09T10-00-00-000Z.db",
    kind: "manual",
    createdAt: "2026-12-09T10:00:00.000Z",
    bytes: 1_572_864,
  };

  it("lists the copies with their kind and size", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.backups.list.mockResolvedValue({
      backups: [COPY, { ...COPY, name: "cli-x.db", kind: "cli", bytes: 2048 }],
      running: false,
      failed: null,
    });
    await open(api, "/settings/backups");

    expect(await screen.findByText("By hand · 1.5 MB")).toBeTruthy();
    expect(screen.getByText("Command · 2 kB")).toBeTruthy();
    const links = screen.getAllByRole("link", { name: /Download the copy of/u });
    expect(links[0]?.getAttribute("href")).toBe(`/api/admin/backups/${COPY.name}`);
    expect(
      screen.getByText("The latest 7 copies made by hand or by command are kept"),
    ).toBeTruthy();
  });

  it("asks for a copy and shows it on its way", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.backups.list
      .mockResolvedValueOnce({ backups: [], running: false, failed: null })
      .mockResolvedValue({ backups: [], running: true, failed: null });
    const { user } = await open(api, "/settings/backups");

    expect(await screen.findByText("No copies yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Make a copy" }));

    expect(api.admin.backups.create).toHaveBeenCalled();
    expect(await screen.findByText("Making a copy…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Make a copy" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("takes a copy already on its way for what was asked", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.backups.create.mockRejectedValue(new ORPCError("BACKUP_RUNNING"));
    const { user } = await open(api, "/settings/backups");

    await user.click(await screen.findByRole("button", { name: "Make a copy" }));
    await waitFor(() => {
      expect(api.admin.backups.list).toHaveBeenCalledTimes(2);
    });
    expect(screen.queryByText("Something went wrong. Try again.")).toBeNull();
  });

  it("shows a failed copy", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.admin.backups.list.mockResolvedValue({
      backups: [],
      running: false,
      failed: "database or disk is full",
    });
    await open(api, "/settings/backups");

    expect(await screen.findByText("Couldn't make a copy: database or disk is full")).toBeTruthy();
  });

  it("shows a member no page", async () => {
    await open(createFakeApi({ user: MEMBER }), "/settings/backups");

    expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Backups" })).toBeNull();
  });
});
