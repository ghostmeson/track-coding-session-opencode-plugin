import { describe, expect, test } from "bun:test"
import { matchCommit, unitsForSuite, unitForFiles } from "../src/monitor/unit-matcher.ts"
import type { PlanUnit } from "../src/monitor/types.ts"

const units: PlanUnit[] = [
  { id: "U1", title: "Archive core", files: ["src/archive/core.ts"], done: true },
  { id: "U2", title: "Vita preview card", files: ["src/ui/preview.c", "src/shared.c"], done: false },
  { id: "U3", title: "ZIP reader", files: ["src/shared.c"], done: false },
  { id: "U8", title: "Extraction job", files: ["src/archive/aes.ts", "test/aes.test.ts"], done: false },
]

describe("unit matching", () => {
  test("matches a commit by unit ID in the subject", () => {
    expect(
      matchCommit(
        { hash: "a1", subject: "U2 Preview card ready", at: 1, files: ["README.md"] },
        units,
      ).unit,
    ).toBe("U2")
  })

  test("matches a commit by an exclusive file", () => {
    expect(
      matchCommit({ hash: "a1", subject: "Add preview", at: 1, files: ["src/ui/preview.c"] }, units)
        .unit,
    ).toBe("U2")
  })

  test("leaves a shared-file commit ambiguous", () => {
    const match = matchCommit({ hash: "a1", subject: "Refactor shared", at: 1, files: ["src/shared.c"] }, units)
    expect(match.unit).toBeNull()
    expect(match.ambiguous.sort()).toEqual(["U2", "U3"])
  })

  test("ties a suite to the unit whose test files it names", () => {
    expect(unitsForSuite(["test/aes.test.ts"], units)).toEqual(["U8"])
    expect(unitsForSuite(["test/unrelated.test.ts"], units)).toEqual([])
    expect(unitsForSuite([], units)).toEqual([])
  })

  test("matches live files to a unit", () => {
    expect(unitForFiles(["src/ui/preview.c"], units)).toEqual({ unit: "U2", ambiguous: [] })
    expect(unitForFiles(["src/shared.c"], units).ambiguous.sort()).toEqual(["U2", "U3"])
  })
})
