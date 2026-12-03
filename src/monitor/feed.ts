import type { FeedSession, FeedSnapshot, FeedStatus, FeedStep } from "../rpc.ts"

export function emptyFeed(now = Date.now()): FeedSnapshot {
  return {
    pin: null,
    location: null,
    session: null,
    status: "idle",
    headline: "",
    attention: "",
    steps: [],
    revision: 0,
    dashboardAttached: false,
    primaryClientID: null,
    updatedAt: now,
  }
}

export function sessionLabel(session: FeedSession | null, pin: string | null): string {
  if (session?.title) return session.title
  if (session?.id) return session.id
  return pin ?? "No session pinned"
}

export function replaceSteps(feed: FeedSnapshot, steps: FeedStep[]): FeedSnapshot {
  return { ...feed, steps }
}

export function withStatus(feed: FeedSnapshot, status: FeedStatus): FeedSnapshot {
  return { ...feed, status }
}
