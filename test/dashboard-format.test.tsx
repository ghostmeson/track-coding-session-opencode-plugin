import { describe, expect, test } from "bun:test"
import { badgeFor, briefText, formatBrief, formatElapsed, formatFeed } from "../src/dashboard/format.ts"
import { brief, briefField, feed, item } from "./helpers/events.ts"

const now = 1_200_000

function filledBrief() {
  return brief({
    now: briefField({
      text: "U2 Vita preview card",
      items: [item({ id: "U2", label: "U2 Vita preview card", status: "in-flight" })],
    }),
    done: briefField({
      text: "12 of 12 units complete",
      items: [
        item({ id: "U1", label: "U1 Archive core", status: "landed" }),
        item({ id: "U3", label: "U3 ZIP reader", status: "landed" }),
        item({ id: "U4", label: "U4 Extraction job", status: "landed" }),
        item({ id: "U5", label: "U5 FTP lane", status: "landed" }),
        item({ id: "U6", label: "U6 Progress bar", status: "landed" }),
        item({ id: "U7", label: "U7 Settings screen", status: "landed" }),
        item({ id: "U8", label: "U8 Extraction queue", status: "landed" }),
        item({ id: "U9", label: "U9 AES fallback", status: "landed" }),
        item({ id: "U10", label: "U10 Bundle export", status: "landed" }),
        item({ id: "U11", label: "U11 Preview render", status: "landed" }),
        item({ id: "U12", label: "U12 Cleanup pass", status: "landed" }),
      ],
    }),
    risk: briefField({
      text: "AES-256 creation is impossible because the SDK path is stubbed.",
      items: [
        item({
          id: "risk-aes",
          label: "AES-256 creation is impossible because the SDK path is stubbed.",
          status: "active",
          source: "context",
        }),
      ],
    }),
    next: briefField({
      text: "U8 Extraction job",
      items: [item({ id: "U8", label: "U8 Extraction job", status: "pending" })],
    }),
  })
}

describe("dashboard formatting", () => {
  test("renders the four fields with structured items in scan order", () => {
    const view = formatFeed(
      feed({
        pin: "s1",
        session: { id: "s1", title: "Build archive export" },
        status: "working",
        brief: filledBrief(),
        updatedAt: now - 1_000,
      }),
      { width: 76, now, connection: "live" },
    )
    expect(view.header).toContain("Build archive export")
    expect(view.badge).toBe("[WORKING]")
    expect(view.status).toBe("[WORKING]")
    const text = view.brief.join("\n")
    expect(text).toContain("Now")
    expect(text).toContain("U2 Vita preview card")
    expect(text).toContain("Done")
    expect(text).toContain("12 of 12 units complete")
    expect(text).toContain("U1 Archive core")
    expect(text).toContain("Risk")
    expect(text).toContain("AES-256 creation is impossible")
    expect(text).toContain("Next")
    expect(text).toContain("U8 Extraction job")
    const order = ["Now", "Done", "Risk", "Next"].map((label) => text.indexOf(label))
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(view.footer).toContain("updated 1s ago")
  })

  test("renders reading placeholders and completed-read empty states", () => {
    const reading = formatFeed(
      feed({
        pin: "s1",
        status: "working",
        brief: brief({
          now: briefField({ text: "Reading session...", mode: "reading" }),
          done: briefField({ text: "Reading session...", mode: "reading" }),
          risk: briefField({ text: "Reading session...", mode: "reading" }),
          next: briefField({ text: "Reading session...", mode: "reading" }),
        }),
      }),
      { width: 60, now, connection: "live" },
    )
    expect(reading.brief.join("\n")).toContain("Reading session...")

    const empty = formatFeed(
      feed({
        pin: "s1",
        brief: brief({
          now: briefField({ text: "No active unit", mode: "empty" }),
          done: briefField({ text: "No completed work yet", mode: "empty" }),
          risk: briefField({ text: "No active risks", mode: "empty" }),
          next: briefField({ text: "No next step known", mode: "empty" }),
        }),
      }),
      { width: 60, now, connection: "live" },
    )
    const text = empty.brief.join("\n")
    expect(text).toContain("No active unit")
    expect(text).toContain("No completed work yet")
    expect(text).toContain("No active risks")
    expect(text).toContain("No next step known")
  })

  test("wraps long fields within the terminal width", () => {
    const long = "U".repeat(10) + " " + "archive extraction ".repeat(20)
    const lines = formatBrief(
      brief({
        now: briefField({ text: long, items: [item({ label: long })] }),
      }),
      40,
      40,
    )
    expect(lines.length).toBeGreaterThan(2)
    expect(lines.every((line) => line.length <= 40)).toBe(true)
    expect(lines.join(" ")).toContain("extraction")
  })

  test("compacts Done and Now at 20 rows while keeping Risk and Next", () => {
    const lines = formatBrief(filledBrief(), 76, 20)
    const text = lines.join("\n")
    expect(text).toContain("Risk")
    expect(text).toContain("AES-256")
    expect(text).toContain("Next")
    expect(text).toContain("U8 Extraction job")
    expect(text).not.toContain("U1 Archive core")
  })

  test("reveals the full lists at 40 rows", () => {
    const lines = formatBrief(filledBrief(), 76, 40)
    const text = lines.join("\n")
    expect(text).toContain("U1 Archive core")
    expect(text).toContain("U12")
    expect(text).toContain("Cleanup pass")
  })

  test("keeps all four fields in the tight row-budget fallback", () => {
    const longRisk = "AES-256 creation is impossible because the SDK path is stubbed. ".repeat(8)
    const lines = formatBrief(
      brief({
        risk: briefField({ text: longRisk, items: [item({ id: "risk", label: longRisk, status: "active" })] }),
      }),
      40,
      12,
    )
    const text = lines.join("\n")
    expect(text).toContain("Now")
    expect(text).toContain("Done")
    expect(text).toContain("Risk")
    expect(text).toContain("Next")
    expect(lines.length).toBeLessThanOrEqual(9)
  })

  test("compact Now keeps the in-flight count", () => {
    const items = [
      item({ id: "U1", label: "U1 One" }),
      item({ id: "U2", label: "U2 Two" }),
      item({ id: "U3", label: "U3 Three" }),
      item({ id: "U4", label: "U4 Four" }),
    ]
    const text = briefText("now", briefField({ text: "ignored", items }), true)
    expect(text).toContain("4 in flight")
    expect(text).toContain("U1 One")
    expect(text).not.toContain("U4 Four")
  })

  test("renders the status badge once with attention and the disconnected state", () => {
    const waiting = formatFeed(
      feed({ pin: "s1", status: "waiting", attention: "Permission: delete src/archive" }),
      { width: 76, now, connection: "live" },
    )
    expect(waiting.status).toBe("[WAITING] Permission: delete src/archive")
    expect(waiting.brief.join("\n")).not.toContain("[WAITING]")
    const lost = formatFeed(feed({ pin: "s1", status: "working" }), {
      width: 76,
      now,
      connection: "disconnected",
    })
    expect(lost.badge).toBe("[DISCONNECTED]")
    expect(lost.status).toContain("Disconnected — last update")
    expect(lost.footer).toContain("Reconnecting")
  })

  test("renders idle, ended, and empty states", () => {
    expect(formatFeed(feed({ pin: "s1", status: "idle" }), { width: 60, now, connection: "live" }).badge).toBe(
      "[IDLE]",
    )
    expect(
      formatFeed(feed({ pin: "s1", status: "stalled" }), { width: 60, now, connection: "live" }).badge,
    ).toBe("[STALLED]")
    expect(
      formatFeed(feed({ pin: "s1", status: "looping" }), { width: 60, now, connection: "live" }).badge,
    ).toBe("[LOOPING]")
    const ended = formatFeed(feed({ pin: "s1", status: "ended" }), { width: 60, now, connection: "live" })
    expect(ended.status).toContain("Session ended")
    const empty = formatFeed(feed({ pin: null, status: "idle" }), { width: 60, now, connection: "live" })
    expect(empty.empty).toBe(true)
    expect(empty.status).toContain("No session pinned")
  })

  test("truncates long display lines to the terminal width", () => {
    const view = formatFeed(
      feed({
        pin: "s1",
        session: { id: "s1", title: "A very long session title that will not fit in a narrow terminal" },
        status: "working",
      }),
      { width: 30, now, connection: "live" },
    )
    expect(view.header.length).toBeLessThanOrEqual(30)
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
