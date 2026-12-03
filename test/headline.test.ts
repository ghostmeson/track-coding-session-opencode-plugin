import { describe, expect, test } from "bun:test"
import { HeadlineWriter, sanitizeHeadline } from "../src/monitor/headline.ts"
import { buildHeadlinePrompt, headlineDigest, type HeadlineInput } from "../src/monitor/prompt.ts"

const model = { providerID: "opencode", modelID: "deepseek-v4.1-flash-free" }

function input(overrides: Partial<HeadlineInput> = {}): HeadlineInput {
  return {
    sessionTitle: "Build archive export",
    currentStep: "Writing archive",
    recentSteps: ["Reading archive", "Writing archive"],
    files: ["src/archive/a.ts"],
    lastAssistantLine: "I will add the archive export.",
    status: "working",
    ...overrides,
  }
}

function generator(text: string | (() => string)) {
  let calls = 0
  let prompt = ""
  return {
    calls: () => calls,
    prompt: () => prompt,
    generate: async (request: { prompt: string }) => {
      calls += 1
      prompt = request.prompt
      return { text: typeof text === "function" ? text() : text }
    },
  }
}

describe("HeadlineWriter", () => {
  test("uses the title as the deterministic fallback", () => {
    const writer = new HeadlineWriter(null, 60_000)
    expect(writer.fallback(input())).toBe("Build archive export")
    expect(writer.fallback(input({ sessionTitle: "New session" }))).toBe("Writing archive")
    expect(writer.fallback(input({ sessionTitle: "", currentStep: "" }))).toBe("Watching session")
  })

  test("does nothing without a model or generator", async () => {
    const writer = new HeadlineWriter(null, 60_000, generator("Building archive export"))
    expect(await writer.maybeGenerate(input(), 1_000_000)).toBeNull()
  })

  test("calls once per digest and respects the interval", async () => {
    const fake = generator("Building archive export")
    const writer = new HeadlineWriter(model, 60_000, fake)
    expect(await writer.maybeGenerate(input(), 1_000_000)).toBe("Building archive export")
    expect(fake.calls()).toBe(1)
    expect(await writer.maybeGenerate(input(), 1_000_001)).toBeNull()
    expect(await writer.maybeGenerate(input({ currentStep: "Running tests" }), 1_030_000)).toBeNull()
    expect(
      await writer.maybeGenerate(input({ currentStep: "Running tests" }), 1_061_000),
    ).toBe("Building archive export")
    expect(fake.calls()).toBe(2)
    expect(
      await writer.maybeGenerate(input({ currentStep: "Running tests" }), 1_122_000),
    ).toBeNull()
    expect(fake.calls()).toBe(2)
  })

  test("invalid model output falls back and allows a retry", async () => {
    const fake = generator("x")
    const writer = new HeadlineWriter(model, 60_000, fake)
    expect(await writer.maybeGenerate(input(), 1_000_000)).toBeNull()
    expect(await writer.maybeGenerate(input(), 1_061_000)).toBeNull()
    expect(fake.calls()).toBe(2)
  })

  test("a model error falls back and allows a retry", async () => {
    let calls = 0
    const writer = new HeadlineWriter(model, 60_000, {
      generate: async () => {
        calls += 1
        throw new Error("provider down")
      },
    })
    expect(await writer.maybeGenerate(input(), 1_000_000)).toBeNull()
    expect(await writer.maybeGenerate(input(), 1_061_000)).toBeNull()
    expect(calls).toBe(2)
  })

  test("keeps the last valid headline after an invalid or failed generation", async () => {
    let calls = 0
    const writer = new HeadlineWriter(model, 60_000, {
      generate: async () => {
        calls += 1
        if (calls === 1) return { text: "Building archive export" }
        throw new Error("provider down")
      },
    })
    await writer.maybeGenerate(input(), 1_000_000)
    expect(writer.getLastHeadline()).toBe("Building archive export")
    await writer.maybeGenerate(input({ currentStep: "Running tests" }), 1_061_000)
    expect(writer.getLastHeadline()).toBe("Building archive export")
  })
})

describe("headline prompt", () => {
  test("includes the digest fields without file contents", () => {
    const prompt = buildHeadlinePrompt(input())
    expect(prompt).toContain("Build archive export")
    expect(prompt).toContain("Writing archive")
    expect(prompt).toContain("src/archive/a.ts")
    expect(prompt).toContain("I will add the archive export.")
    expect(prompt).not.toContain("file contents")
    expect(headlineDigest(input({ sessionTitle: "Other" }))).not.toBe(headlineDigest(input()))
    expect(headlineDigest(input({ files: ["src/cli/b.ts"] }))).not.toBe(headlineDigest(input()))
    expect(headlineDigest(input({ status: "waiting" }))).not.toBe(headlineDigest(input()))
    expect(headlineDigest(input({ lastAssistantLine: "Different" }))).not.toBe(headlineDigest(input()))
  })
})

describe("sanitizeHeadline", () => {
  test("strips markdown, quotes, newlines, and trailing punctuation", () => {
    expect(sanitizeHeadline("## `Building archive export`.\nsecond line")).toBe("Building archive export")
  })

  test("rejects too-short output and truncates overlong output", () => {
    expect(sanitizeHeadline("tiny")).toBe("")
    expect(
      sanitizeHeadline(
        "Building the archive export feature for the customer workspace with a long descriptive headline",
      ),
    ).toHaveLength(80)
  })
})
