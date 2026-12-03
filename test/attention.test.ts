import { describe, expect, test } from "bun:test"
import { evaluateAttention, FailureTracker, failureSignature } from "../src/monitor/attention.ts"

function attention(overrides: Partial<Parameters<typeof evaluateAttention>[0]> = {}) {
  return evaluateAttention({
    ended: false,
    pending: false,
    busy: false,
    turnEnded: false,
    openToolCount: 0,
    hasOpenModelStep: false,
    lastEventAt: 0,
    now: 0,
    stallThresholdMs: 180_000,
    retryAttempt: 0,
    looping: false,
    ...overrides,
  })
}

describe("FailureTracker", () => {
  test("counts consecutive identical failures and resets on a change", () => {
    const tracker = new FailureTracker()
    expect(tracker.record("bash:test")).toBe(1)
    expect(tracker.record("bash:test")).toBe(2)
    expect(tracker.record("bash:test")).toBe(3)
    expect(tracker.isLooping(3)).toBe(true)
    expect(tracker.record("bash:build")).toBe(1)
    expect(tracker.isLooping(3)).toBe(false)
    tracker.success()
    expect(tracker.state()).toEqual({ signature: "", count: 0 })
  })

  test("builds a stable signature from tool input", () => {
    expect(failureSignature("bash", { command: "bun test", cwd: "/x" })).toBe(
      failureSignature("bash", { cwd: "/x", command: "bun test" }),
    )
  })
})

describe("evaluateAttention", () => {
  test("ended wins over everything", () => {
    expect(
      attention({ ended: true, pending: true, looping: true, busy: true, now: 180_000 }).status,
    ).toBe("ended")
  })

  test("pending input is waiting", () => {
    expect(attention({ pending: true, busy: true }).status).toBe("waiting")
  })

  test("a completed turn is waiting", () => {
    expect(attention({ turnEnded: true, busy: false }).status).toBe("waiting")
  })

  test("waiting wins over a loop that goes idle or a permission during a loop", () => {
    expect(attention({ looping: true, turnEnded: true, busy: false }).status).toBe("waiting")
    expect(attention({ pending: true, looping: true, busy: true }).status).toBe("waiting")
  })

  test("the stall threshold is configurable", () => {
    expect(attention({ busy: true, now: 60_000, stallThresholdMs: 60_000 }).status).toBe("stalled")
    expect(attention({ busy: true, now: 59_000, stallThresholdMs: 60_000 }).status).toBe("working")
  })

  test("looping wins over stalled and working", () => {
    expect(attention({ looping: true, busy: true, now: 180_000 }).status).toBe("looping")
  })

  test("retry is working, not stalled", () => {
    expect(attention({ busy: true, retryAttempt: 2, now: 900_000 }).status).toBe("working")
  })

  test("an open command stays running past the stall threshold", () => {
    expect(attention({ busy: true, openToolCount: 1, now: 900_000 }).status).toBe("working")
  })

  test("an open model step stays running past the stall threshold", () => {
    expect(attention({ busy: true, hasOpenModelStep: true, now: 900_000 }).status).toBe("working")
  })

  test("busy with no open work stalls after the threshold", () => {
    const result = attention({ busy: true, now: 180_000 })
    expect(result.status).toBe("stalled")
    expect(result.stalledForMs).toBe(180_000)
  })

  test("idle with no work is idle", () => {
    expect(attention().status).toBe("idle")
  })
})
