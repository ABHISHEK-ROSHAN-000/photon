import { sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import type { Project } from "@opencode/schema/project"
import { Timestamps } from "../database/schema.sql.js"
import { ProjectTable } from "../project/sql.js"
import type { PermissionSaved } from "@opencode/schema/permission-saved"

export const PermissionTable = sqliteTable(
  "permission",
  {
    id: text().$type<PermissionSaved.ID>().primaryKey(),
    project_id: text()
      .$type<Project.ID>()
      .notNull()
      .references(() => ProjectTable.id, { onDelete: "cascade" }),
    // Owning bot ("bot_…"), or "" for project-wide legacy rows. A sentinel rather than
    // NULL so the unique index below dedupes legacy rows too (SQLite treats NULLs as distinct).
    bot_id: text().notNull().default(""),
    action: text().notNull(),
    resource: text().notNull(),
    ...Timestamps,
  },
  (table) => [
    uniqueIndex("permission_project_bot_action_resource_idx").on(
      table.project_id,
      table.bot_id,
      table.action,
      table.resource,
    ),
  ],
)
