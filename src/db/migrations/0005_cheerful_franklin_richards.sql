CREATE TABLE `oauth_cimd_cache` (
	`client_id` text PRIMARY KEY NOT NULL,
	`metadata_json` text NOT NULL,
	`expires_at` text NOT NULL,
	`fetched_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `oauth_clients` (
	`client_id` text PRIMARY KEY NOT NULL,
	`client_secret_hash` text,
	`client_name` text,
	`client_uri` text,
	`logo_uri` text,
	`redirect_uris` text NOT NULL,
	`grant_types` text DEFAULT '["authorization_code","refresh_token"]' NOT NULL,
	`response_types` text DEFAULT '["code"]' NOT NULL,
	`token_endpoint_auth_method` text DEFAULT 'none' NOT NULL,
	`scope` text,
	`created_at` text NOT NULL,
	`last_used_at` text
);
--> statement-breakpoint
ALTER TABLE `oauth_authorization_codes` ADD `resource` text;