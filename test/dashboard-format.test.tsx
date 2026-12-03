import { describe, expect, test } from "bun:test"
import { badgeFor, formatElapsed, formatFeed } from "../src/dashboard/format.ts"
import { feed, step } from "./helpers/events.ts"

const now = 1_200_000

describe("dashboard formatting", () => {
  test("renders a working feed with its timeline and current elapsed time", () => {
    const view = formatFeed(
      feed({
        pin: "s1",
        session: { id: "s1", title: "Build archive export" },
        status: "working",
        headline: "Building archive creation",
        steps: [
          step({ id: "s1", at: now - 20_000, label: "Reading archive", hint: "src/archive" }),
          step({ id: "s2", at: now - 5_000, label: "Writing archive logic", hint: "src/archive", outcome: "2 files" }),
        ],
        updatedAt: now - 1_000,
      }),
      { width: 76, now, connection: "live" },
    )
    expect(view.header).toContain("Build archive export")
    expect(view.badge).toBe("[WORKING]")
    expect(view.headline).toBe("Building archive creation")
    expect(view.timeline).toHaveLength(2)
    expect(view.timeline[1]?.current).toBe(true)
    expect(view.timeline[1]?.elapsed).toBe("5s")
    expect(view.footer).toContain("updated 1s ago")
  })

  test("renders waiting attention and the empty attention fallback", () => {
    const waiting = formatFeed(
      feed({ pin: "s1", status: "waiting", attention: "Permission: delete src/archive" }),
      { width: 76, now, connection: "live" },
    )
    expect(waiting.badge).toBe("[WAITING]")
    expect(waiting.attention).toContain("Permission")
    const silent = formatFeed(feed({ pin: "s1", status: "waiting", attention: "" }), {
      width: 76,
      now,
      connection: "live",
    })
    expect(silent.attention).toBe("Turn complete")
  })

  test("renders idle, ended, empty, and disconnected states", () => {
    const idle = formatFeed(feed({ pin: "s1", status: "idle" }), { width: 60, now, connection: "live" })
    expect(idle.badge).toBe("[IDLE]")
    expect(idle.footer).toContain("waiting for activity")
    expect(formatFeed(feed({ pin: "s1", status: "stalled" }), { width: 60, now, connection: "live" }).badge).toBe(
      "[STALLED]",
    )
    expect(formatFeed(feed({ pin: "s1", status: "looping" }), { width: 60, now, connection: "live" }).badge).toBe(
      "[LOOPING]",
    )
    const ended = formatFeed(feed({ pin: "s1", status: "ended" }), { width: 60, now, connection: "live" })
    expect(ended.banner).toBe("Session ended")
    const empty = formatFeed(feed({ pin: null, status: "idle" }), { width: 60, now, connection: "live" })
    expect(empty.empty).toBe(true)
    expect(empty.headline).toBe("No session pinned")
    expect(empty.attention).toContain("Watch this session")
    const lost = formatFeed(feed({ pin: "s1", status: "working" }), {
      width: 60,
      now,
      connection: "disconnected",
    })
    expect(lost.badge).toBe("[DISCONNECTED]")
    expect(lost.banner).toContain("Disconnected — last update")
    expect(lost.footer).toContain("Reconnecting")
  })

  test("scrolls the timeline and marks the newest step current only at the bottom", () => {
    const steps = Array.from({ length: 12 }, (_, index) =>
      step({ id: `s${index}`, at: now - (12 - index) * 1_000, label: `Step ${index}` }),
    )
    const bottom = formatFeed(feed({ pin: "s1", status: "working", steps }), {
      width: 60,
      now,
      connection: "live",
      visible: 4,
    })
    expect(bottom.timeline).toHaveLength(4)
    expect(bottom.timeline[3]?.current).toBe(true)
    const scrolled = formatFeed(feed({ pin: "s1", status: "working", steps }), {
      width: 60,
      now,
      connection: "live",
      visible: 4,
      scroll: 2,
    })
    expect(scrolled.timeline).toHaveLength(4)
    expect(scrolled.timeline.some((line) => line.current)).toBe(false)
  })

  test("truncates long display lines to the terminal width", () => {
    const view = formatFeed(
      feed({
        pin: "s1",
        session: { id: "s1", title: "A very long session title that will not fit in a narrow terminal" },
        headline: "A very long headline that will not fit in a narrow terminal either",
        status: "working",
      }),
      { width: 30, now, connection: "live" },
    )
    expect(view.header.length).toBeLessThanOrEqual(30)
    expect(view.headline.length).toBeLessThanOrEqual(30)
  })
})

describe("format helpers", () => {
  test("formats elapsed time and badges", () => {
    expect(formatElapsed(1_000)).toBe("1s")
    expect(formatElapsed(65_000)).toBe("1m")
    expect(formatElapsed(3_600_000)).toBe("1h 0m")
    expect(badgeFor("stalled", "live")).toBe("[STALLED]")
    expect(badgeFor("working", "disconnected")).toBe("[DISCONNECTED]")
  })
})
