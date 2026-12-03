import { Plugin } from "@opencode/plugin"
import { parseOptions } from "./config.ts"
import { Monitor, SessionNotFoundError } from "./monitor/observer.ts"
import type { PinStorage } from "./monitor/pin.ts"
import { MonitorRpc } from "./rpc.ts"

export default Plugin.define({
  id: "session-monitor",
  async setup(ctx) {
    const config = parseOptions(ctx.options)
    const storage: PinStorage = {
      get: (key) => ctx.storage.get(key),
      set: (key, value) => ctx.storage.set(key, value as never),
      remove: (key) => ctx.storage.remove(key),
    }

    let emitFeed: (feed: unknown) => void = () => {}
    let emitAlert: (alert: unknown) => void = () => {}

    const monitor = new Monitor({
      session: ctx.session,
      storage,
      config,
      now: () => Date.now(),
      onFeed: (feed) => emitFeed(feed),
      onAlert: (alert) => emitAlert(alert),
    })

    const registration = await ctx.rpc.register(MonitorRpc, {
      watch: async (input, call) => {
        const { sessionID, location } = input as { sessionID: string; location: string }
        try {
          return await monitor.watch(sessionID, location)
        } catch (error) {
          if (error instanceof SessionNotFoundError) {
            return call.error("session_not_found", "Session not found", { sessionID })
          }
          throw error
        }
      },
      unwatch: async () => {
        await monitor.unwatch()
      },
      state: async () => monitor.snapshot(),
      focus: async (input) => {
        monitor.focus(
          input as {
            source: "session" | "dashboard"
            sessionID?: string | null
            focused: boolean
            clientID?: string | null
          },
        )
      },
      attach: async (input) => monitor.attach((input as { clientID: string }).clientID),
      heartbeat: async (input) => {
        monitor.heartbeat((input as { clientID: string }).clientID)
      },
      detach: async (input) => {
        monitor.detach((input as { clientID: string }).clientID)
      },
    })

    emitFeed = (feed) => {
      void registration.events.emit("feed.updated", { feed })
    }
    emitAlert = (alert) => {
      void registration.events.emit("alert", { alert })
    }

    await monitor.load()

    return async () => {
      await registration.dispose()
    }
  },
})
