import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "./api.js";
import { ADMIN, createFakeApi, LINK, MEMBER, NO_XBOX_SIGN_IN } from "./auth/fake-api.js";
import { safeNext } from "./auth/redirect.js";
import { setSignedOut } from "./auth/session.js";
import { setLanguage, startingLanguage } from "./i18n.js";
import { ru } from "./locales/ru.js";
import { createAppRouter } from "./router.js";

type FakeApi = ReturnType<typeof createFakeApi>;

async function open(path: string, api: FakeApi) {
  const history = createMemoryHistory({ initialEntries: [path] });
  const queryClient = new QueryClient();
  const router = createAppRouter({ api, queryClient }, history);
  await act(() => router.load());
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { history, queryClient, router, user: userEvent.setup() };
}

const signedOut = () => createFakeApi({ setup: "done", user: null });
const emptyServer = () => createFakeApi({ setup: "account", user: null });
const refused = (code: string, data?: unknown) => new ORPCError(code, { data });

const emailField = () => screen.getByLabelText("Email");
const passwordField = () => screen.getByLabelText("Password");

beforeEach(() => setLanguage("en"));

describe("where an address leads", () => {
  it("sends everyone to setup on an empty server", async () => {
    const { history } = await open("/stats", emptyServer());

    expect(history.location.pathname).toBe("/setup");
    expect(document.title).toBe("Setup — MainQuest");
  });

  it("sends a visitor to sign in and remembers the address", async () => {
    const { router } = await open("/stats", signedOut());

    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toEqual({ next: "/stats" });
  });

  it("keeps the search of the remembered address", async () => {
    const { router } = await open("/search?q=hades", signedOut());

    expect(router.state.location.search).toEqual({ next: "/search?q=hades" });
  });

  it("leaves the address out for the home screen", async () => {
    const { router } = await open("/", signedOut());

    expect(router.state.location.search).toEqual({});
  });

  it("sends a visitor past an unknown address too", async () => {
    const { history } = await open("/nope", signedOut());

    expect(history.location.pathname).toBe("/login");
  });

  it.each(["/login", "/setup"])("takes a signed-in person from %s home", async (path) => {
    const { history } = await open(path, createFakeApi({ user: ADMIN }));

    expect(history.location.pathname).toBe("/");
  });

  it("closes setup once it is done", async () => {
    const { history } = await open("/setup", signedOut());

    expect(history.location.pathname).toBe("/login");
  });

  it("shows no menu around sign-in", async () => {
    await open("/login", signedOut());

    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeTruthy();
    expect(document.title).toBe("Sign in — MainQuest");
  });
});

describe("when the server does not answer", () => {
  it("says so and tries again", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.state.mockRejectedValueOnce(new Error("offline"));
    const { user } = await open("/", api);

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("The server isn't responding.")).toBeTruthy();

    await user.click(within(alert).getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("heading", { name: "My games" })).toBeTruthy();
  });
});

describe("safeNext", () => {
  it.each([
    ["/stats", "/stats"],
    ["/search?q=a", "/search?q=a"],
    [undefined, "/"],
    ["//evil.example", "/"],
    ["/\\evil.example", "/"],
    ["/\t/evil.example", "/"],
    ["/\n/evil.example", "/"],
    ["/.//evil.example", "/"],
    ["/%2F/stats", "/%2F/stats"],
    ["https://evil.example", "/"],
    ["stats", "/"],
  ])("turns %s into %s", (next, target) => {
    expect(safeNext(next)).toBe(target);
  });
});

describe("the sign-in screen", () => {
  async function signIn(user: ReturnType<typeof userEvent.setup>, password = "secret password") {
    await user.type(emailField(), "ada@example.com");
    await user.type(passwordField(), `${password}{Enter}`);
  }

  it("starts in the first field", async () => {
    await open("/login", signedOut());

    expect(document.activeElement).toBe(emailField());
    expect(emailField().getAttribute("autocomplete")).toBe("email");
    expect(passwordField().getAttribute("autocomplete")).toBe("current-password");
  });

  it("signs in with Enter and returns to the remembered address", async () => {
    const api = signedOut();
    const { history, user } = await open("/stats", api);

    await signIn(user);

    expect(await screen.findByRole("heading", { name: "Statistics" })).toBeTruthy();
    expect(history.location.pathname).toBe("/stats");
    expect(api.auth.signIn).toHaveBeenCalledWith({
      email: "ada@example.com",
      password: "secret password",
    });
  });

  it("ignores an address on another site", async () => {
    const { history, user } = await open(
      `/login?next=${encodeURIComponent("//evil.example")}`,
      signedOut(),
    );

    await signIn(user);

    await screen.findByRole("heading", { name: "My games" });
    expect(history.location.pathname).toBe("/");
  });

  it("reports wrong credentials under the field and moves focus there", async () => {
    const api = signedOut();
    api.auth.signIn.mockRejectedValue(refused("INVALID_CREDENTIALS"));
    const { user } = await open("/login", api);

    await signIn(user);

    const error = await screen.findByText("Wrong email or password.");
    expect(passwordField().getAttribute("aria-invalid")).toBe("true");
    expect(passwordField().getAttribute("aria-describedby")).toBe(error.id);
    expect(document.activeElement).toBe(passwordField());
    expect(passwordField()).toHaveProperty("value", "secret password");
  });

  it("says how long to wait, rounded up to minutes", async () => {
    const api = signedOut();
    api.auth.signIn.mockRejectedValue(
      refused("TOO_MANY_ATTEMPTS", { retryAfterSeconds: 11 * 60 + 1 }),
    );
    const { user } = await open("/login", api);

    await signIn(user);

    expect(await screen.findByText("Too many attempts. Try again in 12 minutes.")).toBeTruthy();
  });

  it("declines a word for minutes in Russian", async () => {
    await setLanguage("ru");
    const api = signedOut();
    api.auth.signIn.mockRejectedValue(refused("TOO_MANY_ATTEMPTS", { retryAfterSeconds: 300 }));
    const { user } = await open("/login", api);

    await user.type(screen.getByLabelText(ru.form.emailLabel), "ada@example.com");
    await user.type(screen.getByLabelText(ru.form.passwordLabel), "password{Enter}");

    expect(
      await screen.findByText(
        (ru.form as Record<string, string>).tooMany_many?.replace("{{count}}", "5") ?? "",
      ),
    ).toBeTruthy();
  });

  it("keeps what was typed when the connection fails", async () => {
    const api = signedOut();
    api.auth.signIn.mockRejectedValue(new TypeError("Failed to fetch"));
    const { user } = await open("/login", api);

    await signIn(user);

    expect(await screen.findByText("Couldn't sign in. Try again.")).toBeTruthy();
    expect(emailField()).toHaveProperty("value", "ada@example.com");
  });

  it("checks the fields before asking the server", async () => {
    const api = signedOut();
    const { user } = await open("/login", api);

    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(screen.getByText("Enter a valid email address.")).toBeTruthy();
    expect(screen.getByText("Enter your password.")).toBeTruthy();
    expect(document.activeElement).toBe(emailField());
    expect(api.auth.signIn).not.toHaveBeenCalled();
  });

  it("sends once however many times it is submitted", async () => {
    const api = signedOut();
    api.auth.signIn.mockReturnValue(new Promise(() => undefined));
    const { user } = await open("/login", api);

    await signIn(user);
    await user.keyboard("{Enter}");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(api.auth.signIn).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Sign in" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
  });

  it("shows the password on request", async () => {
    const { user } = await open("/login", signedOut());
    const toggle = screen.getByRole("button", { name: "Show password" });
    expect(passwordField().getAttribute("type")).toBe("password");

    await user.click(toggle);

    expect(passwordField().getAttribute("type")).toBe("text");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("the setup screen", () => {
  async function fill(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText("Name"), "Ada");
    await user.type(emailField(), "ada@example.com");
    await user.type(passwordField(), "secret password{Enter}");
  }

  it("creates the account and opens the app", async () => {
    const api = emptyServer();
    const { history, user } = await open("/", api);
    api.auth.state.mockResolvedValue({ setup: "done", user: ADMIN });

    await fill(user);

    await screen.findByRole("heading", { name: "My games" });
    expect(history.location.pathname).toBe("/");
  });

  it("goes to sign-in when someone else was first", async () => {
    const api = emptyServer();
    api.auth.createFirstAdmin.mockRejectedValue(refused("ALREADY_SET_UP"));
    const { history, user } = await open("/setup", api);
    api.auth.state.mockResolvedValue({ setup: "keys", user: null });

    await fill(user);

    await waitFor(() => {
      expect(history.location.pathname).toBe("/login");
    });
  });

  it("reports a failure and keeps the form", async () => {
    const api = emptyServer();
    api.auth.createFirstAdmin.mockRejectedValue(new Error("boom"));
    const { user } = await open("/setup", api);

    await fill(user);

    expect(await screen.findByText("Couldn't save. Try again.")).toBeTruthy();
    expect(screen.getByLabelText("Name")).toHaveProperty("value", "Ada");
  });

  it("asks for a longer password", async () => {
    const api = emptyServer();
    const { user } = await open("/setup", api);

    await user.type(screen.getByLabelText("Name"), "Ada");
    await user.type(emailField(), "ada@example.com");
    await user.type(passwordField(), "short{Enter}");

    expect(screen.getByText("Use 8 to 128 characters.")).toBeTruthy();
    expect(api.auth.createFirstAdmin).not.toHaveBeenCalled();
  });
});

describe("the account menu", () => {
  const avatar = () => within(screen.getByRole("banner")).getByRole("button", { name: "Account" });

  it("shows the first letter, the name and the address", async () => {
    const { user } = await open("/", createFakeApi({ user: ADMIN }));
    expect(avatar().textContent).toBe("A");

    await user.click(avatar());

    expect(screen.getByText(ADMIN.name)).toBeTruthy();
    expect(screen.getByText(ADMIN.email)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings");
  });

  it("has one way into the settings, for admins too", async () => {
    const { user } = await open("/", createFakeApi({ user: ADMIN }));

    await user.click(avatar());

    const menu = within(
      screen.getByRole("link", { name: "Settings" }).closest("ul") as HTMLElement,
    );
    expect(menu.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Connections",
      "Settings",
    ]);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("signs out, forgets loaded data and opens sign-in", async () => {
    const consoleError = vi.spyOn(console, "error");
    const api = createFakeApi({ user: ADMIN });
    const { history, queryClient, user } = await open("/stats", api);
    queryClient.setQueryData(["private"], "someone's data");

    await user.click(avatar());
    await user.click(screen.getByRole("button", { name: "Sign out" }));

    await screen.findByRole("button", { name: "Sign in" });
    expect(history.location.pathname).toBe("/login");
    expect(queryClient.getQueryData(["private"])).toBeUndefined();
    expect(screen.queryByText("The session may still be active.")).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("warns when the server did not confirm signing out", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.signOut.mockRejectedValue(new Error("offline"));
    const { history, queryClient, user } = await open("/", api);
    queryClient.setQueryData(["private"], "someone's data");

    await user.click(avatar());
    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByText("The session may still be active.")).toBeTruthy();
    expect(history.location.pathname).toBe("/login");
    expect(queryClient.getQueryData(["private"])).toBeUndefined();
  });
});

describe("a session that ended elsewhere", () => {
  const sessionGone = () => new ORPCError("UNAUTHORIZED");

  it("leaves a screen in the middle of saving without an error", async () => {
    const consoleError = vi.spyOn(console, "error");
    const api = createFakeApi({ user: ADMIN });
    const { queryClient, router, user } = await open("/settings/profile", api);
    api.auth.updateProfile.mockImplementation(async () => {
      setSignedOut(queryClient);
      await router.invalidate();
      throw sessionGone();
    });

    await user.click(screen.getByRole("button", { name: "Change: Name" }));
    await user.click(screen.getByRole("button", { name: "Save name" }));

    await screen.findByRole("button", { name: "Sign in" });
    expect(router.state.location.search).toEqual({ next: "/settings/profile" });
    expect(screen.queryByText("Couldn't open the page")).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("does not warn about a session that is already gone when signing out", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.signOut.mockRejectedValue(sessionGone());
    const { user } = await open("/", api);

    await user.click(within(screen.getByRole("banner")).getByRole("button", { name: "Account" }));
    await user.click(screen.getByRole("button", { name: "Sign out" }));

    await screen.findByRole("button", { name: "Sign in" });
    expect(screen.queryByText("The session may still be active.")).toBeNull();
  });

  it("leads to sign-in without an error and back afterwards", async () => {
    const api = createFakeApi({ user: ADMIN });
    const { queryClient, router } = await open("/stats", api);
    await screen.findByRole("heading", { name: "Statistics" });

    await act(async () => {
      setSignedOut(queryClient);
      await router.invalidate();
    });

    await screen.findByRole("button", { name: "Sign in" });
    expect(router.state.location.search).toEqual({ next: "/stats" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is noticed by the client on any request", async () => {
    const onSessionLost = vi.fn();
    const client = createApiClient({
      url: "http://localhost/api",
      onSessionLost,
      fetch: () =>
        Promise.resolve(
          Response.json(
            { defined: false, code: "UNAUTHORIZED", status: 401, message: "No" },
            { status: 401 },
          ),
        ),
    });

    await expect(client.system.ping({ message: "hi" })).rejects.toThrow();

    expect(onSessionLost).toHaveBeenCalledTimes(1);
  });

  it("is not confused with a wrong password", async () => {
    const onSessionLost = vi.fn();
    const client = createApiClient({
      url: "http://localhost/api",
      onSessionLost,
      fetch: () =>
        Promise.resolve(
          Response.json(
            { defined: true, code: "INVALID_CREDENTIALS", status: 401, message: "No" },
            { status: 401 },
          ),
        ),
    });

    await expect(client.auth.signIn({ email: "a@b.co", password: "x" })).rejects.toThrow();

    expect(onSessionLost).not.toHaveBeenCalled();
  });
});

describe("settings", () => {
  const openSettings = (api = createFakeApi({ user: ADMIN })) =>
    open("/settings/profile", api).then((opened) => ({ ...opened, api }));
  const dialog = () => within(screen.getByRole("dialog"));
  const change = async (user: ReturnType<typeof userEvent.setup>, field: string) => {
    await user.click(screen.getByRole("button", { name: `Change: ${field}` }));
    return dialog();
  };

  it("opens the profile from /settings on a computer", async () => {
    const { history } = await open("/settings", createFakeApi({ user: ADMIN }));

    await waitFor(() => {
      expect(history.location.pathname).toBe("/settings/profile");
    });
    expect(await screen.findByRole("heading", { level: 1, name: "Profile" })).toBeTruthy();
    expect(document.title).toBe("Profile — MainQuest");
  });

  it("shows the name and the email in their rows", async () => {
    await openSettings();

    expect(screen.getByText(ADMIN.name, { selector: "span" })).toBeTruthy();
    expect(screen.getByText(ADMIN.email, { selector: "span" })).toBeTruthy();
  });

  it("lists the server sections only for an admin", async () => {
    await openSettings();
    const nav = within(screen.getByRole("navigation", { name: "Settings" }));
    expect(nav.getByRole("link", { name: "People" })).toBeTruthy();
    expect(nav.getByRole("link", { name: "Profile" }).getAttribute("aria-current")).toBe("page");
  });

  it("hides the server sections from a member", async () => {
    await open("/settings/profile", createFakeApi({ user: MEMBER }));

    const nav = within(screen.getByRole("navigation", { name: "Settings" }));
    expect(nav.queryByRole("link", { name: "People" })).toBeNull();
  });

  it.each(["/settings/people", "/settings/keys", "/admin"])(
    "shows a member no page at %s",
    async (path) => {
      const api = createFakeApi({ user: MEMBER });
      await open(path, api);

      expect(await screen.findByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
      expect(api.admin.listKeys).not.toHaveBeenCalled();
    },
  );

  it("takes an admin from /admin to the people", async () => {
    const { history } = await open("/admin", createFakeApi({ user: ADMIN }));

    await waitFor(() => {
      expect(history.location.pathname).toBe("/settings/people");
    });
  });

  it("saves the name in a window and shows it in the row and the menu", async () => {
    const { user } = await openSettings();
    const form = await change(user, "Name");
    const name = form.getByLabelText("Name");

    await user.clear(name);
    await user.type(name, "Zoe{Enter}");

    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Zoe", { selector: "span" })).toBeTruthy();
    expect(within(screen.getByRole("banner")).getByRole("button").textContent).toBe("Z");
  });

  it("returns focus to the row's button when the window closes", async () => {
    const { user } = await openSettings();
    const button = screen.getByRole("button", { name: "Change: Email" });

    await user.click(button);
    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });
  });

  it("asks for the password before changing the email", async () => {
    const { api, user } = await openSettings();
    const form = await change(user, "Email");

    await user.click(form.getByRole("button", { name: "Change email" }));

    expect(form.getByText("Enter your password.")).toBeTruthy();
    expect(api.auth.changeEmail).not.toHaveBeenCalled();
  });

  it("reports a taken email under its field and keeps the window", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.changeEmail.mockRejectedValue(refused("EMAIL_TAKEN"));
    const { user } = await openSettings(api);
    const form = await change(user, "Email");

    await user.type(form.getByLabelText("Current password"), "password{Enter}");

    expect(await form.findByText("This email is already taken.")).toBeTruthy();
    expect(document.activeElement).toBe(form.getByLabelText("New email"));
  });

  it("reports a wrong current password under its field", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.changePassword.mockRejectedValue(refused("WRONG_PASSWORD"));
    const { user } = await openSettings(api);
    const form = await change(user, "Password");

    await user.type(form.getByLabelText("Current password"), "wrong");
    await user.type(form.getByLabelText("New password"), "a new password{Enter}");

    expect(await form.findByText("Wrong password.")).toBeTruthy();
    expect(document.activeElement).toBe(form.getByLabelText("Current password"));
  });

  it("says how long to wait after too many wrong passwords", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.changePassword.mockRejectedValue(
      refused("TOO_MANY_ATTEMPTS", { retryAfterSeconds: 14 * 60 + 1 }),
    );
    const { user } = await openSettings(api);
    const form = await change(user, "Password");

    await user.type(form.getByLabelText("Current password"), "wrong");
    await user.type(form.getByLabelText("New password"), "a new password{Enter}");

    expect(await form.findByText("Too many attempts. Try again in 15 minutes.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("says how long to wait when changing the email too", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.changeEmail.mockRejectedValue(refused("TOO_MANY_ATTEMPTS", { retryAfterSeconds: 60 }));
    const { user } = await openSettings(api);
    const form = await change(user, "Email");

    await user.type(form.getByLabelText("Current password"), "password{Enter}");

    expect(await form.findByText("Too many attempts. Try again in 1 minute.")).toBeTruthy();
  });

  it("changes the password and closes the window", async () => {
    const { api, user } = await openSettings();
    const form = await change(user, "Password");

    await user.type(form.getByLabelText("Current password"), "old password");
    await user.type(form.getByLabelText("New password"), "a new password{Enter}");

    expect(await screen.findByText("Password changed. Other devices are signed out.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.auth.changePassword).toHaveBeenCalledWith({
      currentPassword: "old password",
      newPassword: "a new password",
    });
  });

  it("keeps the window open when saving fails", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.updateProfile.mockRejectedValue(new Error("boom"));
    const { user } = await openSettings(api);
    const form = await change(user, "Name");

    await user.click(form.getByRole("button", { name: "Save name" }));

    expect(await form.findByText("Didn't save. Try again.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("lists the sections as a screen of their own on a phone", async () => {
    // The settings screen reads this one query, set up in the test setup.
    const phone = window.matchMedia("(max-width: 767px)");
    Object.assign(phone, { matches: true });
    try {
      const { history, user } = await open("/settings", createFakeApi({ user: ADMIN }));

      expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
      expect(history.location.pathname).toBe("/settings");
      await user.click(screen.getByRole("link", { name: "Keys" }));
      expect(await screen.findByRole("heading", { level: 1, name: "Keys" })).toBeTruthy();

      await user.click(screen.getByRole("link", { name: "Settings" }));
      expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
      expect(history.location.pathname).toBe("/settings");
    } finally {
      Object.assign(phone, { matches: false });
    }
  });

  it("clears an old message when another change starts", async () => {
    const { user } = await openSettings();
    const form = await change(user, "Name");
    await user.type(form.getByLabelText("Name"), "a{Enter}");
    await screen.findByText("Saved.");

    await user.click(screen.getByRole("button", { name: "Change: Email" }));

    expect(screen.queryByText("Saved.")).toBeNull();
  });

  it.each([
    [2, "Other devices are signed out."],
    [0, "No other devices."],
  ])("reports signing out %i other devices", async (revoked, text) => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.revokeOtherSessions.mockResolvedValue({ revoked });
    const { user } = await open("/settings/devices", api);

    await user.click(screen.getByRole("button", { name: "Sign out on other devices" }));

    expect(await screen.findByText(text)).toBeTruthy();
  });
});

describe("the interface language", () => {
  const languageList = () => screen.getByRole("combobox", { name: "Language" });
  const browserSays = (language: string) => {
    vi.spyOn(navigator, "language", "get").mockReturnValue(language);
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("switches at once and is kept with the account", async () => {
    const api = createFakeApi({ user: ADMIN });
    const { user } = await open("/settings/profile", api);
    expect((languageList() as HTMLSelectElement).value).toBe("en");

    await user.selectOptions(languageList(), "ru");

    expect(await screen.findByRole("heading", { name: ru.settings.profile })).toBeTruthy();
    expect(document.documentElement.lang).toBe("ru");
    expect(api.auth.updateLanguage).toHaveBeenCalledWith({ language: "ru" });
    // The sign-in screen after a reload asks this, with no account to go by.
    await waitFor(() => {
      expect(startingLanguage()).toBe("ru");
    });
  });

  it("opens in the account's language whatever the browser says", async () => {
    browserSays("de-DE");

    await open("/", createFakeApi({ user: { ...ADMIN, language: "ru" } }));

    expect(document.documentElement.lang).toBe("ru");
    expect(screen.getByRole("heading", { name: ru.nav.myGames })).toBeTruthy();
  });

  it("follows the browser until the person picks one", async () => {
    browserSays("ru-RU");
    // Left behind by someone else who signed in on this browser.
    localStorage.setItem("mainquest.language", "en");

    await open("/settings/profile", createFakeApi({ user: ADMIN }));

    expect(document.documentElement.lang).toBe("ru");
    const list = screen.getByRole("combobox", { name: ru.settings.language });
    expect((list as HTMLSelectElement).value).toBe("ru");
    expect(startingLanguage()).toBe("ru");
  });

  it("falls back to English for a browser in a language it has no strings for", async () => {
    browserSays("de-DE");
    // As the page starts when someone else left Russian in this browser.
    localStorage.setItem("mainquest.language", "ru");
    await setLanguage(startingLanguage());

    await open("/settings/profile", createFakeApi({ user: ADMIN }));

    expect(document.documentElement.lang).toBe("en");
    expect((languageList() as HTMLSelectElement).value).toBe("en");
  });

  it("stays on the sign-in screen after signing out", async () => {
    browserSays("en-US");
    const api = createFakeApi({ user: { ...ADMIN, language: "ru" } });
    const { user } = await open("/", api);

    await user.click(
      within(screen.getByRole("banner")).getByRole("button", { name: ru.nav.account }),
    );
    await user.click(screen.getByRole("button", { name: ru.nav.signOut }));

    expect(await screen.findByLabelText(ru.form.emailLabel)).toBeTruthy();
    expect(document.documentElement.lang).toBe("ru");
  });

  it("goes back to what the server last saved when a quick second choice is refused", async () => {
    const api = createFakeApi({ user: ADMIN });
    const first = Promise.withResolvers<typeof ADMIN>();
    const second = Promise.withResolvers<typeof ADMIN>();
    api.auth.updateLanguage.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { user } = await open("/settings/profile", api);

    await user.selectOptions(languageList(), "ru");
    await user.selectOptions(screen.getByRole("combobox", { name: ru.settings.language }), "en");
    await act(async () => {
      first.resolve({ ...ADMIN, language: "ru" });
      await Promise.resolve();
    });
    await act(async () => {
      second.reject(new Error("boom"));
      await Promise.resolve();
    });

    expect(await screen.findByText(ru.settings.languageFailed)).toBeTruthy();
    expect(document.documentElement.lang).toBe("ru");
  });

  it("goes back to the language before when the server refuses", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.updateLanguage.mockRejectedValue(new Error("boom"));
    const { user } = await open("/settings/profile", api);

    await user.selectOptions(languageList(), "ru");

    expect(await screen.findByText("Couldn't save the language.")).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
    expect((languageList() as HTMLSelectElement).value).toBe("en");
    expect(startingLanguage()).toBe("en");
  });
});

const signedInAdmin = () => createFakeApi({ setup: "done", user: ADMIN });
const inSetup = (user: typeof ADMIN | null = ADMIN) => createFakeApi({ setup: "keys", user });

describe("setup steps", () => {
  it("goes from the account to the key steps", async () => {
    const api = emptyServer();
    const { user, history } = await open("/setup", api);
    api.auth.state.mockResolvedValue({ setup: "keys", user: ADMIN });

    await user.type(screen.getByLabelText("Name"), "Ada");
    await user.type(emailField(), "ada@example.com");
    await user.type(passwordField(), "correct horse");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(await screen.findByText("Step 2 of 3")).toBeTruthy();
    expect(history.location.pathname).toBe("/setup");
  });

  it("goes home when no key steps are left", async () => {
    const api = emptyServer();
    const { user, history } = await open("/setup", api);
    api.auth.state.mockResolvedValue({ setup: "done", user: ADMIN });

    await user.type(screen.getByLabelText("Name"), "Ada");
    await user.type(emailField(), "ada@example.com");
    await user.type(passwordField(), "correct horse");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    await waitFor(() => {
      expect(history.location.pathname).toBe("/");
    });
  });

  it("finishes after skipping both steps", async () => {
    const api = inSetup();
    const { user, history } = await open("/stats", api);

    await user.click(await screen.findByRole("button", { name: "Skip" }));
    expect(await screen.findByText("Step 3 of 3")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Skip" }));

    await waitFor(() => {
      expect(history.location.pathname).toBe("/");
    });
    expect(api.admin.finishSetup).toHaveBeenCalledOnce();
  });

  it("leaves out a step whose key is in the environment", async () => {
    const api = inSetup();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "missing",
      steam: "environment",
    });
    await open("/setup", api);

    expect(await screen.findByText("Step 2 of 2")).toBeTruthy();
    expect(screen.getByLabelText("Client ID")).toBeTruthy();
  });

  it("carries on from the first key not saved yet", async () => {
    const api = inSetup();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "stored",
      steam: "missing",
    });
    await open("/setup", api);

    expect(await screen.findByText("Step 3 of 3")).toBeTruthy();
    expect(screen.getByLabelText("API key")).toBeTruthy();
  });

  it("offers the last step when only finishing is left", async () => {
    const api = inSetup();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "stored",
      steam: "stored",
    });
    await open("/setup", api);

    expect(await screen.findByText("Step 3 of 3")).toBeTruthy();
  });

  it("sends an admin back to the steps after signing in", async () => {
    const api = inSetup(null);
    const { user, history } = await open("/stats", api);
    expect(history.location.pathname).toBe("/login");

    await user.type(emailField(), "ada@example.com");
    await user.type(passwordField(), "correct horse");
    await user.keyboard("{Enter}");

    expect(await screen.findByText("Step 2 of 3")).toBeTruthy();
    expect(history.location.pathname).toBe("/setup");
  });

  it("keeps a member out of the steps", async () => {
    const { history } = await open("/setup", inSetup(MEMBER));

    expect(history.location.pathname).toBe("/login");
  });

  it("lets a locked-out admin use a reset link halfway through", async () => {
    const { history } = await open("/reset/abc", inSetup(null));

    expect(history.location.pathname).toBe("/reset/abc");
  });

  it("shows a refused key under the field and stays", async () => {
    const api = inSetup();
    api.admin.setIgdbKeys.mockRejectedValue(refused("INVALID_KEY"));
    const { user } = await open("/setup", api);

    await user.type(await screen.findByLabelText("Client ID"), "id");
    await user.type(screen.getByLabelText("Client Secret"), "secret");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    expect(await screen.findByText("Twitch didn't accept these keys.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Client Secret"));
    expect(screen.getByText("Step 2 of 3")).toBeTruthy();
  });

  it("stays on the step with a warning when the key couldn't be checked", async () => {
    const api = inSetup();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "stored",
      steam: "missing",
    });
    api.admin.setSteamKey.mockResolvedValue({ verified: false });
    const { user, history } = await open("/setup", api);

    await user.type(await screen.findByLabelText("API key"), "key");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    expect(
      await screen.findByText("Couldn't check: Steam didn't respond. The key is saved."),
    ).toBeTruthy();
    expect(api.admin.finishSetup).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(history.location.pathname).toBe("/");
    });
  });
});

describe("invite link", () => {
  const fillIn = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText("Name"), "Cy");
    await user.type(emailField(), "cy@example.com");
    await user.type(passwordField(), "correct horse");
    await user.click(screen.getByRole("button", { name: "Create account" }));
  };

  it("creates the account and goes home", async () => {
    const api = signedOut();
    const { user, history } = await open("/invite/abc", api);
    expect(document.title).toBe("Invitation — MainQuest");

    await fillIn(user);

    await waitFor(() => {
      expect(history.location.pathname).toBe("/");
    });
    expect(api.auth.acceptInvite).toHaveBeenCalledWith(expect.objectContaining({ token: "abc" }));
  });

  it("never flashes the signed-in notice after joining", async () => {
    const { user, history } = await open("/invite/abc", signedOut());
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      seen.push(document.body.textContent);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    await fillIn(user);
    await waitFor(() => {
      expect(history.location.pathname).toBe("/");
    });
    observer.disconnect();

    expect(seen.join()).not.toContain("signed in as");
  });

  it("says so when the link no longer works", async () => {
    const api = signedOut();
    api.auth.invitePreview.mockRejectedValue(refused("INVALID_LINK"));
    await open("/invite/abc", api);

    expect(await screen.findByText(/This link is invalid/)).toBeTruthy();
    expect(screen.queryByLabelText("Email")).toBeNull();
  });

  it("says so when the link was used while the form was open", async () => {
    const api = signedOut();
    api.auth.acceptInvite.mockRejectedValue(refused("INVALID_LINK"));
    const { user } = await open("/invite/abc", api);

    await fillIn(user);

    expect(await screen.findByText(/This link is invalid/)).toBeTruthy();
  });

  it("puts a taken address under the field", async () => {
    const api = signedOut();
    api.auth.acceptInvite.mockRejectedValue(refused("EMAIL_TAKEN"));
    const { user } = await open("/invite/abc", api);

    await fillIn(user);

    expect(await screen.findByText("This email is already taken.")).toBeTruthy();
    expect(document.activeElement).toBe(emailField());
  });

  it("asks a signed-in person to sign out first", async () => {
    const api = createFakeApi({ user: MEMBER });
    const { user } = await open("/invite/abc", api);

    expect(screen.getByText(/You're signed in as bo@example.com/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByLabelText("Name")).toBeTruthy();
  });
});

describe("reset link", () => {
  it("saves the password and goes home", async () => {
    const api = signedOut();
    const { user, history } = await open("/reset/abc", api);

    await user.type(await screen.findByLabelText("New password"), "a new password");
    await user.click(screen.getByRole("button", { name: "Save password" }));

    await waitFor(() => {
      expect(history.location.pathname).toBe("/");
    });
    expect(api.auth.resetPassword).toHaveBeenCalledWith({
      token: "abc",
      password: "a new password",
    });
  });

  it("forgets what the last person loaded in this browser", async () => {
    const api = createFakeApi({ user: ADMIN });
    const { user, queryClient, history } = await open("/reset/abc", api);
    queryClient.setQueryData(["admin", "users"], { users: [ADMIN] });

    await user.type(await screen.findByLabelText("New password"), "a new password");
    await user.click(screen.getByRole("button", { name: "Save password" }));

    await waitFor(() => {
      expect(history.location.pathname).toBe("/");
    });
    expect(queryClient.getQueryData(["admin", "users"])).toBeUndefined();
  });

  it("treats a deeper address as unknown, not as a link", async () => {
    const { history } = await open("/reset/abc/def", signedOut());

    expect(history.location.pathname).toBe("/login");
  });

  it("says so when the link no longer works", async () => {
    const api = signedOut();
    api.auth.resetPreview.mockRejectedValue(refused("INVALID_LINK"));
    await open("/reset/abc", api);

    expect(await screen.findByText(/This link is invalid/)).toBeTruthy();
  });
});

describe("server management", () => {
  const actionsFor = (name: string) => screen.findByRole("button", { name: `Actions: ${name}` });

  it("offers no actions on your own row", async () => {
    await open("/admin", signedInAdmin());

    expect(await screen.findByText("This is you")).toBeTruthy();
    expect(screen.queryByRole("button", { name: `Actions: ${ADMIN.name}` })).toBeNull();
    expect(await actionsFor(MEMBER.name)).toBeTruthy();
  });

  it("changes a role and closes the window", async () => {
    const api = signedInAdmin();
    const { user } = await open("/admin", api);

    await user.click(await actionsFor(MEMBER.name));
    await user.click(screen.getByRole("button", { name: "Make admin" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(api.admin.setUserRole).toHaveBeenCalledWith({ userId: MEMBER.id, role: "admin" });
  });

  it("returns focus to the button when Esc closes the window", async () => {
    const { user } = await open("/admin", signedInAdmin());
    const button = await actionsFor(MEMBER.name);

    await user.click(button);
    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(document.activeElement).toBe(button);
    });
  });

  it("keeps the window open with the reason when the server refuses", async () => {
    const api = signedInAdmin();
    api.admin.setUserRole.mockRejectedValue(new Error("down"));
    const { user } = await open("/admin", api);

    await user.click(await actionsFor(MEMBER.name));
    await user.click(screen.getByRole("button", { name: "Make admin" }));

    expect(await screen.findByText("Didn't work. Try again.")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("refreshes the list when someone else already deleted the person", async () => {
    const api = signedInAdmin();
    api.admin.setUserRole.mockRejectedValue(refused("USER_NOT_FOUND"));
    const { user } = await open("/admin", api);
    await user.click(await actionsFor(MEMBER.name));
    api.admin.listUsers.mockClear();

    await user.click(screen.getByRole("button", { name: "Make admin" }));

    await waitFor(() => {
      expect(api.admin.listUsers).toHaveBeenCalled();
    });
  });

  it("deletes only after the address is typed, whatever its case", async () => {
    const api = signedInAdmin();
    const { user } = await open("/admin", api);

    await user.click(await actionsFor(MEMBER.name));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const confirm = within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", {
      name: "Delete",
    });
    expect(confirm.disabled).toBe(true);

    await user.type(screen.getByLabelText("Enter the user's email"), "BO@example.com");
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);

    await waitFor(() => {
      expect(api.admin.deleteUser).toHaveBeenCalledWith({ userId: MEMBER.id });
    });
  });

  it("shows a new invitation once, with a copy button", async () => {
    const api = signedInAdmin();
    const writeText = vi.fn(() => Promise.resolve());
    const { user } = await open("/admin", api);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    await user.click(await screen.findByRole("button", { name: "Create invitation" }));

    expect((await screen.findByLabelText<HTMLInputElement>("Link")).value).toBe(LINK.url);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(await screen.findByText("Copied")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(LINK.url);
  });

  it("leaves out the copy button where the browser has no clipboard", async () => {
    const { user } = await open("/admin", signedInAdmin());
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });

    await user.click(await screen.findByRole("button", { name: "Create invitation" }));

    expect((await screen.findByLabelText<HTMLInputElement>("Link")).value).toBe(LINK.url);
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("lists invitations and revokes them", async () => {
    const api = signedInAdmin();
    api.admin.listInvites.mockResolvedValue({
      invites: [{ id: "i1", createdAt: LINK.expiresAt, expiresAt: LINK.expiresAt }],
    });
    const { user } = await open("/admin", api);

    await user.click(await screen.findByRole("button", { name: "Revoke" }));

    expect(api.admin.revokeInvite).toHaveBeenCalledWith({ id: "i1" });
  });

  it("shows people and invitations in one list", async () => {
    const api = signedInAdmin();
    api.admin.listInvites.mockResolvedValue({
      invites: [{ id: "i1", createdAt: LINK.expiresAt, expiresAt: LINK.expiresAt }],
    });
    await open("/settings/people", api);

    await screen.findByText("Invitation");
    const rows = within(screen.getByRole("list")).getAllByRole("listitem");
    // The first nested text of a row is its name.
    expect(rows.map((row) => row.querySelector("span span")?.textContent)).toEqual([
      ADMIN.name,
      MEMBER.name,
      "Invitation",
    ]);
  });

  it("keeps the people when the invitations fail to load", async () => {
    const api = signedInAdmin();
    api.admin.listInvites.mockRejectedValue(new Error("down"));
    await open("/settings/people", api);

    expect(await screen.findByText("Couldn't load.")).toBeTruthy();
    expect(await screen.findByText("This is you")).toBeTruthy();
  });

  it("shows each state of a key", async () => {
    const api = signedInAdmin();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "undecryptable",
      steam: "environment",
    });
    await open("/settings/keys", api);

    expect(await screen.findByText("Couldn't decrypt the key. Set it again.")).toBeTruthy();
    expect(screen.getByText("Set in the environment")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set: IGDB" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Steam/ })).toBeNull();
  });

  it("offers to replace or delete a stored key", async () => {
    const api = signedInAdmin();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "environment",
      steam: "stored",
    });
    const { user } = await open("/settings/keys", api);

    await user.click(await screen.findByRole("button", { name: "Replace: Steam" }));
    expect(document.activeElement).toBe(screen.getByLabelText("API key"));

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Delete: Steam" }));
    expect(api.admin.deleteKey).toHaveBeenCalledWith({ provider: "steam" });
  });

  it("links to the instructions for the keys that have no hint of their own", async () => {
    const api = signedInAdmin();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "missing",
      steam: "missing",
      psn: "missing",
    });
    const { user } = await open("/settings/keys", api);

    for (const [name, guide] of [
      ["IGDB", "How to get IGDB keys"],
      ["Steam", "How to get a Steam key"],
    ] as const) {
      await user.click(await screen.findByRole("button", { name: `Set: ${name}` }));
      const link = screen.getByRole("link", { name: guide });
      expect(link.getAttribute("href")).toContain("self-hosting.md#api-keys");
      expect(link.getAttribute("target")).toBe("_blank");
      expect(document.activeElement?.tagName).toBe("INPUT");
      await user.click(screen.getByRole("button", { name: "Cancel" }));
    }

    await user.click(screen.getByRole("button", { name: "Set: PlayStation" }));
    expect(screen.getByLabelText("NPSSO token")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /How to get/u })).toBeNull();
  });

  it("keeps focus in place after a key is removed", async () => {
    const api = signedInAdmin();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "environment",
      steam: "stored",
    });
    api.admin.deleteKey.mockImplementation(() => {
      api.admin.listKeys.mockResolvedValue({
        xbox: NO_XBOX_SIGN_IN,
        igdb: "environment",
        steam: "missing",
      });
      return Promise.resolve();
    });
    const { user } = await open("/settings/keys", api);

    await user.click(await screen.findByRole("button", { name: "Delete: Steam" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Set: Steam" }));
    });
  });

  it("sends one request however often a key's delete is pressed", async () => {
    const api = signedInAdmin();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "environment",
      steam: "stored",
    });
    api.admin.deleteKey.mockReturnValue(new Promise(() => undefined));
    const { user } = await open("/settings/keys", api);

    const remove = await screen.findByRole("button", { name: "Delete: Steam" });
    await user.click(remove);
    await user.click(remove);

    expect(api.admin.deleteKey).toHaveBeenCalledOnce();
  });

  it("makes one reset link however often it is pressed", async () => {
    const api = signedInAdmin();
    api.admin.createResetLink.mockReturnValue(new Promise(() => undefined));
    const { user } = await open("/admin", api);

    await user.click(await actionsFor(MEMBER.name));
    const item = screen.getByRole("button", { name: "Reset link" });
    await user.click(item);
    await user.click(item);

    expect(api.admin.createResetLink).toHaveBeenCalledOnce();
  });

  it("stays open while a request is under way", async () => {
    const api = signedInAdmin();
    api.admin.setUserRole.mockReturnValue(new Promise(() => undefined));
    const { user } = await open("/admin", api);

    await user.click(await actionsFor(MEMBER.name));
    await user.click(screen.getByRole("button", { name: "Make admin" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("moves focus to the list when the deleted person's row goes", async () => {
    const api = signedInAdmin();
    const { user } = await open("/admin", api);

    await user.click(await actionsFor(MEMBER.name));
    await user.click(screen.getByRole("button", { name: "Delete" }));
    api.admin.listUsers.mockResolvedValue({ users: [ADMIN] });
    await user.type(screen.getByLabelText("Enter the user's email"), `${MEMBER.email}{Enter}`);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(document.activeElement).toBe(screen.getByRole("list"));
  });

  it("closes the invitation with a button and returns focus", async () => {
    const { user } = await open("/admin", signedInAdmin());
    const create = await screen.findByRole("button", { name: "Create invitation" });

    await user.click(create);
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(create);
    });
  });

  it("moves focus to the create button after revoking", async () => {
    const api = signedInAdmin();
    api.admin.listInvites.mockResolvedValue({
      invites: [{ id: "i1", createdAt: LINK.expiresAt, expiresAt: LINK.expiresAt }],
    });
    const { user } = await open("/admin", api);

    await user.click(await screen.findByRole("button", { name: "Revoke" }));

    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Create invitation" }),
      );
    });
  });

  it("keeps the warning about an unchecked key after the form closes", async () => {
    const api = signedInAdmin();
    api.admin.listKeys.mockResolvedValue({
      xbox: NO_XBOX_SIGN_IN,
      igdb: "environment",
      steam: "missing",
    });
    api.admin.setSteamKey.mockImplementation(() => {
      api.admin.listKeys.mockResolvedValue({
        xbox: NO_XBOX_SIGN_IN,
        igdb: "environment",
        steam: "stored",
      });
      return Promise.resolve({ verified: false });
    });
    const { user } = await open("/settings/keys", api);

    await user.click(await screen.findByRole("button", { name: "Set: Steam" }));
    await user.type(screen.getByLabelText("API key"), "key");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("button", { name: "Replace: Steam" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByText("Couldn't check: Steam didn't respond. The key is saved."),
    ).toBeTruthy();
  });
});
