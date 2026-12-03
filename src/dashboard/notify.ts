import { spawn } from "node:child_process"
import type { FeedAlert } from "../rpc.ts"

export interface NotificationCommand {
  command: string
  args: string[]
}

export type NotificationRunner = (command: string, args: string[]) => Promise<boolean>

function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

export function buildNotification(
  alert: FeedAlert,
  platform: NodeJS.Platform = process.platform,
): NotificationCommand | null {
  if (platform === "darwin") {
    return {
      command: "osascript",
      args: [
        "-e",
        `display notification ${appleScriptString(alert.body)} with title ${appleScriptString(alert.title)}`,
      ],
    }
  }
  if (platform === "linux") {
    return { command: "notify-send", args: [alert.title, alert.body] }
  }
  return null
}

async function runCommand(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "ignore" })
    child.on("error", () => resolve(false))
    child.on("exit", (code) => resolve(code === 0))
  })
}

export function ringBell(): void {
  process.stdout.write("\x07")
}

export async function notifyAlert(
  alert: FeedAlert,
  runner: NotificationRunner = runCommand,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean> {
  const command = buildNotification(alert, platform)
  if (!command) {
    ringBell()
    return false
  }
  const ok = await runner(command.command, command.args)
  if (!ok) ringBell()
  return ok
}
