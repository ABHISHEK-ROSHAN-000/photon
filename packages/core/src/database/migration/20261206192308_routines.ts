import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261206192308_routines",
  statements: [
    `
        CREATE TABLE \`automation_run\` (
          \`id\` text PRIMARY KEY,
          \`automation_id\` text NOT NULL,
          \`run_number\` integer NOT NULL,
          \`session_id\` text,
          \`started_at\` integer NOT NULL,
          \`finished_at\` integer,
          \`outcome\` text NOT NULL,
          \`output\` text,
          \`time_created\` integer NOT NULL,
          \`time_updated\` integer NOT NULL,
          CONSTRAINT \`fk_automation_run_automation_id_automation_id_fk\` FOREIGN KEY (\`automation_id\`) REFERENCES \`automation\`(\`id\`) ON DELETE CASCADE
        );
      `,
    `ALTER TABLE \`automation\` ADD \`bot_id\` text DEFAULT '' NOT NULL;`,
    `ALTER TABLE \`automation\` ADD \`when_busy\` text DEFAULT 'skip' NOT NULL;`,
    `ALTER TABLE \`automation\` ADD \`report\` text DEFAULT 'message' NOT NULL;`,
    `ALTER TABLE \`automation\` ADD \`max_steps\` integer;`,
    `ALTER TABLE \`automation\` ADD \`max_duration_ms\` integer;`,
    `ALTER TABLE \`automation\` ADD \`webhook_secret_hash\` text;`,
    `CREATE UNIQUE INDEX \`automation_run_number_idx\` ON \`automation_run\` (\`automation_id\`,\`run_number\`);`,
    `CREATE INDEX \`automation_run_idx\` ON \`automation_run\` (\`automation_id\`,\`started_at\`);`,
    `CREATE INDEX \`automation_bot_idx\` ON \`automation\` (\`bot_id\`);`,
  ],
}

export default migration
