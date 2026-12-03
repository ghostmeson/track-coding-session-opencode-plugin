#!/usr/bin/env bun
import React from "react"
import { render } from "ink"
import { App } from "./app.tsx"

const args = process.argv.slice(2)
const location =
  process.env.OPENCODE_MONITOR_LOCATION ??
  (args[0] === "--location" ? args[1] : args[0])

const clientID = process.env.OPENCODE_MONITOR_CLIENT_ID
const instance = render(<App location={location} clientID={clientID} />)
await instance.waitUntilExit()
