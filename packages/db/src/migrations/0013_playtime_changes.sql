CREATE TABLE `playtime_change` (
	`connection_id` text NOT NULL,
	`external_id` text NOT NULL,
	`taken_at` integer NOT NULL,
	`minutes` integer NOT NULL,
	`started_at` integer,
	PRIMARY KEY(`connection_id`, `external_id`, `taken_at`),
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- The changes of the snapshots kept so far are worked out by the server when it starts, by the
-- same rule as every later sync; this marks that it has yet to.
INSERT OR REPLACE INTO `instance_setting` ("key", "value") VALUES ('playtime_changes_pending', '1');
