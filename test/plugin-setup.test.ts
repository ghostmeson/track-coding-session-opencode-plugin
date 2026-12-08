import { describe, expect, test } from "bun:test"
import plugin from "../src/index.ts"
import { MonitorRpc } from "../src/rpc.ts"

function fakeContext() {
  const stored = new Map<string, unknown>()
  const emitted: Array<{ name: string; data: unknown }> = []
  const handlers: Record<string, (input: unknown, context: unknown) => Promise<unknown>> = {}
  let aborted = false
  const context = {
    options: {},
    location: { directory: "/project" },
    storage: {
      get: async (key: string) => stored.get(key),
      set: async (key: string, value: unknown) => {
        stored.set(key, value)
      },
      remove: async (key: string) => {
        stored.delete(key)
      },
    },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID, title: "Build archive" }),
      context: async () => [],
      hook: async () => ({ dispose: async () => {} }),
    },
    experimental: {
      generate: {
        text: async () => ({ text: "Building archive export" }),
      },
    },
    rpc: {
      register: async (definition: unknown, registered: typeof handlers) => {
        expect(definition).toBe(MonitorRpc)
        Object.assign(handlers, registered)
        return {
          events: {
            emit: async (name: string, data: unknown) => {
              emitted.push({ name, data })
            },
          },
          dispose: async () => {},
        }
      },
    },
    event: {
      subscribe: async function* ({ signal }: { signal: AbortSignal }) {
        await new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            aborted = true
            reject(new Error("aborted"))
          })
        })
      },
    },
  }
  return { context, handlers, emitted, aborted: () => aborted }
}

describe("server plugin wiring", () => {
  test("registers the monitor RPC, serves a watch, and cleans up", async () => {
    const fake = fakeContext()
    const cleanup = await plugin.setup(fake.context as never)
    expect(fake.handlers.watch).toBeFunction()
    const call = { signal: new AbortController().signal, error: () => ({ type: "error" }) }
    const snapshot = await fake.handlers.watch?.({ sessionID: "s1", location: "/project" }, call)
    expect(snapshot).toMatchObject({ pin: "s1", location: "/project", status: "idle" })
    expect(fake.emitted.some((event) => event.name === "feed.updated")).toBe(true)

    expect(await fake.handlers.attach?.({ clientID: "dashboard" }, call)).toEqual({ primary: true })
    expect(await fake.handlers.focus?.({ source: "session", sessionID: "s1", focused: true }, call)).toEqual({})
    expect(await fake.handlers.heartbeat?.({ clientID: "dashboard" }, call)).toEqual({})
    expect(await fake.handlers.detach?.({ clientID: "dashboard" }, call)).toEqual({})
    expect(await fake.handlers.state?.({}, call)).toMatchObject({ pin: "s1", dashboardAttached: false })
    expect(await fake.handlers.unwatch?.({}, call)).toEqual({})
    expect(await fake.handlers.state?.({}, call)).toMatchObject({ pin: null })

    await cleanup?.()
    expect(fake.aborted()).toBe(true)
  })
})
