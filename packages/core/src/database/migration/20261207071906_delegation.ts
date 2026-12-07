import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261207071906_delegation",
  statements: [
    `
        CREATE TABLE \`bot_delegation\` (
          \`id\` text PRIMARY KEY,
          \`from_bot_id\` text NOT NULL,
          \`to_bot_id\` text NOT NULL,
          \`description\` text NOT NULL,
          \`prompt\` text NOT NULL,
          \`status\` text DEFAULT 'running' NOT NULL,
          \`output\` text,
          \`error\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `PRAGMA foreign_keys=OFF;`,
    `
        CREATE TABLE \`__new_bot\` (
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
          \`delegation_depth\` integer DEFAULT 1 NOT NULL,
          \`status\` text DEFAULT 'active' NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `INSERT INTO \`__new_bot\`(\`id\`, \`name\`, \`avatar\`, \`description\`, \`persona\`, \`model\`, \`tool_preset\`, \`tools\`, \`permissions\`, \`workspace\`, \`primary\`, \`session_id\`, \`archived_sessions\`, \`delegation_depth\`, \`status\`, \`time_created\`, \`time_updated\`) SELECT \`id\`, \`name\`, \`avatar\`, \`description\`, \`persona\`, \`model\`, \`tool_preset\`, \`tools\`, \`permissions\`, \`workspace\`, \`primary\`, \`session_id\`, \`archived_sessions\`, \`delegation_depth\`, \`status\`, \`time_created\`, \`time_updated\` FROM \`bot\`;`,
    `DROP TABLE \`bot\`;`,
    `ALTER TABLE \`__new_bot\` RENAME TO \`bot\`;`,
    `PRAGMA foreign_keys=ON;`,
  ],
}

export default migration
