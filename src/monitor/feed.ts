import type { FeedSnapshot } from "../rpc.ts"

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
