import { describe, expect, test } from "bun:test"
import {
  formatMilestone,
  formatNotice,
  formatStateNotice,
  nextMilestones,
  stateNoticeKey,
} from "../src/dashboard/log.ts"
import { feed, milestone } from "./helpers/events.ts"

const now = 1_200_000

describe("dashboard log", () => {
  test("formats a live milestone with its unit and outcome", () => {
    const line = formatMilestone(
      milestone({ at: now - 60_000, unit: "U2", label: "Vita preview card", outcome: "landed" }),
      { width: 80 },
    )
    expect(line).toContain("U2 Vita preview card")
    expect(line).toContain("landed")
    expect(line).not.toContain("src/")
  })

  test("returns only milestones that have not been printed", () => {
    const snapshot = feed({
      pin: "s1",
      milestones: [milestone({ id: "m1" }), milestone({ id: "m2" })],
    })
    expect(nextMilestones(snapshot, new Set(["m1"])).map((item) => item.id)).toEqual(["m2"])
  })

  test("formats the disconnected notice and a stable state key", () => {
    const waiting = feed({ pin: "s1", status: "waiting", attention: "Permission: delete src/archive" })
    expect(stateNoticeKey(waiting, "live")).toBe("live:waiting:Permission: delete src/archive")
    expect(formatStateNotice(waiting, "live", now)).toBeNull()
    expect(formatStateNotice(feed({ pin: "s1", status: "working" }), "live", now)).toBeNull()
    expect(formatStateNotice(feed({ pin: "s1", status: "stalled" }), "live", now)).toBeNull()
    expect(formatStateNotice(feed({ pin: "s1", status: "looping" }), "live", now)).toBeNull()
    expect(formatStateNotice(feed({ pin: "s1", status: "ended" }), "live", now)).toBeNull()
    expect(formatStateNotice(feed({ pin: "s1", status: "working" }), "disconnected", now)).toContain(
      "DISCONNECTED",
    )
    expect(formatNotice("Brief model unavailable", 80, now)).toContain("NOTICE")
  })
})
