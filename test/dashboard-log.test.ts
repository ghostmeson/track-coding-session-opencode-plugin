import { describe, expect, test } from "bun:test"
import {
  formatLogStep,
  formatStateNotice,
  nextLogSteps,
  pendingSteps,
  shouldFlushSteps,
  stateNoticeKey,
} from "../src/dashboard/log.ts"
import { feed, step } from "./helpers/events.ts"

const now = 1_200_000

describe("dashboard log", () => {
  test("formats a finished step once and includes its outcome", () => {
    const finished = step({
      id: "s1",
      at: now - 60_000,
      label: "Writing archive logic",
      hint: "src/archive",
      outcome: "2 files",
    })
    const line = formatLogStep(finished, { width: 80, now })
    expect(line).toContain("Writing archive logic")
    expect(line).toContain("src/archive")
    expect(line).toContain("2 files")
    expect(line).not.toContain("(")
  })

  test("formats an active step with elapsed time and no running outcome", () => {
    const active = step({
      id: "s1",
      at: now - 65_000,
      label: "Delegating work",
      hint: "Implement U5",
      outcome: "running",
    })
    const line = formatLogStep(active, { width: 80, now, active: true })
    expect(line).toContain("Delegating work")
    expect(line).toContain("Implement U5")
    expect(line).toContain("(1m)")
    expect(line).not.toContain("running")
  })

  test("keeps completed steps out of the active block", () => {
    const completed = step({ id: "s1", outcome: "done" })
    const active = step({ id: "s2", outcome: "" })
    const snapshot = feed({ pin: "s1", status: "working", steps: [completed, active] })
    expect(pendingSteps(snapshot, new Set())).toEqual([active])
    expect(nextLogSteps(snapshot, new Set(), false)).toEqual([completed])
  })

  test("flushes active steps when the turn settles", () => {
    const active = step({ id: "s1", outcome: "" })
    const snapshot = feed({ pin: "s1", status: "waiting", steps: [active] })
    expect(shouldFlushSteps(snapshot, "live")).toBe(true)
    expect(nextLogSteps(snapshot, new Set(), true)).toEqual([active])
    expect(shouldFlushSteps(snapshot, "disconnected")).toBe(false)
    expect(shouldFlushSteps(feed({ pin: "s1", status: "working" }), "live")).toBe(false)
  })

  test("logs actionable state transitions with a stable key", () => {
    const waiting = feed({ pin: "s1", status: "waiting", attention: "Permission: delete src/archive" })
    expect(formatStateNotice(waiting, "live", now)).toContain("WAITING")
    expect(formatStateNotice(waiting, "live", now)).toContain("Permission")
    expect(stateNoticeKey(waiting, "live")).toBe("live:waiting:Permission: delete src/archive")
    expect(formatStateNotice(feed({ pin: "s1", status: "working" }), "live", now)).toBeNull()
    expect(formatStateNotice(feed({ pin: "s1", status: "stalled" }), "live", now)).toContain("STALLED")
    expect(formatStateNotice(feed({ pin: "s1", status: "looping" }), "live", now)).toContain("LOOPING")
    expect(formatStateNotice(feed({ pin: "s1", status: "ended" }), "live", now)).toContain("ENDED")
    expect(formatStateNotice(feed({ pin: "s1", status: "working" }), "disconnected", now)).toContain(
      "DISCONNECTED",
    )
  })
})
