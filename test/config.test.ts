import { describe, expect, test } from "bun:test"
import { defaultConfig, parseOptions } from "../src/config.ts"

describe("parseOptions", () => {
  test("applies defaults when options are missing", () => {
    expect(parseOptions(undefined)).toEqual(defaultConfig)
    expect(parseOptions({})).toEqual(defaultConfig)
  })

  test("overrides defaults with valid options", () => {
    const parsed = parseOptions({
      headlineModel: { providerID: "opencode", modelID: "small" },
      headlineIntervalMs: 30_000,
      stallThresholdMs: 60_000,
      loopThreshold: 5,
      stepGapMs: 10_000,
      notifications: false,
    })
    expect(parsed).toEqual({
      headlineModel: { providerID: "opencode", modelID: "small" },
      headlineIntervalMs: 30_000,
      stallThresholdMs: 60_000,
      loopThreshold: 5,
      stepGapMs: 10_000,
      notifications: false,
    })
  })

  test("allows an explicit null headline model", () => {
    expect(parseOptions({ headlineModel: null }).headlineModel).toBeNull()
  })

  test("rejects invalid values and falls back", () => {
    const parsed = parseOptions({
      headlineModel: { providerID: "", modelID: 4 },
      headlineIntervalMs: -1,
      stallThresholdMs: Number.NaN,
      loopThreshold: 1,
      stepGapMs: 0,
    })
    expect(parsed).toEqual({ ...defaultConfig, loopThreshold: 2, notifications: true })
  })
})
