-- A group's own message at the top of /me, under the term's (PLAN 1.69). Empty
-- means no message, so every existing group starts with none. Additive and
-- re-runnable.
ALTER TABLE `groups` ADD COLUMN IF NOT EXISTS `message` varchar(1000) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `groups` ADD COLUMN IF NOT EXISTS `message_tone` varchar(16) DEFAULT 'info' NOT NULL;
