#!/usr/bin/env bun
import { resolveLocation } from "./location.ts"
import { StreamingDashboard } from "./stream.ts"

const location = resolveLocation(process.env, process.argv.slice(2))
const clientID = process.env.OPENCODE_MONITOR_CLIENT_ID
const dashboard = new StreamingDashboard({ location, clientID })
await dashboard.run()
