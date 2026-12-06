import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261206103437_bot",
  statements: [
    `
        CREATE TABLE \`bot\` (
          \`id\` text PRIMARY KEY,
          \`name\` text NOT NULL,
          \`avatar\` text,
          \`description\` text,
          \`persona\` text,
          \`model\` text,
          \`tool_preset\` text NOT NULL,
          \`tools\` text NOT NULL,
          \`permissions\` text NOT NULL,
          \`workspace\` text NOT NULL,
          \`primary\` integer DEFAULT false NOT NULL,
          \`session_id\` text NOT NULL,
          \`archived_sessions\` text DEFAULT '[]' NOT NULL,
          \`delegation_depth\` integer DEFAULT 0 NOT NULL,
          \`status\` text DEFAULT 'active' NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
  ],
}

export default migration
