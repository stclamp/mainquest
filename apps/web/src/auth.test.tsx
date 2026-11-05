import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "./api.js";
import { ADMIN, createFakeApi, MEMBER } from "./auth/fake-api.js";
import { safeNext } from "./auth/redirect.js";
import { setSignedOut } from "./auth/session.js";
import { setLanguage } from "./i18n.js";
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
        (ru.login as Record<string, string>).tooMany_many?.replace("{{count}}", "5") ?? "",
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
    const { history, user } = await open("/", emptyServer());

    await fill(user);

    await screen.findByRole("heading", { name: "My games" });
    expect(history.location.pathname).toBe("/");
  });

  it("goes to sign-in when someone else was first", async () => {
    const api = emptyServer();
    api.auth.createFirstAdmin.mockRejectedValue(refused("ALREADY_SET_UP"));
    const { history, user } = await open("/setup", api);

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
    expect(screen.getByRole("link", { name: "Server management" })).toBeTruthy();
  });

  it("leaves server management out for a member", async () => {
    const { user } = await open("/", createFakeApi({ user: MEMBER }));

    await user.click(avatar());

    expect(screen.queryByRole("link", { name: "Server management" })).toBeNull();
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
    const { queryClient, router, user } = await open("/settings", api);
    api.auth.updateProfile.mockImplementation(async () => {
      setSignedOut(queryClient);
      await router.invalidate();
      throw sessionGone();
    });

    await user.click(screen.getByRole("button", { name: "Save name" }));

    await screen.findByRole("button", { name: "Sign in" });
    expect(router.state.location.search).toEqual({ next: "/settings" });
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
    open("/settings", api).then((opened) => ({ ...opened, api }));
  const section = (name: string) => within(screen.getByRole("region", { name }));

  it("fills the sections from the session", async () => {
    await openSettings();

    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect(section("Profile").getByLabelText("Name")).toHaveProperty("value", ADMIN.name);
    expect(section("Email").getByLabelText("New email")).toHaveProperty("value", ADMIN.email);
    expect(document.title).toBe("Settings — MainQuest");
  });

  it("saves the name and shows it in the menu", async () => {
    const { user } = await openSettings();
    const name = section("Profile").getByLabelText("Name");

    await user.clear(name);
    await user.type(name, "Zoe{Enter}");

    expect(await section("Profile").findByText("Saved.")).toBeTruthy();
    expect(within(screen.getByRole("banner")).getByRole("button").textContent).toBe("Z");
  });

  it("asks for the password before changing the email", async () => {
    const { api, user } = await openSettings();

    await user.click(section("Email").getByRole("button", { name: "Change email" }));

    expect(section("Email").getByText("Enter your password.")).toBeTruthy();
    expect(api.auth.changeEmail).not.toHaveBeenCalled();
  });

  it("reports a taken email under its field", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.changeEmail.mockRejectedValue(refused("EMAIL_TAKEN"));
    const { user } = await openSettings(api);

    await user.type(section("Email").getByLabelText("Current password"), "password{Enter}");

    expect(await section("Email").findByText("This email is already taken.")).toBeTruthy();
    expect(document.activeElement).toBe(section("Email").getByLabelText("New email"));
  });

  it("clears the password after changing the email", async () => {
    const { user } = await openSettings();
    const password = section("Email").getByLabelText("Current password");

    await user.type(password, "password{Enter}");

    await section("Email").findByText("Saved.");
    expect(password).toHaveProperty("value", "");
  });

  it("reports a wrong current password under its field", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.changePassword.mockRejectedValue(refused("WRONG_PASSWORD"));
    const { user } = await openSettings(api);
    const area = section("Password");

    await user.type(area.getByLabelText("Current password"), "wrong");
    await user.type(area.getByLabelText("New password"), "a new password{Enter}");

    expect(await area.findByText("Wrong password.")).toBeTruthy();
    expect(document.activeElement).toBe(area.getByLabelText("Current password"));
  });

  it("changes the password and clears both fields", async () => {
    const { api, user } = await openSettings();
    const area = section("Password");

    await user.type(area.getByLabelText("Current password"), "old password");
    await user.type(area.getByLabelText("New password"), "a new password{Enter}");

    expect(await area.findByText("Password changed. Other devices are signed out.")).toBeTruthy();
    expect(api.auth.changePassword).toHaveBeenCalledWith({
      currentPassword: "old password",
      newPassword: "a new password",
    });
    expect(area.getByLabelText("New password")).toHaveProperty("value", "");
  });

  it("shows when saving fails", async () => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.updateProfile.mockRejectedValue(new Error("boom"));
    const { user } = await openSettings(api);

    await user.click(section("Profile").getByRole("button", { name: "Save name" }));

    expect(await section("Profile").findByText("Didn't save. Try again.")).toBeTruthy();
  });

  it.each([
    [2, "Other devices are signed out."],
    [0, "No other devices."],
  ])("reports signing out %i other devices", async (revoked, text) => {
    const api = createFakeApi({ user: ADMIN });
    api.auth.revokeOtherSessions.mockResolvedValue({ revoked });
    const { user } = await openSettings(api);

    await user.click(screen.getByRole("button", { name: "Sign out on other devices" }));

    expect(await section("Devices").findByText(text)).toBeTruthy();
  });
});
