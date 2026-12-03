import { describe, expect, test } from "bun:test"
import { MonitorRpc } from "../src/rpc.ts"

describe("MonitorRpc", () => {
  test("exposes the watch, state, focus, and presence methods", () => {
    expect(MonitorRpc.id).toBe("session-monitor")
    expect(Object.keys(MonitorRpc.methods).sort()).toEqual([
      "attach",
      "detach",
      "focus",
      "heartbeat",
      "state",
      "unwatch",
      "watch",
    ])
    expect(Object.keys(MonitorRpc.events).sort()).toEqual(["alert", "feed.updated"])
  })
})
