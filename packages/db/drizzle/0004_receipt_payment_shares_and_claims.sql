CREATE TABLE `item_claim_events` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`member_id` text NOT NULL,
	`action` text NOT NULL,
	`actor_member_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `receipt_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`actor_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "item_claim_events_action_valid" CHECK("item_claim_events"."action" IN ('claimed', 'unclaimed', 'moderated_removed'))
);
--> statement-breakpoint
CREATE INDEX `item_claim_events_item_id_idx` ON `item_claim_events` (`item_id`);--> statement-breakpoint
CREATE INDEX `item_claim_events_member_id_idx` ON `item_claim_events` (`member_id`);--> statement-breakpoint
CREATE TABLE `receipt_payment_shares` (
	`receipt_id` text NOT NULL,
	`member_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	PRIMARY KEY(`receipt_id`, `member_id`),
	FOREIGN KEY (`receipt_id`) REFERENCES `receipts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "receipt_payment_shares_amount_positive" CHECK("receipt_payment_shares"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE INDEX `receipt_payment_shares_member_id_idx` ON `receipt_payment_shares` (`member_id`);--> statement-breakpoint
ALTER TABLE `receipts` ADD `created_by_member_id` text REFERENCES trip_members(id) ON DELETE restrict;--> statement-breakpoint
ALTER TABLE `trips` ADD `claim_moderation_mode` text DEFAULT 'host_only' NOT NULL;