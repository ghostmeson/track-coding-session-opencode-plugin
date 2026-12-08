import { describe, expect, test } from "bun:test"
import { BriefWriter } from "../src/monitor/brief.ts"
import { applyPhrase, briefSpans, parsePhraseResponse } from "../src/monitor/brief-prompt.ts"
import { brief, briefField, item } from "./helpers/events.ts"

const model = { providerID: "opencode", modelID: "small" }
const now = 1_000_000

function vitaBrief() {
  return brief({
    now: briefField({
      text: "U2 Vita preview card",
      items: [item({ id: "U2", label: "U2 Vita preview card", status: "in-flight" })],
    }),
    done: briefField({
      text: "6 of 12 units complete",
      items: [item({ id: "U1", label: "U1 Archive core", status: "landed" })],
    }),
    risk: briefField({
      text: "AES-256 creation is impossible because the SDK's AES path is stubbed.",
      items: [
        item({
          id: "risk-aes",
          label: "AES-256 creation is impossible because the SDK's AES path is stubbed.",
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

function writer(text: () => string | Promise<string>, calls = { count: 0 }) {
  const generate = {
    generate: async () => {
      calls.count += 1
      return { text: await text() }
    },
  }
  return {
    instance: new BriefWriter(model, 60_000, generate),
    calls,
  }
}

const valid = JSON.stringify({
  now: { text: "Vita preview card is in flight", citations: ["field:now"] },
  done: { text: "U1 Archive core landed", citations: ["field:done"] },
  risk: {
    text: "AES-256 creation is impossible because the SDK path is stubbed",
    citations: ["field:risk"],
  },
  next: { text: "U8 Extraction job", citations: ["field:next"] },
})

describe("brief phrasing", () => {
  test("a valid response phrases every field and marks it model", async () => {
    const { instance } = writer(() => valid)
    const source = vitaBrief()
    const result = await instance.maybePhrase(source, briefSpans(source), 3, now)
    expect(result?.failed).toBe(false)
    expect(result?.brief.now).toMatchObject({ text: "Vita preview card is in flight", mode: "model" })
    expect(result?.brief.done).toMatchObject({ text: "U1 Archive core landed", mode: "model" })
    expect(result?.brief.risk).toMatchObject({
      text: "AES-256 creation is impossible because the SDK path is stubbed",
      mode: "model",
    })
    expect(result?.brief.next).toMatchObject({ text: "U8 Extraction job", mode: "model" })
    expect(result?.brief.now.sources).toEqual(["field:now"])
    expect(result?.revision).toBe(3)
  })

  test("a softened caveat falls back for Risk while Now keeps its phrasing", async () => {
    const { instance } = writer(() =>
      JSON.stringify({
        now: { text: "Vita preview card is in flight", citations: ["field:now"] },
        risk: { text: "AES-256 creation is limited by the SDK path.", citations: ["field:risk"] },
      }),
    )
    const source = vitaBrief()
    const result = await instance.maybePhrase(source, briefSpans(source), 1, now)
    expect(result?.failed).toBe(true)
    expect(result?.brief.now.mode).toBe("model")
    expect(result?.brief.risk.mode).toBe("deterministic")
    expect(result?.brief.risk.text).toContain("impossible")
  })

  test("an added cause, invented unit, or missing citation falls back", () => {
    const source = vitaBrief()
    const spans = briefSpans(source)
    const added = applyPhrase(
      source,
      parsePhraseResponse(
        JSON.stringify({
          now: {
            text: "Vita preview card is slow because the SDK is old",
            citations: ["field:now"],
          },
        }),
      )!,
      spans,
    )
    expect(added.brief.now.mode).toBe("deterministic")
    expect(added.failed).toBe(true)

    const invented = applyPhrase(
      source,
      parsePhraseResponse(JSON.stringify({ now: { text: "U9 is next", citations: ["field:now"] } }))!,
      spans,
    )
    expect(invented.brief.now.mode).toBe("deterministic")

    const uncited = applyPhrase(
      source,
      parsePhraseResponse(JSON.stringify({ now: { text: "In flight", citations: [] } }))!,
      spans,
    )
    expect(uncited.brief.now.mode).toBe("deterministic")
  })

  test("substituting a cause when the evidence has a different one falls back", () => {
    const source = brief({
      risk: briefField({
        text: "AES-256 creation is impossible because the SDK's AES path is stubbed.",
        items: [
          item({
            id: "risk-aes",
            label: "AES-256 creation is impossible because the SDK's AES path is stubbed.",
            status: "active",
          }),
        ],
      }),
    })
    const result = applyPhrase(
      source,
      parsePhraseResponse(
        JSON.stringify({
          risk: {
            text: "AES-256 creation is impossible because the SDK caps the path.",
            citations: ["field:risk"],
          },
        }),
      )!,
      briefSpans(source),
    )
    expect(result.brief.risk.mode).toBe("deterministic")
    expect(result.reasons).toContain("risk: unsupported cause")
  })

  test("dropping a named affected case falls back", () => {
    const source = brief({
      risk: briefField({
        text: "AES-256 creation is impossible. ZIP64 is unsupported.",
        items: [
          item({ id: "a", label: "AES-256 creation is impossible.", status: "active" }),
          item({ id: "b", label: "ZIP64 is unsupported.", status: "active" }),
        ],
      }),
    })
    const result = applyPhrase(
      source,
      parsePhraseResponse(
        JSON.stringify({
          risk: { text: "AES-256 creation is impossible.", citations: ["field:risk"] },
        }),
      )!,
      briefSpans(source),
    )
    expect(result.brief.risk.mode).toBe("deterministic")
    expect(result.reasons).toContain("risk: dropped affected case")
  })

  test("an unparsable response and a dropped landed unit fail closed", async () => {
    const invalid = new BriefWriter(model, 60_000, {
      generate: async () => ({ text: "not json" }),
    })
    const source = vitaBrief()
    const result = await invalid.maybePhrase(source, briefSpans(source), 1, now)
    expect(result?.failed).toBe(true)
    expect(result?.reasons).toContain("unparsable response")

    const dropped = applyPhrase(
      source,
      parsePhraseResponse(
        JSON.stringify({ done: { text: "One unit landed", citations: ["field:done"] } }),
      )!,
      briefSpans(source),
    )
    expect(dropped.brief.done.mode).toBe("deterministic")
    expect(dropped.reasons).toContain("done: dropped unit")
    expect(parsePhraseResponse("not json")).toBeNull()
  })

  test("a null model makes no call and shows no failure", async () => {
    let calls = 0
    const instance = new BriefWriter(null, 60_000, {
      generate: async () => {
        calls += 1
        return { text: valid }
      },
    })
    const source = vitaBrief()
    expect(await instance.maybePhrase(source, briefSpans(source), 1, now)).toBeNull()
    expect(calls).toBe(0)
  })

  test("a model error keeps the deterministic brief and reports failure", async () => {
    const instance = new BriefWriter(model, 60_000, {
      generate: async () => {
        throw new Error("provider down")
      },
    })
    const source = vitaBrief()
    const result = await instance.maybePhrase(source, briefSpans(source), 1, now)
    expect(result?.failed).toBe(true)
    expect(result?.brief).toEqual(source)
    expect(result?.reasons[0]).toContain("provider down")
  })

  test("only one call is in flight and the cadence is capped", async () => {
    let release: (value: { text: string }) => void = () => {}
    const gate = new Promise<{ text: string }>((resolve) => {
      release = resolve
    })
    let calls = 0
    const instance = new BriefWriter(model, 60_000, {
      generate: () => {
        calls += 1
        return gate
      },
    })
    const source = vitaBrief()
    const changed = brief({
      ...source,
      now: briefField({
        text: "Vita preview card waiting",
        items: source.now.items,
      }),
    })
    const first = instance.maybePhrase(source, briefSpans(source), 1, now)
    const during = await instance.maybePhrase(changed, briefSpans(changed), 2, now + 1_000)
    expect(during).toBeNull()
    expect(calls).toBe(1)
    release({ text: valid })
    await first

    const early = await instance.maybePhrase(changed, briefSpans(changed), 3, now + 19_999)
    expect(early).toBeNull()
    expect(calls).toBe(1)
    const late = await instance.maybePhrase(changed, briefSpans(changed), 4, now + 20_000)
    expect(late).not.toBeNull()
    expect(calls).toBe(2)
  })

  test("a timed-out call keeps the single in-flight slot until it settles", async () => {
    let release: (value: { text: string }) => void = () => {}
    const gate = new Promise<{ text: string }>((resolve) => {
      release = resolve
    })
    let calls = 0
    const instance = new BriefWriter(
      model,
      60_000,
      {
        generate: () => {
          calls += 1
          return gate
        },
      },
      10,
    )
    const source = vitaBrief()
    const timedOut = await instance.maybePhrase(source, briefSpans(source), 1, now)
    expect(timedOut?.failed).toBe(true)
    expect(timedOut?.reasons[0]).toContain("timed out")

    const changed = brief({
      ...source,
      next: briefField({ text: "U9 Preview list", items: source.next.items }),
    })
    expect(await instance.maybePhrase(changed, briefSpans(changed), 2, now + 25_000)).toBeNull()
    expect(calls).toBe(1)

    release({ text: valid })
    await new Promise((resolve) => setTimeout(resolve, 0))
    const next = await instance.maybePhrase(changed, briefSpans(changed), 3, now + 25_001)
    expect(next).not.toBeNull()
    expect(calls).toBe(2)
  })

  test("the debounce gate suppresses a changed brief inside two seconds", async () => {
    let calls = 0
    const instance = new BriefWriter(model, 1_000, {
      generate: async () => {
        calls += 1
        return { text: valid }
      },
    })
    const source = vitaBrief()
    const changed = brief({
      ...source,
      next: briefField({ text: "U9 Preview list", items: source.next.items }),
    })
    expect(await instance.maybePhrase(source, briefSpans(source), 1, now)).not.toBeNull()
    expect(await instance.maybePhrase(changed, briefSpans(changed), 2, now + 1_500)).toBeNull()
    expect(calls).toBe(1)
    expect(await instance.maybePhrase(changed, briefSpans(changed), 3, now + 2_001)).not.toBeNull()
    expect(calls).toBe(2)
  })
})
