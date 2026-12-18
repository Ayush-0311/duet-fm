CREATE TABLE `libraries` (
	`key` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`revision` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `rooms` ADD `host` text;--> statement-breakpoint
ALTER TABLE `rooms` ADD `social` text;--> statement-breakpoint
ALTER TABLE `rooms` ADD `controls` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `rooms` ADD `locked` integer DEFAULT 0 NOT NULL;