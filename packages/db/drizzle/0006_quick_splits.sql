CREATE TABLE `quick_splits` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_principal_id` text NOT NULL,
	`title` text NOT NULL,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`total_cents` integer NOT NULL,
	`participant_count` integer NOT NULL,
	`item_count` integer NOT NULL,
	`payload` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_principal_id`) REFERENCES `principals`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "quick_splits_total_non_negative" CHECK("quick_splits"."total_cents" >= 0),
	CONSTRAINT "quick_splits_counts_positive" CHECK("quick_splits"."participant_count" > 0 AND "quick_splits"."item_count" > 0),
	CONSTRAINT "quick_splits_currency_eur" CHECK("quick_splits"."currency" = 'EUR')
);
--> statement-breakpoint
CREATE INDEX `quick_splits_owner_created_idx` ON `quick_splits` (`owner_principal_id`,`created_at`);