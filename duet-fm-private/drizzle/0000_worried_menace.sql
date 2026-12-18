CREATE TABLE `rooms` (
	`code` text PRIMARY KEY NOT NULL,
	`track` integer NOT NULL,
	`position` real NOT NULL,
	`playing` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`revision` integer NOT NULL
);
