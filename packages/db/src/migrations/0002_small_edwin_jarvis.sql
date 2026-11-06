CREATE TABLE `game` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`release_year` integer,
	`genres` text NOT NULL,
	`platforms` text NOT NULL,
	`summary` text,
	`igdb_url` text NOT NULL,
	`cover_image_id` text,
	`background_image_id` text,
	`fetched_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `game_cover_image_id_idx` ON `game` (`cover_image_id`);--> statement-breakpoint
CREATE INDEX `game_background_image_id_idx` ON `game` (`background_image_id`);--> statement-breakpoint
CREATE TABLE `game_external_id` (
	`game_id` text NOT NULL,
	`provider` text NOT NULL,
	`external_id` text NOT NULL,
	PRIMARY KEY(`provider`, `external_id`),
	FOREIGN KEY (`game_id`) REFERENCES `game`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `game_external_id_game_id_idx` ON `game_external_id` (`game_id`);--> statement-breakpoint
CREATE TABLE `library_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`game_id` text NOT NULL,
	`status` text NOT NULL,
	`rating` integer,
	`note` text DEFAULT '' NOT NULL,
	`added_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`game_id`) REFERENCES `game`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `library_entry_user_game_idx` ON `library_entry` (`user_id`,`game_id`);--> statement-breakpoint
CREATE INDEX `library_entry_user_updated_idx` ON `library_entry` (`user_id`,`updated_at`);