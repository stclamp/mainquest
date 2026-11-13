-- Snapshots from before moments were kept get the morning of their day: nearly all of them come
-- from the nightly sync, which closes the evening before.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_playtime_snapshot` (
	`connection_id` text NOT NULL,
	`external_id` text NOT NULL,
	`date` text NOT NULL,
	`minutes` integer NOT NULL,
	`taken_at` integer NOT NULL,
	`last_played_at` integer,
	PRIMARY KEY(`connection_id`, `external_id`, `taken_at`),
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_playtime_snapshot`("connection_id", "external_id", "date", "minutes", "taken_at", "last_played_at") SELECT "connection_id", "external_id", "date", "minutes", (unixepoch("date") + 3 * 3600) * 1000, NULL FROM `playtime_snapshot`;--> statement-breakpoint
DROP TABLE `playtime_snapshot`;--> statement-breakpoint
ALTER TABLE `__new_playtime_snapshot` RENAME TO `playtime_snapshot`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `playtime_snapshot_connection_date_idx` ON `playtime_snapshot` (`connection_id`,`date`);