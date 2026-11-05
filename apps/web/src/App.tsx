import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { createApiClient } from "./api.js";
import { setSignedOut } from "./auth/session.js";
import { createAppRouter } from "./router.js";

const queryClient = new QueryClient();
const api = createApiClient({
  url: new URL("/api", window.location.origin).href,
  onSessionLost: () => {
    setSignedOut(queryClient);
    // Runs the address check again, which leads to sign-in and back here afterwards.
    void router.invalidate();
  },
});
const router = createAppRouter({ api, queryClient });

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
