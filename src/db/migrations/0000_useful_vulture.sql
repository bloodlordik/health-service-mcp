CREATE TABLE `api_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`scopes` text NOT NULL,
	`last_used_at` text,
	`expires_at` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_tokens_token_hash_unique` ON `api_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_api_tokens_user_id` ON `api_tokens` (`user_id`);--> statement-breakpoint
CREATE TABLE `body_measurements` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`measured_at` text NOT NULL,
	`measure_date` text NOT NULL,
	`source` text NOT NULL,
	`timezone` text NOT NULL,
	`weight_kg` real,
	`body_fat_pct` real,
	`bone_mass_kg` real,
	`height_m` real,
	`lean_body_mass_kg` real,
	`bmi` real,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_body_measurements_user_source_measured` ON `body_measurements` (`user_id`,`source`,`measured_at`);--> statement-breakpoint
CREATE INDEX `idx_body_measurements_user_date` ON `body_measurements` (`user_id`,`measure_date`);--> statement-breakpoint
CREATE TABLE `daily_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`source` text NOT NULL,
	`timezone` text NOT NULL,
	`steps` integer DEFAULT 0 NOT NULL,
	`distance_m` real DEFAULT 0 NOT NULL,
	`elevation_m` real,
	`floors_climbed` real,
	`total_calories_kcal` real,
	`active_calories_kcal` real,
	`speed_min_mps` real,
	`speed_max_mps` real,
	`speed_avg_mps` real,
	`power_min_w` real,
	`power_max_w` real,
	`power_avg_w` real,
	`vo2_max_min` real,
	`vo2_max_max` real,
	`vo2_max_avg` real,
	`wheelchair_pushes` integer,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_daily_activity_user_date_source` ON `daily_activity` (`user_id`,`date`,`source`);--> statement-breakpoint
CREATE INDEX `idx_daily_activity_user_date` ON `daily_activity` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `daily_nutrition_sync` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`source` text NOT NULL,
	`timezone` text NOT NULL,
	`calories_kcal` real DEFAULT 0 NOT NULL,
	`protein_g` real DEFAULT 0 NOT NULL,
	`fat_g` real DEFAULT 0 NOT NULL,
	`carbs_g` real DEFAULT 0 NOT NULL,
	`fiber_g` real DEFAULT 0,
	`sugar_g` real DEFAULT 0,
	`saturated_fat_g` real DEFAULT 0,
	`trans_fat_g` real DEFAULT 0,
	`cholesterol_g` real DEFAULT 0,
	`sodium_g` real DEFAULT 0,
	`potassium_g` real DEFAULT 0,
	`calcium_g` real DEFAULT 0,
	`iron_g` real DEFAULT 0,
	`vitamin_a_g` real DEFAULT 0,
	`vitamin_c_g` real DEFAULT 0,
	`vitamin_d_g` real DEFAULT 0,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_daily_nutrition_sync_user_date_source` ON `daily_nutrition_sync` (`user_id`,`date`,`source`);--> statement-breakpoint
CREATE INDEX `idx_daily_nutrition_sync_user_date` ON `daily_nutrition_sync` (`user_id`,`date`);--> statement-breakpoint
CREATE TABLE `meal_items` (
	`id` text PRIMARY KEY NOT NULL,
	`meal_id` text NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`weight_g` real NOT NULL,
	`calories_kcal` real NOT NULL,
	`protein_g` real DEFAULT 0 NOT NULL,
	`fat_g` real DEFAULT 0 NOT NULL,
	`carbs_g` real DEFAULT 0 NOT NULL,
	`fiber_g` real DEFAULT 0,
	`sugar_g` real DEFAULT 0,
	`saturated_fat_g` real DEFAULT 0,
	`trans_fat_g` real DEFAULT 0,
	`cholesterol_g` real DEFAULT 0,
	`sodium_g` real DEFAULT 0,
	`potassium_g` real DEFAULT 0,
	`calcium_g` real DEFAULT 0,
	`iron_g` real DEFAULT 0,
	`vitamin_a_g` real DEFAULT 0,
	`vitamin_c_g` real DEFAULT 0,
	`vitamin_d_g` real DEFAULT 0,
	FOREIGN KEY (`meal_id`) REFERENCES `meals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_meal_items_meal_id` ON `meal_items` (`meal_id`);--> statement-breakpoint
CREATE TABLE `meals` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`eaten_at` text NOT NULL,
	`meal_date` text NOT NULL,
	`timezone` text NOT NULL,
	`meal_type` text NOT NULL,
	`title` text,
	`notes` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`external_id` text,
	`total_weight_g` real DEFAULT 0 NOT NULL,
	`total_calories_kcal` real DEFAULT 0 NOT NULL,
	`total_protein_g` real DEFAULT 0 NOT NULL,
	`total_fat_g` real DEFAULT 0 NOT NULL,
	`total_carbs_g` real DEFAULT 0 NOT NULL,
	`total_fiber_g` real DEFAULT 0 NOT NULL,
	`total_sugar_g` real DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_meals_user_date` ON `meals` (`user_id`,`meal_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_meals_user_source_external` ON `meals` (`user_id`,`source`,`external_id`) WHERE "meals"."external_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `refresh_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`device_name` text,
	`expires_at` text NOT NULL,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `refresh_tokens_token_hash_unique` ON `refresh_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_refresh_tokens_user_id` ON `refresh_tokens` (`user_id`);--> statement-breakpoint
CREATE TABLE `sleep_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`sleep_date` text NOT NULL,
	`source` text NOT NULL,
	`timezone` text NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text NOT NULL,
	`light_min` integer DEFAULT 0 NOT NULL,
	`deep_min` integer DEFAULT 0 NOT NULL,
	`rem_min` integer DEFAULT 0 NOT NULL,
	`awake_min` integer DEFAULT 0 NOT NULL,
	`total_sleep_min` integer NOT NULL,
	`in_bed_min` integer NOT NULL,
	`efficiency_pct` real NOT NULL,
	`is_nap` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_sleep_sessions_user_source_started_ended` ON `sleep_sessions` (`user_id`,`source`,`started_at`,`ended_at`);--> statement-breakpoint
CREATE INDEX `idx_sleep_sessions_user_date` ON `sleep_sessions` (`user_id`,`sleep_date`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`display_name` text,
	`default_timezone` text DEFAULT 'UTC' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);--> statement-breakpoint
CREATE TABLE `workouts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`activity_date` text NOT NULL,
	`source` text NOT NULL,
	`timezone` text NOT NULL,
	`started_at` text NOT NULL,
	`exercise_name` text NOT NULL,
	`duration_min` real NOT NULL,
	`calories_kcal` real,
	`distance_m` real,
	`speed_min_mps` real,
	`speed_max_mps` real,
	`speed_avg_mps` real,
	`power_avg_w` real,
	`external_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_workouts_user_source_started_exercise` ON `workouts` (`user_id`,`source`,`started_at`,`exercise_name`);--> statement-breakpoint
CREATE INDEX `idx_workouts_user_date` ON `workouts` (`user_id`,`activity_date`);