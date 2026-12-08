import { describe, expect, test } from "bun:test"
import { StepGrouper } from "../src/monitor/step-grouper.ts"

function read(grouper: StepGrouper, id: string, file: string, at: number, delegated = false) {
  grouper.noteTool({ id, name: "read", input: { filePath: file }, at, delegated })
}

describe("StepGrouper", () => {
  test("a four-minute edit with actions inside the gap remains one step", () => {
    const grouper = new StepGrouper(90_000)
    for (let index = 0; index < 5; index++) {
      grouper.noteTool({
        id: `e${index}`,
        name: "edit",
        input: { filePath: "src/archive/a.ts" },
        at: index * 60_000,
      })
    }
    expect(grouper.getSteps()).toHaveLength(1)
  })

  test("a read followed by an edit in the same area is two steps", () => {
    const grouper = new StepGrouper(90_000)
    read(grouper, "r1", "src/archive/a.ts", 0)
    grouper.noteTool({ id: "e1", name: "edit", input: { filePath: "src/archive/a.ts" }, at: 1_000 })
    grouper.noteOutcome("r1", true, 1_000)
    grouper.noteOutcome("e1", true, 2_000)
    const steps = grouper.getSteps()
    expect(steps.map((step) => step.category)).toEqual(["read", "edit"])
  })

  test("edits in two areas are two steps", () => {
    const grouper = new StepGrouper(90_000)
    grouper.noteTool({ id: "e1", name: "edit", input: { filePath: "src/archive/a.ts" }, at: 0 })
    grouper.noteTool({ id: "e2", name: "edit", input: { filePath: "src/cli/b.ts" }, at: 1_000 })
    expect(grouper.getSteps().map((step) => step.hint)).toEqual(["src/archive", "src/cli"])
  })

  test("a failed command records a failed outcome", () => {
    const grouper = new StepGrouper(90_000)
    grouper.noteTool({ id: "c1", name: "bash", input: { command: "bun test" }, at: 0 })
    grouper.noteOutcome("c1", false, 1_000)
    expect(grouper.getSteps()[0]?.outcome).toBe("failed")
    expect(grouper.getSteps()[0]?.label).toBe("Running tests")
  })

  test("an open command has no completion outcome until it closes", () => {
    const grouper = new StepGrouper(90_000)
    grouper.noteTool({ id: "c1", name: "bash", input: { command: "bun run build" }, at: 0 })
    expect(grouper.getCurrentStep()?.outcome).toBe("")
    grouper.flush()
    expect(grouper.getSteps()[0]?.outcome).toBe("done")
  })

  test("an open delegation flushes as running", () => {
    const grouper = new StepGrouper(90_000)
    grouper.noteTool({ id: "d1", name: "task", input: { description: "Implement U5" }, at: 0 })
    grouper.flush()
    expect(grouper.getSteps()[0]?.outcome).toBe("running")
  })

  test("a child-session step carries the delegated marker", () => {
    const grouper = new StepGrouper(90_000)
    read(grouper, "r1", "src/archive/a.ts", 0, true)
    expect(grouper.getSteps()[0]?.delegated).toBe(true)
  })

  test("a gap over the inactivity window starts a new step", () => {
    const grouper = new StepGrouper(90_000)
    read(grouper, "r1", "src/archive/a.ts", 0)
    read(grouper, "r2", "src/archive/b.ts", 91_000)
    expect(grouper.getSteps()).toHaveLength(2)
  })

  test("the timeline keeps every step for the watch period", () => {
    const grouper = new StepGrouper(90_000)
    for (let index = 0; index < 250; index++) {
      grouper.noteTool({
        id: `t${index}`,
        name: "edit",
        input: { filePath: `src/area-${index}/file.ts` },
        at: index * 1_000,
      })
      grouper.flush()
    }
    expect(grouper.getSteps()).toHaveLength(250)
  })

  test("a search never reports passed, while a test and commit report their real outcome", () => {
    const grouper = new StepGrouper(90_000)
    grouper.noteTool({ id: "s1", name: "bash", input: { command: "grep archive tools/test/a.ts" }, at: 0 })
    grouper.noteOutcome("s1", true, 1_000)
    expect(grouper.getSteps()[0]?.label).toBe("Searching workspace")
    expect(grouper.getSteps()[0]?.outcome).not.toBe("passed")

    grouper.noteTool({ id: "t1", name: "bash", input: { command: "bun test" }, at: 2_000 })
    grouper.noteOutcome("t1", true, 3_000)
    expect(grouper.getSteps().at(-1)?.outcome).toBe("passed")

    grouper.noteTool({ id: "c1", name: "bash", input: { command: "git commit -m 'feat: x'" }, at: 4_000 })
    grouper.noteOutcome("c1", true, 5_000, "abc1234")
    expect(grouper.getSteps().at(-1)?.outcome).toBe("committed abc1234")
  })

  test("an unknown tool falls back to its name", () => {
    const grouper = new StepGrouper(90_000)
    grouper.noteTool({ id: "x1", name: "custom_tool", input: {}, at: 0 })
    expect(grouper.getSteps()[0]?.label).toBe("Using custom_tool")
  })

  test("step files normalize absolute paths", () => {
    const grouper = new StepGrouper(90_000)
    read(grouper, "r1", "/Users/me/project/src/archive/a.ts", 0)
    expect(grouper.getSteps()[0]?.files).toEqual(["src/archive/a.ts"])
  })
})
