import { describe, expect, test } from "bun:test"
import { defaultConfig } from "../src/config.ts"
import { Monitor, type SessionSummary } from "../src/monitor/observer.ts"
import { createClock } from "./helpers/clock.ts"
import { event } from "./helpers/events.ts"
import { memoryStorage, sessionReader } from "./helpers/fakes.ts"

async function setup(sessions: SessionSummary[] = [{ id: "s1", title: "Build archive" }]) {
  const clock = createClock()
  const monitor = new Monitor({
    session: sessionReader(sessions),
    storage: memoryStorage(),
    config: defaultConfig,
    now: () => clock.now(),
  })
  await monitor.watch("s1", "/project")
  return { monitor, clock }
}

function startChild(monitor: Monitor, id = "c1") {
  monitor.handleEvent(event("session.created", { sessionID: id, parentID: "s1", title: "Implement U2" }))
  monitor.handleEvent(event("session.execution.started", { sessionID: id }))
}

describe("child lifecycle", () => {
  test("execution success keeps a child running until an empty idle signal", async () => {
    const { monitor } = await setup()
    startChild(monitor)
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "c1" }))
    expect(monitor.snapshot().status).toBe("working")
    expect(monitor.snapshot().steps.at(-1)?.outcome).not.toBe("finished")

    monitor.handleIdle("c1", [{ kind: "shell" }])
    expect(monitor.snapshot().status).toBe("working")
    expect(monitor.snapshot().steps.at(-1)?.outcome).not.toBe("finished")

    monitor.handleIdle("c1", [])
    expect(monitor.snapshot().status).toBe("idle")
    expect(monitor.snapshot().steps.at(-1)?.outcome).toBe("finished")
  })

  test("a synthetic background result settles the child", async () => {
    const { monitor } = await setup()
    startChild(monitor)
    monitor.handleEvent(
      event("session.synthetic", {
        sessionID: "s1",
        text: '<background-result kind="subagent" sessionID="c1">U2 finished.</background-result>',
      }),
    )
    expect(monitor.snapshot().status).toBe("idle")
    expect(monitor.snapshot().steps.at(-1)?.outcome).toBe("finished")
  })

  test("a spawn result does not settle the child", async () => {
    const { monitor } = await setup()
    startChild(monitor)
    monitor.handleEvent(
      event("session.synthetic", {
        sessionID: "s1",
        text: '<background-result kind="shell" sessionID="c1">started</background-result>',
      }),
    )
    expect(monitor.snapshot().status).toBe("working")
    expect(monitor.snapshot().steps.at(-1)?.outcome).not.toBe("finished")
  })

  test("failure, interruption, deletion, and reconnect settle the delegation", async () => {
    for (const type of ["session.execution.failed", "session.execution.interrupted"]) {
      const { monitor } = await setup()
      startChild(monitor)
      monitor.handleEvent(event(type, { sessionID: "c1", error: { message: "boom" } }))
      expect(monitor.snapshot().steps.at(-1)?.outcome).toBe("failed")
    }

    const deleted = await setup()
    startChild(deleted.monitor)
    deleted.monitor.handleEvent(event("session.deleted", { sessionID: "c1" }))
    expect(deleted.monitor.snapshot().status).toBe("idle")
    expect(deleted.monitor.snapshot().steps.at(-1)?.outcome).toBe("finished")

    const reconnected = await setup()
    startChild(reconnected.monitor)
    reconnected.monitor.reconcileAfterDisconnect()
    expect(reconnected.monitor.snapshot().status).toBe("idle")
    expect(reconnected.monitor.snapshot().steps.at(-1)?.outcome).toBe("finished")
  })

  test("a resumed child starts a new running delegation", async () => {
    const { monitor } = await setup()
    startChild(monitor)
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "c1" }))
    monitor.handleIdle("c1", [])
    expect(monitor.snapshot().steps.at(-1)?.outcome).toBe("finished")
    monitor.handleEvent(event("session.execution.started", { sessionID: "c1" }))
    expect(monitor.snapshot().status).toBe("working")
    expect(monitor.snapshot().steps.at(-1)?.outcome).toBe("running")
  })

  test("child narration cannot overwrite the parent's final line", async () => {
    const { monitor } = await setup()
    monitor.handleEvent(event("session.execution.started", { sessionID: "s1" }))
    monitor.handleEvent(event("session.text.ended", { sessionID: "s1", text: "Parent finished." }))
    startChild(monitor)
    monitor.handleEvent(event("session.text.ended", { sessionID: "c1", text: "Child finished." }))
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "c1" }))
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "s1" }))
    monitor.handleIdle("c1", [])
    monitor.tick()
    expect(monitor.snapshot().attention).toBe("Parent finished.")
  })
})
