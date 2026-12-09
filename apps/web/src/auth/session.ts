import { queryOptions, useQuery, type QueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { createContext, useContext } from "react";
import type { ApiClient } from "../api.js";
import { forgetHiddenNotice } from "../admin/hidden-notice.js";

export type AuthState = Awaited<ReturnType<ApiClient["auth"]["state"]>>;
export type SessionUser = NonNullable<AuthState["user"]>;

const AUTH_STATE_KEY = ["auth", "state"];

// Kept until something changes it: every change goes through this client, and a
// session ended elsewhere shows up as a 401 on the next request.
export function authStateOptions(api: ApiClient) {
  return queryOptions({
    queryKey: AUTH_STATE_KEY,
    queryFn: () => api.auth.state(),
    staleTime: "static",
    retry: false,
  });
}

function currentSetup(queryClient: QueryClient): AuthState["setup"] {
  return queryClient.getQueryData<AuthState>(AUTH_STATE_KEY)?.setup ?? "done";
}

export function setAuthState(queryClient: QueryClient, state: AuthState): void {
  queryClient.setQueryData<AuthState>(AUTH_STATE_KEY, state);
}

/** Leaves the setup stage alone: signing in halfway through setup doesn't finish it. */
export function setSignedIn(queryClient: QueryClient, user: SessionUser): void {
  // Every way in counts as a new sign-in, so a warning hidden last time comes back.
  forgetHiddenNotice();
  setAuthState(queryClient, { setup: currentSetup(queryClient), user });
}

/** Also forgets everything loaded so far, which belonged to the person who left. */
export function setSignedOut(queryClient: QueryClient): void {
  const setup = currentSetup(queryClient);
  queryClient.clear();
  setAuthState(queryClient, { setup, user: null });
}

/** The same person, changed: unlike a sign-in, warnings hidden earlier stay hidden. */
export function setUser(queryClient: QueryClient, user: SessionUser): void {
  setAuthState(queryClient, { setup: currentSetup(queryClient), user });
}

export function setSetupDone(queryClient: QueryClient, user: SessionUser): void {
  setAuthState(queryClient, { setup: "done", user });
}

export function useApi() {
  return useRouter().options.context;
}

export function useAuthState(): AuthState | undefined {
  const { api } = useApi();
  return useQuery(authStateOptions(api)).data;
}

/**
 * Set by the app shell. A context rather than a read of the state above, because a
 * form can re-render between a session ending and the shell removing that form.
 */
export const UserContext = createContext<SessionUser | undefined>(undefined);

export function useUser(): SessionUser {
  const user = useContext(UserContext);
  if (!user) throw new Error("This screen needs a signed-in user.");
  return user;
}
