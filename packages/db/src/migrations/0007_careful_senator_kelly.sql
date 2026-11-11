CREATE TABLE `achievement` (
	`provider` text NOT NULL,
	`set_id` text NOT NULL,
	`achievement_id` text NOT NULL,
	`position` integer NOT NULL,
	`group_id` text,
	`type` text,
	`hidden` integer NOT NULL,
	`name_en` text NOT NULL,
	`name_ru` text NOT NULL,
	`detail_en` text NOT NULL,
	`detail_ru` text NOT NULL,
	`icon_url` text,
	`icon_key` text,
	`earned_rate` real,
	PRIMARY KEY(`provider`, `set_id`, `achievement_id`)
);
--> statement-breakpoint
CREATE INDEX `achievement_icon_key_idx` ON `achievement` (`icon_key`);--> statement-breakpoint
CREATE TABLE `achievement_earned` (
	`connection_id` text NOT NULL,
	`set_id` text NOT NULL,
	`achievement_id` text NOT NULL,
	`earned_at` integer,
	PRIMARY KEY(`connection_id`, `set_id`, `achievement_id`),
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `achievement_group` (
	`provider` text NOT NULL,
	`set_id` text NOT NULL,
	`group_id` text NOT NULL,
	`position` integer NOT NULL,
	`name_en` text NOT NULL,
	`name_ru` text NOT NULL,
	PRIMARY KEY(`provider`, `set_id`, `group_id`)
);
--> statement-breakpoint
CREATE TABLE `achievement_list` (
	`connection_id` text NOT NULL,
	`set_id` text NOT NULL,
	`state` text NOT NULL,
	`loaded_at` integer,
	`loaded_updated_at` text,
	PRIMARY KEY(`connection_id`, `set_id`),
	FOREIGN KEY (`connection_id`) REFERENCES `connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `achievement_set` (
	`provider` text NOT NULL,
	`set_id` text NOT NULL,
	`service` text NOT NULL,
	`version` text NOT NULL,
	`has_groups` integer NOT NULL,
	`fetched_at` integer NOT NULL,
	PRIMARY KEY(`provider`, `set_id`)
);
--> statement-breakpoint
CREATE TABLE `provider_usage` (
	`provider` text NOT NULL,
	`date` text NOT NULL,
	`requests` integer NOT NULL,
	PRIMARY KEY(`provider`, `date`)
);
--> statement-breakpoint
ALTER TABLE `achievement_summary` ADD `service` text DEFAULT 'trophy' NOT NULL;--> statement-breakpoint
ALTER TABLE `achievement_summary` ADD `version` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `achievement_summary` ADD `has_groups` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `achievement_summary` ADD `source_updated_at` text;