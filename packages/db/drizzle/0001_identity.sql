CREATE TABLE `accounts` (
	`principal_id` text PRIMARY KEY NOT NULL,
	`email` text,
	`email_verified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`principal_id`) REFERENCES `principals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `auth_identities` (
	`id` text PRIMARY KEY NOT NULL,
	`principal_id` text NOT NULL,
	`provider` text NOT NULL,
	`subject` text NOT NULL,
	`email` text,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`principal_id`) REFERENCES `principals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_identities_provider_subject_unique` ON `auth_identities` (`provider`,`subject`);--> statement-breakpoint
CREATE INDEX `auth_identities_principal_id_idx` ON `auth_identities` (`principal_id`);--> statement-breakpoint
CREATE TABLE `guests` (
	`principal_id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`principal_id`) REFERENCES `principals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `principal_merges` (
	`guest_principal_id` text NOT NULL,
	`account_principal_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`guest_principal_id`, `account_principal_id`),
	FOREIGN KEY (`guest_principal_id`) REFERENCES `principals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_principal_id`) REFERENCES `principals`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "principal_merges_distinct" CHECK("principal_merges"."guest_principal_id" <> "principal_merges"."account_principal_id")
);
--> statement-breakpoint
CREATE TABLE `principals` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT "principals_kind_valid" CHECK("principals"."kind" IN ('guest', 'account'))
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`principal_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`supabase_session_id` text,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`absolute_expires_at` integer NOT NULL,
	`revoked_at` integer,
	FOREIGN KEY (`principal_id`) REFERENCES `principals`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_principal_supabase_session_unique` ON `sessions` (`principal_id`,`supabase_session_id`);--> statement-breakpoint
CREATE INDEX `sessions_principal_id_idx` ON `sessions` (`principal_id`);--> statement-breakpoint
CREATE INDEX `sessions_expires_at_idx` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `__new_settlements` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`from_member_id` text NOT NULL,
	`to_member_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`recorded_at` integer NOT NULL,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`to_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "settlements_amount_positive" CHECK("__new_settlements"."amount_cents" > 0),
	CONSTRAINT "settlements_members_differ" CHECK("__new_settlements"."from_member_id" <> "__new_settlements"."to_member_id")
);
--> statement-breakpoint
INSERT INTO `__new_settlements`("id", "trip_id", "from_member_id", "to_member_id", "amount_cents", "recorded_at") SELECT "id", "trip_id", "from_member_id", "to_member_id", "amount_cents", "recorded_at" FROM `settlements`;--> statement-breakpoint
DROP TABLE `settlements`;--> statement-breakpoint
ALTER TABLE `__new_settlements` RENAME TO `settlements`;--> statement-breakpoint
CREATE INDEX `settlements_trip_id_idx` ON `settlements` (`trip_id`);--> statement-breakpoint
ALTER TABLE `trip_members` ADD `principal_id` text REFERENCES principals(id);--> statement-breakpoint
ALTER TABLE `trip_members` ADD `removed_at` integer;--> statement-breakpoint
ALTER TABLE `trip_members` ADD `merged_into_member_id` text REFERENCES trip_members(id);--> statement-breakpoint
CREATE INDEX `trip_members_principal_id_idx` ON `trip_members` (`principal_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `trip_members_trip_principal_unique` ON `trip_members` (`trip_id`,`principal_id`);--> statement-breakpoint
ALTER TABLE `trips` ADD `join_code_expires_at` integer;--> statement-breakpoint
ALTER TABLE `trips` ADD `join_code_failed_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `join_code_locked_until` integer;--> statement-breakpoint
INSERT INTO `principals` (`id`, `kind`, `created_at`)
SELECT 'prn_' || `id`, 'guest', `joined_at` FROM `trip_members`;--> statement-breakpoint
INSERT INTO `guests` (`principal_id`, `created_at`)
SELECT 'prn_' || `id`, `joined_at` FROM `trip_members`;--> statement-breakpoint
UPDATE `trip_members`
SET `principal_id` = 'prn_' || `id`
WHERE `principal_id` IS NULL;