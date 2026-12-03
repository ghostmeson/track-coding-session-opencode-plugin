import { describe, expect, test } from "bun:test"
import { resolveLocation } from "../src/dashboard/location.ts"

describe("dashboard location", () => {
  test("uses the environment location first", () => {
    expect(resolveLocation({ OPENCODE_MONITOR_LOCATION: "/env" }, ["/arg"])).toBe("/env")
  })

  test("accepts a positional or --location argument", () => {
    expect(resolveLocation({}, ["/arg"])).toBe("/arg")
    expect(resolveLocation({}, ["--location", "/flag"])).toBe("/flag")
    expect(resolveLocation({}, [])).toBeUndefined()
  })
})
