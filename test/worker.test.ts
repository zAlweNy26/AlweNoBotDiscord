import type { AppEnv } from "../src/app-env"
import {
  type APIChatInputApplicationCommandInteraction,
  InteractionResponseType,
  PermissionFlagsBits,
  type REST,
} from "discord.js"
import { describe, expect, it, vi } from "vite-plus/test"
import { GET } from "../routes/health"
import { summaryCommand } from "../src/commands/summary"
import { handleInteractions } from "../src/interactions"
import { createTranslator } from "../src/lib/i18n"
import { handleQueueBatch, type QueuedJob } from "../src/queue"
import { ephemeralEmbed, ephemeralError, SUCCESS_COLOR } from "../src/respond"
import type { ManualSummaryDeps } from "../src/summary"
import { createTestD1 } from "./d1"

const summaryQueue = vi.hoisted(() => ({ send: vi.fn(async () => {}) }))
vi.mock("void/queues", () => ({ queues: { summary: summaryQueue } }))

const env = { DB: await createTestD1() } as unknown as AppEnv

function createDeps(options: { patchFails?: boolean } = {}): ManualSummaryDeps {
  const rest = {
    get: vi.fn(async () => [
      {
        id: "1",
        content: "hello",
        timestamp: "2026-01-01T10:00:00.000Z",
        author: { id: "1", username: "user" },
      },
    ]),
    patch: vi.fn(async () => {
      if (options.patchFails) {
        throw new Error("patch failed")
      }
      return {}
    }),
  } as unknown as REST
  return { rest, summarize: vi.fn(async () => "riassunto"), applicationId: "app" }
}

function createBatch(
  body: QueuedJob = { kind: "summary", guildId: "guild", channelId: "channel", needed: 10, token: "token" },
) {
  return { messages: [{ body, ack: vi.fn(), retry: vi.fn() }] as const }
}

function toHex(bytes: Uint8Array) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

async function signedRequest(body: string) {
  const keyPair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair
  const timestamp = `${Math.floor(Date.now() / 1000)}`
  const signature = await crypto.subtle.sign(
    { name: "Ed25519" },
    keyPair.privateKey,
    new TextEncoder().encode(timestamp + body),
  )
  const publicKey = (await crypto.subtle.exportKey("raw", keyPair.publicKey)) as ArrayBuffer
  const request = new Request("https://example.com/interactions", {
    method: "POST",
    headers: { "X-Signature-Ed25519": toHex(new Uint8Array(signature)), "X-Signature-Timestamp": timestamp },
    body,
  })
  return { request, publicKeyHex: toHex(new Uint8Array(publicKey)) }
}

describe("worker", () => {
  it("responds to /health", async () => {
    const response = (await GET({} as never)) as Response
    expect(response.status).toBe(200)
    expect(await response.text()).toBe("ok")
  })

  it("rejects interactions whose signature does not match the public key", async () => {
    const { request } = await signedRequest(JSON.stringify({ type: 1 }))
    const other = await signedRequest("{}")
    const waitUntil = vi.fn()

    const response = await handleInteractions(request, { DISCORD_PUBLIC_KEY: other.publicKeyHex } as AppEnv, {
      waitUntil,
    })

    expect(response.status).toBe(401)
  })

  it("answers a signed ping with a pong", async () => {
    const { request, publicKeyHex } = await signedRequest(JSON.stringify({ type: 1 }))

    const response = await handleInteractions(request, { DISCORD_PUBLIC_KEY: publicKeyHex } as AppEnv, {
      waitUntil: vi.fn(),
    })

    expect(await response.json()).toEqual({ type: 1 })
  })
})

describe("summary manual command", () => {
  it("queues the summary through the configured queue binding", async () => {
    const response = await summaryCommand.execute({
      env,
      t: createTranslator("en"),
      locale: "en",
      rest: {} as unknown as REST,
      interaction: {
        guild_id: "guild",
        channel_id: "channel",
        token: "token",
        data: {
          name: "summary",
          type: 1,
          options: [
            {
              type: 1,
              name: "manual",
              options: [{ type: 4, name: "messages", value: 10 }],
            },
          ],
        },
      } as unknown as APIChatInputApplicationCommandInteraction,
      waitUntil: vi.fn(),
    })

    expect(response.type).toBe(InteractionResponseType.DeferredChannelMessageWithSource)
    expect(summaryQueue.send).toHaveBeenCalledWith(expect.objectContaining({ kind: "summary", needed: 10 }))
  })
})

describe("summary command permissions", () => {
  function createInteraction(subcommand: string, permissions?: string) {
    return {
      guild_id: "guild",
      channel_id: "channel",
      token: "token",
      member: { user: { id: "1" }, permissions },
      data: { name: "summary", type: 1, options: [{ type: 1, name: subcommand }] },
    } as unknown as APIChatInputApplicationCommandInteraction
  }

  it("rejects management subcommands for members without Manage Server", async () => {
    const response = await summaryCommand.execute({
      env,
      t: createTranslator("en"),
      locale: "en",
      rest: {} as unknown as REST,
      interaction: createInteraction("list", "0"),
      waitUntil: vi.fn(),
    })

    expect(response).toEqual(ephemeralError("You need the **Manage Server** permission to configure summaries."))
  })

  it("allows management subcommands for members with Manage Server", async () => {
    const response = await summaryCommand.execute({
      env,
      t: createTranslator("en"),
      locale: "en",
      rest: {} as unknown as REST,
      interaction: createInteraction("list", PermissionFlagsBits.ManageGuild.toString()),
      waitUntil: vi.fn(),
    })

    expect(response).toEqual(ephemeralEmbed({ color: SUCCESS_COLOR, description: "No summarization configured." }))
  })
})

describe("handleQueueBatch", () => {
  it("acks messages that were delivered", async () => {
    const batch = createBatch()

    await handleQueueBatch(batch, createDeps())

    expect(batch.messages[0].ack).toHaveBeenCalledOnce()
    expect(batch.messages[0].retry).not.toHaveBeenCalled()
  })

  it("retries messages whose delivery failed", async () => {
    const batch = createBatch()

    await handleQueueBatch(batch, createDeps({ patchFails: true }))

    expect(batch.messages[0].retry).toHaveBeenCalledOnce()
    expect(batch.messages[0].ack).not.toHaveBeenCalled()
  })

  it("routes activity jobs to the activity worker instead of the summarizer", async () => {
    const patched: { embeds: { title?: string }[] }[] = []
    const rest = {
      get: vi.fn(async () => [
        {
          id: "1",
          content: "ciao",
          timestamp: new Date().toISOString(),
          author: { id: "10", username: "user" },
        },
      ]),
      patch: vi.fn(async (_route: string, body: { body: { embeds: { title?: string }[] } }) => {
        patched.push(body.body)
        return {}
      }),
    } as unknown as REST
    const summarize = vi.fn(async () => "riassunto")
    const batch = createBatch({ kind: "activity", channelId: "channel", token: "token", locale: "en" })

    await handleQueueBatch(batch, { rest, summarize, applicationId: "app" })

    expect(batch.messages[0].ack).toHaveBeenCalledOnce()
    expect(summarize).not.toHaveBeenCalled()
    expect(patched[0]?.embeds[0]?.title).toBe("📊 Most active users")
  })
})
