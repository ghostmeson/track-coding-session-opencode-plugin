import { describe, expect, test } from "bun:test"
import { terminalIsFrontmost } from "../src/focus.ts"

describe("terminal focus probe", () => {
  test("recognizes Terminal and iTerm as frontmost", async () => {
    expect(
      await terminalIsFrontmost({
        platform: "darwin",
        termProgram: "Apple_Terminal",
        run: async () => "Terminal\n",
      }),
    ).toBe(true)
    expect(
      await terminalIsFrontmost({
        platform: "darwin",
        termProgram: "iTerm.app",
        run: async () => "iTerm2\n",
      }),
    ).toBe(true)
  })

  test("does not confuse Xcode with the VS Code terminal", async () => {
    expect(
      await terminalIsFrontmost({
        platform: "darwin",
        termProgram: "vscode",
        run: async () => "Xcode\n",
      }),
    ).toBe(false)
    expect(
      await terminalIsFrontmost({
        platform: "darwin",
        termProgram: "vscode",
        run: async () => "Code\n",
      }),
    ).toBe(true)
  })

  test("returns false when another app is frontmost", async () => {
    expect(
      await terminalIsFrontmost({
        platform: "darwin",
        termProgram: "Apple_Terminal",
        run: async () => "Adobe Lightroom\n",
      }),
    ).toBe(false)
  })

  test("returns false for unknown terminals and non-macOS platforms", async () => {
    expect(
      await terminalIsFrontmost({
        platform: "darwin",
        termProgram: "WezTerm",
        run: async () => "WezTerm\n",
      }),
    ).toBe(true)
    expect(
      await terminalIsFrontmost({
        platform: "darwin",
        termProgram: "unknown",
        run: async () => "Terminal\n",
      }),
    ).toBe(false)
    expect(
      await terminalIsFrontmost({
        platform: "linux",
        termProgram: "Apple_Terminal",
        run: async () => "Terminal\n",
      }),
    ).toBe(false)
  })

  test("returns false when the probe fails", async () => {
    expect(
      await terminalIsFrontmost({
        platform: "darwin",
        termProgram: "Apple_Terminal",
        run: async () => {
          throw new Error("no access")
        },
      }),
    ).toBe(false)
  })
})
