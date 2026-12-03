import { describe, expect, test } from "bun:test"
import { buildNotification, notifyAlert } from "../src/dashboard/notify.ts"
import type { FeedAlert } from "../src/rpc.ts"

const alert: FeedAlert = {
  id: "a1",
  state: "waiting",
  title: "Build archive — waiting",
  body: 'Permission: delete "src/archive"',
  sessionLabel: "Build archive",
  at: 1,
}

describe("native notifications", () => {
  test("builds an AppleScript notification on macOS", () => {
    const command = buildNotification(alert, "darwin")
    expect(command?.command).toBe("osascript")
    expect(command?.args.join(" ")).toContain("display notification")
    expect(command?.args.join(" ")).toContain('\\"src/archive\\"')
  })

  test("builds notify-send on Linux", () => {
    const command = buildNotification(alert, "linux")
    expect(command).toEqual({ command: "notify-send", args: [alert.title, alert.body] })
  })

  test("returns no command on unsupported platforms", () => {
    expect(buildNotification(alert, "win32")).toBeNull()
  })

  test("rings the terminal bell when the runner fails or the platform is unsupported", async () => {
    const original = process.stdout.write
    let output = ""
    process.stdout.write = ((chunk: string | Uint8Array) => {
      output += String(chunk)
      return true
    }) as typeof process.stdout.write
    try {
      expect(await notifyAlert(alert, async () => false, "darwin")).toBe(false)
      expect(await notifyAlert(alert, async () => true, "win32")).toBe(false)
      expect(output).toContain("\x07")
    } finally {
      process.stdout.write = original
    }
  })

  test("runs the command and reports success", async () => {
    const calls: Array<{ command: string; args: string[] }> = []
    const ok = await notifyAlert(
      alert,
      async (command, args) => {
        calls.push({ command, args })
        return true
      },
      "darwin",
    )
    expect(ok).toBe(true)
    expect(calls[0]?.command).toBe("osascript")
  })
})
