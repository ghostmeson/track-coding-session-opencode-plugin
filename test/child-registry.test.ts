import { describe, expect, test } from "bun:test"
import { ChildRegistry } from "../src/monitor/child-registry.ts"
import { normalizeUnitID } from "../src/monitor/unit-matcher.ts"

describe("child registry", () => {
  test("keeps title, agent, parent, and unit across a rename", () => {
    const registry = new ChildRegistry()
    const child = registry.register({
      id: "c1",
      title: "Implement U2 Vita preview card",
      agent: "general",
      parentID: "s1",
      startedAt: 10,
    })
    expect(child).toMatchObject({ unit: "U2", agent: "general", parentID: "s1" })
    registry.rename("c1", "Preview card follow-up")
    expect(registry.get("c1")).toMatchObject({
      title: "Preview card follow-up",
      unit: "U2",
      agent: "general",
    })
  })

  test("derives a unit when a previously untitled child is renamed", () => {
    const registry = new ChildRegistry()
    registry.register({ id: "c1", parentID: "s1", startedAt: 1 })
    expect(registry.get("c1")?.unit).toBeNull()
    registry.rename("c1", "Implement U3 ZIP reader")
    expect(registry.get("c1")?.unit).toBe("U3")
  })

  test("uses the parent task input when the child title is generic", () => {
    const registry = new ChildRegistry()
    const child = registry.register({
      id: "c1",
      title: "Factory worker",
      parentID: "s1",
      parentTask: "Implement U9 Preview list",
      startedAt: 10,
    })
    expect(child.unit).toBe("U9")
    registry.rename("c1", "Renamed worker")
    expect(registry.get("c1")?.unit).toBe("U9")
  })

  test("settles and resumes without losing the unit", () => {
    const registry = new ChildRegistry()
    registry.register({ id: "c1", title: "Implement U4 Settings", parentID: "s1", startedAt: 1 })
    expect(registry.active()).toHaveLength(1)
    registry.settle("c1")
    expect(registry.active()).toHaveLength(0)
    registry.resume("c1")
    expect(registry.active()).toHaveLength(1)
    expect(registry.get("c1")?.unit).toBe("U4")
  })

  test("extracts units from mixed text", () => {
    expect(normalizeUnitID("Implement U12 cleanup")).toBe("U12")
    expect(normalizeUnitID("no unit here")).toBeNull()
  })
})
