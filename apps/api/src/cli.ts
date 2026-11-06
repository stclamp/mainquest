import process from "node:process";
import { findUserIdByEmail, openExistingDatabase } from "@mainquest/db";
import { parseAppUrl, parseDataDir } from "./config.js";
import { issueReset } from "./modules/auth/links.js";

const USAGE = "Usage: cli reset-password <email>";

function resetPassword(email: string): string {
  const db = openExistingDatabase(parseDataDir(process.env.DATA_DIR));
  try {
    const userId = findUserIdByEmail(db, email.trim().toLowerCase());
    if (userId === undefined) throw new Error("User not found");
    return issueReset(db, userId, parseAppUrl(process.env.APP_URL)).url;
  } finally {
    db.$client.close();
  }
}

const [command, email] = process.argv.slice(2);

try {
  if (command !== "reset-password" || email === undefined) throw new Error(USAGE);
  console.log(resetPassword(email));
} catch (error) {
  // The person reading this is locked out of a server, a stack trace won't help them.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
