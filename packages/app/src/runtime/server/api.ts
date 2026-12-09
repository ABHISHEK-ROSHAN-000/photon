import { OpenCode, withMediaRefs, type MediaRequestOptions } from "@opencode/client/promise"
import { Connector } from "@opencode/schema/connector"
import { Option, Schema } from "effect"
import type { ServerConnection } from "@/runtime/server/registry"
import { decode64 } from "@/runtime/persistence/base64"
import { machineFileURL } from "@opencode/util/path"

export function authTokenFromCredentials(input: { password: string }) {
  return btoa(`photon:${input.password}`)
}

export function authFromToken(token: string | null) {
  const decoded = decode64(token ?? undefined)

  if (!decoded) return
  const separator = decoded.indexOf(":")

  if (separator === -1) return

  return {
    password: decoded.slice(separator + 1),
  }
}

/** `mediaRefs: false` reads stored media as inline bytes, for callers such as export that need self-contained messages. */
export type ServerRequestOptions = MediaRequestOptions

export function createApiForServer(input: { server: ServerConnection.HttpBase; fetch?: typeof globalThis.fetch }) {
  const authorization = input.server.password
    ? `Basic ${authTokenFromCredentials({ password: input.server.password })}`
    : undefined

  const fetch = input.fetch ?? globalThis.fetch

  const api = withMediaRefs(
    OpenCode.make({
      baseUrl: input.server.url,
      fetch,
      headers: authorization ? { Authorization: authorization } : undefined,
    }),
  )

  return Object.assign(api, {
    experimental: {
      ...api.experimental,
      connector: {
        ...api.experimental.connector,
        connectRedirect: async (request: { provider: Connector.ProviderID; redirectURL: string }) => {
          const url = new URL(
            `api/experimental/connector/${encodeURIComponent(request.provider)}/connect`,
            input.server.url.endsWith("/") ? input.server.url : `${input.server.url}/`,
          )

          const headers = new Headers({
            Accept: "application/json",
            "Content-Type": "application/json",
          })

          if (authorization) headers.set("Authorization", authorization)

          const response = await fetch(url, {
            method: "POST",
            headers,
            body: JSON.stringify({ redirectURL: request.redirectURL }),
          })

          if (!response.ok) {
            const body: unknown = await response.json().catch(() => undefined)

            const decoded = Schema.decodeUnknownOption(
              Schema.Struct({
                message: Schema.optional(Schema.String),
                data: Schema.optional(Schema.Struct({ message: Schema.optional(Schema.String) })),
              }),
            )(body)

            const message = Option.match(decoded, {
              onNone: () => String(response.status),
              onSome: (error) => error.message ?? error.data?.message ?? String(response.status),
            })

            throw new Error(message, { cause: { body } })
          }

          return Schema.decodeUnknownPromise(Schema.Struct({ data: Connector.BeginResult }))(await response.json()).then(
            (result) => result.data,
          )
        },
      },
    },
  })
}

/**
 * The server's ranged read of one file, for media elements. They cannot send the Authorization header, and a credential
 * never goes in a DOM URL, so a server that needs a password has none: its media downloads through the API instead.
 * A machine file has a ticketed URL for that (see `machineFileStreamUrl`).
 */
export function fileStreamUrl(server: ServerConnection.HttpBase, input: { path: string; directory: string }) {
  if (server.password) return

  const url = new URL(
    `api/fs/read/${input.path.split("/").map(encodeURIComponent).join("/")}`,
    server.url.endsWith("/") ? server.url : `${server.url}/`,
  )

  url.searchParams.set("location[directory]", input.directory)

  return url.href
}

/**
 * The ranged read of a file on a paired machine, for media elements; none with a password, as `fileStreamUrl`. A
 * server with a password issues a URL carrying a ticket for that one path instead (`machine.file.ticket`).
 */
export function machineFileStreamUrl(server: ServerConnection.HttpBase, path: string) {
  if (server.password) return

  return machineFileURL(server.url, path)
}

/** A server-relative URL the server returned, such as a ticketed machine file read, under the server's base path. */
export function serverRelativeUrl(server: ServerConnection.HttpBase, path: string) {
  return new URL(path.replace(/^\/+/, ""), server.url.endsWith("/") ? server.url : `${server.url}/`).href
}

export type ServerApi = ReturnType<typeof createApiForServer>
