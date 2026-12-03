import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../src/config.ts"
import { Monitor, SessionNotFoundError, type SessionReader, type SessionSummary } from "../src/monitor/observer.ts"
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
    expect(storage.values.get("session-monitor/pin")).toMatchObject({ sessionID: "s1", location: "/project" })
  })

  test("watching a second session retargets and clears the old feed", async () => {
    const { monitor } = makeMonitor({
      sessions: [
        { id: "s1", title: "Build archive" },
        { id: "s2", title: "Fix imports" },
      ],
    })
    await monitor.watch("s1", "/project")
    monitor.updateFeed({ headline: "Old headline" })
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

  test("a missing session on load keeps the pin and marks ended", async () => {
    const clock = createClock()
    const storage = memoryStorage()
    storage.values.set("session-monitor/pin", { sessionID: "gone", location: "/project", pinnedAt: 1 })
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
    monitor.updateFeed({ headline: "New headline" })
    expect(monitor.snapshot().revision).toBeGreaterThan(before)
  })
})
