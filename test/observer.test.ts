import { describe, expect, test } from "bun:test"
import { defaultConfig, type MonitorConfig } from "../src/config.ts"
import { Monitor, type SessionSummary } from "../src/monitor/observer.ts"
import { createClock } from "./helpers/clock.ts"
import { event } from "./helpers/events.ts"
import { memoryStorage, sessionReader } from "./helpers/fakes.ts"

function fakeEvidence(): import("../src/monitor/observer.ts").MonitorEvidence {
  return {
    history: async (_sessionID, revision) => ({
      messages: [
        { id: "u1", at: 1, role: "user", text: "Implement docs/plans/vita.md", files: [] },
        {
          id: "a1",
          at: 2,
          role: "assistant",
          text: "U1 Archive core is committed (abc1234). U2 ZIP writer is in flight.",
          files: [],
        },
      ],
      compactionBoundary: null,
      evidenceRevision: revision,
    }),
    plan: async (_input, revision) => ({
      path: "docs/plans/vita.md",
      units: [
        { id: "U1", title: "Archive core", files: ["src/archive.ts"], done: false },
        { id: "U2", title: "ZIP writer", files: ["src/zip.ts"], done: false },
      ],
      evidenceRevision: revision,
      notice: null,
    }),
    commits: async (_input, revision) => ({
      commits: [{ hash: "abc1234", subject: "U1 Archive core", at: 2, files: ["src/archive.ts"] }],
      evidenceRevision: revision,
      notice: null,
    }),
  }
}

async function setup(
  options: {
    sessions?: SessionSummary[]
    onFeed?: (feed: import("../src/rpc.ts").FeedSnapshot) => void
    onAlert?: (alert: import("../src/rpc.ts").FeedAlert) => void
    generate?: import("../src/monitor/brief.ts").TextGenerator
    evidence?: import("../src/monitor/observer.ts").MonitorEvidence
    readTimeoutMs?: number
    config?: Partial<MonitorConfig>
  } = {},
) {
  const clock = createClock()
  const monitor = new Monitor({
    session: sessionReader(options.sessions ?? [{ id: "s1", title: "Build archive" }]),
    storage: memoryStorage(),
    config: { ...defaultConfig, ...options.config },
    now: () => clock.now(),
    onFeed: options.onFeed,
    onAlert: options.onAlert,
    generate: options.generate,
    evidence: options.evidence,
    readTimeoutMs: options.readTimeoutMs,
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
    expect(monitor.snapshot().steps[0]).toMatchObject({ label: "Running tests", hint: "bun test" })
    monitor.handleEvent(event("session.tool.success", { sessionID: "s1", id: "t1", content: [] }))
    expect(monitor.snapshot().steps[0]?.outcome).toBe("passed")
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
    expect(monitor.snapshot().status).toBe("working")
    monitor.handleEvent(event("session.step.ended", { sessionID: "s1", assistantMessageID: "m1" }))
    expect(monitor.snapshot().status).toBe("idle")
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

  test("renaming the watched session updates the label", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.renamed", { sessionID: "s1", title: "Archive export" }))
    expect(monitor.snapshot().session?.title).toBe("Archive export")
  })

  test("child sessions are watched once their parent is pinned", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.created", { sessionID: "c1", parentID: "s1" }))
    monitor.handleEvent(event("session.execution.started", { sessionID: "c1" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("pre-existing active children are adopted as delegated work", async () => {
    const { monitor } = await setup({
      sessions: [
        { id: "s1", title: "PS Vita FTP client and file manager", time: { busy: 999_000, idle: 1_000_000 } },
        { id: "c1", parentID: "s1", title: "Implement U5 ZIP writer", time: { busy: 1_000_000 } },
        { id: "c2", parentID: "s1", title: "Implement U7 lane arbiter", time: { busy: 999_500 } },
      ],
    })
    const snapshot = monitor.snapshot()
    expect(snapshot.status).toBe("working")
    expect(snapshot.attention).toBe("2 delegated sessions working")
    expect(snapshot.steps.filter((step) => step.delegated)).toHaveLength(2)
    expect(snapshot.steps[0]).toMatchObject({ label: "Delegating work", hint: "Implement U5 ZIP writer" })
  })

  test("a known child that starts later gets a delegated step and outcome", async () => {
    const { monitor } = await setup({
      sessions: [
        { id: "s1", title: "Build archive" },
        { id: "c1", parentID: "s1", title: "Late task", time: { busy: 1, idle: 2 } },
      ],
    })
    expect(monitor.snapshot().steps).toHaveLength(0)
    monitor.handleEvent(event("session.execution.started", { sessionID: "c1" }))
    expect(monitor.snapshot().status).toBe("working")
    expect(monitor.snapshot().steps[0]).toMatchObject({
      label: "Delegating work",
      hint: "Late task",
      delegated: true,
    })
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "c1" }))
    expect(monitor.snapshot().steps[0]?.outcome).not.toBe("finished")
    monitor.handleIdle("c1", [])
    expect(monitor.snapshot().steps[0]?.outcome).toBe("finished")
  })

  test("reasoning output marks the pinned session busy", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.reasoning.delta", { sessionID: "s1", delta: "working through it" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("a pinned session that is already busy starts working", async () => {
    const { monitor } = await setup({
      sessions: [{ id: "s1", title: "Build archive", time: { busy: 999_000, idle: 1_000_000 } }],
    })
    expect(monitor.snapshot().status).toBe("idle")
    const active = await setup({
      sessions: [{ id: "s1", title: "Build archive", time: { busy: 1_000_000 } }],
    })
    expect(active.monitor.snapshot().status).toBe("working")
  })

  test("deleting the watched session marks it ended and keeps the pin", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.deleted", { sessionID: "s1" }))
    expect(monitor.snapshot().status).toBe("ended")
    expect(monitor.snapshot().pin).toBe("s1")
    expect(
      monitor.snapshot().milestones.some(
        (milestone) => milestone.kind === "attention" && milestone.label === "Session ended",
      ),
    ).toBe(true)
  })

  test("re-watching the same session while a read is in flight starts a fresh read", async () => {
    let release: (value: import("../src/monitor/types.ts").HistoryRead) => void = () => {}
    const gate = new Promise<import("../src/monitor/types.ts").HistoryRead>((resolve) => {
      release = resolve
    })
    let calls = 0
    let ready: () => void = () => {}
    const settled = new Promise<void>((resolve) => {
      ready = resolve
    })
    const { monitor } = await setup({
      evidence: {
        history: (_sessionID, revision) => {
          calls += 1
          if (calls === 1) return gate
          return Promise.resolve({
            messages: [
              { id: "u2", at: 2, role: "user", text: "Second read task", files: [] },
            ],
            compactionBoundary: null,
            evidenceRevision: revision,
          })
        },
        plan: async (_input, revision) => ({
          path: null,
          units: [],
          evidenceRevision: revision,
          notice: null,
        }),
        commits: async (_input, revision) => ({
          commits: [],
          evidenceRevision: revision,
          notice: null,
        }),
      },
      onFeed: (feed) => {
        if (feed.brief.now.text === "Second read task") ready()
      },
    })
    await monitor.watch("s1", "/project")
    await Promise.race([
      settled,
      new Promise<void>((_, reject) => setTimeout(() => reject(new Error("fresh read did not arrive")), 500)),
    ])
    release({
      messages: [{ id: "u1", at: 1, role: "user", text: "First read task", files: [] }],
      compactionBoundary: null,
      evidenceRevision: 1,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(monitor.snapshot().brief.now.text).toBe("Second read task")
  })

  test("live updates keep the evidence revision captured at read time", async () => {
    let ready: () => void = () => {}
    const settled = new Promise<void>((resolve) => {
      ready = resolve
    })
    const { monitor } = await setup({
      evidence: fakeEvidence(),
      onFeed: (feed) => {
        if (feed.brief.now.mode !== "reading") ready()
      },
    })
    await settled
    const revision = monitor.snapshot().brief.now.evidenceRevision
    monitor.handleEvent(event("session.tool.input.started", { sessionID: "s1", id: "e1", name: "edit" }))
    monitor.handleEvent(
      event("session.tool.called", { sessionID: "s1", id: "e1", input: { filePath: "src/zip.ts" } }),
    )
    expect(monitor.snapshot().brief.now.evidenceRevision).toBe(revision)
  })

  test("a commit discovered after the pin appears as a live milestone", async () => {
    const commits: import("../src/monitor/types.ts").Commit[] = []
    let ready: () => void = () => {}
    const milestone = new Promise<void>((resolve) => {
      ready = resolve
    })
    const { monitor } = await setup({
      evidence: {
        history: async (_sessionID, revision) => ({
          messages: [],
          compactionBoundary: null,
          evidenceRevision: revision,
        }),
        plan: async (_input, revision) => ({
          path: "docs/plans/archive.md",
          units: [{ id: "U1", title: "Archive core", files: ["src/archive.ts"], done: false }],
          evidenceRevision: revision,
          notice: null,
        }),
        commits: async (_input, revision) => ({
          commits,
          evidenceRevision: revision,
          notice: null,
        }),
      },
      onFeed: (feed) => {
        if (feed.milestones.some((item) => item.kind === "commit")) ready()
      },
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    commits.push({ hash: "abc9999", subject: "U1 Archive core", at: 3, files: ["src/archive.ts"] })
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    await Promise.race([
      milestone,
      new Promise<void>((_, reject) => setTimeout(() => reject(new Error("commit milestone missing")), 500)),
    ])
    expect(
      monitor.snapshot().milestones.some(
        (item) => item.kind === "commit" && item.label.includes("Archive core"),
      ),
    ).toBe(true)
  })

  test("a hung evidence read times out, keeps the previous brief, and reports degradation", async () => {
    let historyCalls = 0
    let noticed: () => void = () => {}
    const degraded = new Promise<void>((resolve) => {
      noticed = resolve
    })
    let briefReady: () => void = () => {}
    const firstBrief = new Promise<void>((resolve) => {
      briefReady = resolve
    })
    const { monitor } = await setup({
      readTimeoutMs: 10,
      evidence: {
        history: () => {
          historyCalls += 1
          if (historyCalls === 1) {
            return Promise.resolve({
              messages: [],
              compactionBoundary: null,
              evidenceRevision: 1,
            })
          }
          return new Promise(() => {})
        },
        plan: async (_input, revision) => ({
          path: "docs/plans/archive.md",
          units: [{ id: "U1", title: "Archive core", files: ["src/archive.ts"], done: false }],
          evidenceRevision: revision,
          notice: null,
        }),
        commits: async (_input, revision) => ({
          commits: [],
          evidenceRevision: revision,
          notice: null,
        }),
      },
      onFeed: (feed) => {
        if (feed.brief.next.text.includes("U1")) briefReady()
        if (feed.notices.some((notice) => notice.id === "degraded-history")) noticed()
      },
    })
    await firstBrief
    await new Promise((resolve) => setTimeout(resolve, 0))
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    await Promise.race([
      degraded,
      new Promise<void>((_, reject) => setTimeout(() => reject(new Error("timeout notice missing")), 500)),
    ])
    expect(monitor.snapshot().brief.next.text).toContain("U1")
    monitor.stop()
  })

  test("a failed history read degrades instead of hanging on the reading placeholder", async () => {
    let ready: () => void = () => {}
    const settled = new Promise<void>((resolve) => {
      ready = resolve
    })
    const { monitor } = await setup({
      evidence: {
        history: async () => {
          throw new Error("context unavailable")
        },
        plan: async (_input, revision) => ({
          path: null,
          units: [],
          evidenceRevision: revision,
          notice: null,
        }),
        commits: async (_input, revision) => ({
          commits: [],
          evidenceRevision: revision,
          notice: null,
        }),
      },
      onFeed: (feed) => {
        if (feed.notices.some((notice) => notice.id === "degraded-history")) ready()
      },
    })
    await settled
    expect(monitor.snapshot().brief.now.text).toBe("No active unit")
    expect(monitor.snapshot().notices.some((notice) => notice.id === "degraded-history")).toBe(true)
  })

  test("unwatch invalidates an in-flight evidence read", async () => {
    let release: (value: import("../src/monitor/types.ts").HistoryRead) => void = () => {}
    const gate = new Promise<import("../src/monitor/types.ts").HistoryRead>((resolve) => {
      release = resolve
    })
    const { monitor } = await setup({
      evidence: {
        history: () => gate,
        plan: async (_input, revision) => ({
          path: null,
          units: [],
          evidenceRevision: revision,
          notice: null,
        }),
        commits: async (_input, revision) => ({
          commits: [],
          evidenceRevision: revision,
          notice: null,
        }),
      },
    })
    await monitor.unwatch()
    release({
      messages: [{ id: "stale", at: 1, role: "user", text: "Stale task", files: [] }],
      compactionBoundary: null,
      evidenceRevision: 1,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(monitor.snapshot().pin).toBeNull()
    expect(monitor.snapshot().brief.now.text).not.toContain("Stale")
  })

  test("pinning lists the root child page once", async () => {
    const calls: Array<{ parentID?: string | null }> = []
    const base = sessionReader([
      { id: "s1", title: "Build archive" },
      { id: "c1", parentID: "s1", title: "Implement U2" },
    ])
    const monitor = new Monitor({
      session: {
        get: base.get,
        list: async (input) => {
          calls.push(input ?? {})
          return base.list!(input)
        },
      },
      storage: memoryStorage(),
      config: defaultConfig,
      now: () => 1_000_000,
    })
    await monitor.watch("s1", "/project")
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls.filter((input) => input.parentID === "s1")).toHaveLength(1)
  })

  test("a busy session with no open work stalls after the threshold", async () => {
    const alerts: string[] = []
    const { monitor, clock } = await setup({ onAlert: (alert) => alerts.push(alert.state) })
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    clock.advance(180_000)
    monitor.tick()
    expect(monitor.snapshot().status).toBe("stalled")
    expect(alerts).toEqual(["stalled"])
    monitor.handleEvent(event("session.text.delta", { sessionID: "s1" }, clock.now()))
    monitor.tick()
    expect(monitor.snapshot().status).toBe("working")
  })

  test("a long-running command stays running past the stall threshold", async () => {
    const { monitor, clock } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(event("session.tool.input.started", { sessionID: "s1", id: "c1", name: "bash" }))
    monitor.handleEvent(
      event("session.tool.called", { sessionID: "s1", id: "c1", input: { command: "bun run build" } }),
    )
    clock.advance(300_000)
    monitor.tick()
    expect(monitor.snapshot().status).toBe("working")
    monitor.handleEvent(event("session.tool.success", { sessionID: "s1", id: "c1", content: [] }))
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "s1" }))
    expect(monitor.snapshot().status).toBe("waiting")
  })

  test("three identical failures produce one loop alert", async () => {
    const alerts: string[] = []
    const { monitor } = await setup({ onAlert: (alert) => alerts.push(alert.state) })
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    for (let index = 0; index < 3; index++) {
      const id = `c${index}`
      monitor.handleEvent(event("session.tool.input.started", { sessionID: "s1", id, name: "bash" }))
      monitor.handleEvent(
        event("session.tool.called", { sessionID: "s1", id, input: { command: "bun test" } }),
      )
      monitor.handleEvent(event("session.tool.failed", { sessionID: "s1", id, error: { message: "failed" } }))
    }
    expect(monitor.snapshot().status).toBe("looping")
    expect(monitor.snapshot().attention).toContain("Repeated failure 3x")
    expect(alerts).toEqual(["looping"])
  })

  test("an expired dashboard lease stops suppressing alerts", async () => {
    const alerts: string[] = []
    const { monitor, clock } = await setup({ onAlert: (alert) => alerts.push(alert.state) })
    monitor.attach("dashboard")
    monitor.focus({ source: "dashboard", clientID: "dashboard", focused: true })
    clock.advance(31_000)
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(
      event("permission.asked", { sessionID: "s1", id: "p1", action: "delete", resources: ["src/archive"] }),
    )
    expect(alerts).toEqual(["waiting"])
  })

  test("a child created before the pin is adopted when the session is watched", async () => {
    const { monitor } = await setup()
    await monitor.unwatch()
    monitor.handleEvent(event("session.created", { sessionID: "c1", parentID: "s1" }))
    await monitor.watch("s1", "/project")
    monitor.handleEvent(event("session.execution.started", { sessionID: "c1" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("the watched family stays bounded without dropping the pinned session", async () => {
    const { monitor } = await setup()
    for (let index = 0; index < 501; index++) {
      monitor.handleEvent(event("session.created", { sessionID: `c${index}`, parentID: "s1" }))
    }
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("a focused waiting transition does not alert and does not catch up later", async () => {
    const alerts: string[] = []
    const { monitor } = await setup({ onAlert: (alert) => alerts.push(alert.state) })
    monitor.focus({ source: "session", sessionID: "s1", focused: true })
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(
      event("permission.asked", { sessionID: "s1", id: "p1", action: "delete", resources: ["src/archive"] }),
    )
    expect(monitor.snapshot().status).toBe("waiting")
    expect(alerts).toEqual([])
    monitor.focus({ source: "session", sessionID: "s1", focused: false })
    monitor.tick()
    expect(alerts).toEqual([])
  })

  test("uses the configured model for a valid brief field", async () => {
    let calls = 0
    let seenModel = ""
    let prompt = ""
    const generate = {
      generate: async (input: { model: { providerID: string; id: string }; prompt: string }) => {
        calls += 1
        seenModel = `${input.model.providerID}/${input.model.id}`
        prompt = input.prompt
        return {
          text: JSON.stringify({
            now: { text: "Building archive export", citations: ["field:now"] },
            done: { text: "U1 Archive core landed", citations: ["field:done"] },
            risk: { text: "No active risks", citations: ["field:risk"] },
            next: { text: "U2 ZIP writer", citations: ["field:next"] },
          }),
        }
      },
    }
    let ready: () => void = () => {}
    const phrased = new Promise<void>((resolve) => {
      ready = resolve
    })
    const { monitor } = await setup({
      generate,
      evidence: fakeEvidence(),
      onFeed: (feed) => {
        if (feed.brief.now.mode === "model") ready()
      },
    })
    await phrased
    expect(monitor.snapshot().brief.now.text).toBe("Building archive export")
    expect(monitor.snapshot().brief.now.mode).toBe("model")
    expect(calls).toBeGreaterThanOrEqual(1)
    expect(seenModel).toBe("opencode/deepseek-v4.1-flash-free")
    expect(prompt).toContain("Evidence spans:")

    monitor.handleEvent(event("session.tool.input.started", { sessionID: "s1", id: "t1", name: "read" }))
    monitor.handleEvent(
      event("session.tool.called", { sessionID: "s1", id: "t1", input: { filePath: "README.md" } }),
    )
    expect(monitor.snapshot().brief.now.text).toBe("Building archive export")
    expect(monitor.snapshot().brief.now.mode).toBe("model")
  })

  test("repeated identical waiting states print distinct attention milestones", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(
      event("permission.asked", { sessionID: "s1", id: "p1", action: "delete", resources: ["src/archive"] }),
    )
    monitor.handleEvent(event("permission.replied", { sessionID: "s1", requestID: "p1" }))
    monitor.handleEvent(
      event("permission.asked", { sessionID: "s1", id: "p2", action: "delete", resources: ["src/archive"] }),
    )
    const attention = monitor.snapshot().milestones.filter((milestone) => milestone.kind === "attention")
    expect(attention).toHaveLength(2)
    expect(new Set(attention.map((milestone) => milestone.id)).size).toBe(2)
  })

  test("an already-idle child discovered at pin reports its unit instead of keeping it in Now", async () => {
    let ready: () => void = () => {}
    const settled = new Promise<void>((resolve) => {
      ready = resolve
    })
    const { monitor } = await setup({
      sessions: [
        { id: "s1", title: "Build archive" },
        {
          id: "c1",
          parentID: "s1",
          title: "Implement U2 ZIP writer",
          time: { created: 1, busy: 1, idle: 2 },
        },
      ],
      evidence: {
        history: async (_sessionID, revision) => ({
          messages: [],
          compactionBoundary: null,
          evidenceRevision: revision,
        }),
        plan: async (_input, revision) => ({
          path: "docs/plans/archive.md",
          units: [{ id: "U2", title: "ZIP writer", files: ["src/zip.ts"], done: false }],
          evidenceRevision: revision,
          notice: null,
        }),
        commits: async (_input, revision) => ({
          commits: [],
          evidenceRevision: revision,
          notice: null,
        }),
      },
      onFeed: (feed) => {
        if (feed.brief.done.items.some((item) => item.id === "U2" && item.status === "reported")) ready()
      },
    })
    await Promise.race([
      settled,
      new Promise<void>((_, reject) => setTimeout(() => reject(new Error("idle child did not report")), 500)),
    ])
    expect(monitor.snapshot().brief.now.items.map((item) => item.id)).not.toContain("U2")
    expect(monitor.snapshot().brief.done.items.find((item) => item.id === "U2")?.status).toBe("reported")
  })

  test("a successful tool clears the failure streak before later failures", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    const tool = (id: string, ok: boolean) => {
      monitor.handleEvent(event("session.tool.input.started", { sessionID: "s1", id, name: "bash" }))
      monitor.handleEvent(event("session.tool.called", { sessionID: "s1", id, input: { command: "bun test" } }))
      monitor.handleEvent(
        event(ok ? "session.tool.success" : "session.tool.failed", {
          sessionID: "s1",
          id,
          content: [],
          error: { message: "failed" },
        }),
      )
    }
    tool("c1", false)
    tool("c2", false)
    tool("c3", true)
    tool("c4", false)
    tool("c5", false)
    expect(monitor.snapshot().status).not.toBe("looping")
    tool("c6", false)
    expect(monitor.snapshot().status).toBe("looping")
  })

  test("interrupted, cancelled, and idle events settle the feed", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(event("session.execution.interrupted", { sessionID: "s1" }))
    expect(monitor.snapshot().status).toBe("waiting")
    expect(monitor.snapshot().attention).toBe("Execution interrupted")

    const second = await setup()
    second.monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    second.monitor.handleEvent(
      event("form.created", {
        sessionID: "s1",
        form: { id: "f1", sessionID: "s1", title: "Choose a format" },
      }),
    )
    second.monitor.handleEvent(event("form.cancelled", { sessionID: "s1", id: "f1" }))
    expect(second.monitor.snapshot().status).toBe("working")
    expect(second.monitor.snapshot().attention).toBe("")

    const third = await setup()
    third.monitor.handleEvent(
      event("session.status", { sessionID: "s1", status: { type: "busy" } }),
    )
    expect(third.monitor.snapshot().status).toBe("working")
    third.monitor.handleEvent(
      event("session.status", { sessionID: "s1", status: { type: "idle" } }),
    )
    expect(third.monitor.snapshot().status).toBe("idle")
    third.monitor.handleEvent(event("session.idle", { sessionID: "s1" }))
    expect(third.monitor.snapshot().status).toBe("idle")
  })

  test("forked sessions join the watched family", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.forked", { sessionID: "f1", parentID: "s1" }))
    monitor.handleEvent(event("session.execution.started", { sessionID: "f1" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("a late evidence read cannot overwrite a retargeted session", async () => {
    let release: (value: import("../src/monitor/types.ts").HistoryRead) => void = () => {}
    const gate = new Promise<import("../src/monitor/types.ts").HistoryRead>((resolve) => {
      release = resolve
    })
    const { monitor } = await setup({
      sessions: [
        { id: "s1", title: "Build archive" },
        { id: "s2", title: "Fix imports" },
      ],
      evidence: {
        history: (sessionID) =>
          sessionID === "s1"
            ? gate
            : Promise.resolve({
                messages: [],
                compactionBoundary: null,
                evidenceRevision: 1,
              }),
      },
    })
    await monitor.watch("s2", "/project")
    release({
      messages: [
        { id: "m1", at: 1, role: "user", text: "U1 Archive core is in flight.", files: [] },
      ],
      compactionBoundary: null,
      evidenceRevision: 1,
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(monitor.snapshot().pin).toBe("s2")
    expect(monitor.snapshot().brief.now.text).not.toContain("U1")
  })

  test("a child session finishing does not end the pinned turn", async () => {
    const { monitor } = await setup({
      sessions: [
        { id: "s1", title: "Build archive" },
        { id: "child", title: "Child task" },
      ],
    })
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(event("session.execution.started", { sessionID: "child" }))
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "child" }))
    expect(monitor.snapshot().status).toBe("working")
  })

  test("deleting a busy child returns the feed to idle", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.created", { sessionID: "c1", parentID: "s1" }))
    monitor.handleEvent(event("session.execution.started", { sessionID: "c1" }))
    expect(monitor.snapshot().status).toBe("working")
    monitor.handleEvent(event("session.deleted", { sessionID: "c1" }))
    expect(monitor.snapshot().status).toBe("idle")
  })

  test("a child retry does not show on the pinned feed", async () => {
    const { monitor } = await setup({
      sessions: [
        { id: "s1", title: "Build archive" },
        { id: "child", title: "Child task" },
      ],
    })
    monitor.handleEvent(event("session.status", { sessionID: "child", status: { type: "retry", attempt: 4 } }))
    expect(monitor.snapshot().attention).not.toContain("Retrying")
  })

  test("a reconnect clears stale in-flight work", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(event("session.tool.input.started", { sessionID: "s1", id: "t1", name: "bash" }))
    expect(monitor.snapshot().status).toBe("working")
    monitor.reconcileAfterDisconnect()
    expect(monitor.snapshot().status).toBe("idle")
  })

  test("feed emissions are throttled until the timer fires", async () => {
    let feeds = 0
    const { monitor } = await setup({ onFeed: () => feeds++ })
    feeds = 0
    monitor.queueFeed(10)
    monitor.queueFeed(10)
    expect(feeds).toBe(0)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(feeds).toBe(1)
    monitor.stop()
  })

  test("an immediate emission supersedes a queued throttled one", async () => {
    let feeds = 0
    const { monitor } = await setup({ onFeed: () => feeds++ })
    feeds = 0
    monitor.queueFeed(10)
    monitor.emitFeed()
    expect(feeds).toBe(1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(feeds).toBe(1)
    monitor.stop()
  })

  test("a no-op tick does not rewrite the update timestamp", async () => {
    const { monitor, clock } = await setup()
    const before = monitor.snapshot().updatedAt
    clock.advance(5_000)
    monitor.tick()
    expect(monitor.snapshot().updatedAt).toBe(before)
  })

  test("notifications false suppresses actionable alerts", async () => {
    const alerts: string[] = []
    const { monitor } = await setup({
      config: { notifications: false },
      onAlert: (alert) => alerts.push(alert.state),
    })
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(
      event("permission.asked", { sessionID: "s1", id: "p1", action: "delete", resources: ["src/archive"] }),
    )
    expect(monitor.snapshot().status).toBe("waiting")
    expect(alerts).toEqual([])
  })
})
