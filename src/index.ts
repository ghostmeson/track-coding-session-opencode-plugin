import { Plugin } from "@opencode/plugin"
import { parseOptions } from "./config.ts"
import { Monitor, SessionNotFoundError, type MonitorEvent } from "./monitor/observer.ts"
import type { PinStorage } from "./monitor/pin.ts"
import { MonitorRpc, type FeedAlert, type FeedSnapshot } from "./rpc.ts"

export default Plugin.define({
  id: "session-monitor",
  async setup(ctx) {
    const config = parseOptions(ctx.options)
    const storage: PinStorage = {
      get: (key) => ctx.storage.get(key),
      set: (key, value) => ctx.storage.set(key, value as never),
      remove: (key) => ctx.storage.remove(key),
    }

    let emitFeed: (feed: FeedSnapshot) => void = () => {}
    let emitAlert: (alert: FeedAlert) => void = () => {}

    const monitor = new Monitor({
      session: ctx.session,
      storage,
      config,
      now: () => Date.now(),
      onFeed: (feed) => emitFeed(feed),
      onAlert: (alert) => emitAlert(alert),
      generate: {
        generate: async (input) => {
          const result = await ctx.experimental.generate.text({
            model: { providerID: input.model.providerID, id: input.model.id },
            prompt: input.prompt,
          })
          return { text: result.text }
        },
      },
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
        return {}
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
        return {}
      },
      attach: async (input) => monitor.attach((input as { clientID: string }).clientID),
      heartbeat: async (input) => {
        monitor.heartbeat((input as { clientID: string }).clientID)
        return {}
      },
      detach: async (input) => {
        monitor.detach((input as { clientID: string }).clientID)
        return {}
      },
    })

    emitFeed = (feed) => {
      void registration.events.emit("feed.updated", { feed })
    }
    emitAlert = (alert) => {
      void registration.events.emit("alert", { alert })
    }

    await monitor.load()
    monitor.start()

    const abort = new AbortController()
    void (async () => {
      while (!abort.signal.aborted) {
        try {
          for await (const event of ctx.event.subscribe({ signal: abort.signal })) {
            monitor.handleEvent(event as unknown as MonitorEvent)
          }
        } catch (error) {
          if (abort.signal.aborted) return
          console.error("[session-monitor] event stream failed", error)
        }
        if (abort.signal.aborted) return
        await new Promise((resolve) => setTimeout(resolve, 1_000))
      }
    })()

    return async () => {
      abort.abort()
      monitor.stop()
      await registration.dispose()
    }
  },
})
