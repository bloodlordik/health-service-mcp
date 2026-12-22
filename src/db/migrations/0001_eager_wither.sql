CREATE TABLE `blood_pressure_records` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`measured_at` text NOT NULL,
	`measure_date` text NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`timezone` text NOT NULL,
	`systolic_mmhg` integer NOT NULL,
	`diastolic_mmhg` integer NOT NULL,
	`pulse_bpm` integer,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_blood_pressure_user_source_measured` ON `blood_pressure_records` (`user_id`,`source`,`measured_at`);--> statement-breakpoint
CREATE INDEX `idx_blood_pressure_user_date` ON `blood_pressure_records` (`user_id`,`measure_date`);