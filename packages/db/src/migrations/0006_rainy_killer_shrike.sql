CREATE TABLE `achievement_summary` (
	`connection_id` text NOT NULL,
	`set_id` text NOT NULL,
	`external_id` text NOT NULL,
	`name` text NOT NULL,
	`platform` text NOT NULL,
	`earned` integer NOT NULL,
	`total` integer NOT NULL,
	`progress` integer NOT NULL,
	`platinum` integer NOT NULL,
	PRIMARY KEY(`connection_id`, `set_id`),
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `achievement_summary_item_idx` ON `achievement_summary` (`connection_id`,`external_id`);--> statement-breakpoint
ALTER TABLE `connection` ADD `run_started_at` integer;--> statement-breakpoint
ALTER TABLE `import_item` ADD `achievements_checked_at` integer;