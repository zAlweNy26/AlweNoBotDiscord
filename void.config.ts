import { defineConfig } from "void/config"

export default defineConfig({
  worker: {
    compatibility_date: "2026-08-22",
    compatibility_flags: ["nodejs_compat"],
    // Public identifiers, not secrets: kept as plain vars like the Wrangler config had them.
    vars: {
      DISCORD_APPLICATION_ID: "389455294025039872",
      DISCORD_PUBLIC_KEY: "9a3cfc4c5c656530192f622f69118a8f8ff65dae6d4d6a773c4bde48eba70c46",
      OWNER_ID: "174602707791904769",
    },
  },
  cloudflare: {
    name: "alwenobot",
    routes: [{ pattern: "discord.danyn.dev", custom_domain: true }],
    d1_databases: [
      {
        binding: "DB",
        database_name: "alwenobot",
        database_id: "8cc75a4b-c389-4a4d-8676-0e8469b889a1",
        migrations_dir: "./db/migrations",
        migrations_table: "d1_migrations",
      },
    ],
    // v1 is the tag already deployed by Wrangler; the GatewayDO -> GatewayDurableObject swap resets its storage.
    migrations: [
      { tag: "v1", new_sqlite_classes: ["GatewayDO"] },
      {
        tag: "void-durable-gateway-v1",
        new_sqlite_classes: ["GatewayDurableObject"],
        deleted_classes: ["GatewayDO"],
      },
    ],
    workers_dev: false,
    preview_urls: false,
    observability: {
      logs: {
        enabled: true,
        head_sampling_rate: 1,
        invocation_logs: true,
        persist: true,
      },
      traces: {
        enabled: false,
        head_sampling_rate: 1,
        persist: true,
      },
    },
  },
})
