import { Navigate } from "@tanstack/react-router";
import { useUser } from "../auth/session.js";
import { NotFound } from "./NotFound.js";

/** The old address of what is now the Server group of the settings. */
export function Admin() {
  const { role } = useUser();

  // A member has no reason to know this section exists.
  return role === "admin" ? <Navigate to="/settings/people" replace /> : <NotFound />;
}
