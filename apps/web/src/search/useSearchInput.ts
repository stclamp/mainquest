import { useMatch, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { SEARCH_DELAY_MS } from "./useGameSearch.js";

/** The text of a search field, which on the search screen drives what the screen shows. */
export function useSearchInput() {
  const navigate = useNavigate();
  const match = useMatch({ from: "/search", shouldThrow: false });
  const onSearchScreen = match !== undefined;
  const addressQuery = match?.search.q ?? "";
  const [value, setValue] = useState(addressQuery);
  const [syncedQuery, setSyncedQuery] = useState(addressQuery);
  const [sentQuery, setSentQuery] = useState<string>();
  // Keyed by the history entry, so that the field is focused once per arrival.
  const focusKey = useRouterState({
    select: ({ location: { state } }) => (state.focusSearch ? state.__TSR_key : undefined),
  });

  // The address is the source of truth: back, forward and leaving the search screen must
  // all be reflected in the field. A space typed at the end isn't a change of the query.
  if (addressQuery !== syncedQuery) {
    setSyncedQuery(addressQuery);
    // What the field itself sent comes back here later, maybe after more typing.
    if (addressQuery === sentQuery) setSentQuery(undefined);
    else if (addressQuery !== value.trim()) setValue(addressQuery);
  }

  useEffect(() => {
    const q = value.trim();
    if (!onSearchScreen || q === addressQuery) return;
    const timer = setTimeout(() => {
      setSentQuery(q);
      // Each pause while typing would otherwise take one press of the back button.
      void navigate({ to: "/search", search: q ? { q } : {}, replace: true });
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [value, onSearchScreen, addressQuery, navigate]);

  function submit() {
    const q = value.trim();
    // The address may not change, for example when only spaces were added.
    setValue(q);
    void navigate({ to: "/search", search: q ? { q } : {} });
  }

  return { value, setValue, submit, onSearchScreen, focusKey };
}
