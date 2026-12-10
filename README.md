# AlweNoBot

Discord bot running entirely on Cloudflare Workers.

Slash commands arrive as HTTP interactions to a Worker. A Durable Object
(`GatewayDurableObject`) holds the Discord gateway connection to handle member events
(welcome, farewell, member counter). Settings are stored in Cloudflare D1
through Drizzle ORM. There is no always-on process and no `discord.js` client.

This README covers running and shipping the bot. For the code itself — architecture, directory
layout, conventions and the rules contributors follow — see [CLAUDE.md](CLAUDE.md).

## Stack

- Runtime: Cloudflare Workers, built and deployed as a native [Void](https://void.cloud) app
- Language: TypeScript
- Package manager: Bun; dev/build/test/lint/format: Vite+ (`vp`)
- Discord: `discord.js` v14
- Storage: Cloudflare D1 + Drizzle ORM (migrations via `void db generate`)
- Gateway: custom Durable Object + DO alarms
- Tests: Vitest (through Vite+) in Node, with Miniflare's local D1 and fakes for the other bindings
- Lint/format: Oxlint (Cloudflare preset) + Oxfmt

## Setup

Node 24.22+ is required by Void and Vite+.

1. `bun install` (runs `void prepare`, which generates the types under `.void/`)
2. Create `.env` (gitignored) with the keys declared in `env.ts`:

```
DISCORD_TOKEN=
DISCORD_APPLICATION_ID=
DISCORD_PUBLIC_KEY=
OWNER_ID=
STEAM_API_KEY=
YOUTUBE_API_KEY=
KLIPY_API_KEY=
```

3. `bunx void env check` validates it. The dev server applies `db/migrations/` to its local D1 on start.

## Develop

- `bun run dev` — start the Void dev server (`vp dev`). It prints `curl` commands that trigger the cron and the queue locally. Workers AI is remote, so summaries and AI replies need `void cloudflare login` first.
- `bun run check` — format, lint and type checks (`vp check`)
- `bun run fix` — format and lint autofix
- `bun run test` — Vitest in Node (`vp test`); `SUMMARY_EVAL=1` with `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` also runs the opt-in summary quality eval against Workers AI
- `bun run build` — build the Worker into `.cloudflare/`

## Deploy

Void owns the Worker, its D1 migration history and its queue. Do not run `wrangler deploy` or `wrangler d1 migrations apply --remote`.

1. `bunx void connect --platform cloudflare` — sign in and link the `alwenobot` Worker (one-time per machine)
2. Set every server key from `env.ts` as a Worker secret: `bunx void secret put DISCORD_TOKEN`, or `bunx void secret sync <file>` with a dotenv file holding only production values. `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY` and `OWNER_ID` are public and live in `worker.vars` in `void.config.ts`
3. `bunx void db status` — check pending D1 migrations; `void deploy` applies them
4. `bun run deploy` — builds, applies D1 migrations, deploys the Worker and updates the cron and queue triggers. It does **not** register slash commands; run `bun run register` when command metadata changes.
5. In the Discord Developer Portal:
   - set the Interactions Endpoint URL to `https://discord.danyn.dev/interactions` (the custom domain in `void.config.ts`; `workers_dev` is off)
   - enable the **Server Members Intent** (required for welcome/farewell/counter)
   - enable the **Message Content Intent** (required for `/summary` and `/interfere`)

`bun run register` remains available to refresh the Discord-side command definitions without deploying (for example description-only changes). Set `DISCORD_GUILD_ID` in `.env` (or the shell) to register the commands in a single development server instead, where updates appear instantly; remove it to go back to global registration.

## Commands

- Info: `/ping`, `/info`, `/server`, `/activity`, `/stats` (owner only)
- Mod: `/help`, `/clear`, `/welcome`, `/farewell`, `/counter`, `/mention`, `/interfere`, `/language`, `/summary`, `/reactionrole`
- Misc: `/color`, `/crypto`, `/distance`, `/weather`, `/steam`, `/steamgame`, `/ytinfo`

## Notes

- The privileged **Message Content Intent** must be enabled for `/summary`: without it, the Discord API returns empty `content` for channel history. The AI summaries run on Workers AI (`AI` binding) with `@cf/google/gemma-4-26b-a4b-it`.
- `/summary manual` is available to every member; the other `/summary` subcommands require the **Manage Server** permission.
- `/summary manual` and `/activity` are processed through Cloudflare Queues (`queues/summary.ts`, the `alwenobot-summary` queue): the deferred reply is patched as soon as the work is done, so long channel scans never hit the interaction timeout and never hold a request open. Both share the one queue and are told apart by the `kind` field on the message; a message without `kind` is treated as a summary. Automatic summaries are unchanged.
- `/mention enable` lets the bot answer whoever tags it, in the voice of the summaries pitched to the message it is answering (same Workers AI model, one reply per tag). It is off by default and configured per server; `/mention show` shows the current state. The reply needs the gateway to receive `MESSAGE_CREATE`, which the Durable Object subscribes to through the (non-privileged) **Guild Messages** intent — nothing to enable in the portal. Intents are frozen when a gateway session identifies, so the first reconnect after this deploy identifies from scratch instead of resuming. To keep the AI usage bounded each user gets at most one reply every 60 seconds and each server 100 replies per day; further tags are ignored. A reply can also be a gif instead of text: when the model asks for one, the bot searches it on Klipy (the `KLIPY_API_KEY` secret) and posts the gif alone; when the search fails or finds nothing, the tag is left unanswered.
- `/interfere enable` lets the bot read along and occasionally butt into a message nobody addressed to it. On every message it rolls the dice (about 1 in 4), stays quiet for 5 minutes in a channel after it has spoken, and each server gets at most 20 spontaneous replies per day; to decide it keeps the last 8 messages of the channel in memory, so the window is lost when the Durable Object restarts. Like tag replies it can answer with text or with a gif alone, and when it has nothing worth adding it stays silent. It is off by default and configured per server, independently from `/mention`; `/interfere show` shows the current state.
- Automatic summaries start with `@here #summary` in the message content. The `@here` ping requires the **Mention @everyone, @here and all roles** permission (without it the mention is posted without notifying). Search `summary` (or `#summary`) to list past summaries.
- The member counter channel rename is debounced (10 minutes) to stay well inside Discord rate limits; joins inside the window are applied on the first heartbeat after it.
- `/reactionrole create` refuses a role that grants permissions the moderator does not have (administrators can pick any role), because the bot assigns it and Discord's own hierarchy check never applies.
- Commands reply in the invoker's Discord client locale. Server-scoped texts — welcome, farewell and counter defaults, and the localized slash-command descriptions — follow the locale stored per guild, set with `/language`. AI-generated summaries and tag replies follow the language of the messages they answer.
- Legacy `steam_countries.min.json` was replaced by `Intl.DisplayNames` (`src/lib/countries.ts`); the counter format supports `{{membri}}`.
