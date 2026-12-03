import { emptyFeed } from "../src/monitor/feed.ts"
import { formatFeed, type Connection } from "../src/dashboard/format.ts"
import type { FeedSnapshot, FeedStatus } from "../src/rpc.ts"

const now = Date.now()

function feed(status: FeedStatus, overrides: Partial<FeedSnapshot> = {}): FeedSnapshot {
  return {
    ...emptyFeed(now),
    pin: "s1",
    location: "/project",
    session: { id: "s1", title: "Build archive export" },
    status,
    headline: "Building archive creation",
    attention:
      status === "waiting" ? "Permission: delete src/archive/old.ts" : status === "stalled" ? "No activity for 3m; last step: Running tests" : status === "looping" ? "Repeated failure 3x: Running tests" : "",
    steps: [
      { id: "step-1", at: now - 180_000, category: "read", label: "Reading archive", hint: "src/archive", outcome: "3 files", files: [], delegated: false },
      { id: "step-2", at: now - 120_000, category: "edit", label: "Writing archive logic", hint: "src/archive", outcome: "2 files", files: [], delegated: false },
      { id: "step-3", at: now - 20_000, category: "command", label: "Running tests", hint: "bun test", outcome: status === "looping" ? "failed" : "", files: [], delegated: false },
    ],
    revision: 4,
    dashboardAttached: true,
    primaryClientID: "demo",
    updatedAt: now - 5_000,
    ...overrides,
  }
}

function print(label: string, snapshot: FeedSnapshot, connection: Connection = "live") {
  const view = formatFeed(snapshot, { width: 76, now, connection, visible: 8 })
  console.log(`\n=== ${label} ===`)
  console.log(view.header)
  if (view.banner) console.log(view.banner)
  console.log(`${view.headline} ${view.badge}`)
  if (view.attention) console.log(view.attention)
  for (const line of view.timeline) {
    const parts = [line.time]
    if (line.delegated) parts.push("delegated")
    parts.push(line.label)
    if (line.hint) parts.push(`· ${line.hint}`)
    if (line.outcome) parts.push(`— ${line.outcome}`)
    if (line.current && line.elapsed) parts.push(`(${line.elapsed})`)
    console.log(parts.join(" "))
  }
  console.log(view.footer)
}

print("working", feed("working"))
print("waiting", feed("waiting"))
print("stalled", feed("stalled"))
print("looping", feed("looping"))
print("idle", feed("idle", { attention: "", steps: [] }))
print("ended", feed("ended", { attention: "" }))
print("empty", emptyFeed(now), "live")
print("disconnected", feed("working"), "disconnected")
