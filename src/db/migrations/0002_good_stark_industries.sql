CREATE TABLE `lab_biomarkers` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`canonical_name` text NOT NULL,
	`normalized_name` text NOT NULL,
	`aliases_json` text DEFAULT '[]' NOT NULL,
	`default_unit` text NOT NULL,
	`category` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_lab_biomarkers_user_norm_name` ON `lab_biomarkers` (`user_id`,`normalized_name`);--> statement-breakpoint
CREATE INDEX `idx_lab_biomarkers_user_category` ON `lab_biomarkers` (`user_id`,`category`);--> statement-breakpoint
CREATE TABLE `lab_results` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`biomarker_id` text NOT NULL,
	`raw_name` text NOT NULL,
	`tested_at` text NOT NULL,
	`test_date` text NOT NULL,
	`timezone` text NOT NULL,
	`value` real NOT NULL,
	`unit` text NOT NULL,
	`reference_min` real,
	`reference_max` real,
	`laboratory` text,
	`notes` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`biomarker_id`) REFERENCES `lab_biomarkers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_lab_results_user_biomarker_source_tested` ON `lab_results` (`user_id`,`biomarker_id`,`source`,`tested_at`);--> statement-breakpoint
CREATE INDEX `idx_lab_results_user_date` ON `lab_results` (`user_id`,`test_date`);--> statement-breakpoint
CREATE INDEX `idx_lab_results_user_biomarker_tested` ON `lab_results` (`user_id`,`biomarker_id`,`tested_at`);