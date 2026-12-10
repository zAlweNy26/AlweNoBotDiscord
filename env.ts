import { defineEnv, string } from "void/env"

export default defineEnv({
  DISCORD_TOKEN: string(),
  YOUTUBE_API_KEY: string().optional(),
  STEAM_API_KEY: string().optional(),
  KLIPY_API_KEY: string().default(""),
})
