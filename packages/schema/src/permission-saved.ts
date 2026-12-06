export * as PermissionSaved from "./permission-saved.js"

import { Schema } from "effect"
import { ascending } from "./identifier.js"
import { ProjectID } from "./project-id.js"
import { Bot } from "./bot.js"
import { DateTimeUtcFromMillis, optional, statics } from "./schema.js"

export const ID = Schema.String.pipe(
  Schema.brand("PermissionSaved.ID"),
  Schema.annotate({ identifier: "PermissionSaved.ID" }),
  statics((schema) => ({ create: () => schema.make("psv_" + ascending()) })),
)
export type ID = typeof ID.Type

export const Info = Schema.Struct({
  id: ID,
  projectID: ProjectID,
  botID: Bot.ID.pipe(optional).annotate({
    description: "Bot this saved permission belongs to. Absent means project-wide (legacy) — applies everywhere in the project.",
  }),
  action: Schema.String,
  resource: Schema.String,
  time: Schema.Struct({
    created: DateTimeUtcFromMillis,
    updated: DateTimeUtcFromMillis,
  }),
}).annotate({ identifier: "PermissionSaved.Info" })
export interface Info extends Schema.Schema.Type<typeof Info> {}
