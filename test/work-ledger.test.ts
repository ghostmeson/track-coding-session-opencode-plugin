import { describe, expect, test } from "bun:test"
import { parsePlan } from "../src/monitor/work-plan.ts"
import { WorkLedger, type LedgerEvidence } from "../src/monitor/work-ledger.ts"
import type { ChildRecord, Commit, PlanRead } from "../src/monitor/types.ts"
import { VITA_CHILDREN, VITA_COMMITS, VITA_MESSAGES, VITA_PLAN, VITA_PLAN_PATH } from "./fixtures/vita-archive.ts"

const plan = (): PlanRead => parsePlan(VITA_PLAN, VITA_PLAN_PATH, 4)

function evidence(overrides: Partial<LedgerEvidence> = {}): LedgerEvidence {
  return {
    revision: 4,
    now: 1_000_100,
    messages: VITA_MESSAGES,
    plan: plan(),
    commits: VITA_COMMITS,
    children: VITA_CHILDREN,
    steps: [],
    taskStart: 1_000_000,
    compactionBoundaryLabel: "since compaction",
    ...overrides,
  }
}

function commit(hash: string, subject: string, files: string[], at = 1_000_200): Commit {
  return { hash, subject, at, files }
}

describe("work ledger", () => {
  test("the Vita fixture shows U2 in flight, six landed units, the AES risk, and U8 next", () => {
    const ledger = new WorkLedger()
    const result = ledger.update(evidence(), { silent: true })
    expect(result.brief.now.text).toContain("U2")
    expect(result.brief.done.text).toContain("6 of 12")
    expect(result.brief.done.text).toContain("since compaction")
    expect(result.brief.done.items.filter((item) => item.status === "landed")).toHaveLength(6)
    expect(result.brief.risk.text).toContain("AES-256")
    expect(result.brief.next.text).toContain("U8")
    expect(result.brief.next.text).not.toContain("U10")
    expect(result.brief.done.items.find((item) => item.id === "U12")?.status).toBe("reported")
  })

  test("a plan-only completion is reported, not counted as landed", () => {
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({ commits: [], children: [], messages: [] }),
      { silent: true },
    )
    const u12 = result.brief.done.items.find((item) => item.id === "U12")
    expect(u12?.status).toBe("reported")
    expect(result.brief.done.text).toContain("0 of 12")
  })

  test("a parent editing a unit file enters that unit in Now without a child", () => {
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({
        children: [],
        messages: [],
        commits: [],
        steps: [
          {
            id: "s1",
            at: 1_000_050,
            category: "edit",
            label: "Writing preview",
            hint: "src/ui",
            outcome: "1 file",
            files: ["src/ui/preview.c"],
            paths: [],
            outcomeMode: "success",
            commandKind: null,
            delegated: false,
          },
        ],
      }),
      { silent: true },
    )
    expect(result.brief.now.items.map((item) => item.id)).toEqual(["U2"])
  })

  test("a child claim is reported and a later commit lands the unit", () => {
    const ledger = new WorkLedger()
    const settled: ChildRecord = { ...VITA_CHILDREN[0]!, settled: true }
    const first = ledger.update(evidence({ commits: [], children: [settled] }), { silent: true })
    expect(first.brief.done.items.find((item) => item.id === "U2")?.status).toBe("reported")
    expect(first.brief.done.text).toContain("reported")
    const second = ledger.update(
      evidence({
        children: [settled],
        commits: [commit("999aaaa", "U2 Vita preview card", ["src/ui/preview.c"])],
      }),
      { silent: true },
    )
    expect(second.brief.done.items.filter((item) => item.id === "U2")).toHaveLength(1)
    expect(second.brief.done.items.find((item) => item.id === "U2")?.status).toBe("landed")
  })

  test("parent and child touching the same unit counts it once", () => {
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({
        steps: [
          {
            id: "s1",
            at: 1_000_080,
            category: "edit",
            label: "Writing preview",
            hint: "src/ui",
            outcome: "1 file",
            files: ["src/ui/preview.c"],
            paths: [],
            outcomeMode: "success",
            commandKind: null,
            delegated: false,
          },
        ],
        commits: [commit("999aaaa", "U2 Vita preview card", ["src/ui/preview.c"])],
      }),
      { silent: true },
    )
    expect(result.brief.done.items.filter((item) => item.id === "U2")).toHaveLength(1)
    expect(result.brief.now.items.map((item) => item.id)).not.toContain("U2")
  })

  test("a passing suite lands a unit only when it names the unit's test files", () => {
    const ledger = new WorkLedger()
    const step = (paths: string[]) => ({
      id: "s1",
      at: 1_000_090,
      category: "command" as const,
      label: "Running tests",
      hint: "bun test",
      outcome: "passed",
      files: [],
      paths,
      outcomeMode: "pass-fail" as const,
      commandKind: "test" as const,
      delegated: false,
    })
    const scoped = ledger.update(evidence({ children: [], commits: [], steps: [step(["test/aes.test.ts"])] }), {
      silent: true,
    })
    expect(scoped.brief.done.items.find((item) => item.id === "U8")?.status).toBe("landed")
    const full = new WorkLedger().update(evidence({ children: [], commits: [], steps: [step(["test"])] }), {
      silent: true,
    })
    expect(full.brief.done.items.some((item) => item.id === "U8" && item.status === "landed")).toBe(false)
  })

  test("a shared-file commit leaves the unit reported with the commit named", () => {
    const sharedPlan = parsePlan(
      "### U2. Preview card\n- **Files:** `src/shared.c`\n### U3. ZIP reader\n- **Files:** `src/shared.c`",
      "docs/plans/shared.md",
    )
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({
        plan: sharedPlan,
        messages: [],
        children: [],
        commits: [commit("abc7777", "Refactor shared file", ["src/shared.c"])],
      }),
      { silent: true },
    )
    expect(result.brief.now.items).toEqual([])
    const reported = result.brief.done.items.filter((item) => item.status === "reported")
    expect(reported).toHaveLength(2)
    expect(reported.map((item) => item.label).join(" ")).toContain("abc7777")
    expect(reported.every((item) => item.source === "commit:abc7777")).toBe(true)
  })

  test("the AES risk retires when every owner lands, a working path appears, or the task ends", () => {
    const ledger = new WorkLedger()
    ledger.update(evidence(), { silent: true })
    const landed = ledger.update(
      evidence({
        commits: [
          ...VITA_COMMITS,
          commit("aes0001", "U8 Extraction job", ["src/archive/aes.ts"]),
          commit("aes0002", "U9 Preview list", ["src/archive/aes-worker.ts"]),
          commit("aes0003", "U10 AES-256 creation", ["src/crypto/aes.ts"]),
        ],
      }),
      { silent: true },
    )
    expect(landed.brief.risk.text).toBe("No active risks")

    const working = new WorkLedger()
    working.update(evidence(), { silent: true })
    const resolved = working.update(
      evidence({
        messages: [
          ...VITA_MESSAGES,
          {
            id: "workaround",
            at: 1_000_200,
            role: "assistant",
            text: "A working path for AES-256 uses the software fallback.",
            files: [],
          },
        ],
      }),
      { silent: true },
    )
    expect(resolved.brief.risk.text).toBe("No active risks")

    const ended = new WorkLedger()
    ended.update(evidence(), { silent: true })
    expect(ended.update(evidence({ taskEnded: true }), { silent: true }).brief.risk.text).toBe(
      "No active risks",
    )
  })

  test("a new plan resets Done and Risk while a related follow-up keeps them", () => {
    const ledger = new WorkLedger()
    ledger.update(evidence(), { silent: true })
    const related = ledger.update(
      evidence({ messages: [], commits: [], children: [] }),
      { silent: true },
    )
    expect(related.brief.done.text).toContain("6 of 12")
    expect(related.brief.risk.text).toContain("AES-256")

    const nextPlan = parsePlan("### U1. Login page\n- **Files:** `src/login.ts`", "docs/plans/login.md")
    const reset = ledger.update(
      evidence({ plan: nextPlan, messages: [], commits: [], children: [] }),
      { silent: true },
    )
    expect(reset.brief.done.text).toContain("0 of 1")
    expect(reset.brief.risk.text).toBe("No active risks")
  })

  test("a new plan reusing unit IDs emits its own unit milestones", () => {
    const ledger = new WorkLedger()
    ledger.update(evidence(), { silent: true })
    const nextPlan = parsePlan("### U1. Login page\n- **Files:** `src/login.ts`", "docs/plans/login.md")
    const result = ledger.update(
      evidence({
        revision: 9,
        plan: nextPlan,
        messages: [],
        children: [],
        commits: [commit("login01", "U1 Login page", ["src/login.ts"], 1_000_300)],
      }),
    )
    expect(result.milestones.some((milestone) => milestone.kind === "unit-done" && milestone.unit === "U1")).toBe(
      true,
    )
  })

  test("a commit before the task start does not land a unit", () => {
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({
        taskStart: 1_000_100,
        messages: [],
        children: [],
        commits: [commit("early01", "U2 Vita preview card", ["src/ui/preview.c"], 1_000_050)],
      }),
      { silent: true },
    )
    expect(result.brief.done.items.find((item) => item.id === "U2")?.status).not.toBe("landed")
  })

  test("a live suite result emits one suite milestone", () => {
    const ledger = new WorkLedger()
    ledger.update(evidence({ children: [], commits: [], messages: [] }), { silent: true })
    const result = ledger.update(
      evidence({
        revision: 7,
        children: [],
        commits: [],
        messages: [],
        steps: [
          {
            id: "suite-1",
            at: 1_000_400,
            category: "command",
            label: "Running tests",
            hint: "bun test",
            outcome: "passed",
            files: [],
            paths: ["test/unrelated.test.ts"],
            outcomeMode: "pass-fail",
            commandKind: "test",
            delegated: false,
          },
        ],
      }),
    )
    expect(result.milestones.filter((milestone) => milestone.kind === "suite")).toEqual([
      expect.objectContaining({ label: "Running tests", outcome: "passed" }),
    ])
  })

  test("a caveat that mentions a fallback does not retire itself", () => {
    const ledger = new WorkLedger()
    const message = {
      id: "risk-fallback",
      at: 1_000_500,
      role: "assistant" as const,
      text: "AES-256 creation is impossible; there is no fallback path.",
      files: [],
    }
    ledger.update(evidence({ messages: [message], children: [], commits: [] }), { silent: true })
    const next = ledger.update(
      evidence({ messages: [message], children: [], commits: [] }),
      { silent: true },
    )
    expect(next.brief.risk.text).toContain("AES-256")
  })

  test("a negated commit sentence does not land a unit", () => {
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({
        children: [],
        commits: [],
        messages: [
          {
            id: "negated",
            at: 1_000_600,
            role: "assistant",
            text: "U2 Vita preview card is not committed yet.",
            files: [],
          },
        ],
      }),
      { silent: true },
    )
    expect(result.brief.done.items.find((item) => item.id === "U2")?.status).not.toBe("landed")
  })

  test("a parent step after child settlement returns the unit to Now", () => {
    const ledger = new WorkLedger()
    const settled: ChildRecord = { ...VITA_CHILDREN[0]!, settled: true }
    const result = ledger.update(
      evidence({
        children: [settled],
        commits: [],
        messages: [],
        steps: [
          {
            id: "parent-resume",
            at: 1_000_700,
            category: "edit",
            label: "Writing preview",
            hint: "src/ui",
            outcome: "1 file",
            files: ["src/ui/preview.c"],
            paths: [],
            outcomeMode: "success",
            commandKind: null,
            delegated: false,
          },
        ],
      }),
      { silent: true },
    )
    expect(result.brief.now.items.map((item) => item.id)).toContain("U2")
  })

  test("a planless session lists completed commits in Done", () => {
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({
        plan: { path: null, units: [], evidenceRevision: 1, notice: null },
        messages: [],
        children: [],
        commits: [
          commit("aaa1111", "Add archive core", ["src/archive.ts"], 1_000_010),
          commit("bbb2222", "Add ZIP reader", ["src/zip.ts"], 1_000_020),
        ],
      }),
      { silent: true },
    )
    expect(result.brief.done.text).toContain("2 completed milestones")
    expect(result.brief.done.items.map((item) => item.label)).toEqual(["Add archive core", "Add ZIP reader"])
  })

  test("a disproved unit is removed from Next", () => {
    const reviewPlan = parsePlan("### U1. One\n### U2. Two\n### U3. Three", "docs/plans/review.md")
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({
        plan: reviewPlan,
        commits: [],
        children: [],
        messages: [
          {
            id: "finding",
            at: 1_000_100,
            role: "assistant",
            text: "U2 is stubbed and cannot work.",
            files: [],
          },
        ],
      }),
      { silent: true },
    )
    expect(result.brief.next.text).toContain("U1")
  })

  test("a no-plan, no-feature session invents no name", () => {
    const ledger = new WorkLedger()
    const result = ledger.update(
      evidence({
        plan: { path: null, units: [], evidenceRevision: 1, notice: null },
        messages: [],
        commits: [],
        children: [],
      }),
      { silent: true },
    )
    expect(result.brief.now.text).toBe("No active unit")
    expect(result.brief.done.text).toBe("No completed work yet")
    expect(result.brief.next.text).toBe("No next step known")
  })

  test("live milestones are emitted once and backfill is silent", () => {
    const ledger = new WorkLedger()
    const backfill = ledger.update(evidence(), { silent: true })
    expect(backfill.milestones).toEqual([])
    const live = ledger.update(
      evidence({
        revision: 5,
        commits: [...VITA_COMMITS, commit("999aaaa", "U2 Vita preview card", ["src/ui/preview.c"], 1_000_100)],
      }),
    )
    expect(live.milestones.some((milestone) => milestone.kind === "unit-done" && milestone.unit === "U2")).toBe(
      true,
    )
    const again = ledger.update(evidence({ revision: 6, commits: [...VITA_COMMITS, commit("999aaaa", "U2 Vita preview card", ["src/ui/preview.c"], 1_000_100)] }))
    expect(again.milestones).toEqual([])
  })
})
