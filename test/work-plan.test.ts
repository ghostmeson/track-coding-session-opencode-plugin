import { describe, expect, test } from "bun:test"
import { parsePlan, planReference, resolveWorkPlan } from "../src/monitor/work-plan.ts"
import { VITA_PLAN, VITA_PLAN_PATH } from "./fixtures/vita-archive.ts"

describe("work plan parsing", () => {
  test("parses ordered units, files, and status markers", () => {
    const plan = parsePlan(VITA_PLAN, VITA_PLAN_PATH, 7)
    expect(plan.path).toBe(VITA_PLAN_PATH)
    expect(plan.evidenceRevision).toBe(7)
    expect(plan.units.map((unit) => unit.id)).toEqual([
      "U1",
      "U2",
      "U3",
      "U4",
      "U5",
      "U6",
      "U7",
      "U8",
      "U9",
      "U10",
      "U11",
      "U12",
    ])
    expect(plan.units[0]).toMatchObject({
      id: "U1",
      title: "Archive core",
      files: ["src/archive/core.ts", "test/archive-core.test.ts"],
      done: true,
    })
    expect(plan.units[1]?.done).toBe(false)
    expect(plan.units[11]?.done).toBe(true)
  })

  test("attaches continuation and comma-separated file lists", () => {
    const plan = parsePlan(
      "### U1. One\n- **Files:** `src/one.ts`,\n  `src/two.ts`\n### U2. Two\n- **Files:** src/a.ts, src/b.ts",
      "p.md",
    )
    expect(plan.units[0]?.files).toEqual(["src/one.ts", "src/two.ts"])
    expect(plan.units[1]?.files).toEqual(["src/a.ts", "src/b.ts"])
  })

  test("a unit without a Files line still parses", () => {
    const plan = parsePlan("### U1. One\nSome text\n### U2. Two\n- **Files:** `src/two.ts`", "p.md")
    expect(plan.units).toHaveLength(2)
    expect(plan.units[0]?.files).toEqual([])
  })

  test("resolves a referenced plan from user, assistant, system, and attachment text", () => {
    const message = (role: "user" | "assistant" | "system", text = "", files: string[] = []) => ({
      id: "m",
      at: 1,
      role,
      text,
      files,
    })
    expect(planReference([message("user", "Use @docs/plans/a.md")])).toBe("docs/plans/a.md")
    expect(planReference([message("assistant", "Plan artifact: docs/plans/b.md")])).toBe(
      "docs/plans/b.md",
    )
    expect(planReference([message("system", "See docs/plans/c.md")])).toBe("docs/plans/c.md")
    expect(planReference([message("user", "", ["docs/plans/d.md"])])).toBe("docs/plans/d.md")
  })

  test("falls back to milestones when the newest plan is unrelated", async () => {
    const plan = await resolveWorkPlan({
      messages: [
        { id: "u", at: 2, role: "user", text: "Fix the login page", files: [] },
        { id: "a", at: 3, role: "assistant", text: "The login page is fixed.", files: [] },
      ],
      taskStart: 10,
      readFile: async () => "### U1. Archive core\n- **Files:** `src/archive.ts`",
      listPlans: async () => [{ path: "docs/plans/old.md", mtime: 5 }],
    })
    expect(plan.path).toBeNull()
    expect(plan.units).toEqual([])
  })

  test("adopts a predating plan when recent activity names one of its units", async () => {
    const plan = await resolveWorkPlan({
      messages: [
        { id: "u", at: 2, role: "user", text: "Continue U2 and then U3.", files: [] },
      ],
      taskStart: 10,
      readFile: async () => "### U2. Preview card\n### U3. ZIP reader",
      listPlans: async () => [{ path: "docs/plans/old.md", mtime: 5 }],
    })
    expect(plan.path).toBe("docs/plans/old.md")
    expect(plan.units.map((unit) => unit.id)).toEqual(["U2", "U3"])
  })

  test("reports an unreadable referenced plan as a degradation", async () => {
    const plan = await resolveWorkPlan({
      messages: [{ id: "u", at: 2, role: "user", text: "@docs/plans/missing.md", files: [] }],
      taskStart: 1,
      readFile: async () => {
        throw new Error("missing")
      },
      listPlans: async () => [],
    })
    expect(plan.path).toBeNull()
    expect(plan.notice).toContain("Plan not readable")
  })
})
