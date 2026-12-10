import { REST, Routes } from "discord.js"
import { commands } from "../src/commands"
import { applyCommandLocalizations } from "../src/lib/localize-commands"
import { commandDescriptionLocalizations } from "../src/locales/descriptions.it"

// Bun loads .env into process.env before running the script.
const { DISCORD_TOKEN: token, DISCORD_APPLICATION_ID: applicationId, DISCORD_GUILD_ID: guildId } = process.env

if (!token || !applicationId) {
  console.error("Set DISCORD_TOKEN and DISCORD_APPLICATION_ID in .env")
  process.exit(1)
}

const body = commands.map((command) => command.data.toJSON())
applyCommandLocalizations(body, commandDescriptionLocalizations)

const rest = new REST({ version: "10" }).setToken(token)
if (guildId) {
  await rest.put(Routes.applicationGuildCommands(applicationId, guildId), { body })
  console.log(`Registered ${body.length} commands in guild ${guildId}.`)
} else {
  await rest.put(Routes.applicationCommands(applicationId), { body })
  console.log(`Registered ${body.length} global commands.`)
}
