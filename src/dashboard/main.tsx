#!/usr/bin/env bun
import { render } from "ink"
import { App } from "./app.tsx"
import { resolveLocation } from "./location.ts"

const location = resolveLocation(process.env, process.argv.slice(2))

// Terminal.app echoes the command that opened this window. Start the
// dashboard from a clean screen so the first thing the user sees is the feed.
process.stdout.write("\x1b[2J\x1b[H")

const clientID = process.env.OPENCODE_MONITOR_CLIENT_ID
const instance = render(<App location={location} clientID={clientID} />)
await instance.waitUntilExit()
