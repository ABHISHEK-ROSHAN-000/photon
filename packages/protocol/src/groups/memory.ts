import { Bot } from "@opencode/schema/bot"
import { Memory } from "@opencode/schema/memory"
import { Schema } from "effect"
import { HttpApiEndpoint, OpenApi } from "effect/http-api"
import { InvalidRequestError } from "../errors.js"

const EXPERIMENTAL = "Experimental: may change without compatibility guarantees."
const annotations = (identifier: string, summary: string, description: string) =>
  OpenApi.annotations({
    identifier: `experimental.memory.${identifier}`,
    summary,
    description: `${description} ${EXPERIMENTAL}`,
    transform: (operation) => ({ ...operation, tags: ["experimental"] }),
  })

export const ListQuery = Schema.Struct({
  botID: Bot.ID.pipe(Schema.optional).annotate({ description: "Include this bot's private stores." }),
}).annotate({ identifier: "Memory.ListQuery" })
export type ListQuery = typeof ListQuery.Type

export const SearchPayload = Memory.SearchInput.annotate({ identifier: "Memory.SearchPayload" })
export type SearchPayload = typeof SearchPayload.Type

/** Lives in the `server.experimental` group (see `groups/experimental.ts`). */
export const MemoryEndpoints = [
  HttpApiEndpoint.get("memory.list", "/api/experimental/memory", {
    query: ListQuery,
    success: Schema.Struct({ data: Schema.Array(Memory.FileInfo) }),
  }).annotateMerge(
    annotations("list", "List memory files", "List memory stores (global, plus one bot's when botID is given) with live entries and usage."),
  ),
  HttpApiEndpoint.post("memory.apply", "/api/experimental/memory/apply", {
    payload: Memory.ApplyInput,
    success: Schema.Struct({ data: Memory.FileInfo }),
    error: [InvalidRequestError],
  }).annotateMerge(
    annotations(
      "apply",
      "Apply memory operations",
      "Apply a batch of add/patch/remove operations to one memory store atomically. Returns the store's live contents.",
    ),
  ),
  HttpApiEndpoint.post("memory.search", "/api/experimental/memory/search", {
    payload: SearchPayload,
    success: Schema.Struct({ data: Schema.Array(Memory.SearchResultEntry) }),
    error: [InvalidRequestError],
  }).annotateMerge(
    annotations("search", "Search memory", "Search memory entries by text across the allowed stores (empty query lists all)."),
  ),
] as const
