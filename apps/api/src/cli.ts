import path from "node:path";
import process from "node:process";
import { BACKUPS_KEPT } from "@mainquest/contracts";
import {
  backupDatabase,
  backupDirOf,
  findUserIdByEmail,
  openExistingDatabase,
} from "@mainquest/db";
import { parseAppUrl, parseDataDir } from "./config.js";
import { issueReset } from "./modules/auth/links.js";

const USAGE = "Usage: cli reset-password <email> | cli backup";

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

/** Copies the database while the server keeps running, and answers with the copy's name. */
function backup(): string {
  const dataDir = parseDataDir(process.env.DATA_DIR);
  const db = openExistingDatabase(dataDir);
  try {
    return backupDatabase(db, backupDirOf(dataDir), "cli", new Date(), BACKUPS_KEPT).name;
  } finally {
    db.$client.close();
  }
}

const [command, email] = process.argv.slice(2);

try {
  if (command === "backup") {
    console.log(path.join(backupDirOf(parseDataDir(process.env.DATA_DIR)), backup()));
  } else if (command === "reset-password" && email !== undefined) {
    console.log(resetPassword(email));
  } else {
    throw new Error(USAGE);
  }
} catch (error) {
  // The person reading this is locked out of a server, a stack trace won't help them.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
