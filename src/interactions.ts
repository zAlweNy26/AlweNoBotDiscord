import { type APIInteraction, InteractionType, REST } from "discord.js"
import type { AppEnv } from "./app-env"
import { createTranslator } from "./lib/i18n"
import { ephemeralError } from "./respond"
import { routeInteraction } from "./router"
import { verifyDiscordSignature } from "./verify"

export async function handleInteractions(request: Request, env: AppEnv, ctx: Pick<ExecutionContext, "waitUntil">) {
  const body = await request.text()
  if (
    !(await verifyDiscordSignature({
      publicKeyHex: env.DISCORD_PUBLIC_KEY,
      signatureHex: request.headers.get("X-Signature-Ed25519"),
      timestamp: request.headers.get("X-Signature-Timestamp"),
      body,
    }))
  ) {
    return new Response("Invalid signature", { status: 401 })
  }

  const interaction = JSON.parse(body) as APIInteraction
  if (interaction.type === InteractionType.Ping) {
    return Response.json({ type: 1 })
  }

  try {
    return Response.json(
      await routeInteraction(interaction, {
        env,
        rest: new REST({ version: "10" }).setToken(env.DISCORD_TOKEN),
        waitUntil: (promise) => ctx.waitUntil(promise),
      }),
    )
  } catch (error) {
    console.error("Interaction handling failed", error)
    const t = createTranslator(interaction.locale)
    return Response.json(ephemeralError(t(($) => $.common.interactionError)))
  }
}
