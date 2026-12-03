import { describe, expect, test } from "bun:test"
import { NotificationPolicy } from "../src/monitor/notify-policy.ts"

function input(overrides: Partial<Parameters<NotificationPolicy["decide"]>[0]> = {}) {
  return {
    state: "waiting" as const,
    focus: false,
    sessionLabel: "Build archive",
    attention: "Permission: delete src/archive",
    lastStepLabel: "Running tests",
    stallMinutes: 3,
    loopCount: 3,
    now: 1_000_000,
    ...overrides,
  }
}

describe("NotificationPolicy", () => {
  test("emits one alert on an unfocused actionable transition", () => {
    const policy = new NotificationPolicy()
    const alert = policy.decide(input())
    expect(alert?.title).toBe("Build archive — waiting")
    expect(alert?.body).toBe("Permission: delete src/archive")
    expect(policy.decide(input({ now: 1_000_001 }))).toBeNull()
  })

  test("suppressed focus updates the state without a catch-up alert", () => {
    const policy = new NotificationPolicy()
    expect(policy.decide(input({ focus: true }))).toBeNull()
    expect(policy.decide(input({ focus: false }))).toBeNull()
  })

  test("a transition back to working allows a later alert", () => {
    const policy = new NotificationPolicy()
    policy.decide(input())
    policy.decide(input({ state: "working", now: 2 }))
    expect(policy.decide(input({ now: 3 }))?.state).toBe("waiting")
  })

  test("stalled and looping bodies name the state detail", () => {
    const policy = new NotificationPolicy()
    expect(policy.decide(input({ state: "stalled" }))?.body).toBe(
      "No activity for 3 minutes; last step: Running tests",
    )
    const next = new NotificationPolicy()
    expect(next.decide(input({ state: "looping" }))?.body).toBe("Repeated failure (3): Running tests")
  })

  test("non-actionable states never alert", () => {
    const policy = new NotificationPolicy()
    expect(policy.decide(input({ state: "working" }))).toBeNull()
    expect(policy.decide(input({ state: "idle" }))).toBeNull()
    expect(policy.decide(input({ state: "ended" }))).toBeNull()
  })

  test("reset clears the transition memory", () => {
    const policy = new NotificationPolicy()
    policy.decide(input({ focus: true }))
    policy.reset()
    expect(policy.decide(input())?.state).toBe("waiting")
  })
})
