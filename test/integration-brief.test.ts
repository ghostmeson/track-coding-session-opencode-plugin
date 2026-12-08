import { describe, expect, test } from "bun:test"
import { defaultConfig, type MonitorConfig } from "../src/config.ts"
import { formatBrief } from "../src/dashboard/format.ts"
import { nextMilestones } from "../src/dashboard/log.ts"
import { Monitor, type MonitorEvidence, type SessionSummary } from "../src/monitor/observer.ts"
import { parsePlan } from "../src/monitor/work-plan.ts"
import { createClock } from "./helpers/clock.ts"
import { event } from "./helpers/events.ts"
import { memoryStorage, sessionReader } from "./helpers/fakes.ts"
import { VITA_COMMITS, VITA_MESSAGES, VITA_PLAN, VITA_PLAN_PATH } from "./fixtures/vita-archive.ts"

function vitaEvidence(): MonitorEvidence {
  return {
    history: async (_sessionID, revision) => ({
      messages: VITA_MESSAGES,
      compactionBoundary: { at: 1_000_000, summary: "Earlier units landed." },
      evidenceRevision: revision,
    }),
    plan: async (_input, revision) => parsePlan(VITA_PLAN, VITA_PLAN_PATH, revision),
    commits: async (_input, revision) => ({
      commits: VITA_COMMITS,
      evidenceRevision: revision,
      notice: null,
    }),
  }
}

const vitaSessions: SessionSummary[] = [
  { id: "vita", title: "PS Vita FTP client and file manager", time: { created: 1_000_000 } },
  {
    id: "child-u2",
    parentID: "vita",
    title: "Implement U2 Vita preview card",
    agent: "general",
    time: { created: 1_000_070, busy: 1_000_070 },
  },
]

async function setupVita(
  options: { evidence?: MonitorEvidence; config?: Partial<MonitorConfig>; sessions?: SessionSummary[] } = {},
) {
  const clock = createClock()
  let ready: () => void = () => {}
  const settled = new Promise<void>((resolve) => {
    ready = resolve
  })
  const monitor = new Monitor({
    session: sessionReader(options.sessions ?? vitaSessions),
    storage: memoryStorage(),
    config: { ...defaultConfig, headlineModel: null, ...options.config },
    now: () => clock.now(),
    onFeed: (feed) => {
      if (feed.brief.now.mode !== "reading") ready()
    },
    evidence: options.evidence ?? vitaEvidence(),
  })
  const first = await monitor.watch("vita", "/project")
  await settled
  return { monitor, clock, first }
}

describe("PM brief integration", () => {
  test("a mid-run pin shows Now U2, six landed units, the AES risk, and U8 next", async () => {
    const { monitor, first } = await setupVita()
    expect(first.brief.now.text).toBe("Reading session...")
    expect(first.brief.now.mode).toBe("reading")

    const snapshot = monitor.snapshot()
    expect(snapshot.brief.now.text).toContain("U2")
    expect(snapshot.brief.done.items.filter((item) => item.status === "landed")).toHaveLength(6)
    expect(snapshot.brief.done.items.find((item) => item.id === "U12")?.status).toBe("reported")
    expect(snapshot.brief.done.text).toContain("since compaction")
    expect(snapshot.brief.risk.text).toContain("AES-256")
    expect(snapshot.brief.next.text).toContain("U8")
    expect(snapshot.brief.next.text).not.toContain("U10")
    expect(snapshot.notices.some((notice) => notice.kind === "truncation")).toBe(true)
    expect(snapshot.steps.every((step) => !step.delegated || step.category === "delegate")).toBe(true)
  })

  test("backfill puts history in the brief only, not in the live milestone log", async () => {
    const { monitor } = await setupVita()
    expect(monitor.snapshot().milestones).toEqual([])
  })

  test("a child settling after the first brief emits one live milestone and marks the unit reported", async () => {
    const { monitor } = await setupVita()
    monitor.handleEvent(event("session.execution.succeeded", { sessionID: "child-u2" }))
    monitor.handleIdle("child-u2", [])
    const snapshot = monitor.snapshot()
    const finishes = snapshot.milestones.filter((milestone) => milestone.kind === "delegate-finish")
    expect(finishes).toHaveLength(1)
    expect(finishes[0]?.unit).toBe("U2")
    expect(snapshot.brief.done.items.find((item) => item.id === "U2")?.status).toBe("reported")
    expect(nextMilestones(snapshot, new Set(snapshot.milestones.map((item) => item.id)))).toEqual([])
  })

  test("a 20-row terminal keeps Risk and Next while 40 rows reveal the full lists", async () => {
    const { monitor } = await setupVita()
    const brief = monitor.snapshot().brief
    const short = formatBrief(brief, 76, 20).join("\n")
    expect(short).toContain("Risk")
    expect(short).toContain("AES-256")
    expect(short).toContain("Next")
    expect(short).toContain("U8 Extraction job")
    expect(short).not.toContain("U1 Archive core")

    const tall = formatBrief(brief, 76, 40).join("\n")
    expect(tall).toContain("U1 Archive")
    expect(tall).toContain("U7")
  })

  test("a null model renders the same fields without a notice", async () => {
    const { monitor } = await setupVita()
    expect(monitor.snapshot().notices.some((notice) => notice.kind === "model")).toBe(false)
    expect(monitor.snapshot().brief.now.mode).toBe("deterministic")
  })

  test("no plan and no stated feature invents no name", async () => {
    const { monitor } = await setupVita({
      evidence: {
        history: async (_sessionID, revision) => ({
          messages: [],
          compactionBoundary: null,
          evidenceRevision: revision,
        }),
        plan: async (_input, revision) => ({
          path: null,
          units: [],
          evidenceRevision: revision,
          notice: null,
        }),
        commits: async (_input, revision) => ({
          commits: [],
          evidenceRevision: revision,
          notice: null,
        }),
      },
      sessions: [{ id: "vita", title: "Untitled" }],
    })
    const brief = monitor.snapshot().brief
    expect(brief.now.text).toBe("No active unit")
    expect(brief.done.text).toBe("No completed work yet")
    expect(brief.risk.text).toBe("No active risks")
    expect(brief.next.text).toBe("No next step known")
  })

  test("live parent work starts a unit and a live milestone prints once", async () => {
    const { monitor } = await setupVita()
    const before = monitor.snapshot().milestones.length
    monitor.handleEvent(
      event("session.tool.input.started", { sessionID: "vita", id: "e1", name: "edit" }, 2_000_000),
    )
    monitor.handleEvent(
      event(
        "session.tool.called",
        { sessionID: "vita", id: "e1", input: { filePath: "src/archive/aes.ts" } },
        2_000_001,
      ),
    )
    const milestones = monitor.snapshot().milestones.slice(before)
    expect(milestones.some((milestone) => milestone.kind === "unit-start" && milestone.unit === "U8")).toBe(
      true,
    )
    expect(milestones.some((milestone) => milestone.kind === "risk")).toBe(false)
    monitor.handleEvent(
      event("session.step.ended", { sessionID: "vita", files: ["src/archive/aes.ts"] }, 2_000_002),
    )
    expect(monitor.snapshot().milestones.slice(before).length).toBe(milestones.length)
  })
})
