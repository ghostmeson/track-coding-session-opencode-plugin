import type { FeedSnapshot, FeedStep } from "../rpc.ts"
import { formatElapsed, formatTime, truncate } from "./format.ts"
import type { DashboardConnection } from "./client.ts"

export function isFinishedStep(step: FeedStep): boolean {
  return Boolean(step.outcome) && step.outcome !== "running"
}

export function shouldFlushSteps(feed: FeedSnapshot, connection: DashboardConnection): boolean {
  if (connection !== "live") return false
  return feed.status === "waiting" || feed.status === "idle" || feed.status === "ended"
}

export function pendingSteps(feed: FeedSnapshot, printed: ReadonlySet<string>): FeedStep[] {
  return feed.steps.filter((step) => !printed.has(step.id) && !isFinishedStep(step))
}

export function nextLogSteps(
  feed: FeedSnapshot,
  printed: ReadonlySet<string>,
  flush: boolean,
): FeedStep[] {
  return feed.steps.filter(
    (step) => !printed.has(step.id) && (isFinishedStep(step) || flush),
  )
}

export interface LogStepOptions {
  width: number
  now: number
  active?: boolean
  fallbackOutcome?: string
}

export function formatLogStep(step: FeedStep, options: LogStepOptions): string {
  const outcome =
    step.outcome === "running"
      ? options.active
        ? ""
        : options.fallbackOutcome ?? "done"
      : step.outcome || (options.active ? "" : options.fallbackOutcome ?? "")
  const elapsed = options.active ? ` (${formatElapsed(Math.max(0, options.now - step.at))})` : ""
  const delegated = step.delegated ? "delegated " : ""
  const hint = step.hint ? ` · ${step.hint}` : ""
  const suffix = outcome ? ` — ${outcome}` : ""
  const prefix = `${formatTime(step.at)}  ${delegated}`
  const tail = `${suffix}${elapsed}`
  const room = Math.max(4, options.width - prefix.length - tail.length)
  return truncate(`${prefix}${truncate(`${step.label}${hint}`, room)}${tail}`, options.width)
}

export function formatStateNotice(
  feed: FeedSnapshot,
  connection: DashboardConnection,
  now: number,
): string | null {
  if (connection === "disconnected") {
    return `${formatTime(now)}  DISCONNECTED  Reconnecting...`
  }
  if (feed.status === "waiting") {
    return `${formatTime(now)}  WAITING  ${feed.attention || "Turn complete"}`
  }
  if (feed.status === "stalled") {
    return `${formatTime(now)}  STALLED  ${feed.attention || "No recent activity"}`
  }
  if (feed.status === "looping") {
    return `${formatTime(now)}  LOOPING  ${feed.attention || "Repeated failure"}`
  }
  if (feed.status === "ended") {
    return `${formatTime(now)}  ENDED  ${feed.attention || "Session ended"}`
  }
  return null
}

export function stateNoticeKey(
  feed: FeedSnapshot,
  connection: DashboardConnection,
): string {
  return `${connection}:${feed.status}:${feed.attention}`
}
