import { emptyFeed, field } from "../src/monitor/feed.ts"
import { formatMilestone } from "../src/dashboard/log.ts"
import { formatFeed, type Connection } from "../src/dashboard/format.ts"
import type { Brief, FeedSnapshot, FeedStatus } from "../src/rpc.ts"

const now = Date.now()

function brief(overrides: Partial<Brief> = {}): Brief {
  return {
    now: field("U2 Vita preview card", [
      { id: "U2", label: "U2 Vita preview card", status: "in-flight", source: "plan" },
    ], { evidenceRevision: 4, sources: ["plan:docs/plans/vita.md"] }),
    done: field(
      "6 of 12 units complete",
      [
        { id: "U1", label: "U1 Archive core", status: "landed", source: "commit" },
        { id: "U3", label: "U3 ZIP reader", status: "landed", source: "commit" },
        { id: "U4", label: "U4 Extraction job", status: "landed", source: "commit" },
        { id: "U5", label: "U5 FTP lane", status: "landed", source: "commit" },
        { id: "U6", label: "U6 Progress bar", status: "landed", source: "commit" },
        { id: "U7", label: "U7 Settings screen", status: "landed", source: "commit" },
      ],
      { evidenceRevision: 4, sources: ["plan:docs/plans/vita.md", "commit:7e685e3"] },
    ),
    risk: field(
      "AES-256 creation is impossible because the SDK's AES path is stubbed.",
      [
        {
          id: "risk-aes",
          label: "AES-256 creation is impossible because the SDK's AES path is stubbed.",
          status: "active",
          source: "context",
        },
      ],
      { evidenceRevision: 4, sources: ["context:risk-aes"] },
    ),
    next: field("U8 Extraction job", [
      { id: "U8", label: "U8 Extraction job", status: "pending", source: "plan" },
    ], { evidenceRevision: 4, sources: ["plan:docs/plans/vita.md"] }),
    ...overrides,
  }
}

function milestones(status: FeedStatus) {
  return [
    { id: "m1", revision: 1, at: now - 180_000, kind: "unit-start" as const, label: "U2 Vita preview card", unit: "U2", outcome: "started", items: [] },
    { id: "m2", revision: 2, at: now - 120_000, kind: "commit" as const, label: "Add ZIP reader", unit: "U3", outcome: "committed", items: [] },
    { id: "m3", revision: 3, at: now - 60_000, kind: "risk" as const, label: "AES-256 creation is impossible because the SDK's AES path is stubbed.", unit: "U8", outcome: "stated", items: [] },
    { id: "m4", revision: 4, at: now - 20_000, kind: "unit-done" as const, label: "U5 FTP lane", unit: "U5", outcome: status === "looping" ? "failed" : "landed", items: [] },
  ]
}

function feed(status: FeedStatus, overrides: Partial<FeedSnapshot> = {}): FeedSnapshot {
  return {
    ...emptyFeed(now),
    pin: "s1",
    location: "/project",
    session: { id: "s1", title: "PS Vita FTP client and file manager" },
    status,
    brief: brief(),
    milestones: milestones(status),
    notices: [
      {
        id: "truncation",
        kind: "truncation",
        text: "Session context starts at a compaction boundary; earlier caveats come from the plan and commits.",
      },
    ],
    attention:
      status === "waiting"
        ? "Permission: delete src/archive/old.ts"
        : status === "stalled"
          ? "No activity for 3m; last step: Running tests"
          : status === "looping"
            ? "Repeated failure 3x: Running tests"
            : "",
    steps: [],
    revision: 4,
    dashboardAttached: true,
    primaryClientID: "demo",
    updatedAt: now - 5_000,
    ...overrides,
  }
}

function print(label: string, snapshot: FeedSnapshot, connection: Connection = "live", rows = 40) {
  const view = formatFeed(snapshot, { width: 76, now, connection, rows })
  console.log(`\n=== ${label} (${rows} rows) ===`)
  console.log(view.header)
  console.log(view.status)
  for (const item of snapshot.milestones) {
    console.log(formatMilestone(item, { width: 76 }))
  }
  for (const line of view.brief) console.log(line)
  console.log(view.footer)
}

print("working", feed("working"))
print("waiting", feed("waiting"))
print("stalled", feed("stalled"))
print("looping", feed("looping"))
print("idle", feed("idle", { attention: "" }))
print("ended", feed("ended", { attention: "" }))
print("short", feed("working"), "live", 20)
print("tall", feed("working"), "live", 40)
print("reopen", feed("working", { milestones: [], notices: [] }))
print("empty", emptyFeed(now), "live")
print("disconnected", feed("working"), "disconnected")
