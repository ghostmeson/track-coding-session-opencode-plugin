import type { Brief, BriefField, FeedSnapshot, FeedStatus } from "../rpc.ts"

export type Connection = "live" | "disconnected"

export const BRIEF_LABEL_WIDTH = 6

export interface DashboardOptions {
  width: number
  now: number
  connection: Connection
  rows?: number
}

export interface DashboardView {
  header: string
  badge: string
  status: string
  brief: string[]
  footer: string
  empty: boolean
}

export function truncate(value: string, width: number): string {
  if (width <= 0) return ""
  if (value.length <= width) return value
  if (width <= 3) return value.slice(0, width)
  return `${value.slice(0, width - 3)}...`
}

export function wrapText(value: string, width: number): string[] {
  const max = Math.max(8, width)
  const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean)
  if (words.length === 0) return [""]
  const lines: string[] = []
  let line = ""
  for (const word of words) {
    if (!line) {
      line = word
      continue
    }
    if (`${line} ${word}`.length <= max) {
      line = `${line} ${word}`
      continue
    }
    lines.push(line)
    line = word
  }
  if (line) lines.push(line)
  return lines
}

export function formatTime(at: number): string {
  const date = new Date(at)
  const hours = String(date.getHours()).padStart(2, "0")
  const minutes = String(date.getMinutes()).padStart(2, "0")
  return `${hours}:${minutes}`
}

export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1_000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${minutes % 60}m`
}

export function badgeFor(status: FeedStatus, connection: Connection): string {
  if (connection === "disconnected") return "[DISCONNECTED]"
  return `[${status.toUpperCase()}]`
}

function itemLabels(field: BriefField, compact = false, limit = 3, earliest = false): string[] {
  if (field.items.length > 0) {
    const items = compact
      ? earliest
        ? field.items.slice(0, limit)
        : field.items.slice(-limit)
      : field.items
    return items.map((item) => (item.status === "reported" ? `${item.label} (reported)` : item.label))
  }
  return [field.text]
}

export function briefText(name: keyof Brief, field: BriefField, compact = false): string {
  if (field.mode === "reading") return "Reading session..."
  if (field.items.length === 0) return field.text
  if (field.mode === "model") return field.text
  if (name === "next") return field.text
  if (name === "done") {
    const completed = field.items.filter((item) => item.status === "landed")
    const chosen =
      compact && completed.length > 0 ? completed.slice(-3) : compact ? field.items.slice(-3) : field.items
    const labels = chosen.map((item) => (item.status === "reported" ? `${item.label} (reported)` : item.label))
    if (labels.length === 0) return field.text
    return `${field.text}: ${labels.join("; ")}`
  }
  const labels = itemLabels(field, compact, 3, name === "now")
  if (name === "now" && compact) return `${field.items.length} in flight: ${labels.join("; ")}`
  return labels.join("; ")
}

function section(name: string, text: string, width: number): string[] {
  const body = wrapText(text, width - BRIEF_LABEL_WIDTH)
  const label = name.padEnd(BRIEF_LABEL_WIDTH)
  return body.map((line, index) => (index === 0 ? `${label}${line}` : `${" ".repeat(BRIEF_LABEL_WIDTH)}${line}`))
}

function sectionFor(name: keyof Brief, title: string, field: BriefField, width: number, compact = false): string[] {
  return section(title, briefText(name, field, compact), width)
}

export function formatBrief(brief: Brief, width: number, rows = 40): string[] {
  const budget = Math.max(6, rows - 1)
  const available = Math.max(3, budget - 2)
  const compact = [
    ...sectionFor("now", "Now", brief.now, width, true),
    ...sectionFor("done", "Done", brief.done, width, true),
    ...sectionFor("risk", "Risk", brief.risk, width),
    ...sectionFor("next", "Next", brief.next, width),
  ]
  if (rows < 30 && compact.length <= available) return compact
  if (rows >= 30) {
    const full = [
      ...sectionFor("now", "Now", brief.now, width),
      ...sectionFor("done", "Done", brief.done, width),
      ...sectionFor("risk", "Risk", brief.risk, width),
      ...sectionFor("next", "Next", brief.next, width),
    ]
    if (full.length <= available) return full
  }
  if (compact.length <= available) return compact

  const tight = [
    ...sectionFor("now", "Now", brief.now, width, true).slice(0, 1),
    ...sectionFor("done", "Done", brief.done, width, true).slice(0, 1),
    ...sectionFor("risk", "Risk", brief.risk, width),
    ...sectionFor("next", "Next", brief.next, width),
  ]
  if (tight.length <= available) return tight

  const nowLine = sectionFor("now", "Now", brief.now, width, true).slice(0, 1)
  const doneLine = sectionFor("done", "Done", brief.done, width, true).slice(0, 1)
  const risk = sectionFor("risk", "Risk", brief.risk, width).map((line) => truncate(line, width))
  const next = sectionFor("next", "Next", brief.next, width).map((line) => truncate(line, width))
  const remaining = Math.max(2, available - nowLine.length - doneLine.length)
  const riskKeep = Math.max(1, Math.ceil(remaining / 2))
  const nextKeep = Math.max(1, remaining - riskKeep)
  return [...nowLine, ...doneLine, ...risk.slice(0, riskKeep), ...next.slice(0, nextKeep)]
}

export function formatFeed(feed: FeedSnapshot, options: DashboardOptions): DashboardView {
  const width = Math.max(20, options.width)
  const empty = !feed.pin
  const tone: FeedStatus = options.connection === "disconnected" ? "disconnected" : feed.status
  const sessionTitle = feed.session?.title || feed.session?.id || ""
  const header = empty
    ? "Session Monitor · no session pinned"
    : `Session Monitor · ${sessionTitle || "watching"}`
  const badge = badgeFor(tone, options.connection)
  const attention = empty
    ? "Run 'Watch this session' in an OpenCode session."
    : options.connection === "disconnected"
      ? `Disconnected — last update ${formatTime(feed.updatedAt)}`
      : feed.attention ||
        (feed.status === "waiting" ? "Turn complete" : feed.status === "ended" ? "Session ended" : "")
  const status = truncate(
    empty ? `${badge} No session pinned` : `${badge}${attention ? ` ${attention}` : ""}`,
    width,
  )
  const brief = empty
    ? ["Now   No session pinned"]
    : formatBrief(feed.brief, width, options.rows ?? 40)
  const footer = empty
    ? "Waiting for a pinned session · q quit"
    : options.connection === "disconnected"
      ? "Reconnecting... · q quit"
      : `live · updated ${formatElapsed(Math.max(0, options.now - feed.updatedAt))} ago · q quit`

  return {
    header: truncate(header, width),
    badge,
    status,
    brief,
    footer: truncate(footer, width),
    empty,
  }
}
