CREATE TABLE `member_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`member_id` text NOT NULL,
	`code_hash` text NOT NULL,
	`created_by_member_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`revoked_at` integer,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `member_invites_code_hash_unique` ON `member_invites` (`code_hash`);--> statement-breakpoint
CREATE INDEX `member_invites_member_id_idx` ON `member_invites` (`member_id`);--> statement-breakpoint
CREATE INDEX `member_invites_trip_id_idx` ON `member_invites` (`trip_id`);--> statement-breakpoint
CREATE TABLE `member_link_events` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`source_member_id` text NOT NULL,
	`target_member_id` text NOT NULL,
	`actor_member_id` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`target_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`actor_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "member_link_events_kind_valid" CHECK("member_link_events"."kind" IN ('invite', 'approval', 'recovery'))
);
--> statement-breakpoint
CREATE INDEX `member_link_events_trip_id_idx` ON `member_link_events` (`trip_id`);--> statement-breakpoint
CREATE INDEX `member_link_events_source_member_id_idx` ON `member_link_events` (`source_member_id`);--> statement-breakpoint
CREATE TABLE `member_link_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`placeholder_member_id` text NOT NULL,
	`requester_member_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	`resolved_at` integer,
	`resolved_by_member_id` text,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`placeholder_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`requester_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`resolved_by_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "member_link_requests_status_valid" CHECK("member_link_requests"."status" IN ('pending', 'approved', 'denied')),
	CONSTRAINT "member_link_requests_distinct_members" CHECK("member_link_requests"."placeholder_member_id" <> "member_link_requests"."requester_member_id")
);
--> statement-breakpoint
CREATE INDEX `member_link_requests_trip_status_idx` ON `member_link_requests` (`trip_id`,`status`);--> statement-breakpoint
ALTER TABLE `trip_members` ADD `placeholder` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `trip_members_trip_placeholder_idx` ON `trip_members` (`trip_id`,`placeholder`);