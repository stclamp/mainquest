CREATE TABLE `user_setting` (
	`user_id` text PRIMARY KEY NOT NULL,
	`library_view` text DEFAULT 'grid6' NOT NULL,
	`show_names` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `game` ADD `logo_image_id` text;--> statement-breakpoint
CREATE INDEX `game_logo_image_id_idx` ON `game` (`logo_image_id`);