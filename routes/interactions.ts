import { defineHandler } from "void"
import { handleInteractions } from "../src/interactions"

export const POST = defineHandler((c) => handleInteractions(c.req.raw, c.env, c.executionCtx))
