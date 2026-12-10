import type { CloudEnv } from "void/handler"

declare module "void/handler" {
  // Plain vars from void.config.ts; Void types env.ts keys but not worker.vars.
  interface CloudBindings {
    DISCORD_APPLICATION_ID: string
    DISCORD_PUBLIC_KEY: string
    OWNER_ID: string
  }
}

export type AppEnv = CloudEnv["Bindings"]
