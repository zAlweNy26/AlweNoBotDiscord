import { REST } from "discord.js"
import { defineQueue } from "void"
import { handleQueueBatch, type QueuedJob } from "../src/queue"
import { createSummarizer } from "../src/summary"

export const maxBatchSize = 1
export const maxRetries = 3

export default defineQueue<QueuedJob>(async (batch, env) => {
  await handleQueueBatch(batch, {
    rest: new REST({ version: "10" }).setToken(env.DISCORD_TOKEN),
    summarize: createSummarizer(env.AI),
    applicationId: env.DISCORD_APPLICATION_ID,
  })
})
