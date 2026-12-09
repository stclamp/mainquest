// Excel reads a file without it as the local code page and garbles anything non-Latin.
export const CSV_BOM = "﻿";

type Cell = string | number | boolean | null | undefined;

function cell(value: Cell): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One line of RFC 4180, ended the way the standard asks. */
export function csvLine(values: Cell[]): string {
  return `${values.map(cell).join(",")}\r\n`;
}
