CREATE TABLE `connection` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_id` text,
	`profile_input` text NOT NULL,
	`display_name` text,
	`avatar_url` text,
	`status` text NOT NULL,
	`status_detail` text,
	`synced_at` integer,
	`run_id` text,
	`run_total` integer DEFAULT 0 NOT NULL,
	`run_done` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `connection_user_provider_live_idx` ON `connection` (`user_id`,`provider`) WHERE "connection"."status" <> 'disconnected';--> statement-breakpoint
CREATE UNIQUE INDEX `connection_user_provider_account_idx` ON `connection` (`user_id`,`provider`,`external_id`) WHERE "connection"."external_id" is not null;--> statement-breakpoint
CREATE TABLE `import_item` (
	`id` text PRIMARY KEY NOT NULL,
	`connection_id` text NOT NULL,
	`external_id` text NOT NULL,
	`name` text NOT NULL,
	`minutes` integer NOT NULL,
	`last_played_at` integer,
	`state` text NOT NULL,
	`game_id` text,
	`matched_by` text,
	`hint_dismissed_at` integer,
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`game_id`) REFERENCES `game`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `import_item_connection_external_idx` ON `import_item` (`connection_id`,`external_id`);--> statement-breakpoint
CREATE INDEX `import_item_game_id_idx` ON `import_item` (`game_id`);--> statement-breakpoint
CREATE TABLE `playtime_snapshot` (
	`connection_id` text NOT NULL,
	`external_id` text NOT NULL,
	`date` text NOT NULL,
	`minutes` integer NOT NULL,
	PRIMARY KEY(`connection_id`, `external_id`, `date`),
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `user_setting` ADD `time_zone` text;