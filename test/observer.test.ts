import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../src/config.ts"
import { Monitor, type SessionReader, type SessionSummary } from "../src/monitor/observer.ts"
import type { PinStorage } from "../src/monitor/pin.ts"
import { createClock } from "./helpers/clock.ts"
import { event } from "./helpers/events.ts"

function memoryStorage(): PinStorage {
  const values = new Map<string, unknown>()
  return {
    get: async (key) => values.get(key),
    set: async (key, value) => {
      values.set(key, value)
    },
    remove: async (key) => {
      values.delete(key)
    },
  }
}

function sessionReader(entries: SessionSummary[]): SessionReader {
  const sessions = new Map(entries.map((entry) => [entry.id, entry]))
  return {
    get: async ({ sessionID }) => {
      const session = sessions.get(sessionID)
      if (!session) throw new Error("missing")
      return session
    },
  }
}

async function setup(options: { sessions?: SessionSummary[]; onFeed?: () => void } = {}) {
  const clock = createClock()
  const monitor = new Monitor({
    session: sessionReader(options.sessions ?? [{ id: "s1", title: "Build archive" }]),
    storage: memoryStorage(),
    config: defaultConfig,
    now: () => clock.now(),
    onFeed: options.onFeed,
  })
  await monitor.watch("s1", "/project")
  clock.advance(1)
  return { monitor, clock }
}

describe("Monitor event ingestion", () => {
  test("ignores events for unrelated sessions", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "other" }))
    expect(monitor.snapshot().status).toBe("idle")
  })

  test("execution start moves the feed to working", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("tool identity and input are joined by call id", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.tool.input.started", { sessionID: "s1", id: "t1", name: "bash" }))
    monitor.handleEvent(event("session.tool.called", { sessionID: "s1", id: "t1", input: { command: "bun test" } }))
    const tool = monitor.getOpenTools().get("t1")
    expect(tool?.name).toBe("bash")
    expect(tool?.input).toEqual({ command: "bun test" })
    monitor.handleEvent(event("session.tool.success", { sessionID: "s1", id: "t1", content: [] }))
    expect(monitor.getOpenTools().size).toBe(0)
  })

  test("a successful turn waits for input with the last assistant line", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(event("session.text.ended", { sessionID: "s1", text: "Archive creation is ready." }))
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "s1" }))
    const snapshot = monitor.snapshot()
    expect(snapshot.status).toBe("waiting")
    expect(snapshot.attention).toBe("Archive creation is ready.")
  })

  test("a failed turn waits with the error line", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(event("session.execution.failed", { sessionID: "s1", error: { message: "boom" } }))
    const snapshot = monitor.snapshot()
    expect(snapshot.status).toBe("waiting")
    expect(snapshot.attention).toBe("Execution failed: boom")
  })

  test("permission requests wait until replied", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(
      event("permission.asked", {
        sessionID: "s1",
        id: "p1",
        action: "delete",
        resources: ["src/archive"],
      }),
    )
    expect(monitor.snapshot().status).toBe("waiting")
    expect(monitor.snapshot().attention).toBe("Permission: delete src/archive")
    monitor.handleEvent(event("permission.replied", { sessionID: "s1", requestID: "p1" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("forms wait until replied", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(
      event("form.created", {
        sessionID: "s1",
        form: { id: "f1", sessionID: "s1", title: "Choose an archive format" },
      }),
    )
    expect(monitor.snapshot().status).toBe("waiting")
    expect(monitor.snapshot().attention).toBe("Form: Choose an archive format")
    monitor.handleEvent(event("form.replied", { sessionID: "s1", id: "f1" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("tool activity becomes an intent-level step in the feed", async () => {
    const { monitor, clock } = await setup()
    for (const [index, file] of ["a.ts", "b.ts", "c.ts"].entries()) {
      const id = `r${index}`
      monitor.handleEvent(event("session.tool.input.started", { sessionID: "s1", id, name: "read" }))
      monitor.handleEvent(event("session.tool.called", {
        sessionID: "s1",
        id,
        input: { filePath: `src/archive/${file}` },
      }))
      monitor.handleEvent(event("session.tool.success", { sessionID: "s1", id, content: [] }))
      clock.advance(1_000)
    }
    const steps = monitor.snapshot().steps
    expect(steps).toHaveLength(1)
    expect(steps[0]?.label).toBe("Reading archive")
    expect(steps[0]?.files).toHaveLength(3)
    expect(steps[0]?.outcome).toBe("3 files")
  })

  test("a model step is tracked until it ends", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.step.started", { sessionID: "s1", assistantMessageID: "m1" }))
    expect(monitor.getOpenModelStep()?.id).toBe("m1")
    expect(monitor.snapshot().status).toBe("working")
    monitor.handleEvent(event("session.step.ended", { sessionID: "s1", assistantMessageID: "m1" }))
    expect(monitor.getOpenModelStep()).toBeNull()
  })

  test("retry status is working with a retry line", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(
      event("session.status", {
        sessionID: "s1",
        status: { type: "retry", attempt: 2, message: "rate limit", next: 1000 },
      }),
    )
    expect(monitor.snapshot().status).toBe("working")
    expect(monitor.snapshot().attention).toBe("Retrying (attempt 2)")
  })

  test("renaming the watched session updates the label and headline", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.renamed", { sessionID: "s1", title: "Archive export" }))
    expect(monitor.snapshot().session?.title).toBe("Archive export")
    expect(monitor.snapshot().headline).toBe("Archive export")
  })

  test("child sessions are watched once their parent is pinned", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.created", { sessionID: "c1", parentID: "s1" }))
    expect(monitor.isWatched("c1")).toBe(true)
    monitor.handleEvent(event("session.execution.started", { sessionID: "c1" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("deleting the watched session marks it ended and keeps the pin", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.deleted", { sessionID: "s1" }))
    expect(monitor.snapshot().status).toBe("ended")
    expect(monitor.snapshot().pin).toBe("s1")
  })

  test("feed emissions are throttled until flushed", async () => {
    let feeds = 0
    const { monitor } = await setup({ onFeed: () => feeds++ })
    feeds = 0
    monitor.queueFeed(10)
    monitor.queueFeed(10)
    expect(feeds).toBe(0)
    monitor.flushFeed()
    expect(feeds).toBe(1)
    monitor.stop()
  })
})
