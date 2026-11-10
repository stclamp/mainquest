import type { Db } from "@mainquest/db";
import type { Jobs } from "./modules/jobs/index.js";

interface Running {
  jobs: Pick<Jobs, "stop">;
  closeConnections: () => Promise<void>;
  db: Db;
}

/**
 * Lets the running job and open requests finish, within their limits, then closes the
 * database. A job cut off anyway is not lost: its lease runs out and it runs again.
 */
export async function shutDown({ jobs, closeConnections, db }: Running): Promise<void> {
  await Promise.all([jobs.stop(), closeConnections()]);
  db.$client.close();
}
