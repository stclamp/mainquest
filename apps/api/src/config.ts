const DEFAULT_PORT = 3000;
const MAX_PORT = 65535;
const DEFAULT_DATA_DIR = "/data";
const MIN_SECRET_LENGTH = 32;

export interface EnvironmentKeys {
  igdbClientId?: string;
  igdbClientSecret?: string;
  steamApiKey?: string;
  psnNpsso?: string;
}

export function parseEnvironmentKeys(env: Record<string, string | undefined>): EnvironmentKeys {
  // An empty value is what compose passes for an unset `${VAR}`.
  const value = (name: string) => (env[name] === "" ? undefined : env[name]);
  const entries = {
    igdbClientId: value("IGDB_CLIENT_ID"),
    igdbClientSecret: value("IGDB_CLIENT_SECRET"),
    steamApiKey: value("STEAM_API_KEY"),
    psnNpsso: value("PSN_NPSSO"),
  };
  return Object.fromEntries(Object.entries(entries).filter(([, set]) => set !== undefined));
}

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

export function parseAppSecret(value: string | undefined): string {
  if (value === undefined || value.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `APP_SECRET must be at least ${String(MIN_SECRET_LENGTH)} characters. ` +
        "Generate one with: openssl rand -hex 32",
    );
  }
  return value;
}

export function parseAppUrl(value: string | undefined): string {
  const example = "for example https://games.example.com";
  if (value === undefined || value === "") {
    throw new Error(`APP_URL must be the full address of this server, ${example}`);
  }

  const url = URL.canParse(value) ? new URL(value) : undefined;
  if (url === undefined || !["http:", "https:"].includes(url.protocol) || url.pathname !== "/") {
    throw new Error(
      `APP_URL must be an http or https address with no path, ${example}, got "${value}"`,
    );
  }
  return url.origin;
}
