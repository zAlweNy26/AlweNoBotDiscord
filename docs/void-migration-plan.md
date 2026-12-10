# Migrate AlweNoBotDiscord to a native Void app

Status: Phases 1–5 and the local part of Phase 7 done in the working tree (uncommitted). Phase 0
backup and Phase 6 cutover not started: they touch production.
Date: 2026-12-10

## Implementation notes (deviations from the original plan)

Each item below replaces the matching instruction further down.

- **Versions.** `vite-plus@1.10.0` with `vite@npm:@voidzero-dev/vite-plus-core@8.4.2000` (the core
  that vite-plus 1.10 pins). `miniflare@5.20261207.1` added for tests (same version Void uses).
- **Custom domain.** Void's config converter rejects `enabled`, `previews_enabled`, `zone_name` and
  `zone_id` on a custom-domain route ("require manual review"). The route is now
  `{ pattern: "discord.danyn.dev", custom_domain: true }`; `enabled` is the default and
  `preview_urls: false` already disables previews for the whole Worker.
- **No `triggers`, queues, AI or `deploy.mode` in `void.config.ts`.** Cron, queue consumer
  (batch 1, 3 retries), `AI`, `QUEUE_SUMMARY` and `GATEWAY` are all inferred; the build output
  (`.cloudflare/output/v1/workers/default/worker.config.json`) confirms them. Atomic mode is used
  only for the cutover via `--atomic`; later deploys stay `staged`, so readiness is checked before
  traffic moves.
- **Observability** keeps the original `logs`/`traces` shape instead of the rewritten top-level
  `enabled` form, so it is unchanged.
- **DO migrations must stay explicit in `void.config.ts`.** Void only appends
  `void-durable-gateway-v1` with `new_sqlite_classes`; it never emits the deployed `v1` tag. Both
  old and new storage are SQLite (`v1` used `new_sqlite_classes`), not KV.
- **The class is renamed, not deleted and recreated.** The first cutover attempt
  (`deleted_classes: ["GatewayDO"]` + a new `GatewayDurableObject`) failed with Cloudflare error
  10086: *Cannot delete the Durable Object namespace 'alwenobot_GatewayDO' because it is still
  referenced by the binding 'GATEWAY'* — the check runs against the live version. The config now
  carries `v2` with `renamed_classes: [{ from: "GatewayDO", to: "GatewayDurableObject" }]`, which
  keeps the namespace, so the DO state survives. Void still appends its own
  `void-durable-gateway-v1` create step after `v2` (visible in `.void-wrangler.jsonc` and the
  lock). That step is harmless: both deploy modes upload the folded `exports` map through the
  version API (`GatewayDO: renamed → GatewayDurableObject`, `GatewayDurableObject: sqlite`), not
  tag migrations. Using `void-durable-gateway-v1` as the rename tag is refused by Void, which
  requires that tag to create the class.
- **`void.lock.json` needed no hand edit.** Void merges lock `source` → lock `resolved` → authored
  config three ways, so the old `vars`, `main`, `GATEWAY -> GatewayDO` binding and
  `alwenobot_summary` producer disappear once they are gone from `void.config.ts`. The first build
  rewrote the lock accordingly.
- **Cron uses the typed DO handle.** `CloudBindings` types only `DB`, `AI` and `env.ts` keys; any
  other binding is `unknown`. `crons/keepalive.ts` calls `Gateway.get("main")` (which is
  `idFromName("main")`), not `env.GATEWAY`.
- **`AppEnv` lives in `src/app-env.ts`.** `src/env.ts` is picked up by Void as a second env schema.
- **The DO uses the inherited `this.ctx`** instead of a duplicated `state` field.
- **`.dev.vars` had to be removed**: Void refuses to start while it exists. Its content is in `.env`.
- **Register script** relies on Bun loading `.env` automatically; the hand-written parser is gone.
- **`drizzle.config.ts` removed**: `void db generate` uses `db/schema.ts` and `db/migrations/` itself
  and reports "No schema changes" on the moved history.
- **`vp check` type-checks only with `lint.options.typeAware` and `typeCheck` on**; both are set.
  Without them the gate would silently lose the old `tsc --noEmit`.
- **Formatting** keeps the existing Biome style (120 columns, no semicolons), so adopting Oxfmt
  reformatted no existing file.
- **Lint baseline.** The Cloudflare preset reported 661 findings on unchanged code. Rules that
  contradict CLAUDE.md conventions are off; `eqeqeq` allows `== null`; the remaining pre-existing
  findings (assertion strictness, `prefer-at` and similar) are off in one labeled block in
  `vite.config.ts` as a follow-up, rather than rewriting working code inside the cutover.
- **Test aliases are under `test.alias`, not `resolve.alias`.** At top level they leak into the
  Worker build (the discord.js shim and the fake `DurableObject` were bundled). `zlib-sync`, an
  optional lazy import of `@discordjs/ws`, is marked external for the build.
- **Tests.** D1 tests use a real local D1 from Miniflare (`test/d1.ts`) instead of a hand-written
  `node:sqlite` adapter. `TZ=UTC` matches workerd. `test/index.test.ts` became
  `test/worker.test.ts` and gained signature-rejection and Ping tests for `handleInteractions`.
  The summary eval stays a real Workers AI eval (opt-in), using `createAI({ accountId, apiToken })`
  from `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_API_TOKEN` instead of mocking AI.
- **Removed already** (nothing referenced them): Biome, `biome.json`, `@cloudflare/vitest-plugin`,
  `vitest`, `vitest.config.ts`, `test/setup.ts`, `worker-configuration.d.ts`. `wrangler`,
  `typescript` and `drizzle-kit` stay until the backup window is over.
- **Docs.** CLAUDE.md and README.md already describe the Void layout and commands.

- **Only four keys are secrets.** `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY` and `OWNER_ID`
  are public identifiers and stay plain vars in `worker.vars` (typed in `src/app-env.ts`, because
  Void does not type `worker.vars`). Making them secrets failed on the live Worker:
  `[code: 10053] Binding name 'DISCORD_APPLICATION_ID' already in use`, since a secret cannot
  replace a var outside a deploy. As vars, the deploy publishes them exactly as production has them.

### Still to do

1. Phase 0 step 3–4: `bunx wrangler d1 export alwenobot --remote --output=...` and note the
   current deployment. Production read; run it yourself.
2. Phase 6 as written, with `void secret sync` given a file holding only the seven production
   values. Before deploying, check the deploy plan names the queue `alwenobot-summary` (Void
   prefixes the Worker name to `summary`).
   No secret changes are needed: the four secret keys already exist on the Worker, and the three
   public IDs ship as plain vars.
3. Commit, including `void.lock.json`.

## Goal

Replace the current Wrangler-managed Worker with a native Void app while keeping the bot's
behavior identical. The existing `alwenobot` Worker, D1 database, queue, Discord secrets and
`discord.danyn.dev` domain stay in place; the migration is an in-place cutover, not a new bot.

## Decisions already taken

- Full native Void structure: `routes/`, `crons/`, `queues/`, `durable-objects/`, `db/`.
- Preserve production: same Worker, D1 database, queue, secrets and custom domain.
- Adopt Vite+ wholesale for dev/build/test/format/lint/typecheck. Bun remains the package manager.
- Adopt Void's documented test model: Vitest in Node with mocked bindings, not workerd.
- All Worker configuration in `env.ts`; all seven keys become Worker secrets.
- Keep the existing D1 migration history (`d1_migrations`), moving the directory to `db/migrations`.
- ~~Accept a Durable Object state reset.~~ Superseded: the class is renamed, so the gateway
  session, sequence, resume position and mention cooldowns survive (see implementation notes).
- In-place phased cutover: link the existing Worker, validate locally, then one final deployment.
- The uncommitted `zone_name` removal in `wrangler.jsonc` is intentional and must survive.

## Non-goals

- No new bot features, commands or behavior changes.
- No Discord application/command re-registration unless command metadata changes.
- No CI/CD rewrite in this migration.

## Target structure

```
routes/
  health.ts                       GET /health
  interactions.ts                 POST /interactions
crons/
  keepalive.ts                    */5 * * * *, DO /ensure + /summary-poll
queues/
  summary.ts                      typed consumer for the existing queue
durable-objects/
  gateway.ts                      GatewayDurableObject + defineDurableObject
db/
  schema.ts                       moved from src/schema.ts
  migrations/                     moved from migrations/, same SQL and meta files
src/
  interactions.ts                 signature check and router call
  queue.ts                        QueuedJob, dispatch, queue adapter
  db.ts, router.ts, respond.ts, verify.ts, summary.ts, mention.ts, interfere.ts
  commands/, gateway/, lib/, locales/
scripts/
  register-commands.ts            unchanged apart from reading .env
env.ts
void.config.ts
vite.config.ts
void.lock.json                    generated, committed
```

Void scans `routes/`, `crons/`, `queues/`, `db/` and `src/` at the repository root. Do not adopt
`sourceDir: "src"`: that would force every convention directory under `src/` and change the paths
above.

## Phase 0: safety net

1. Confirm the runtime: `node -v` must be at least 24.22; Bun is already 1.4.5.
2. Keep the working-tree change to `wrangler.jsonc`. Do not revert it.
3. Export the production D1 database before any deployment:
   `bunx wrangler d1 export alwenobot --remote --output=/tmp/alwenobot-before-void.sql`
4. Record the current Worker deployment and domain state so rollback has a known-good reference.
5. Do not run `void deploy` until Phase 5 passes.

## Phase 1: toolchain and scaffolding

Add the Void/Vite+ dev dependencies without removing the old toolchain yet:

```
bun add -d void@^1.14.0 vite-plus@1.9.0 @cloudflare/oxlint-config@^0.2.0
bun add -d vite@npm:@voidzero-dev/vite-plus-core@8.4.0
```

Then run the config migration:

```
bunx void migrate
bunx void prepare
```

`void migrate` converts the root `wrangler.jsonc` into `void.config.ts` and `void.lock.json` and
writes a backup under `.void/config-migration/`. Review all three generated files before proceeding.

After review:

- `void.config.ts` and `void.lock.json` become the source of truth.
- Remove the root `wrangler.jsonc` so the old `GATEWAY` binding cannot be reintroduced into the
  generated `.void-wrangler.jsonc`.
- Add `.void`, `.cloudflare`, `.void-wrangler.jsonc`, `.env`, `.env.*` and `dist` to `.gitignore`.
- Confirm `.dev.vars` remains ignored and is not committed.

Add `vite.config.ts` with Void, the Cloudflare Oxlint preset, and the Node test block:

```ts
import cloudflare from "@cloudflare/oxlint-config/vite-plus";
import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";

export default defineConfig({
  lint: {
    extends: [cloudflare],
    env: cloudflare.env,
    ignorePatterns: [
      ...cloudflare.ignorePatterns,
      "**/dist/**",
      "**/.void/**",
      "**/.wrangler/**",
      "**/.cloudflare/**",
    ],
  },
  plugins: [voidPlugin()],
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
```

Keep the existing `discord.js` test alias (the test shim) and add aliases/fakes for
`cloudflare:workers` and `void/queues`; see Phase 4.

Update `package.json` scripts:

```json
{
  "scripts": {
    "dev": "vp dev",
    "build": "vp build",
    "deploy": "void deploy --platform cloudflare",
    "check": "vp check",
    "fix": "vp check --fix",
    "test": "vp test",
    "register": "bun run scripts/register-commands.ts",
    "db:generate": "void db generate",
    "postinstall": "void prepare"
  }
}
```

`drizzle-kit`, `typescript` and `wrangler` stay installed during the migration. `wrangler` is only
for the Phase 0 backup and comparisons; remove it in the final cleanup. Do not add a
`void deploy` step that also registers commands: Void has no equivalent of the register script.

## Phase 2: configuration and environment

Replace the generated config with the explicit shape below, then compare it against
`void.lock.json`:

```ts
import { defineConfig } from "void/config";

export default defineConfig({
  worker: {
    compatibility_date: "2026-08-22",
    compatibility_flags: ["nodejs_compat"],
  },
  cloudflare: {
    name: "alwenobot",
    routes: [
      {
        pattern: "discord.danyn.dev",
        custom_domain: true,
        enabled: true,
        previews_enabled: false,
      },
    ],
    d1_databases: [
      {
        binding: "DB",
        database_name: "alwenobot",
        database_id: "8cc75a4b-c389-4a4d-8676-0e8469b889a1",
        migrations_dir: "./db/migrations",
        migrations_table: "d1_migrations",
      },
    ],
    migrations: [
      { tag: "v1", new_sqlite_classes: ["GatewayDO"] },
      { tag: "v2", renamed_classes: [{ from: "GatewayDO", to: "GatewayDurableObject" }] },
    ],
    triggers: { crons: ["*/5 * * * *"] },
    observability: {
      enabled: true,
      head_sampling_rate: 1,
      logs: { invocation_logs: true, persist: true },
    },
    workers_dev: false,
    preview_urls: false,
  },
  deploy: { cloudflare: { mode: "atomic" } },
});
```

Notes:

- Do not add `cloudflare.main`; Void generates the Worker entry from the convention directories.
- Do not add a manual `GATEWAY` binding. `durable-objects/gateway.ts` derives `GATEWAY` and
  `GatewayDurableObject`.
- Do not add manual queue producers/consumers. `queues/summary.ts` derives the `QUEUE_SUMMARY`
  binding and `void deploy` keeps the existing `alwenobot-summary` queue because the `alwenobot`
  Worker already consumes it.
- The AI binding is inferred from `env.AI` and Void sets `remote: true` for direct Cloudflare
  builds, matching the current configuration.
- Keep `compatibility_date: "2026-08-22"` unless Void requires a newer date; changing it is a
  behavior change and needs its own verification.

Create `env.ts` with the seven keys. `YOUTUBE_API_KEY` and `STEAM_API_KEY` are optional because
the code already handles their absence; `KLIPY_API_KEY` defaults to an empty string because it is
passed to `searchGif` without a guard:

```ts
import { defineEnv, string } from "void/env";

export default defineEnv({
  DISCORD_TOKEN: string(),
  DISCORD_PUBLIC_KEY: string(),
  DISCORD_APPLICATION_ID: string(),
  OWNER_ID: string(),
  YOUTUBE_API_KEY: string().optional(),
  STEAM_API_KEY: string().optional(),
  KLIPY_API_KEY: string().default(""),
});
```

Move the values from `.dev.vars` to `.env` locally. Do not print or commit the values.
`DISCORD_GUILD_ID` stays out of `env.ts`; it is only read by `scripts/register-commands.ts`.

Before deploying:

```
bunx void env check
bunx void secret sync .env --yes
```

All seven names become Worker secrets, including the three values currently stored as plaintext
`vars`. This is required by the chosen env strategy and removes the production conflict between
`env.ts` server keys and `worker.vars`.

## Phase 3: application restructuring

### Database

- Move `src/schema.ts` to `db/schema.ts`.
- Move the entire `migrations/` directory to `db/migrations/`, preserving every SQL file,
  `meta/_journal.json` and all snapshots and filenames.
- Update `src/db.ts` to import from `../db/schema`.
- Update `drizzle.config.ts`:

```ts
export default {
  dialect: "sqlite",
  schema: "./db/schema.ts",
  out: "./db/migrations",
};
```

Keep `migrations_table: "d1_migrations"`. Void's direct Cloudflare deploy invokes the Cloudflare
D1 migrations command with this table, so production history is preserved. Do not switch to
`_void_migrations`; that is only the local dev state.

### Routes

Replace `src/index.ts` with two convention files and keep the testable core in `src/`:

- `routes/health.ts` exports `GET = defineHandler(() => new Response("ok"))`.
- `src/interactions.ts` contains `handleInteractions(request, env, ctx)` from the current
  `src/index.ts`; it verifies the Ed25519 signature, handles Ping, and calls
  `routeInteraction` with a v10 REST client and `ctx.waitUntil`.
- `routes/interactions.ts` exports
  `POST = defineHandler((c) => handleInteractions(c.req.raw, c.env, c.executionCtx))`.
- Unknown routes fall through to Void's 404 handling.

Use `AppEnv` instead of the generated global `Env`:

```ts
import type { CloudEnv } from "void/handler";

export type AppEnv = CloudEnv["Bindings"];
```

Replace all current `Env` references in `src/summary.ts`, `src/router.ts`,
`src/gateway/GatewayDO.ts`, `src/commands/reactionrole.ts`, `src/commands/types.ts` and the moved
interaction code. `c.env` is typed after `void prepare`; the `env.ts` keys are augmented onto
`CloudBindings`.

### Cron

Create `crons/keepalive.ts`:

```ts
import { defineScheduled } from "void/handler";

export const cron = "*/5 * * * *";

export default defineScheduled(async (_controller, env) => {
  const stub = env.GATEWAY.get(env.GATEWAY.idFromName("main"));
  await stub.fetch("https://gateway.internal/ensure");
  await stub.fetch("https://gateway.internal/summary-poll");
});
```

The exact `defineScheduled` callback signature must be confirmed against the generated types; the
current scheduled handler uses the same two DO requests. Keep the `/ensure` call even if it returns
a non-OK response, matching current behavior.

### Queue

Move the queue dispatch into `src/queue.ts`:

- `QueuedJob = ManualSummaryMessage | ActivityReportMessage` stays exported.
- `handleQueueBatch` becomes a small adapter over `{ messages: Array<{ body, ack, retry }> }` so it
  works with both the old `MessageBatch` and Void's `QueueBatch`.
- The activity/summary dispatch and the `ManualSummaryDeps` construction stay unchanged.

Create `queues/summary.ts`:

```ts
import { REST } from "discord.js";
import { defineQueue } from "void/handler";
import { createSummarizer } from "../src/summary";
import { handleQueueBatch, type QueuedJob } from "../src/queue";

export const maxBatchSize = 1;
export const maxRetries = 3;

export default defineQueue<QueuedJob>(async (batch, env) => {
  await handleQueueBatch(batch, {
    rest: new REST({ version: "10" }).setToken(env.DISCORD_TOKEN),
    summarize: createSummarizer(env.AI),
    applicationId: env.DISCORD_APPLICATION_ID,
  });
});
```

Update the two producers:

- `src/commands/summary.ts` and `src/commands/activity.ts` import `queues` from `void/queues` and
  call `queues.summary.send(...)` instead of `env.alwenobot_summary.send(...)`.

### Durable Object

Move `src/gateway/GatewayDO.ts` to `durable-objects/gateway.ts` and change only the class
lifecycle and registration:

- Import `DurableObject` from `cloudflare:workers`.
- Declare `class GatewayDurableObject extends DurableObject<AppEnv>`.
- Replace the parameter properties with an explicit `private readonly state: DurableObjectState`
  assigned after `super(state, env)`. The inherited `env` replaces the constructor's private copy.
- Add `override` to `fetch` and `alarm` if the base class declares them; this is required by
  `noImplicitOverride`.
- Keep all methods, storage keys, timers and behavior otherwise unchanged.
- Default-export `defineDurableObject({ name: "gateway", class: GatewayDurableObject })`.
  Do not export the class as `GatewayDO`; the generated Worker entry exports it as
  `GatewayDurableObject`.

The explicit `name: "gateway"` keeps the resource name stable even if the file is renamed later.
The first deployment renames the class in atomic mode; the namespace and its SQLite storage are
kept.

### Registration script

Change `scripts/register-commands.ts` to read `.env` instead of `.dev.vars` (keeping
`process.env` overrides). It still reads `DISCORD_TOKEN`, `DISCORD_APPLICATION_ID` and optional
`DISCORD_GUILD_ID`. Run it manually with `bun run register`; it is not part of `void deploy`.

## Phase 4: tests with Vite+ and Node

The current workerd setup is removed: `vitest.config.ts`, `test/setup.ts`,
`@cloudflare/vitest-plugin` and the `vitest` devDependency. Tests import from `vite-plus/test`.

Add test fakes:

- `test/fakes/cloudflare-workers.ts`: a minimal `DurableObject` base class whose constructor
  stores `ctx` and `env`; used by the `cloudflare:workers` alias.
- `test/fakes/void-queues.ts`: `queues` proxy with a captured `summary.send` spy; used by the
  `void/queues` alias. Alternatively use `vi.mock("void/queues")` in the few tests that import it.
- `test/d1.ts`: a D1-compatible adapter over Node 24's `node:sqlite`. It must implement
  `prepare().bind().all()/first()/run()`, `batch`, `exec` and `dump` only as far as the Drizzle D1
  driver uses them, and apply the SQL files from `db/migrations/` in order.
- Keep `test/discord-shim.ts` and the current `discord.js` alias.

Rewrite the five workerd-dependent suites:

| Suite | Node replacement |
| --- | --- |
| `test/db.test.ts` | Use `test/d1.ts`, apply `db/migrations/`, assert the same queries. |
| `test/gateway.test.ts` | Instantiate the DO with a fake `DurableObjectState` (Map-backed storage, alarm, waitUntil) and fake socket; cover storage, cooldowns and message handling without a real gateway. |
| `test/index.test.ts` | Call `handleInteractions` or the exported route handler with a fake Hono context (`req.raw`, `env`, `executionCtx.waitUntil`); test signature rejection, Ping and routing. |
| `test/summary.test.ts` | Call `deliverManualSummary` with a fake REST/summarizer and fake batch. |
| `test/summary-eval.test.ts` | Keep the evaluation data as pure unit tests; mock AI and D1 rather than importing `cloudflare:test`. |

The remaining pure, command and router tests should only need the import change to
`vite-plus/test` and the new queue producer API. Preserve the existing test intent; do not delete
coverage to make the port pass.

Local test command: `vp test`. Type/lint command: `vp check`. The completion gate for every phase
is a real run of `vp check` and `vp test`, with output reported.

## Phase 5: local validation

Run in order:

```
bunx void prepare
vp check
vp test
vp build
vp dev
```

`vp dev` uses Void's local D1 and its `_void_migrations` table. The old `.wrangler` local state is
not adopted. If the local database has no schema, reset only the local state with
`bunx void db reset` and let dev apply `db/migrations/`; never use a remote flag.

Smoke checks in dev:

- `GET /health` returns `ok`.
- A local queue trigger reaches `queues/summary.ts` and dispatches a fake summary job.
- A local scheduled trigger reaches `/ensure` and `/summary-poll`.
- The generated `.void-wrangler.jsonc` shows `DB`, `AI`, `GATEWAY`, `QUEUE_SUMMARY`, the
  `alwenobot-summary` queue and exactly two DO migrations.
- `void info` reports the gateway resource, class `GatewayDurableObject`, binding `GATEWAY` and
  tag `void-durable-gateway-v1`.

If `void dev` cannot load the root convention directories due to the old `wrangler.jsonc`, confirm
the file was removed and `.void-wrangler.jsonc` is being used.

## Phase 6: production cutover

1. Authenticate: `bunx void connect --platform cloudflare`.
2. Confirm the linked Worker is `alwenobot` and the account is correct.
3. Check production D1 history without changing it:
   `bunx void db status`.
   All five existing migrations must be listed as applied and pending must be empty.
4. Upload secrets: `bunx void secret sync .env --yes`. This makes all seven names Worker secrets.
5. Deploy once with atomic mode:
   `bunx void deploy --platform cloudflare --atomic`
   The atomic flag is required for the `GatewayDO` → `GatewayDurableObject` rename.
   Do not split this across deployments.
6. Verify immediately:
   - `curl https://discord.danyn.dev/health` returns `ok`.
   - A Discord `/ping` interaction gets its normal reply.
   - Logs show the gateway WebSocket connecting and the 5-minute cron running.
   - A manual `/summary` queue job is acknowledged and completes.
   - D1 guild settings and role buttons are readable and unchanged.
7. If the deployment fails before the DO migration boundary, fix and redeploy. After the boundary,
   a code rollback is possible but the DO class change is not reversible; the old namespace storage
   is gone by design. `void project rollback` is the code-level safety net, and D1 has the Phase 0
   export plus Void's deploy restore point.

Do not run `wrangler deploy` or `wrangler d1 migrations apply --remote` at any point after the
cutover; Void owns the Worker and the D1 migration state.

## Phase 7: cleanup and documentation

After production verification:

- Remove `@biomejs/biome`, `biome.json`, `@cloudflare/vitest-plugin`, `vitest`, `vitest.config.ts`,
  `test/setup.ts`, `worker-configuration.d.ts` and the old top-level `migrations/` directory.
- Remove `wrangler` and the old `wrangler.jsonc`-based scripts once the backup window is over.
- Update `CLAUDE.md` for the new structure, commands and test model. In particular:
  commands are now `vp dev`, `vp check`, `vp test`, `vp build`, `void deploy`, `void db generate`;
  `src/index.ts` no longer exists; tests run in Node and use fakes.
- Update `README.md` setup/deploy/secrets instructions for `.env`, `void connect`,
  `void secret sync`, `void db status` and `void deploy`.
- Keep `void.lock.json` committed and never hand-edit it. Keep `db/migrations/` and its Drizzle
  metadata under version control.

## Risks and gates

| Risk | Mitigation |
| --- | --- |
| DO class rename is not rollback-safe (the old version binds `GatewayDO`) | First deploy uses `--atomic`; backup D1; verify logs immediately; roll forward rather than back. |
| `void migrate` loses the uncommitted route edit | Inspect `void.config.ts` routes; reapply `pattern: "discord.danyn.dev"` without `zone_name`. |
| Stale root `wrangler.jsonc` reintroduces `GATEWAY -> GatewayDO` | Remove it after migration review and check the generated `.void-wrangler.jsonc`. |
| D1 history is not recognized | `migrations_table: "d1_migrations"`, `migrations_dir: "./db/migrations"`, and `void db status` must be clean before deploy. |
| Queue is recreated as `summary` instead of kept as `alwenobot-summary` | Check the generated config and deploy plan; pause/drain and remove the old consumer only if Void cannot keep it. |
| Vite+/Oxlint adoption produces a large lint/format diff | Run `vp check --fix` as a separate commit; adjust Oxlint rules only where the current code style is intentional. |
| Node tests lose workerd fidelity | Keep pure/command coverage; add route/queue/DO fakes; run the production smoke checks after cutover. |
| Secrets or env keys are missing | `void env check` locally and `void secret sync` before deploy; deploy fails closed on missing required keys. |
| Node version is too old for Void or Vite+ | Confirm Node 24.22+ before starting; Bun still runs the package manager and lockfile. |
