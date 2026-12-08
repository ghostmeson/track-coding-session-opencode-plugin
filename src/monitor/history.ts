import type { HistoryMessage, HistoryRead } from "./types.ts"

export interface BackgroundResult {
  kind: "subagent" | "shell" | "other"
  sessionID: string | null
  unit: string | null
  title: string
  text: string
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

function string(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function number(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function attachmentNames(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const names: string[] = []
  for (const entry of value) {
    const file = record(entry)
    const name = string(file.name) || string(file.description) || string(file.uri)
    if (name) names.push(name)
  }
  return names
}

function toolContent(value: unknown): string {
  if (!Array.isArray(value)) return ""
  const parts: string[] = []
  for (const entry of value) {
    const item = record(entry)
    if (item.type === "text" && typeof item.text === "string") parts.push(item.text)
    if (item.type === "file" && typeof item.name === "string") parts.push(item.name)
  }
  return parts.join("\n")
}

function normalizeAssistant(message: Record<string, unknown>, id: string, at: number): HistoryMessage[] {
  const messages: HistoryMessage[] = []
  const content = Array.isArray(message.content) ? message.content : []
  const text: string[] = []
  for (const entry of content) {
    const block = record(entry)
    if (block.type === "text" && typeof block.text === "string") {
      text.push(block.text)
      continue
    }
    if (block.type !== "tool") continue
    const state = record(block.state)
    const input = record(state.input)
    const status = string(state.status)
    messages.push({
      id: `${id}:${string(block.id) || "tool"}`,
      at: number(record(block.time).created) || at,
      role: "tool",
      text: toolContent(state.content),
      files: [],
      tool: {
        name: string(block.name),
        input,
        status: status === "completed" ? "completed" : status === "error" ? "error" : "running",
        error: string(record(state.error).message),
      },
    })
  }
  if (text.length > 0) {
    messages.unshift({
      id,
      at,
      role: "assistant",
      text: text.join("\n"),
      files: [],
    })
  }
  return messages
}

/**
 * Normalizes the post-compaction session context into a small, testable history.
 * The plugin exposes only this context, so a leading compaction is the boundary.
 */
export function normalizeHistory(messages: unknown[], evidenceRevision = 0): HistoryRead {
  const normalized: HistoryMessage[] = []
  let compactionBoundary: HistoryRead["compactionBoundary"] = null

  for (const [index, raw] of messages.entries()) {
    const message = record(raw)
    const type = string(message.type)
    const id = string(message.id) || `message-${index}`
    const at = number(record(message.time).created)

    if (type === "user") {
      normalized.push({
        id,
        at,
        role: "user",
        text: string(message.text),
        files: attachmentNames(message.files),
      })
      continue
    }
    if (type === "synthetic" || type === "system") {
      normalized.push({ id, at, role: type, text: string(message.text), files: [] })
      continue
    }
    if (type === "assistant") {
      normalized.push(...normalizeAssistant(message, id, at))
      continue
    }
    if (type === "compaction") {
      const status = string(message.status)
      const summary = string(message.summary)
      if (status === "completed" && !compactionBoundary) {
        compactionBoundary = { at, summary }
      }
      normalized.push({
        id,
        at,
        role: "compaction",
        text: summary,
        files: [],
        outcome: status === "completed" ? "succeeded" : status === "failed" ? "failed" : "interrupted",
      })
      continue
    }
    if (type === "idle") {
      const outcome = string(message.outcome)
      normalized.push({
        id,
        at,
        role: "idle",
        text: "",
        files: [],
        outcome: outcome === "failed" ? "failed" : outcome === "interrupted" ? "interrupted" : "succeeded",
      })
      continue
    }
    if (type === "shell") {
      normalized.push({
        id,
        at,
        role: "shell",
        text: string(message.command),
        files: [],
        tool: {
          name: "bash",
          input: { command: string(message.command) },
          status: string(message.status) === "running" ? "running" : "completed",
        },
      })
      continue
    }
  }

  normalized.sort((a, b) => a.at - b.at)
  return { messages: normalized, compactionBoundary, evidenceRevision }
}

export function parseBackgroundResult(value: string): BackgroundResult | null {
  const match = value.match(/<background-result\b([^>]*)>([\s\S]*?)<\/background-result>/i)
  if (!match) return null
  const attrs = match[1] ?? ""
  const body = (match[2] ?? "").trim()
  const kindMatch = attrs.match(/\bkind\s*=\s*["']([^"']+)["']/i)
  const sessionMatch = attrs.match(/\bsession(?:ID)?\s*=\s*["']([^"']+)["']/i) ?? body.match(/\bsession(?:ID)?\s*[:=]\s*["']?([\w-]+)/i)
  const unitMatch = attrs.match(/\bunit\s*=\s*["']([^"']+)["']/i) ?? body.match(/\b(U\d+)\b/)
  const titleMatch = attrs.match(/\btitle\s*=\s*["']([^"']+)["']/i)
  const kind = (kindMatch?.[1] ?? "other").toLowerCase()
  return {
    kind: kind === "subagent" || kind === "shell" ? kind : "other",
    sessionID: sessionMatch?.[1] ?? null,
    unit: unitMatch?.[1] ?? null,
    title: titleMatch?.[1] ?? "",
    text: body,
  }
}
