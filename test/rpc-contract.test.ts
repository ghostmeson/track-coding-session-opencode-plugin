import { describe, expect, test } from "bun:test"
import { MonitorRpc } from "../src/rpc.ts"

describe("MonitorRpc", () => {
  test("the feed schema carries the brief, milestones, and notices without a headline", () => {
    const schema = MonitorRpc.methods.watch.output as unknown as {
      properties: Record<string, unknown>
      required: string[]
    }
    expect(schema.properties.brief).toBeDefined()
    expect(schema.properties.milestones).toBeDefined()
    expect(schema.properties.notices).toBeDefined()
    expect(schema.properties.headline).toBeUndefined()
    expect(schema.required).toContain("brief")
    expect(schema.required).toContain("milestones")
    expect(schema.required).toContain("notices")
    expect(schema.required).not.toContain("headline")
  })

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
