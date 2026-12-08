import type { FeedMilestone, FeedSnapshot } from "../rpc.ts"
import { formatTime, truncate } from "./format.ts"
import type { Connection } from "./format.ts"

export function nextMilestones(
  feed: FeedSnapshot,
  printed: ReadonlySet<string>,
): FeedMilestone[] {
  return feed.milestones.filter((milestone) => !printed.has(milestone.id))
}

export interface MilestoneOptions {
  width: number
}

export function formatMilestone(milestone: FeedMilestone, options: MilestoneOptions): string {
  const prefix = `${formatTime(milestone.at)}  `
  const showUnit =
    milestone.unit &&
    !["risk", "decision", "blocker"].includes(milestone.kind) &&
    !milestone.label.startsWith(`${milestone.unit} `)
  const unit = showUnit ? `${milestone.unit} ` : ""
  const suffix = milestone.outcome ? ` — ${milestone.outcome}` : ""
  const room = Math.max(4, options.width - prefix.length - suffix.length)
  return truncate(`${prefix}${truncate(`${unit}${milestone.label}`, room)}${suffix}`, options.width)
}

export function formatStateNotice(connection: Connection, now: number): string | null {
  if (connection === "disconnected") return `${formatTime(now)}  DISCONNECTED  Reconnecting...`
  return null
}

export function stateNoticeKey(connection: Connection): string {
  return connection
}

export function formatNotice(text: string, width: number, now: number): string {
  return truncate(`${formatTime(now)}  NOTICE  ${text}`, width)
}
