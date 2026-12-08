import { describe, expect, test } from "bun:test"
import { classifyTool, normalizePath } from "../src/monitor/tool-classifier.ts"

describe("classifyTool", () => {
  test("classifies reads with a normalized area", () => {
    const result = classifyTool("read", { filePath: "/Users/me/project/src/archive/a.ts" })
    expect(result.category).toBe("read")
    expect(result.area).toBe("src/archive")
    expect(result.label).toBe("Reading archive")
    expect(result.hint).toBe("src/archive")
    expect(result.files).toEqual(["src/archive/a.ts"])
  })

  test("classifies searches", () => {
    const result = classifyTool("grep", { pattern: "archive", path: "src/archive" })
    expect(result.category).toBe("search")
    expect(result.label).toBe("Searching archive")
  })

  test("classifies edits with multiple files", () => {
    const result = classifyTool("edit", {
      files: ["src/archive/a.ts", "src/archive/b.ts"],
    })
    expect(result.category).toBe("edit")
    expect(result.label).toBe("Writing archive")
    expect(result.files).toEqual(["src/archive/a.ts", "src/archive/b.ts"])
  })

  test("classifies test commands", () => {
    const result = classifyTool("bash", { command: "bun test src/archive" })
    expect(result.category).toBe("command")
    expect(result.area).toBe("tests")
    expect(result.label).toBe("Running tests")
  })

  test("classifies build, lint, and install commands", () => {
    expect(classifyTool("bash", { command: "bun run build" }).label).toBe("Building")
    expect(classifyTool("bash", { command: "bun run lint" }).label).toBe("Running checks")
    expect(classifyTool("bash", { command: "bun add react" }).label).toBe("Installing dependencies")
  })

  test("classifies delegation, skills, and planning", () => {
    expect(classifyTool("task", { description: "Review the archive module" }).label).toBe("Delegating work")
    expect(classifyTool("skill", { name: "archive" }).label).toBe("Loading archive")
    expect(classifyTool("todowrite", {}).label).toBe("Updating the task plan")
  })

  test("classifies by the executable, never by a path that contains test", () => {
    const grep = classifyTool("bash", { command: "grep -rn archive tools/test/archive.ts" })
    expect(grep.category).toBe("search")
    expect(grep.commandKind).toBe("search")
    expect(grep.label).not.toContain("tests")
    expect(grep.outcomeMode).toBe("success")
    expect(grep.paths).toEqual(["tools/test/archive.ts"])

    expect(classifyTool("bash", { command: "sed -n '1,20p' src/archive.ts" }).commandKind).toBe("read")
    expect(classifyTool("bash", { command: "git commit -m 'feat: archive'" }).commandKind).toBe("commit")
    expect(classifyTool("bash", { command: "rg archive src" }).commandKind).toBe("search")
    expect(classifyTool("bash", { command: "bun run demo" }).commandKind).toBe("generic")
    expect(classifyTool("bash", { command: "mytool --flag" }).label).toBe("Running mytool")
  })

  test("classifies the remaining command families", () => {
    expect(classifyTool("bash", { command: "git grep archive" }).commandKind).toBe("search")
    expect(classifyTool("bash", { command: "cat package.json" }).commandKind).toBe("read")
    expect(classifyTool("bash", { command: "bun lint" }).commandKind).toBe("lint")
    expect(classifyTool("bash", { command: "vitest run" }).commandKind).toBe("test")
    expect(classifyTool("bash", { command: "tsc --noEmit" }).commandKind).toBe("build")
  })

  test("keeps test path arguments for suite attribution", () => {
    const result = classifyTool("bash", { command: "bun test test/archive.test.ts" })
    expect(result.commandKind).toBe("test")
    expect(result.outcomeMode).toBe("pass-fail")
    expect(result.paths).toEqual(["test/archive.test.ts"])
  })

  test("uses the skill id when no name is given", () => {
    expect(classifyTool("skill", { id: "ce-work" }).label).toBe("Loading ce work")
  })

  test("falls back to the tool name", () => {
    const result = classifyTool("custom_tool", {})
    expect(result.category).toBe("other")
    expect(result.label).toBe("Using custom_tool")
    expect(result.hint).toBe("custom_tool")
  })
})

describe("normalizePath", () => {
  test("keeps the project-rooted area for absolute paths", () => {
    expect(normalizePath("/Users/me/project/src/archive/a.ts")).toBe("src/archive")
  })

  test("keeps the last two directories when no known root exists", () => {
    expect(normalizePath("deep/nested/archive/a.ts")).toBe("nested/archive")
  })
})
