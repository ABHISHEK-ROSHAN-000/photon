import type { BotRosterEntry } from "@opencode/client/promise"
import { Bot } from "@opencode/schema/bot"
import { SessionID } from "@opencode/schema/session-id"
import { T0 } from "./app"

export function botRosterEntry(input: { id: string; name: string; sessionID: string; primary?: boolean }) {
  return {
    id: Bot.ID.make(input.id),
    name: input.name,
    toolPreset: "standard",
    tools: [],
    permissions: [],
    workspace: `C:/OpenCode/Agents/${input.id}/workspace`,
    primary: input.primary ?? false,
    sessionID: SessionID.make(input.sessionID),
    delegationDepth: 1,
    status: "active",
    time: { created: T0, updated: T0 },
    running: false,
  } satisfies BotRosterEntry
}
