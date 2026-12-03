#!/usr/bin/env bun
import { render } from "ink"
import { App } from "./app.tsx"
import { resolveLocation } from "./location.ts"

const location = resolveLocation(process.env, process.argv.slice(2))

const clientID = process.env.OPENCODE_MONITOR_CLIENT_ID
const instance = render(<App location={location} clientID={clientID} />)
await instance.waitUntilExit()
