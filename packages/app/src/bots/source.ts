import type { BotRosterEntry } from "@opencode/client/promise"
import { createSimpleContext } from "@opencode/ui/context"
import { useQueries, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, onCleanup } from "solid-js"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useGlobal, type ServerCtx } from "@/runtime/server/runtime"

export interface BotEntry {
  server: ServerConnection.Key
  ctx: ServerCtx
  bot: BotRosterEntry
  key: string
}

export interface BotTarget {
  server: ServerConnection.Key
  ctx: ServerCtx
}

export const { use: useBotSource, provider: BotSourceProvider, context: BotSourceContext } = createSimpleContext({
  name: "BotSource",
  init: () => {
    const global = useGlobal()
    const servers = useServers()
    const queryClient = useQueryClient()

    const targets = createMemo<BotTarget[]>(() =>
      servers.visible.flatMap((conn) => {
        const server = ServerConnection.key(conn)
        const ctx = global.serverCtx(server)

        if (!ctx || ctx.sdk.connection.status() !== "connected") return []

        return [{ server, ctx }]
      }),
    )

    const queries = useQueries(() => ({
      queries: targets().map((item) => ({
        queryKey: [item.ctx.sdk.scope, "bots"] as const,
        queryFn: ({ signal }: { signal: AbortSignal }) => item.ctx.sdk.api.experimental.bot.list({ signal }),
        retry: false,
        refetchInterval: 10_000,
      })),
    }))

    const refresh = (server?: ServerConnection.Key) => {
      void queryClient.invalidateQueries({
        predicate: (query) =>
          Array.isArray(query.queryKey) &&
          query.queryKey[1] === "bots" &&
          (server === undefined || query.queryKey[0] === global.serverCtx(server)?.sdk.scope),
      })
    }

    // Live roster: bot lifecycle events invalidate that server's roster query. Session
    // activity events refresh previews and running state without waiting for the poll.
    createEffect(() => {
      for (const target of targets()) {
        const data = target.ctx.data
        const refreshTarget = () => refresh(target.server)

        onCleanup(data.on("bot.created", refreshTarget))
        onCleanup(data.on("bot.updated", refreshTarget))
        onCleanup(data.on("bot.removed", refreshTarget))
        onCleanup(data.on("bot.primary.changed", refreshTarget))
        onCleanup(data.on("session.idle", refreshTarget))
        onCleanup(data.on("session.deleted", refreshTarget))
        onCleanup(data.on("session.archived", refreshTarget))
      }
    })

    const entries = createMemo<BotEntry[]>(() =>
      targets().flatMap((item, index) => {
        const query = queries[index]

        if (!query?.isSuccess) return []

        return (query.data ?? []).map((bot) => ({ ...item, bot, key: `${item.server}\0${bot.id}` }))
      }),
    )

    const primary = createMemo(() => entries().find((entry) => entry.bot.primary))

    return {
      targets,
      entries,
      primary,
      refresh,
      loading: () => queries.some((query) => query.isPending),
      failed: () => queries.some((query) => query.isError),
    }
  },
})

export type BotSource = ReturnType<typeof useBotSource>
