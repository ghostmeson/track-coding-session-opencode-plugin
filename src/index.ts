import { Plugin } from "@opencode/plugin"
import { readFile, readdir, stat } from "node:fs/promises"
import { resolve } from "node:path"
import { parseOptions } from "./config.ts"
import { readGitLog } from "./monitor/git-log.ts"
import { normalizeHistory } from "./monitor/history.ts"
import { Monitor, SessionNotFoundError, type MonitorEvent } from "./monitor/observer.ts"
import type { PinStorage } from "./monitor/pin.ts"
import { resolveWorkPlan, type PlanFileInfo } from "./monitor/work-plan.ts"
import { MonitorRpc, type ClientIDInput, type FeedAlert, type FeedSnapshot, type FocusInput } from "./rpc.ts"

export default Plugin.define({
  id: "session-monitor",
  async setup(ctx) {
    const config = parseOptions(ctx.options)
    const root = ctx.location.directory
    const storage: PinStorage = {
      get: (key) => ctx.storage.get(key),
      set: (key, value) => ctx.storage.set(key, { ...value }),
      remove: (key) => ctx.storage.remove(key),
    }

    let emitFeed: (feed: FeedSnapshot) => void = () => {}
    let emitAlert: (alert: FeedAlert) => void = () => {}
    let disposed = false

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
      evidence: {
        history: async (sessionID, revision) => {
          const messages = await ctx.session.context({ sessionID })
          return normalizeHistory(messages, revision)
        },
        plan: (input, revision) => resolveWorkPlan(input, revision),
        commits: (input, revision) => readGitLog(input, revision),
        readFile: (path) => readFile(resolve(root, path), "utf8"),
        listPlans: async (): Promise<PlanFileInfo[]> => {
          const directory = resolve(root, "docs", "plans")
          let names: string[]
          try {
            names = await readdir(directory)
          } catch {
            return []
          }
          return (
            await Promise.all(
              names
                .filter((name) => name.endsWith(".md"))
                .map(async (name): Promise<PlanFileInfo | null> => {
                  const path = `docs/plans/${name}`
                  try {
                    const info = await stat(resolve(root, path))
                    return { path, mtime: info.mtimeMs }
                  } catch {
                    return null
                  }
                }),
            )
          ).filter((plan): plan is PlanFileInfo => plan !== null)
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
        monitor.focus(input as FocusInput)
        return {}
      },
      attach: async (input) => monitor.attach((input as ClientIDInput).clientID),
      heartbeat: async (input) => {
        monitor.heartbeat((input as ClientIDInput).clientID)
        return {}
      },
      detach: async (input) => {
        monitor.detach((input as ClientIDInput).clientID)
        return {}
      },
    })

    const idle = await ctx.session.hook("experimental.idle", (input) => {
      monitor.handleIdle(String(input.sessionID), [...input.background])
    })

    emitFeed = (feed) => {
      if (disposed) return
      void registration.events
        .emit("feed.updated", { feed })
        .catch((error) => console.error("[session-monitor] feed emit failed", error))
    }
    emitAlert = (alert) => {
      if (disposed) return
      void registration.events
        .emit("alert", { alert })
        .catch((error) => console.error("[session-monitor] alert emit failed", error))
    }

    await monitor.load()
    monitor.start()

    const abort = new AbortController()
    void (async () => {
      let backoff = 1_000
      while (!abort.signal.aborted) {
        try {
          for await (const event of ctx.event.subscribe({ signal: abort.signal })) {
            backoff = 1_000
            monitor.handleEvent(event as unknown as MonitorEvent)
          }
        } catch (error) {
          if (abort.signal.aborted) return
          console.error("[session-monitor] event stream failed", error)
        }
        if (abort.signal.aborted) return
        monitor.reconcileAfterDisconnect()
        await new Promise((resolve) => setTimeout(resolve, backoff))
        backoff = Math.min(backoff * 2, 10_000)
      }
    })()

    return async () => {
      disposed = true
      abort.abort()
      monitor.stop()
      await idle.dispose()
      await registration.dispose()
    }
  },
})
