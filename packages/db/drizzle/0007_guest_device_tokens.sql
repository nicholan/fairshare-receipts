CREATE TABLE `guest_device_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`principal_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	FOREIGN KEY (`principal_id`) REFERENCES `principals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `guest_device_tokens_hash_unique` ON `guest_device_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `guest_device_tokens_principal_id_idx` ON `guest_device_tokens` (`principal_id`);