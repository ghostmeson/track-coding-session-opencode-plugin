import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../src/config.ts"
import { Monitor, SessionNotFoundError, type SessionReader, type SessionSummary } from "../src/monitor/observer.ts"
import { PIN_KEY } from "../src/monitor/pin.ts"
import type { PinStorage } from "../src/monitor/pin.ts"
import { createClock } from "./helpers/clock.ts"

function memoryStorage(): PinStorage & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>()
  return {
    values,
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
    list: async (input) => ({
      data: entries.filter((entry) => !input?.parentID || entry.parentID === input.parentID),
      cursor: null,
    }),
  }
}

function makeMonitor(options: { sessions?: SessionSummary[]; clock?: ReturnType<typeof createClock> } = {}) {
  const clock = options.clock ?? createClock()
  const storage = memoryStorage()
  const monitor = new Monitor({
    session: sessionReader(options.sessions ?? [{ id: "s1", title: "Build archive" }]),
    storage,
    config: defaultConfig,
    now: () => clock.now(),
  })
  return { monitor, storage, clock }
}

describe("Monitor pin and presence", () => {
  test("watch stores the pin and returns the session snapshot", async () => {
    const { monitor, storage } = makeMonitor()
    const snapshot = await monitor.watch("s1", "/project")
    expect(snapshot.pin).toBe("s1")
    expect(snapshot.location).toBe("/project")
    expect(snapshot.session).toEqual({ id: "s1", title: "Build archive" })
    expect(snapshot.status).toBe("idle")
    expect(storage.values.get(PIN_KEY)).toMatchObject({ sessionID: "s1", location: "/project" })
  })

  test("re-watching the same session preserves its timeline", async () => {
    const { monitor } = makeMonitor()
    await monitor.watch("s1", "/project")
    monitor.handleEvent({
      type: "session.tool.input.started",
      data: { sessionID: "s1", id: "r1", name: "read" },
      created: 1_000_001,
    })
    monitor.handleEvent({
      type: "session.tool.called",
      data: { sessionID: "s1", id: "r1", input: { filePath: "src/archive/a.ts" } },
      created: 1_000_002,
    })
    expect(monitor.snapshot().steps).toHaveLength(1)
    const snapshot = await monitor.watch("s1", "/project")
    expect(snapshot.steps).toHaveLength(1)
  })

  test("watching a second session retargets and clears the old feed", async () => {
    const { monitor } = makeMonitor({
      sessions: [
        { id: "s1", title: "Build archive" },
        { id: "s2", title: "Fix imports" },
      ],
    })
    await monitor.watch("s1", "/project")
    const snapshot = await monitor.watch("s2", "/project")
    expect(snapshot.pin).toBe("s2")
    expect(snapshot.session?.title).toBe("Fix imports")
    expect(snapshot.headline).toBe("Fix imports")
    expect(snapshot.steps).toEqual([])
  })

  test("unwatch clears the pin and storage", async () => {
    const { monitor, storage } = makeMonitor()
    await monitor.watch("s1", "/project")
    await monitor.unwatch()
    expect(monitor.snapshot().pin).toBeNull()
    expect(storage.values.size).toBe(0)
  })

  test("watching a missing session fails with SessionNotFoundError", async () => {
    const { monitor } = makeMonitor()
    await expect(monitor.watch("missing", "/project")).rejects.toBeInstanceOf(SessionNotFoundError)
  })

  test("a stored pin restores the session on load", async () => {
    const clock = createClock()
    const storage = memoryStorage()
    storage.values.set(PIN_KEY, { sessionID: "s1", location: "/project", pinnedAt: 1 })
    const monitor = new Monitor({
      session: sessionReader([{ id: "s1", title: "Build archive" }]),
      storage,
      config: defaultConfig,
      now: () => clock.now(),
    })
    const snapshot = await monitor.load()
    expect(snapshot.pin).toBe("s1")
    expect(snapshot.location).toBe("/project")
    expect(snapshot.session?.title).toBe("Build archive")
    expect(snapshot.status).toBe("idle")
    expect(snapshot.revision).toBeGreaterThan(0)
  })

  test("a missing session on load keeps the pin and marks ended", async () => {
    const clock = createClock()
    const storage = memoryStorage()
    storage.values.set(PIN_KEY, { sessionID: "gone", location: "/project", pinnedAt: 1 })
    const monitor = new Monitor({
      session: sessionReader([]),
      storage,
      config: defaultConfig,
      now: () => clock.now(),
    })
    const snapshot = await monitor.load()
    expect(snapshot.pin).toBe("gone")
    expect(snapshot.status).toBe("ended")
    expect(snapshot.attention).toBe("Session ended")
  })

  test("presence tracks the oldest attached client as primary", async () => {
    const { monitor, clock } = makeMonitor()
    expect(monitor.attach("a")).toEqual({ primary: true })
    clock.advance(10)
    expect(monitor.attach("b")).toEqual({ primary: false })
    const snapshot = monitor.snapshot()
    expect(snapshot.dashboardAttached).toBe(true)
    expect(snapshot.primaryClientID).toBe("a")
    monitor.detach("a")
    expect(monitor.snapshot().primaryClientID).toBe("b")
  })

  test("an expired presence lease is pruned", async () => {
    const { monitor, clock } = makeMonitor()
    monitor.attach("a")
    clock.advance(31_000)
    expect(monitor.snapshot().dashboardAttached).toBe(false)
  })

  test("a heartbeat re-registers an expired dashboard lease", async () => {
    const { monitor, clock } = makeMonitor()
    monitor.attach("a")
    clock.advance(31_000)
    expect(monitor.snapshot().dashboardAttached).toBe(false)
    monitor.heartbeat("a")
    expect(monitor.snapshot().dashboardAttached).toBe(true)
    expect(monitor.snapshot().primaryClientID).toBe("a")
  })

  test("focus requires a positive signal from the watched route or dashboard", async () => {
    const { monitor } = makeMonitor()
    await monitor.watch("s1", "/project")
    monitor.focus({ source: "session", sessionID: "s1", focused: false })
    expect(monitor.hasPositiveFocus()).toBe(false)
    monitor.focus({ source: "session", sessionID: "s1", focused: true })
    expect(monitor.hasPositiveFocus()).toBe(true)
    monitor.focus({ source: "session", sessionID: "s1", focused: false })
    monitor.focus({ source: "dashboard", clientID: "a", focused: true })
    expect(monitor.hasPositiveFocus()).toBe(true)
  })

  test("feed revisions increase on emitted changes", async () => {
    const { monitor } = makeMonitor()
    await monitor.watch("s1", "/project")
    const before = monitor.snapshot().revision
    monitor.attach("dashboard")
    expect(monitor.snapshot().revision).toBeGreaterThan(before)
  })
})
