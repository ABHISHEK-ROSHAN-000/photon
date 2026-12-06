import type { DatabaseMigration } from "../migration.js"

const migration: DatabaseMigration.Migration = {
  id: "20261206201741_routine-repeat",
  statements: [`ALTER TABLE \`automation\` ADD \`repeat\` integer;`],
}

export default migration
