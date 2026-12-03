import { spawn } from "node:child_process"
import { appleScriptString } from "./applescript.ts"

export interface LaunchOptions {
  dashboardPath: string
  location: string
  clientID: string
  bunPath?: string
  platform?: NodeJS.Platform
  termProgram?: string
  run?: (command: string, args: string[]) => boolean | Promise<boolean>
}

export interface LaunchResult {
  launched: boolean
  command: string
}

function quote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

export function resolveBunPath(explicit?: string): string {
  if (explicit) return explicit
  if (process.env.OPENCODE_BUN_PATH) return process.env.OPENCODE_BUN_PATH
  try {
    const which = typeof Bun !== "undefined" && typeof Bun.which === "function" ? Bun.which("bun") : null
    if (which) return which
  } catch {}
  return process.execPath
}

export function shellCommand(options: LaunchOptions): string {
  const bun = resolveBunPath(options.bunPath)
  return [
    `cd ${quote(options.location)}`,
    "&&",
    `OPENCODE_MONITOR_LOCATION=${quote(options.location)}`,
    `OPENCODE_MONITOR_CLIENT_ID=${quote(options.clientID)}`,
    quote(bun),
    quote(options.dashboardPath),
  ].join(" ")
}

export function launchCommand(
  options: LaunchOptions,
  command = shellCommand(options),
): { command: string; args: string[] } | null {
  const platform = options.platform ?? process.platform
  const term = options.termProgram ?? process.env.TERM_PROGRAM ?? ""

  if (platform === "darwin") {
    if (term === "iTerm.app") {
      return {
        command: "osascript",
        args: ["-e", `tell application "iTerm" to create window with default profile command ${appleScriptString(command)}`],
      }
    }
    if (!term || term === "Apple_Terminal") {
      return {
        command: "osascript",
        args: ["-e", `tell application "Terminal" to do script ${appleScriptString(command)}`],
      }
    }
    return null
  }

  if (platform === "linux") {
    return { command: "x-terminal-emulator", args: ["-e", "sh", "-c", command] }
  }

  return null
}

export async function launchDashboard(options: LaunchOptions): Promise<LaunchResult> {
  const command = shellCommand(options)
  const launch = launchCommand(options, command)
  if (!launch) return { launched: false, command }

  const run =
    options.run ??
    ((executable: string, args: string[]) =>
      new Promise<boolean>((resolve) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | null = null
        const finish = (ok: boolean) => {
          if (settled) return
          settled = true
          if (timer) clearTimeout(timer)
          resolve(ok)
        }

        try {
          const child = spawn(executable, args, { detached: true, stdio: "ignore" })
          child.once("error", () => finish(false))
          child.once("exit", (code) => finish(code === 0))
          child.unref()
          timer = setTimeout(() => finish(true), 3_000)
        } catch {
          finish(false)
        }
      }))

  return { launched: await run(launch.command, launch.args), command }
}
