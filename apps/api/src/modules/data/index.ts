import type { Db } from "@mainquest/db";
import type { Catalog } from "../catalog/service.js";
import type { Connections } from "../connections/service.js";
import type { JobQueue } from "../jobs/index.js";
import { createBackups } from "./backups.js";
import { createExporter } from "./export.js";
import { createImporter } from "./import.js";

interface DataOptions {
  db: Db;
  dataDir: string;
  catalog: Catalog;
  connections: Connections;
  jobs: JobQueue;
  now: () => Date;
}

/** A person's data in and out of the server, and copies of the whole database. */
export function createData(options: DataOptions) {
  const data = {
    exporter: createExporter(options),
    importer: createImporter(options),
    backups: createBackups(options),
  };
  options.jobs.register("data.import", (payload, job) => data.importer.run(payload, job));
  options.jobs.register("maintenance.backup", () => {
    data.backups.make();
    return Promise.resolve();
  });
  return data;
}

export type Data = ReturnType<typeof createData>;
