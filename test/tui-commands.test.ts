import { describe, expect, test } from "bun:test"
import plugin from "../src/tui.ts"
import type { FeedSnapshot } from "../src/rpc.ts"
import { feed } from "./helpers/events.ts"

function fakeContext(options: {
  route?: { type: "home" } | { type: "session"; sessionID: string }
  snapshot?: FeedSnapshot
  watchSnapshot?: FeedSnapshot
} = {}) {
  const toasts: Array<{ message: string; variant?: string }> = []
  const commands: Array<{ id: string; run: (input?: string) => unknown }> = []
  const launchCalls: Array<Record<string, unknown>> = []
  const calls = {
    watch: [] as unknown[],
    state: [] as unknown[],
    unwatch: [] as unknown[],
    focus: [] as unknown[],
  }
  const route = options.route ?? { type: "session", sessionID: "s1" }
  const base = feed({
    pin: "s1",
    location: "/project",
    session: { id: "s1", title: "Build archive" },
    dashboardAttached: false,
  })
  const monitor = {
    watch: async (input: unknown) => {
      calls.watch.push(input)
      return options.watchSnapshot ?? base
    },
    state: async (input: unknown) => {
      calls.state.push(input)
      return options.snapshot ?? base
    },
    unwatch: async (input: unknown) => {
      calls.unwatch.push(input)
    },
    focus: async (input: unknown) => {
      calls.focus.push(input)
    },
  }
  const focus = { value: true }
  const context = {
    options: {
      focusIntervalMs: 10,
      focusProbe: async () => focus.value,
      launch: (options: Record<string, unknown>) => {
        launchCalls.push(options)
        return { launched: true, command: "monitor opened" }
      },
    },
    location: { directory: "/project" },
    data: { location: { default: () => ({ directory: "/project" }) } },
    renderer: { focused: true },
    client: { rpc: () => monitor },
    ui: {
      router: { current: () => route },
      toast: { show: (toast: { message: string; variant?: string }) => toasts.push(toast) },
    },
    keymap: {
      layer: (factory: () => { commands: Array<{ id: string; run: (input?: string) => unknown }> }) => {
        commands.push(...factory().commands)
        return () => {}
      },
    },
  }
  return { context, toasts, commands, calls, focus, launchCalls }
}

describe("session monitor TUI commands", () => {
  test("watch reports an already-attached dashboard without spawning", async () => {
    const fake = fakeContext({ watchSnapshot: feed({ pin: "s1", dashboardAttached: true }) })
    const cleanup = await plugin.setup(fake.context as never)
    const watch = fake.commands.find((command) => command.id === "session-monitor.watch")
    await watch?.run()
    expect(fake.calls.watch[0]).toMatchObject({ sessionID: "s1", location: "/project" })
    expect(fake.toasts.at(-1)?.message).toContain("already open")
    cleanup?.()
  })

  test("watch launches the dashboard when none is attached", async () => {
    const fake = fakeContext()
    const cleanup = await plugin.setup(fake.context as never)
    const watch = fake.commands.find((command) => command.id === "session-monitor.watch")
    await watch?.run()
    expect(fake.calls.watch[0]).toMatchObject({ sessionID: "s1", location: "/project" })
    expect(fake.launchCalls[0]).toMatchObject({ location: "/project" })
    expect(typeof fake.launchCalls[0]?.clientID).toBe("string")
    expect(fake.toasts.at(-1)?.message).toContain("Monitor opened")
    cleanup?.()
  })

  test("watch asks for a session when the current route is not one", async () => {
    const fake = fakeContext({ route: { type: "home" } })
    const cleanup = await plugin.setup(fake.context as never)
    const watch = fake.commands.find((command) => command.id === "session-monitor.watch")
    await watch?.run()
    expect(fake.calls.watch).toEqual([])
    expect(fake.toasts.at(-1)?.message).toContain("Open a session")
    cleanup?.()
  })

  test("open reports a missing pin and an already-open dashboard", async () => {
    const missing = fakeContext({ snapshot: feed({ pin: null }) })
    const cleanupMissing = await plugin.setup(missing.context as never)
    const openMissing = missing.commands.find((command) => command.id === "session-monitor.open")
    await openMissing?.run()
    expect(missing.toasts.at(-1)?.message).toContain("No session is pinned")
    cleanupMissing?.()

    const open = fakeContext({ snapshot: feed({ pin: "s1", dashboardAttached: true }) })
    const cleanupOpen = await plugin.setup(open.context as never)
    const openCommand = open.commands.find((command) => command.id === "session-monitor.open")
    await openCommand?.run()
    expect(open.toasts.at(-1)?.message).toContain("already open")
    cleanupOpen?.()
  })

  test("focus reporting follows the active route and terminal focus", async () => {
    const fake = fakeContext()
    const cleanup = await plugin.setup(fake.context as never)
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(fake.calls.focus.at(-1)).toMatchObject({
      source: "session",
      sessionID: "s1",
      focused: true,
    })
    fake.focus.value = false
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(fake.calls.focus.at(-1)).toMatchObject({ sessionID: "s1", focused: false })
    cleanup?.()
  })

  test("stop clears the pin and confirms", async () => {
    const fake = fakeContext()
    const cleanup = await plugin.setup(fake.context as never)
    const stop = fake.commands.find((command) => command.id === "session-monitor.stop")
    await stop?.run()
    expect(fake.calls.unwatch).toHaveLength(1)
    expect(fake.toasts.at(-1)?.message).toContain("Stopped watching")
    cleanup?.()
  })
})
