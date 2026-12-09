# Photon product changes

Photon is a product codebase built from an imported open source engine, not a
long-lived upstream fork. This file records the deliberate differences that
must survive future imports so the product boundary stays intact.

## Product identity

- The product, CLI command, data directory, desktop application, and service
  names are Photon. The service authentication username is always `photon`.
- The default local port is `27182`, with Photon-specific channel fallbacks.
- `PHOTON_HOME` selects an isolated data and service root.
- Installed services persist `PHOTON_HOME` in their launcher environment so
  login-started daemons use the same isolated root as the installing command.
- User-visible strings and assets use Photon branding. Internal
  `@opencode/*` workspace package names remain as implementation details.
- The configuration filename remains `opencode.json` until a migration is
  designed. Do not document or write a `photon.json` file.

## Hosted services

- Built-in hosted provider loading is disabled. Photon does not contact the
  hosted account, Go, Console, model catalog, changelog, or update services.
- The model catalogue does not fetch a hosted source by default. A custom
  catalogue can be selected with `PHOTON_MODELS_URL` (HTTP(S), without
  credentials, query, or fragment); `PHOTON_MODELS_FETCH` and
  `PHOTON_DISABLE_MODELS_FETCH` control fetching, and `PHOTON_MODELS_PATH`
  selects a local file.
- The desktop packaging configuration has no publish or update feed.
- `photon upgrade` fails unless development explicitly sets
  `PHOTON_UPDATES=1`; even then it only exercises the local update machinery.
- The installer accepts a local `--binary` only. There is no release download
  path until Photon artifacts exist.

## Product domain

- The bot API is a facade over the existing session engine. Sessions remain
  internal and are not the product-level conversation model.
- New product APIs use `/api/bot`, `/api/connector`, `/api/vault`,
  `/api/audit`, and `/api/memory`. The `/api/session` endpoints remain an
  internal engine surface.
- Credentials belong in an encrypted vault, not in plaintext configuration or
  the legacy credential store.
- Reader bots must physically lack send and write tools. Approvals, audit,
  kill switch, and backup/restore are first-class product requirements.
- Routines reuse the automation engine but are exposed as product routines.

## Repository

- This repository has its own initial commit and no upstream git history,
  tags, or remote.
- Do not upload `docs/PHOTON_PLAN.md`.

## Phase 1 — Bot domain

- Bots are a facade over the session engine: `Bot` service (core) owns bot rows,
  workspaces under `<photon-home>/agents/<bot-id>/workspace`, and the pinned
  session pointer. `Bot.prompt`/`interrupt` delegate to `Session.*`.
- A bot's agent is defined by a generated `opencode.json` in its workspace
  (agent id `bot`), so persona/model/tools/permissions survive restarts through
  normal config discovery. `AGENTS.md` in the workspace carries the persona.
- Tool allowlists are enforced at snapshot materialization (`Tool.Policy.allow`):
  advertisement and execution are both limited, and the synthetic Code Mode
  `execute` tool needs its own allow entry. Reader preset allowlist:
  `read`, `glob`, `grep`, `webfetch`, `websearch`.
- The Bot HTTP API starts **experimental** (`/api/experimental/bot`, client
  `experimental.bot.*`) per repo policy for new endpoints. Graduate it to
  `/api/bot` when the surface stabilizes (move the route, drop the
  `experimental.` identifier prefix, note it in CHANGELOG).
- Bot events (`bot.created|updated|removed|primary.changed`) are defined in
  `@opencode/schema/bot`, published on the bus, and included in the public event
  manifest, so generated clients and the desktop roster receive them live.
- Reset archives the old pinned session and records it on the bot row;
  `Bot.purgeArchived` (hourly sweep node) removes archived sessions older than
  30 days.

## Phase 2 — Desktop bot-first UX

- Launch (`/`) lands on the primary bot's conversation, or a first-run screen
  that creates Chief / opens the New Bot wizard. The project/session Home is no
  longer routed.
- The sidebar is a bot roster (chat-style tiles: avatar, name, last preview,
  relative activity, primary marker, running dot, search, New Bot, Routines
  and Settings rows). The effective tab layout is forced vertical underneath
  the stored preference, which is kept untouched.
- Bot routes are `/server/:serverKey/bot/:botID`; they resolve the bot's pinned
  session and redirect to the existing session screen, so transcript,
  composer, tool cards, inline approvals, and interrupt are reused unchanged.
  `/server/:serverKey/session/:id` remains for deep links and debugging.
- Bot events are in the public event manifest; the roster invalidates on
  `bot.*` and relevant session events, with a 10s poll as backstop. Roster
  previews derive from the last transcript message, falling back to the last
  admitted (pending) user message.
- New Bot wizard: templates (Blank/Chief/Research/Ops/Writer/Coder), name,
  description, persona, tool preset (standard/reader/custom + tool list),
  delegation depth, primary flag, and a Bloub avatar editor (shape, colour,
  expression, playback, and editable animation cycles). New avatar data is
  stored in the existing avatar string as `bloub:v1:<json>`; legacy
  `silhouette:colour:seed` values remain readable and are upgraded when saved.
- Bot details dialog: Overview (editable name/description/persona and the full
  avatar editor, pause/resume, interrupt, set primary, reset with confirm, delete
  with replacement-primary choice), History (archived conversations from
  reset, 30-day retention note), Access (preset, effective tools, permission
  rules). Routines/Memory/Approvals/Security tabs arrive with their phases.
- Command palette: "New Bot" and "Pause all bots" (category Bot). "Connect
  Google" arrives with the connector phase; there is no Google connector yet.
- Session search is hidden from the palette; session lists/pickers are out of
  normal navigation. Desktop bot-pinned root conversations show the bot avatar
  and name in place of the workspace breadcrumb. Their session menu keeps Export
  and replaces Delete with the existing archive-and-reset confirmation; Rename
  and Regenerate title are hidden. Ordinary and child-session headers keep
  their existing behavior.
- `Bot.roster` (bot list endpoint now returns roster entries) and
  `Bot.history` (`GET /api/experimental/bot/:botID/history`) back the UI.
- The avatar engine and animation catalogs are ported from
  [Bloub](https://github.com/jeremy-prt/bloub), pinned at
  `b4bb3c1b5f93c7b87a2e8d620f667c4093d97749`. The copied sources and MIT
  license are in `packages/ui/src/data-display/bot-avatar/bloub/`; keep the
  attribution and license with those files when updating the port.

- Bot conversations have a single agent. The engine's built-in Build/Plan
  primary agents are inherited plumbing and are not offered in bot sessions:
  the desktop hides the agent picker and filters the agent list to `bot`,
  `Session.switchAgent` ignores switches for sessions with `metadata.botID`,
  and the runner's context select pins bot sessions to the `bot` agent — so a
  reader bot cannot escape its tool allowlist by switching agents. The
  generated workspace agent config now also sets the agent display `name` to
  the bot's name (`Config.Agent` gained an optional `name`, applied by the
  config agent plugin). Build/Plan remain available in non-bot locations.

Verification (2026-12-06): `bun run check` passes (37 tasks);
`bun run lint:changed HEAD` clean for GUI files; core `bot.test.ts` (7 pass,
incl. roster preview + history), server `bot.test.ts`, protocol
 experimental-identifiers, app `bots/format.test.ts` + settings model tests,
 and UI BotAvatar spec tests pass; `packages/app` production build succeeds.
 Isolated-daemon HTTP smoke (temporary `PHOTON_HOME`, port 27199): empty
 roster, create Chief, roster entry fields, history empty then 1 after reset.

## Phase 3 — Vault, per-bot approvals, redaction

Scope was cut by the user before implementation: the kill switch, the audit
page/backend, and the side-effect ledger were removed from the plan entirely.
Those behaviors stay as the engine does them today. (The Phase 2 palette
"Pause all bots" command only flips each bot's own status and is unrelated.)

- **Vault** (`packages/schema/src/vault.ts`, `packages/core/src/vault.ts`):
  AES-256-GCM per entry (random nonce, AAD bound to entry id, key version).
  Master key lives at `<state>/vault/key.json` — DPAPI-wrapped (CurrentUser)
  on Windows via PowerShell `ProtectedData`, plain 0600 file fallback
  elsewhere; a corrupt/unwrappable key fails startup loudly rather than
  rotating and orphaning entries. Wire shapes are metadata-only:
  `vault.list`/`vault.put` return `Vault.Info`, `vault.remove` returns
  NoContent, and `resolve` is daemon-internal with deliberately no HTTP
  endpoint. Events `vault.created|updated|removed` are in the public manifest.
  Vault HTTP lives at `/api/experimental/vault` (experimental per repo policy).
- **Per-bot approvals**: `PermissionSaved` gained `bot_id` (sentinel `""` =
  legacy project-wide; unique index is project+bot+action+resource so legacy
  rows dedupe too). The Permission service derives the bot from session
  `metadata.botID`: saved-policy lookup returns the bot's rows plus legacy
  project rows, and "always" replies save under that bot. Other bots (and
  non-bot sessions) don't receive bot-scoped saves. The desktop permission
  dock names the asking bot. Deny-with-feedback is pre-existing engine
  behavior and unchanged.
- **Redaction**: `@opencode/util/redact` keeps a process-local registry of
  secret values (Vault registers all stored secrets at startup and on put).
  The log formatter (file + stderr) and the server event-feed egress scrub
  registered values to `[REDACTED]`. Bus persistence and projectors are
  deliberately not redacted (durable replay must stay faithful).

Verification (2026-12-06): `bun run check` passes (37 tasks);
`lint:changed` clean; core `vault.test.ts` (4 pass: roundtrip/replace/remove,
redaction registration, key-file hygiene, tamper detection) and
`permission.test.ts` (148 pass incl. per-bot always-allow isolation); server
`vault.test.ts` + `bot.test.ts` pass; util redact tests pass; app build
succeeds. Isolated-daemon HTTP smoke (temporary `PHOTON_HOME`, port 27201):
key file `wrapped: "dpapi"`, put/list return metadata with no secret present,
remove works, secret absent from log files.

## Phase 4 — Routines

Built on the existing Automation engine (`automation` table/service), extended
rather than replaced:

- Schema: `Automation.Info` gained `botID`, `whenBusy` (`skip|deliver`),
  `report` (`message|silent`), `limits` (`maxSteps`, `maxDurationMs` — token
  limits were cut by the user), and a create-only `webhookSecret`. New
  `heartbeat` trigger (≥60s, idle-only). `Automation.RunInfo` + `automation_run`
  table record every counted run; `settle()` writes the row when a run is
  counted and late finishers (shell, bot-routine watcher) complete it.
- Bot routines (`bot_id` set, prompt actions only — shell/code with a bot are
  rejected at create): each run starts a fresh hidden child session
  (`ses_aut_<automation>_<run>`, parent = the bot's pinned conversation) with
  agent `bot`, so persona and tool allowlists come from the bot workspace.
  A watcher waits for idle (polling duration/step limits and interrupting on
  breach), then posts `<routine-result>` into the bot conversation when
  `report: "message"`. Paused bots and (for `whenBusy: "skip"`) busy bot
  conversations skip the beat without counting a run; heartbeat beats only
  fire while the bot conversation is idle.
- Unattended safety: automation run sessions (`ses_aut_…`) deny `shell`
  outright in permission evaluation and settle any other ask as deny, so no
  unanswerable prompt parks and no routine can run shell commands — even if
  the bot's agent rules would allow them.
- Webhook: `POST /api/experimental/automation/:automationID/webhook` with a
  per-routine bearer secret (shown once on create; only its SHA-256 hash is
  stored). Both authorization gates bypass Basic auth for this route — the
  pre-HttpApi dispatcher in `process.ts` and the HttpApi Authorization
  middleware — and the handler verifies the secret constant-time before
  firing. (The pre-router gate was the easy-to-miss second checkpoint.)
- Desktop: Routines tab in bot details (create form with schedule kinds,
  when-busy/report selects, webhook secret shown once, run/pause/resume/
  delete, expandable run history). CLI: `photon routines list|run|pause|resume`.
  Bot routines respect per-bot pause only; there is no global pause (removed
  with the Phase 3 kill switch).
- The shared routines screen labels the feature Routines and groups every row
  by its server-scoped bot (primary first), then personal/unassigned rows, then
  rows with an unavailable bot owner. The `/automation` command and the
  underlying Automation API remain unchanged; a source session is not shown as
  a creator.

Verification (2026-12-06): `bun run check` passes (37 tasks); `lint:changed`
clean; core automation suite (59 pass incl. 4 new routine tests: hidden child +
report-back, heartbeat/busy skips, catch-up once, webhook verify/fire),
permission suite (149 pass incl. run-session shell/ask denial), server
routine-webhook + bot tests pass; app build succeeds. Isolated-daemon smoke
(temp `PHOTON_HOME`, port 27202): routine created with botID, secret shown
once and absent from list, wrong bearer → 400, correct bearer → run fired
(runCount 1), `photon routines list/pause` work.

### Phase 4.1 — Hermes-style bot routine management

- One `routine` tool (`core/src/tool/plugin/automation.ts`) with actions
  create/list/update/pause/resume/run/stop/remove/runs, mirroring Hermes
  Agent's `cronjob_manage`. It auto-stamps `botID` from the calling session's
  metadata, refuses to run inside routine child sessions (recursion guard),
  and is physically absent for reader bots via their tool allowlist. The
  older namespaced `automation.*` tools remain for non-bot/programmatic use.
- `parseScheduleText` (schema) accepts Hermes-style schedule phrases —
  `every monday 9am`, `weekdays at 9am`, `in 30m`, bare `30m` (recurring),
  `every 2h`, `heartbeat 30m`, 5-field cron, ISO timestamps — and maps them
  onto existing triggers. Used by the routine tool, CLI `routines edit
  --schedule`, and the desktop create/edit form (single plain-word schedule
  field, plus repeat and step/duration limits).
- `Automation.update` core method + `PATCH /api/experimental/automation/:id`:
  patches name/trigger/prompt/whenBusy/report/repeat/limits; a new trigger
  recomputes the next due time. `repeat` caps total counted runs, after which
  settle completes the automation. `stopRun` interrupts the in-flight child
  (`POST …/stop`, CLI `routines stop`, desktop Stop button) without touching
  the schedule. Deliberately not adopted from Hermes: no-agent script jobs
  (conflicts with never-bash), per-job model pins (the bot's model is the
  pin), external delivery targets (Phase 6), `context_from` chaining and
  skill attachment (deferred).

Verification (2026-12-07): `bun run check` passes (37 tasks); lint clean;
schema parser tests, core automation suite (incl. update/repeat/stop), server
webhook test pass; app build succeeds. Isolated-daemon smoke (temp
`PHOTON_HOME`, port 27203): PATCH update (heartbeat + repeat=3), CLI
`routines edit --schedule "every monday 9am"`, stop with no flight → clean
400 "No run is in flight".

## Phase 5 — Memory (Hermes-style)

Implemented after researching Hermes Agent's memory system, per user direction:

- **Files, not a database.** Four Markdown stores (`§`-separated entries):
  `~/.photon/memory/{USER,MEMORY}.md` (global profile/shared) and
  `~/.photon/agents/<bot-id>/memory/{USER,MEMORY}.md` (bot profile/memory).
  No SQLite index — stores are hard-capped (profiles 1,375 chars, notes
  2,200), so the whole memory always fits. Writes are atomic (temp + rename).
- **Frozen snapshot.** `Memory.snapshot(sessionID, botID)` captures all four
  stores once per session (sanitized: threat-matching entries become
  `[BLOCKED: …]` placeholders in the snapshot only) and the session-context
  instruction assembly includes it as its own `core/memory` instruction
  source. Mid-session writes persist immediately and are visible via the
  tool's `search`, but join the prompt only from the next session — the
  Hermes prefix-cache tradeoff, accepted deliberately.
- **One `memory` tool** (`core/src/tool/plugin/memory.ts`): `add|patch|remove`
  (batch operations on one target scope, substring-unique patch/remove,
  whole-entry match wins) plus `search` for live reads. Scope targets are
  `global_profile|bot_profile|global_shared|bot_memory`; bot scopes resolve
  the bot from session metadata server-side, so a bot can never name another
  bot's stores. No permission ask and no review queue (user cut both; Hermes'
  `write_approval` default is off). Overflow returns the current entries so
  the bot consolidates itself; exact duplicates are no-ops.
- **Hygiene:** writes are scanned for injection patterns, invisible Unicode,
  and registered vault secrets (shared `@opencode/util/redact` registry);
  snapshots re-scan at load. API is experimental (`/api/experimental/memory`
  list/apply/search). Desktop Memory tab in bot details groups the four
  stores with usage, search, add, inline edit, and confirmed delete.
  `photon memory list [--bot <id>]` for CLI inspection.
- Gotcha recorded: `Global.home` is the OS user home, not the Photon root —
  memory paths derive from `path.dirname(global.data)` (the product root),
  same parent the bot workspace scaffolding uses.

Verification (2026-12-07): `bun run check` passes (37 tasks); lint clean;
core memory tests (5: roundtrip/patch/search/remove, frozen snapshot,
isolation + ambiguity + duplicates, overflow, security write/load blocking),
server memory API test, util redaction tests pass; app build succeeds.
Isolated-daemon smoke (temp `PHOTON_HOME`, port 27204): apply/search/list via
HTTP + `photon memory list` show correct store paths under the temp home.

## Phase 6 — Google connector

- **Schema** (`packages/schema/src/connector.ts`): `Connector.ProviderID`
  (`"google"`), lifecycle `State` (disconnected/connecting/connected/error),
  metadata-only `Status`, `ConnectInput`, `BeginResult`, `Health`, and a
  `connector.updated` event in the public manifest. No secret-bearing shape
  exists on the wire.
- **Core service** (`packages/core/src/connector.ts` +
  `connector/google.ts`): owns the OAuth lifecycle. The user supplies their
  own Desktop OAuth client (raw `client_secret.json` or ID/secret); PKCE via
  the proven `core/src/oauth/loopback.ts` (ephemeral loopback port, state
  check, `prompt=consent` + `access_type=offline` so a refresh token is
  always returned). Client ID, client secret, and refresh token are sealed
  in the Phase 3 vault; the KV state row (`connector.<provider>.state`)
  stores only vault entry IDs plus status metadata. Access tokens live in
  daemon memory only, cached until shortly before expiry, with a single
  in-flight refresh shared by concurrent callers; a 401 forces one refresh
  and retry. `invalid_grant` on refresh flips status to `error` ("access was
  revoked"). Disconnect best-effort revokes at Google, deletes every vault
  entry for the provider (by recorded IDs and by label fallback), and clears
  KV + the token cache.
- **Tools** (`core/src/tool/plugin/google.ts`): one plugin, 17 direct tools
  (`codemode: false`). Reads — `gmail_search`, `gmail_read`,
  `calendar_list`, `calendar_events`, `drive_search`, `drive_read` — use
  `assertNotDenied` (never prompt; routine sessions can read). Writes —
  `gmail_draft`, `gmail_send`, `gmail_reply`, `gmail_modify`,
  `calendar_create`, `calendar_delete`, `drive_upload`, `drive_download`,
  `drive_create_folder`, `drive_share`, `drive_delete` — go through
  `permission.assert`, so they ask by default and are denied unattended in
  routine run sessions (Phase 4 guard). Output is bounded (message headers
  + snippet search enrichment, 8k-char text caps, 64KiB download caps).
  Drive text upload uses a dedicated multipart `upload` on the connector
  service; Google Docs read via `export?mimeType=text/plain`.
  `Bot.READER_TOOLS` gained the six read tools and still excludes every
  write/send tool, so reader bots physically cannot send (Phase 1 filter).
- **API + clients**: experimental endpoints (`connector.status|connect|
  cancel|disconnect|health` under `/api/experimental/connector`), handler in
  `packages/server`, `Connector.node` registered in server routes and in
  the internal-plugin node graph. Client regenerated
  (`bun run generate` in `packages/client`); this also picked up
  `connector.updated` in the plugin event union (fixed a core typecheck
  error in `test/worktree.test.ts`).
- **Desktop**: Settings → **Connectors** tab (server-scoped, alongside
  Providers), native settings pattern (`SettingsList`/`SettingsRow`,
  `@opencode/ui` controls, i18n keys `settings.connectors.*`). Pure state
  machine in `settings/connectors/machine.ts` (loading / disconnected /
  connecting / connected / error; live refresh on `connector.updated`),
  unit-tested transitions. The page explains the unverified-app warning and
  the 7-day refresh-token expiry of Google Cloud Testing-mode projects.
  Command palette gains **Connect Google** (bots category) opening the tab.
- **CLI**: `photon connect status|google|disconnect|health` replaces the
  Phase 0 stub. `google` takes `--file` or `--client-id/--client-secret`,
  prints + opens the sign-in URL, and polls status until connected/error.
- Scopes (one consent): `gmail.modify`, `gmail.send`, `calendar`, `drive`
  (full Drive/Calendar per plan; Gmail narrowed to modify+send instead of
  full mail access).

Verification (2026-12-07): core `test/connector.test.ts` (10 tests: client
JSON parsing, PKCE auth URL, token/id-token decoding, reader tool gap,
vault storage on begin + cancel unwind, refresh-once caching + health,
revoked-refresh → error status, disconnect revoke + vault wipe, full
loopback callback against a fake HttpClient) and server
`test/connector.test.ts` (status/connect/cancel/disconnect over HTTP, no
secret in any response) pass; app machine tests (5) pass; `bun run check`
passes. Testing found and fixed a real bug: `decodeTokenText` fed raw text
to the schema decoder instead of parsing JSON first.

## Phase 7 — Delegation, templates (onboarding deferred)

> Scope adjusted by user (2026-12-07): the first-run onboarding flow (model
> picker step, Google/routine offers, Chief proposals) is **removed from
> Phase 7** and deferred to a later phase. First-run today remains the
> landing screen's one-click Chief creation plus the New Bot wizard.

- **Engine reuse.** Bot delegation rides opencode's subagent machinery
  (`SubagentJob`/Job outbox/`SubagentReport`/`BackgroundResult`) rather than
  a bespoke pipeline: the delegate tool creates a hidden child session
  under the *target* bot's pinned session (routine-runner precedent),
  starts a background Job, and returns immediately. Completion is delivered
  exactly once as a synthetic steer — `<background-result kind="bot-delegate">`
  — including across daemon restarts. The Job `Recovery` subagent variant
  gained optional `fromBotID`/`toBotID`; restart recovery
  (`recoverSubagent`) allows the tree/reporting parent mismatch those
  fields imply, and `SubagentCompletion.deliver` renders kind `bot-delegate`
  with `metadata.delegate` when present (notice source stays `"subagent"`,
  so existing timeline notice handling works unchanged).
- **Tools** (`core/src/tool/plugin/delegate.ts`, built-in):
  - `delegate(bot, description, prompt, sessionID?)` — background job to a
    target bot; follow-ups by sessionID steer the running child. Caller
    must be a bot session (`metadata.botID`); target resolved via
    `Bot.Service`; `permission.assert({action:"delegate"})`.
  - `message_agent(bot, message)` — delivers a steer into the target bot's
    pinned conversation via `Bot.prompt` (no job, no result tracking);
    asks like a write.
  - Guards (`delegationError`): no self-delegation, no cycles (chain in
    child metadata), paused targets rejected, depth: hop = chain length + 1
    must be ≤ target's `delegationDepth`. **Default depth changed 0 → 1**
    (core create default + bot table default via migration-generated table
    rebuild); Chief→Research works out of the box, a second hop needs the
    target's depth raised. Existing bots keep their stored depth.
  - Child sessions (`ses_del_…`) are unattended: permission guard treats
    them like routine run sessions (shell denied, asks denied; saved
    per-bot approvals still apply). Reader preset physically lacks both
    tools (fixed allowlist); custom preset must opt in by name.
  - Deterministic child session IDs from the tool-call ID; create is
    adopt-and-validate (parent + metadata), prompt admitted with
    `resume:false` so the Job owns the busy period (subagent pattern).
  - A scoped watcher records the settled outcome (completed/error/cancelled
    + last-assistant text) into the delegation record; delivery itself is
    the Job pipeline's. Watcher loss on restart leaves the record
    `running` (display-only consequence; delivery is unaffected).
- **Record + API.** New `bot_delegation` table (id = child session id,
  from/to bot, description, prompt, status, output/error, timestamps;
  migration `20261207071906_delegation` generated via
  `bun script/migration.ts`). `Bot.recordDelegation/reopenDelegation/
  settleDelegation/delegations` on the Bot service;
  `GET /api/experimental/bot/:botID/delegations`; schema
  `Bot.Delegation` + `Bot.isDelegateSession`. Client regenerated.
- **Card (session-ui reuse, no new component).** `delegate` joins
  `subagent` in: `timeline/facts.ts` background set, `timeline/place.ts`
  subagents category, `timeline-next/rules.ts` event layout,
  `timeline-next/events.ts` agent fallback (`input.bot`), the
  `ToolDisplay` taskId/taskSubtitle gates, and the shared subagent
  renderer (extracted to `renderSubagent`, registered for both names;
  title falls back to `input.bot`). Error-card/activity-label title maps
  gained `delegate → ui.tool.delegate` ("Delegate", English source in
  `packages/ui/src/i18n/en.ts`). **Clicking the card opens the hidden child
  session** (user decision, parity with subagent) via the unchanged
  `navigateToSession` path; the completion notice clicks through the same
  way (`metadata.childID`).
- **Desktop + CLI.** Bot details gained a **Delegations** tab (sent +
  received, status, prompt, expandable result/error; `initialTab` prop
  added) and its stale local READER_TOOLS copy now matches core (includes
  Google read tools). `photon delegations <botID>` lists records.
  Wizard: Chief template sets depth 2 (other templates ride the core
  default 1); templates/personas/presets already existed.
- **Tests:** core `tool-delegate.test.ts` (guard matrix; execute path with
  fake Bot/Session/Job/SubagentJob asserting child parentage, metadata,
  recovery, record; message_agent delivery; self-delegation rejection),
  `bot.test.ts` (default depth 1; record→settle→reopen roundtrip visible
  from both bots), server `bot.test.ts` delegations endpoint (empty list,
  404).

Verification (2026-12-07): core bot/delegate/connector tests pass; server
bot/connector tests pass; `bun run check` passes; `lint:changed` clean.
No live bot-to-bot delegation against a real model was run (needs a
configured provider); the execute path is covered with fakes and the
delivery path is opencode's own subagent pipeline.

## Phase 8 — Packaging, service, backup

- **Service install** (`photon service install|uninstall|logs`): registers
  the daemon at login — Windows Scheduled Task `Photon` (schtasks ONLOGON)
  with Startup-folder shortcut fallback, systemd user unit
  (`~/.config/systemd/user/photon.service`, enable --now), launchd plist
  (`ai.photon.daemon`, RunAtLoad+KeepAlive). Unit/plist/task generators are
  pure functions in `cli/src/services/service-install.ts`, unit-tested.
  `service logs` tails the daemon log. Log rotation already existed
  (in-place trim, 50MB→25MB hourly in `util/observability/logging.ts`);
  log files renamed `opencode*.log` → `photon*.log`.
- **Backup** (`photon backup create|verify|restore`,
  `cli/src/services/backup.ts`): bundle directory with a WAL-safe database
  snapshot (`VACUUM INTO` via bun:sqlite), vault key, config, bot
  workspaces, and global memory, plus a hashed `manifest.json`. Verify
  recomputes hashes; restore detects both managed and foreground Photon
  servers, serializes against startup/migration, re-verifies, and replaces the
  selected Photon-owned directories and database rather than overlaying stale
  files. Bundles contain secrets — documented in README/`docs/security.md`.
- **Shipping mirrors opencode** (user decision): root `install` script
  gained download mode (GitHub Releases, OS/arch/baseline/musl detection,
  `~/.photon/bin`, PATH patching; same `--version/--binary/--no-modify-path`
  flags as upstream). `.github/workflows/release.yml` builds all CLI
  targets + desktop per-OS on `v*` tags and publishes
  `photon-<target>.zip/.tar.gz`, desktop installers, and `SHA256SUMS`.
  Packaging templates: Homebrew formula + cask and a Scoop manifest under
  `packaging/` (version/hash placeholders filled per release). npm
  publishing itself is deferred (needs the `photon` name/scope and tokens);
  the CLI package already declares bin `photon`.
- **Desktop updates re-pointed:** prod electron-builder config gained a
  GitHub publish feed (owner/repo `ABHISHEK-ROSHAN-000/photon`) so release
  builds emit update manifests/blockmaps; main process gained a small
  `updater.ts` (packaged prod only, `PHOTON_UPDATES=0` opts out, failures
  silent). `pack.ts` artifact names fixed to `photon-desktop-*`.
  Desktop signing remains certificate-gated (unsigned builds; macOS ad-hoc
  reset already in config).
- **Docs:** README install section (curl/npm/brew/scoop commands mirroring
  opencode), `docs/security.md` (no-sandbox statement, vault/backup
  sensitivity, Google Testing-mode expiry). Onboarding stays deferred
  from Phase 7.

Verification (2026-12-07): cli backup + service-install generator tests
pass (create/verify/tamper/restore roundtrip incl. sqlite snapshot);
desktop electron-builder config tests pass with the new prod publish
feed; `bun run check` passes; `lint:changed` clean. Service install was
not run against the real schedulers (generators are unit tested; the
Windows task path uses schtasks directly).

### Packaging/network audit corrections (2026-12-08)

- The database path is now `<PHOTON_HOME>/data/photon.sqlite`. A lone legacy
  `opencode*.db` database migrates only after a WAL checkpoint and validation;
  simultaneous Photon/legacy files, multiple legacy databases, missing-main
  sidecars, or a busy live database fail without deleting either dataset.
- Managed services fall back to an ephemeral port after the configured bind
  remains occupied, then persist and register the actual bound port.
- App help/feedback links point to the Photon GitHub repository, browser
  notifications use the local app icon, and app/desktop metadata is Photon
  branded. The imported icon artwork itself remains deferred per the P0
  decision above.

**v0.1.0 release (2026-12-07):** tagged and published via the release
workflow after three fix iterations (missing TEAM_MEMBERS file the build
embeds; missing `bun install` steps; Windows binaries must cross-compile
on Windows runners — workflow is now a per-target matrix — plus desktop
package metadata (homepage/author/description) and runner disk exhaustion
on Ubuntu, fixed by freeing disk space and dropping the CLI tree after
bundling). The release carries 12 CLI archives, macOS/Windows/Ubuntu
desktop installers (arm64 desktop only on macOS/Windows-x64 + Linux x64
for v0.1.0), blockmaps, `latest.yml`, and `SHA256SUMS`. The packaging
templates under `packaging/` were filled with the real v0.1.0 hashes.
Verified locally: downloaded `photon-windows-x64.zip`, `photon --version`
prints `0.1.0`, daemon starts, bots work, all under an isolated
`PHOTON_HOME`. Note the payload repo is private, so the install script's
download URLs require the repo to be made public before the one-liner
works for anyone else.

## Deferred Phase 0 items

- Desktop icon assets are still the imported originals. Regenerate them later;
  app identity, titles, metainfo, and protocols already use Photon.
- Built-in theme IDs remain `opencode` and `opencode-classic` for configuration
  compatibility. The TUI theme list and settings display them as Photon and
  Photon Classic; a migration to new IDs needs an alias design first.
- The bundled desktop CLI resource name remains `opencode-cli` internally.
  The installed command is `photon`.

## Phase 0 verification (2026-12-06)

- `bun run check` passes (lint + typecheck across all packages).
- `bun script/lint-changed.ts <base>` passes for the GUI packages in scope.
- CLI package tests pass in full (479 pass, 21 skip).
- UI package tests pass in full (696 pass).
- TUI package tests: 1786 pass, 17 skip, 4 fail. The 4 failures are in
  `test/plugin-source.test.ts` (missing-package reload watching and Node ESM
  graph reload). They reproduce identically on the pushed Phase 0 commit in
  this Windows + Node 24.15 environment and are pre-existing here, not a
  Phase 0 regression.
- Isolated daemon verified with a temporary `PHOTON_HOME`: `photon start`
  binds the configured port (27182 family), `photon service status` reports
  it, `/api/info` returns 200 with `photon` Basic auth, and `photon config set
  port` / `config get port` round-trips. Only loopback connections were open.
- TUI verified standalone against an isolated `PHOTON_HOME`.
- Desktop verified via `bun run dev:desktop` against an isolated user-data
  dir: window became visible and the background service became ready.
