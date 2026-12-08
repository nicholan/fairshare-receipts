ALTER TABLE `settlements` ADD `created_by_member_id` text REFERENCES trip_members(id);--> statement-breakpoint
ALTER TABLE `settlements` ADD `voided_at` integer;--> statement-breakpoint
ALTER TABLE `settlements` ADD `voided_by_member_id` text REFERENCES trip_members(id);