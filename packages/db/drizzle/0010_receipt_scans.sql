CREATE TABLE `receipt_scans` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`created_by_member_id` text NOT NULL,
	`receipt_id` text,
	`image_key` text NOT NULL,
	`image_content_type` text NOT NULL,
	`image_byte_size` integer NOT NULL,
	`image_sha256` text NOT NULL,
	`status` text DEFAULT 'uploaded' NOT NULL,
	`provider` text,
	`provider_version` text,
	`provider_model` text,
	`raw_response_key` text,
	`observations_key` text,
	`error_code` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_member_id`) REFERENCES `trip_members`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`receipt_id`) REFERENCES `receipts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "receipt_scans_status_valid" CHECK("receipt_scans"."status" IN ('uploaded', 'processing', 'succeeded', 'failed')),
	CONSTRAINT "receipt_scans_content_type_valid" CHECK("receipt_scans"."image_content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "receipt_scans_image_byte_size_positive" CHECK("receipt_scans"."image_byte_size" > 0),
	CONSTRAINT "receipt_scans_failed_has_error" CHECK("receipt_scans"."status" <> 'failed' OR "receipt_scans"."error_code" IS NOT NULL),
	CONSTRAINT "receipt_scans_succeeded_has_artifacts" CHECK("receipt_scans"."status" <> 'succeeded' OR ("receipt_scans"."raw_response_key" IS NOT NULL AND "receipt_scans"."observations_key" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `receipt_scans_image_key_unique` ON `receipt_scans` (`image_key`);--> statement-breakpoint
CREATE INDEX `receipt_scans_trip_id_idx` ON `receipt_scans` (`trip_id`);--> statement-breakpoint
CREATE INDEX `receipt_scans_created_by_member_id_idx` ON `receipt_scans` (`created_by_member_id`);--> statement-breakpoint
CREATE INDEX `receipt_scans_receipt_id_idx` ON `receipt_scans` (`receipt_id`);