import { Plugin } from "@opencode/plugin/tui"
import type { LocationRef } from "@opencode/client"
import { fileURLToPath } from "node:url"
import { terminalIsFrontmost } from "./focus.ts"
import { launchDashboard } from "./launcher.ts"
import { MonitorRpc, type FeedSnapshot } from "./rpc.ts"

const dashboardPath = fileURLToPath(new URL("./dashboard/main.tsx", import.meta.url))

export default Plugin.define({
  id: "session-monitor.tui",
  setup(context) {
    const monitor = context.client.rpc(MonitorRpc)
    let lastFocusKey = ""

    const location = (): LocationRef => context.location ?? context.data.location.default()
    const toast = (message: string, variant: "info" | "success" | "warning" | "error" = "info") => {
      context.ui.toast.show({ message, variant })
    }
    const currentSession = (): string | null => {
      const route = context.ui.router.current()
      return route.type === "session" ? route.sessionID : null
    }
    const launch = typeof context.options.launch === "function" ? (context.options.launch as typeof launchDashboard) : launchDashboard
    const openDashboard = async (directory: string) => {
      const result = await launch({
        dashboardPath,
        location: directory,
        clientID: globalThis.crypto.randomUUID(),
      })
      if (result.launched) {
        toast("Monitor opened.", "success")
      } else {
        toast(`Run: ${result.command}`, "warning")
      }
    }

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "session-monitor.watch",
          title: "Watch this session",
          group: "Session Monitor",
          palette: true,
          slash: { name: "watch-session" },
          run: async () => {
            const sessionID = currentSession()
            if (!sessionID) {
              toast("Open a session before starting the monitor.", "warning")
              return
            }
            const ref = location()
            try {
              const snapshot = (await monitor.watch(
                { sessionID, location: ref.directory },
                { location: ref },
              )) as FeedSnapshot
              if (snapshot.dashboardAttached) {
                toast("The monitor is already open; the dashboard was retargeted.", "info")
                return
              }
              await openDashboard(snapshot.location ?? ref.directory)
            } catch {
              toast("Could not start the monitor. Check the OpenCode log for details.", "error")
            }
          },
        },
        {
          id: "session-monitor.open",
          title: "Open monitor",
          group: "Session Monitor",
          palette: true,
          slash: { name: "monitor" },
          run: async () => {
            const ref = location()
            try {
              const snapshot = (await monitor.state({}, { location: ref })) as FeedSnapshot
              if (!snapshot.pin) {
                toast("No session is pinned. Run 'Watch this session' first.", "info")
                return
              }
              if (snapshot.dashboardAttached) {
                toast("The monitor is already open.", "info")
                return
              }
              await openDashboard(snapshot.location ?? ref.directory)
            } catch {
              toast("Could not reach the monitor. Check the OpenCode log for details.", "error")
            }
          },
        },
        {
          id: "session-monitor.stop",
          title: "Stop watching",
          group: "Session Monitor",
          palette: true,
          slash: { name: "monitor-stop" },
          run: async () => {
            const ref = location()
            try {
              await monitor.unwatch({}, { location: ref })
              toast("Stopped watching.", "success")
            } catch {
              toast("Could not stop the monitor.", "error")
            }
          },
        },
      ],
      bindings: [],
    }))

    const focusIntervalMs =
      typeof context.options.focusIntervalMs === "number" && context.options.focusIntervalMs > 0
        ? context.options.focusIntervalMs
        : 2_000
    const focusProbe =
      typeof context.options.focusProbe === "function"
        ? (context.options.focusProbe as () => Promise<boolean>)
        : () => terminalIsFrontmost({ termProgram: process.env.TERM_PROGRAM })
    let probing = false
    let stopped = false
    const timer = setInterval(() => {
      if (stopped || probing) return
      probing = true
      void focusProbe()
        .then((focused) => {
          if (stopped) return
          const ref = location()
          const sessionID = currentSession()
          const key = `${sessionID ?? ""}:${focused}`
          if (key === lastFocusKey) return
          return monitor
            .focus({ source: "session", sessionID, focused }, { location: ref })
            .then(() => {
              lastFocusKey = key
            })
            .catch(() => {
              lastFocusKey = ""
            })
        })
        .catch(() => {})
        .finally(() => {
          probing = false
        })
    }, focusIntervalMs)

    return () => {
      stopped = true
      clearInterval(timer)
      try {
        void monitor
          .focus(
            { source: "session", sessionID: currentSession(), focused: false },
            { location: location() },
          )
          .catch(() => {})
      } catch {}
    }
  },
})
