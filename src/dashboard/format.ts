import type { FeedSnapshot, FeedStatus, FeedStep } from "../rpc.ts"

export type Connection = "live" | "disconnected"

export interface DashboardOptions {
  width: number
  now: number
  connection: Connection
  scroll?: number
  visible?: number
}

export interface TimelineLine {
  time: string
  label: string
  hint: string
  outcome: string
  delegated: boolean
  current: boolean
  elapsed: string
  rendered: string
}

export interface DashboardView {
  header: string
  headline: string
  badge: string
  attention: string
  timeline: TimelineLine[]
  footer: string
  banner: string
  tone: FeedStatus
  empty: boolean
}

export function truncate(value: string, width: number): string {
  if (width <= 0) return ""
  if (value.length <= width) return value
  if (width <= 3) return value.slice(0, width)
  return `${value.slice(0, width - 3)}...`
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

function stepLine(step: FeedStep, current: boolean, elapsed: string): string {
  const parts: string[] = []
  if (step.delegated) parts.push("delegated")
  parts.push(step.label)
  if (step.hint) parts.push(`· ${step.hint}`)
  if (step.outcome) parts.push(`— ${step.outcome}`)
  if (current && elapsed) parts.push(`(${elapsed})`)
  return `${formatTime(step.at)} ${parts.join(" ")}`
}

export function formatFeed(feed: FeedSnapshot, options: DashboardOptions): DashboardView {
  const width = Math.max(20, options.width)
  const empty = !feed.pin
  const tone: FeedStatus = options.connection === "disconnected" ? "disconnected" : feed.status
  const sessionTitle = feed.session?.title || feed.session?.id || ""
  const header = empty
    ? "Session Monitor · no session pinned"
    : `Session Monitor · ${sessionTitle || "watching"}`
  const headline = empty ? "No session pinned" : feed.headline || "Watching session"
  const badge = badgeFor(tone, options.connection)
  const attention = empty
    ? "Run 'Watch this session' in an OpenCode session."
    : feed.attention || (feed.status === "waiting" ? "Turn complete" : "")
  const banner =
    options.connection === "disconnected"
      ? `Disconnected — last update ${formatTime(feed.updatedAt)}`
      : feed.status === "ended"
        ? "Session ended"
        : ""
  const visible = Math.max(4, options.visible ?? 12)
  const scroll = Math.max(0, options.scroll ?? 0)
  const end = Math.max(0, feed.steps.length - scroll)
  const start = Math.max(0, end - visible)
  const timeline = feed.steps.slice(start, end).map((step, index) => {
    const current = feed.status === "working" && start + index === feed.steps.length - 1
    const elapsed = current ? formatElapsed(Math.max(0, options.now - step.at)) : ""
    const rendered = truncate(stepLine(step, current, elapsed), width)
    return {
      time: formatTime(step.at),
      label: step.label,
      hint: step.hint,
      outcome: step.outcome,
      delegated: step.delegated,
      current,
      elapsed,
      rendered,
    }
  })
  const footer = empty
    ? "Waiting for a pinned session · q quit"
    : options.connection === "disconnected"
      ? "Reconnecting... · q quit"
      : `updated ${formatElapsed(Math.max(0, options.now - feed.updatedAt))} ago · q quit · ↑/↓ scroll`

  return {
    header: truncate(header, width),
    headline: truncate(headline, width),
    badge,
    attention: truncate(attention, width),
    timeline,
    footer: truncate(footer, width),
    banner: truncate(banner, width),
    tone,
    empty,
  }
}
