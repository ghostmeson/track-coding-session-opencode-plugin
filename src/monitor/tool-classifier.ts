import type { OutcomeMode, ToolCategory } from "../rpc.ts"

export type CommandKind = "test" | "build" | "lint" | "install" | "commit" | "search" | "read" | "generic"

export interface ToolClassification {
  category: ToolCategory
  area: string
  label: string
  hint: string
  files: string[]
  paths: string[]
  outcomeMode: OutcomeMode
  commandKind: CommandKind | null
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value]
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string")
  return []
}

function firstString(source: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = source[key]
    if (typeof value === "string" && value.trim()) return value
  }
  return ""
}

function collectFiles(input: unknown): string[] {
  const source = record(input)
  const values: string[] = []
  for (const key of ["filePath", "path", "file", "filename", "target"]) {
    values.push(...strings(source[key]))
  }
  for (const key of ["files", "paths"]) {
    values.push(...strings(source[key]))
  }
  return [...new Set(values)]
}

const PROJECT_ROOTS = ["src", "lib", "app", "packages", "test", "tests", "docs", "scripts"]

function partsOf(value: string): string[] {
  return value.replace(/\\/g, "/").replace(/^\.\//, "").split("/").filter(Boolean)
}

export function normalizeFile(value: string): string {
  const parts = partsOf(value)
  if (parts.length === 0) return value
  const rootIndex = parts.findIndex((part) => PROJECT_ROOTS.includes(part))
  if (rootIndex >= 0) return parts.slice(rootIndex).join("/")
  return parts.slice(-3).join("/")
}

export function normalizePath(value: string): string {
  const parts = partsOf(value)
  if (parts.length === 0) return value
  const rootIndex = parts.findIndex((part) => PROJECT_ROOTS.includes(part))
  if (rootIndex >= 0) {
    const dirs = parts.slice(rootIndex, -1)
    return dirs.length > 0 ? dirs.join("/") : parts[rootIndex]
  }
  const dirs = parts.slice(0, -1)
  return dirs.length > 0 ? dirs.slice(-2).join("/") : parts[parts.length - 1]
}

const WRAPPERS = new Set(["sudo", "time", "env", "command", "nohup", "exec"])

export function commandTokens(command: string): string[] {
  let value = command.trim()
  const segments = value.split(/\s*(?:&&|\|\||;)\s*/).filter(Boolean)
  if (segments.length > 1) {
    const narrowed = segments.filter((segment) => !/^cd\s+/.test(segment))
    if (narrowed.length > 0) value = narrowed[0]!
    else value = segments[0]!
  }
  const tokens = value.split(/\s+/).filter(Boolean)
  const result: string[] = []
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) continue
    if (WRAPPERS.has(token)) continue
    result.push(token)
  }
  return result
}

function pathArguments(tokens: string[]): string[] {
  const paths: string[] = []
  let positional = false
  for (let index = 1; index < tokens.length; index++) {
    const token = tokens[index]!
    if (token === "--") {
      positional = true
      continue
    }
    if (!positional && token.startsWith("-")) {
      if (token === "-m" || token === "-n" || token === "-e" || token === "-C" || token === "-c") index++
      continue
    }
    const cleaned = token.replace(/^["']|["']$/g, "")
    if (!cleaned || cleaned.startsWith("$")) continue
    if (/[/.]/.test(cleaned) || /^[\w-]+\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|c|h)$/.test(cleaned)) {
      paths.push(cleaned)
    }
  }
  return [...new Set(paths)]
}

interface CommandFamily {
  kind: CommandKind
  area: string
  label: string
}

function commandFamily(tokens: string[]): CommandFamily {
  const executable = (tokens[0] ?? "").split("/").pop()?.toLowerCase() ?? ""
  const next = (tokens[1] ?? "").toLowerCase()
  const third = (tokens[2] ?? "").toLowerCase()
  const generic = (): CommandFamily => ({
    kind: "generic",
    area: executable || "command",
    label: `Running ${executable || "command"}`,
  })

  if (["grep", "rg", "ag", "ack", "fd", "find"].includes(executable)) {
    return { kind: "search", area: "workspace", label: "Searching workspace" }
  }
  if (executable === "git" && next === "grep") {
    return { kind: "search", area: "workspace", label: "Searching workspace" }
  }
  if (["cat", "head", "tail", "less", "bat"].includes(executable)) {
    return { kind: "read", area: "file", label: "Reading file" }
  }
  if (executable === "sed" && /^-\w*n/.test(next)) {
    return { kind: "read", area: "file", label: "Reading file" }
  }
  if (executable === "git" && next === "commit") {
    return { kind: "commit", area: "commit", label: "Committing changes" }
  }
  if (["bun", "npm", "pnpm", "yarn"].includes(executable)) {
    if (next === "test" || (next === "run" && third === "test")) {
      return { kind: "test", area: "tests", label: "Running tests" }
    }
    if (next === "run" && ["build", "compile"].includes(third)) {
      return { kind: "build", area: "build", label: "Building" }
    }
    if (next === "run" && ["lint", "format", "check", "typecheck"].includes(third)) {
      return { kind: "lint", area: "checks", label: "Running checks" }
    }
    if (["build", "compile"].includes(next)) return { kind: "build", area: "build", label: "Building" }
    if (["lint", "format", "check", "typecheck"].includes(next)) {
      return { kind: "lint", area: "checks", label: "Running checks" }
    }
    if (next === "add" || next === "install" || next === "i") {
      return { kind: "install", area: "dependencies", label: "Installing dependencies" }
    }
  }
  if (["vitest", "jest", "pytest", "mocha", "ava"].includes(executable)) {
    return { kind: "test", area: "tests", label: "Running tests" }
  }
  if (executable === "go" && next === "test") return { kind: "test", area: "tests", label: "Running tests" }
  if (executable === "cargo" && next === "test") return { kind: "test", area: "tests", label: "Running tests" }
  if (executable === "tsc" || executable === "vite" || executable === "webpack" || executable === "make") {
    return { kind: "build", area: "build", label: "Building" }
  }
  if (["eslint", "biome", "prettier"].includes(executable)) {
    return { kind: "lint", area: "checks", label: "Running checks" }
  }
  return generic()
}

function outcomeModeFor(category: ToolCategory, kind: CommandKind | null): OutcomeMode {
  if (category === "command") {
    if (kind === "test" || kind === "build" || kind === "lint") return "pass-fail"
    if (kind === "commit") return "commit"
    return "success"
  }
  return "success"
}

function humanize(area: string): string {
  const segment = area.split("/").filter(Boolean).at(-1) ?? area
  return segment.replace(/[-_]+/g, " ").replace(/\.[a-z0-9]+$/i, "")
}

export function classifyTool(name: string, input: unknown): ToolClassification {
  const tool = name.toLowerCase().split(/[./]/).at(-1) ?? name.toLowerCase()
  const args = record(input)
  const rawFiles = collectFiles(input)
  const files = rawFiles.map(normalizeFile)
  const firstRaw = rawFiles[0] ?? ""
  const firstPath = normalizePath(firstRaw)
  const command = firstString(args, ["command", "cmd", "script"])
  const pattern = firstString(args, ["pattern", "query", "glob", "expression"])
  const description = firstString(args, ["description", "prompt", "task", "agent"])
  const skill = firstString(args, ["id", "skill", "name"])
  const base = { files, paths: [] as string[], outcomeMode: "success" as OutcomeMode, commandKind: null as CommandKind | null }

  if (["read", "cat", "view", "open"].includes(tool)) {
    const area = firstPath || "files"
    return {
      ...base,
      category: "read",
      area,
      label: `Reading ${humanize(area)}`,
      hint: firstPath || "files",
    }
  }
  if (["grep", "glob", "list", "find", "search"].includes(tool)) {
    const area = pattern || firstPath || "workspace"
    return {
      ...base,
      category: "search",
      area,
      label: `Searching ${humanize(area)}`,
      hint: pattern || firstPath || "workspace",
    }
  }
  if (["edit", "write", "patch", "apply_patch", "create", "multiedit"].includes(tool)) {
    const area = firstPath || "files"
    return {
      ...base,
      category: "edit",
      area,
      label: `Writing ${humanize(area)}`,
      hint: firstPath || "files",
    }
  }
  if (["bash", "shell", "exec", "terminal", "command"].includes(tool)) {
    const tokens = commandTokens(command)
    const family = commandFamily(tokens)
    const paths = pathArguments(tokens)
    const category: ToolCategory =
      family.kind === "search" ? "search" : family.kind === "read" ? "read" : "command"
    return {
      ...base,
      category,
      area: family.area,
      label: family.label,
      hint: command ? command.slice(0, 100) : family.label,
      paths,
      outcomeMode: outcomeModeFor(category, family.kind),
      commandKind: family.kind,
    }
  }
  if (["task", "agent", "delegate", "subagent"].includes(tool)) {
    const area = description ? description.slice(0, 60) : "agent"
    return {
      ...base,
      category: "delegate",
      area,
      label: "Delegating work",
      hint: area,
      outcomeMode: "success",
    }
  }
  if (tool === "skill") {
    const area = skill || "skill"
    return {
      ...base,
      category: "skill",
      area,
      label: `Loading ${humanize(area)}`,
      hint: area,
    }
  }
  if (tool.startsWith("todo")) {
    return {
      ...base,
      category: "plan",
      area: "plan",
      label: "Updating the task plan",
      hint: "task plan",
    }
  }

  return {
    ...base,
    category: "other",
    area: tool || "tool",
    label: `Using ${tool || "tool"}`,
    hint: name,
  }
}
