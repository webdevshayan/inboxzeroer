CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`imap_host` text NOT NULL,
	`imap_port` integer NOT NULL,
	`imap_user` text NOT NULL,
	`password_encrypted` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "accounts_port_range" CHECK("accounts"."imap_port" between 1 and 65535)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_user_imap_unique` ON `accounts` (`user_id`,`imap_user`);--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`email_id` text NOT NULL,
	`body` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`email_id`) REFERENCES `emails`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "drafts_status_enum" CHECK("drafts"."status" in ('pending','approved','rejected'))
);
--> statement-breakpoint
CREATE TABLE `emails` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`uid` integer NOT NULL,
	`sender` text NOT NULL,
	`subject` text NOT NULL,
	`snippet` text NOT NULL,
	`received_at` integer NOT NULL,
	`label_auto` text,
	`draft_id` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "emails_snippet_max" CHECK(length("emails"."snippet") <= 280)
);
--> statement-breakpoint
CREATE INDEX `emails_account_received_idx` ON `emails` (`account_id`,"received_at" desc);--> statement-breakpoint
CREATE INDEX `emails_label_auto_idx` ON `emails` (`label_auto`);--> statement-breakpoint
CREATE UNIQUE INDEX `emails_account_uid_unique` ON `emails` (`account_id`,`uid`);--> statement-breakpoint
CREATE TABLE `rules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`config_json` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "rules_type_enum" CHECK("rules"."type" in ('label','vip_sender','auto_archive'))
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_username_unique` ON `users` (`username`);
-- down: exact reverse SQL below (uncommented and executed only by the migrations
-- gate; the drizzle migrator ignores commented statements).
-- Initial migration — all five tables per contracts/data.md. NOTE: json_valid
-- CHECK on rules.config_json is deliberately absent (orchestrator decision #2:
-- zod-only validation); enum-like values use plain CHECK constraints so this
-- down block stays a handful of DROP statements in reverse dependency order.
-- DROP TABLE IF EXISTS "rules";
-- DROP TABLE IF EXISTS "emails";
-- DROP TABLE IF EXISTS "drafts";
-- DROP TABLE IF EXISTS "accounts";
-- DROP TABLE IF EXISTS "users";