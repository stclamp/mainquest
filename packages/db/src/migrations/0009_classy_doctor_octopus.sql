CREATE TABLE `activity` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`entry_id` text,
	`kind` text NOT NULL,
	`date` text NOT NULL,
	`value` text NOT NULL,
	`provider` text,
	`at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`entry_id`) REFERENCES `library_entry`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `activity_user_date_idx` ON `activity` (`user_id`,`date`);--> statement-breakpoint
CREATE INDEX `activity_entry_idx` ON `activity` (`entry_id`);--> statement-breakpoint
CREATE TABLE `diary_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`date` text NOT NULL,
	`minutes` integer,
	`platform` text,
	`text` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `library_entry`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `diary_entry_entry_date_idx` ON `diary_entry` (`entry_id`,`date`);--> statement-breakpoint
CREATE TABLE `playthrough` (
	`id` text PRIMARY KEY NOT NULL,
	`entry_id` text NOT NULL,
	`platform` text,
	`started_on` text,
	`finished_on` text,
	`result` text NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`auto_on` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`entry_id`) REFERENCES `library_entry`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `playthrough_entry_idx` ON `playthrough` (`entry_id`);