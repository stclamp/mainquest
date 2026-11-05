import { vi, type Mock } from "vitest";
import type { ApiClient } from "../api.js";
import type { AuthState, SessionUser } from "./session.js";

export const ADMIN: SessionUser = {
  id: "1",
  name: "Ada Lovelace",
  email: "ada@example.com",
  role: "admin",
};

export const MEMBER: SessionUser = {
  id: "2",
  name: "Bo",
  email: "bo@example.com",
  role: "member",
};

/** Stands in for the server. Tests replace single methods to make them refuse. */
export function createFakeApi(state: Partial<AuthState> = {}) {
  return {
    auth: {
      state: vi.fn(() => Promise.resolve({ setup: "done", user: null, ...state })),
      signIn: vi.fn(() => Promise.resolve(ADMIN)),
      signOut: vi.fn(() => Promise.resolve({})),
      createFirstAdmin: vi.fn(() => Promise.resolve(ADMIN)),
      revokeOtherSessions: vi.fn(() => Promise.resolve({ revoked: 1 })),
      updateProfile: vi.fn((input: { name: string }) => Promise.resolve({ ...ADMIN, ...input })),
      changeEmail: vi.fn((input: { newEmail: string }) =>
        Promise.resolve({ ...ADMIN, email: input.newEmail }),
      ),
      changePassword: vi.fn(() => Promise.resolve({})),
    },
  } as unknown as ApiClient & {
    auth: { [K in keyof ApiClient["auth"]]: Mock<() => Promise<unknown>> };
  };
}
