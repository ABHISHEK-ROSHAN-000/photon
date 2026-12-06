import { sql } from "drizzle-orm"
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"
import type { Schema } from "effect"
import type { Automation } from "@opencode/schema/automation"
import type { Agent } from "@opencode/schema/agent"
import type { ProjectID } from "@opencode/schema/project-id"
import { Timestamps } from "../database/schema.sql.js"
import type { SessionMessage } from "../session/message.js"
import type { SessionSchema } from "../session/schema.js"

export const AutomationTable = sqliteTable(
  "automation",
  {
    id: text().$type<Automation.ID>().primaryKey(),
    project_id: text().$type<ProjectID>().notNull(),
    /** The Session that created it. No foreign key: deleting that Session keeps the automation. */
    session_id: text().$type<SessionSchema.ID>(),
    /** Owning bot for bot routines; "" when not a bot routine. */
    bot_id: text().notNull().default(""),
    when_busy: text().$type<Automation.WhenBusy>().notNull().default("skip"),
    report: text().$type<Automation.Report>().notNull().default("message"),
    max_steps: integer(),
    max_duration_ms: integer(),
    /** Total runs allowed before completing; null is unbounded. */
    repeat: integer(),
    /** SHA-256 hex of the webhook bearer secret; the secret itself is never stored. */
    webhook_secret_hash: text(),
    /** Where it runs, recorded at creation. */
    directory: text().notNull(),
    name: text().notNull(),
    trigger: text({ mode: "json" }).$type<Automation.Trigger>().notNull(),
    tz: text().notNull(),
    action: text({ mode: "json" }).$type<Automation.Action>().notNull(),
    status: text().$type<Automation.Status>().notNull().default("active"),
    next_due_at: integer(),
    expires_at: integer(),
    run_count: integer().notNull().default(0),
    failures: integer().notNull().default(0),
    last_run_at: integer(),
    last_message_id: text().$type<SessionMessage.ID>(),
    last_outcome: text().$type<Automation.Outcome>(),
    last_output: text(),
    /** The loop leaves a due row alone until then, e.g. while its location has automations turned off. */
    retry_at: integer(),
    /** Code action state persisted across runs. */
    state: text({ mode: "json" }).$type<Schema.Json>(),
    /** The authorizing agent and resume point. No cursor before the first open; null means no replay. */
    event_position: text({ mode: "json" }).$type<{
      agent: Agent.ID
      cursor?: string | null
    }>(),
    ...Timestamps,
  },
  (table) => [
    index("automation_project_idx").on(table.project_id),
    index("automation_session_idx").on(table.session_id),
    index("automation_bot_idx").on(table.bot_id),
    // Active watches have no due time; both they and timers belong in the scheduler's index.
    index("automation_active_idx").on(table.next_due_at).where(sql`${table.status} = 'active'`),
  ],
)

/** One row per executed run, written when a run settles and completed by late-finishing watchers. */
export const AutomationRunTable = sqliteTable(
  "automation_run",
  {
    id: text().$type<Automation.RunID>().primaryKey(),
    automation_id: text()
      .$type<Automation.ID>()
      .notNull()
      .references(() => AutomationTable.id, { onDelete: "cascade" }),
    run_number: integer().notNull(),
    session_id: text().$type<SessionSchema.ID>(),
    started_at: integer().notNull(),
    finished_at: integer(),
    outcome: text().$type<Automation.Outcome>().notNull(),
    output: text(),
    ...Timestamps,
  },
  (table) => [
    uniqueIndex("automation_run_number_idx").on(table.automation_id, table.run_number),
    index("automation_run_idx").on(table.automation_id, table.started_at),
  ],
)
