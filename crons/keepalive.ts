import { defineScheduled } from "void"
import Gateway from "../durable-objects/gateway"

export const cron = "*/5 * * * *"

export default defineScheduled(async () => {
  const stub = Gateway.get("main")
  await stub.fetch("https://gateway.internal/ensure")
  await stub.fetch("https://gateway.internal/summary-poll")
})
