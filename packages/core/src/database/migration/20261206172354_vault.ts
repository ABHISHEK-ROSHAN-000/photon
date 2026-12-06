import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261206172354_vault",
  statements: [
    `
        CREATE TABLE \`vault_entry\` (
          \`id\` text PRIMARY KEY,
          \`label\` text NOT NULL,
          \`provider\` text NOT NULL,
          \`ciphertext\` text NOT NULL,
          \`nonce\` text NOT NULL,
          \`key_version\` integer DEFAULT 0 NOT NULL,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL
        );
      `,
    `ALTER TABLE \`permission\` ADD \`bot_id\` text DEFAULT '' NOT NULL;`,
    `DROP INDEX IF EXISTS \`permission_project_action_resource_idx\`;`,
    `CREATE UNIQUE INDEX \`permission_project_bot_action_resource_idx\` ON \`permission\` (\`project_id\`,\`bot_id\`,\`action\`,\`resource\`);`,
  ],
}

export default migration
