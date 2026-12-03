import { execFile } from "node:child_process"

export interface FocusProbeOptions {
  platform?: NodeJS.Platform
  termProgram?: string
  run?: (command: string, args: string[]) => Promise<string>
}

const appNames: Record<string, string[]> = {
  Apple_Terminal: ["Terminal"],
  "iTerm.app": ["iTerm", "iTerm2"],
  WezTerm: ["WezTerm"],
  vscode: ["Code", "Visual Studio Code"],
  ghostty: ["Ghostty"],
  kitty: ["kitty"],
  Alacritty: ["Alacritty"],
  Hyper: ["Hyper"],
  Tabby: ["Tabby"],
}

function runOsascript(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 1_500 }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout)
    })
  })
}

export async function terminalIsFrontmost(options: FocusProbeOptions = {}): Promise<boolean> {
  if ((options.platform ?? process.platform) !== "darwin") return false
  const term = options.termProgram ?? process.env.TERM_PROGRAM ?? ""
  const expected = appNames[term]
  if (!expected) return false
  const run = options.run ?? runOsascript
  try {
    const output = await run("osascript", [
      "-e",
      'tell application "System Events" to get name of first application process whose frontmost is true',
    ])
    const frontmost = output.trim().toLowerCase()
    return expected.some((name) => frontmost === name.toLowerCase())
  } catch {
    return false
  }
}
