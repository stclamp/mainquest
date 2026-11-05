const DEFAULT_PORT = 3000;
const MAX_PORT = 65535;
const DEFAULT_DATA_DIR = "/data";

export function parsePort(value: string | undefined): number {
  if (value === undefined || value === "") {
    return DEFAULT_PORT;
  }

  // Number() alone would also accept forms like "0x1F90" and " 80 ".
  const port = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (Number.isNaN(port) || port < 1 || port > MAX_PORT) {
    throw new Error(`PORT must be an integer from 1 to ${String(MAX_PORT)}, got "${value}"`);
  }
  return port;
}

export function parseDataDir(value: string | undefined): string {
  return value === undefined || value === "" ? DEFAULT_DATA_DIR : value;
}

export function parseWebDir(value: string | undefined): string | undefined {
  return value === "" ? undefined : value;
}
