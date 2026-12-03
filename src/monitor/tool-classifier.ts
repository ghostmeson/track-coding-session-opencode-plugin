export type ToolCategory = "read" | "search" | "edit" | "command" | "delegate" | "skill" | "plan" | "other"

export interface ToolClassification {
  category: ToolCategory
  area: string
  label: string
  hint: string
  files: string[]
  delegatedHint: string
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

function commandFamily(command: string): { area: string; label: string } {
  const lower = command.toLowerCase()
  if (/\b(test|vitest|jest|pytest|bun test)\b/.test(lower)) return { area: "tests", label: "Running tests" }
  if (/\b(lint|eslint|biome|prettier|format)\b/.test(lower)) return { area: "checks", label: "Running checks" }
  if (/\b(build|tsc|vite build|webpack)\b/.test(lower)) return { area: "build", label: "Building" }
  if (/\b(install|bun add|npm i|pnpm add|yarn add)\b/.test(lower)) {
    return { area: "dependencies", label: "Installing dependencies" }
  }
  const token = command.trim().split(/\s+/)[0] || "command"
  return { area: token, label: `Running ${token}` }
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
  const skill = firstString(args, ["skill", "name"])

  if (["read", "cat", "view", "open"].includes(tool)) {
    const area = firstPath || "files"
    return {
      category: "read",
      area,
      label: `Reading ${humanize(area)}`,
      hint: firstPath || "files",
      files,
      delegatedHint: description,
    }
  }
  if (["grep", "glob", "list", "find", "search"].includes(tool)) {
    const area = pattern || firstPath || "workspace"
    return {
      category: "search",
      area,
      label: `Searching ${humanize(area)}`,
      hint: pattern || firstPath || "workspace",
      files,
      delegatedHint: description,
    }
  }
  if (["edit", "write", "patch", "apply_patch", "create", "multiedit"].includes(tool)) {
    const area = firstPath || "files"
    return {
      category: "edit",
      area,
      label: `Writing ${humanize(area)}`,
      hint: firstPath || "files",
      files,
      delegatedHint: description,
    }
  }
  if (["bash", "shell", "exec", "terminal", "command"].includes(tool)) {
    const family = commandFamily(command)
    return {
      category: "command",
      area: family.area,
      label: family.label,
      hint: command ? command.slice(0, 100) : family.label,
      files,
      delegatedHint: description,
    }
  }
  if (["task", "agent", "delegate", "subagent"].includes(tool)) {
    const area = description ? description.slice(0, 60) : "agent"
    return {
      category: "delegate",
      area,
      label: "Delegating work",
      hint: area,
      files,
      delegatedHint: area,
    }
  }
  if (tool === "skill") {
    const area = skill || "skill"
    return {
      category: "skill",
      area,
      label: `Loading ${humanize(area)}`,
      hint: area,
      files,
      delegatedHint: description,
    }
  }
  if (tool.startsWith("todo")) {
    return {
      category: "plan",
      area: "plan",
      label: "Updating the task plan",
      hint: "task plan",
      files,
      delegatedHint: description,
    }
  }

  return {
    category: "other",
    area: tool || "tool",
    label: `Using ${tool || "tool"}`,
    hint: name,
    files,
    delegatedHint: description,
  }
}
