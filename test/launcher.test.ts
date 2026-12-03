import { describe, expect, test } from "bun:test"
import { launchCommand, launchDashboard, resolveBunPath, shellCommand, type LaunchOptions } from "../src/launcher.ts"

const base: LaunchOptions = {
  dashboardPath: "/project/src/dashboard/main.tsx",
  location: "/project",
  clientID: "client-1",
  bunPath: "/usr/local/bin/bun",
  platform: "darwin",
  termProgram: "Apple_Terminal",
}

describe("dashboard launcher", () => {
  test("builds the shell command with location and client identity", () => {
    const command = shellCommand(base)
    expect(command).toContain("cd '/project'")
    expect(command).toContain("OPENCODE_MONITOR_LOCATION='/project'")
    expect(command).toContain("OPENCODE_MONITOR_CLIENT_ID='client-1'")
    expect(command).toContain("'/usr/local/bin/bun'")
    expect(command).toContain("'/project/src/dashboard/main.tsx'")
  })

  test("cd runs before the dashboard command", () => {
    const location = process.cwd()
    const command = shellCommand({ ...base, location, bunPath: "/bin/pwd", dashboardPath: "-L" })
    const result = Bun.spawnSync(["sh", "-c", command], { stdout: "pipe", stderr: "pipe" })
    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString().trim()).toBe(location)
  })

  test("resolves the Bun runtime from the host environment", () => {
    const previous = process.env.OPENCODE_BUN_PATH
    process.env.OPENCODE_BUN_PATH = "/custom/bun"
    try {
      expect(resolveBunPath()).toBe("/custom/bun")
      expect(shellCommand({ ...base, bunPath: undefined })).toContain("'/custom/bun'")
    } finally {
      if (previous === undefined) delete process.env.OPENCODE_BUN_PATH
      else process.env.OPENCODE_BUN_PATH = previous
    }
  })

  test("escapes single quotes in shell arguments", () => {
    const command = shellCommand({ ...base, location: "/project's dir" })
    expect(command).toContain("'/project'\\''s dir'")
  })

  test("uses Terminal and iTerm windows on macOS", () => {
    const terminal = launchCommand(base)
    expect(terminal?.command).toBe("osascript")
    expect(terminal?.args.join(" ")).toContain('tell application "Terminal" to do script')
    const iterm = launchCommand({ ...base, termProgram: "iTerm.app" })
    expect(iterm?.args.join(" ")).toContain('tell application "iTerm" to create window')
  })

  test("falls back for an unsupported terminal and returns the shell command", async () => {
    expect(launchCommand({ ...base, termProgram: "WezTerm" })).toBeNull()
    const result = await launchDashboard({ ...base, termProgram: "WezTerm" })
    expect(result.launched).toBe(false)
    expect(result.command).toContain("OPENCODE_MONITOR_CLIENT_ID='client-1'")
  })

  test("runs the built command through the injected runner", async () => {
    const calls: Array<{ command: string; args: string[] }> = []
    const result = await launchDashboard({
      ...base,
      run: (command, args) => {
        calls.push({ command, args })
        return true
      },
    })
    expect(result.launched).toBe(true)
    expect(calls[0]?.command).toBe("osascript")
  })

  test("supports the Linux terminal fallback", () => {
    const linux = launchCommand({ ...base, platform: "linux" })
    expect(linux?.command).toBe("x-terminal-emulator")
  })
})
