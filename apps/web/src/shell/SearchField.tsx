import { SearchForm } from "@mainquest/ui";
import { useMatch, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

export function SearchField() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const addressQuery = useMatch({ from: "/search", shouldThrow: false })?.search.q ?? "";
  const [value, setValue] = useState(addressQuery);
  const [syncedQuery, setSyncedQuery] = useState(addressQuery);

  // The address is the source of truth: back, forward and leaving the search
  // screen must all be reflected in the field.
  if (addressQuery !== syncedQuery) {
    setSyncedQuery(addressQuery);
    setValue(addressQuery);
  }

  function submit() {
    const q = value.trim();
    // The address may not change, for example when only spaces were added.
    setValue(q);
    void navigate({ to: "/search", search: q ? { q } : {} });
  }

  return (
    <SearchForm
      label={t("search.label")}
      value={value}
      onValueChange={setValue}
      onSubmit={submit}
    />
  );
}
