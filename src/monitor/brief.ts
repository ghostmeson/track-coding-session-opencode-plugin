import type { Brief } from "../rpc.ts"
import type { HeadlineModel } from "../config.ts"
import {
  applyPhrase,
  briefDigest,
  buildBriefPrompt,
  parsePhraseResponse,
  type BriefSpan,
} from "./brief-prompt.ts"

export interface TextGenerator {
  generate(input: {
    model: { providerID: string; id: string }
    prompt: string
  }): Promise<{ text: string }>
}

export interface BriefPhraseResult {
  brief: Brief
  revision: number
  failed: boolean
  reasons: string[]
}

const DEBOUNCE_MS = 2_000
const CADENCE_CAP_MS = 20_000
const TIMEOUT_MS = 8_000

export class BriefWriter {
  private readonly model: HeadlineModel | null
  private readonly intervalMs: number
  private readonly generator?: TextGenerator
  private lastAt = 0
  private lastDigest = ""
  private inFlight = false

  constructor(model: HeadlineModel | null, intervalMs: number, generator?: TextGenerator) {
    this.model = model
    this.intervalMs = intervalMs
    this.generator = generator
  }

  reset(): void {
    this.lastAt = 0
    this.lastDigest = ""
    this.inFlight = false
  }

  available(): boolean {
    return Boolean(this.model && this.generator)
  }

  canPhrase(brief: Brief, now: number): boolean {
    if (!this.model || !this.generator || this.inFlight) return false
    if (now - this.lastAt < DEBOUNCE_MS) return false
    const cadence = Math.min(this.intervalMs, CADENCE_CAP_MS)
    if (now - this.lastAt < cadence) return false
    return briefDigest(brief) !== this.lastDigest
  }

  async maybePhrase(
    brief: Brief,
    spans: BriefSpan[],
    revision: number,
    now: number,
  ): Promise<BriefPhraseResult | null> {
    if (!this.canPhrase(brief, now)) return null
    if (!this.model || !this.generator) return null

    this.lastAt = now
    this.lastDigest = briefDigest(brief)
    this.inFlight = true
    try {
      const response = await this.withTimeout(
        this.generator.generate({
          model: { providerID: this.model.providerID, id: this.model.modelID },
          prompt: buildBriefPrompt({ brief, spans }),
        }),
      )
      const parsed = parsePhraseResponse(response.text)
      if (!parsed) {
        return { brief, revision, failed: true, reasons: ["unparsable response"] }
      }
      const applied = applyPhrase(brief, parsed, spans)
      return {
        brief: applied.brief,
        revision,
        failed: applied.failed,
        reasons: applied.reasons,
      }
    } catch (error) {
      return {
        brief,
        revision,
        failed: true,
        reasons: [error instanceof Error ? error.message : "model failed"],
      }
    } finally {
      this.inFlight = false
    }
  }

  private withTimeout<T>(promise: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("brief model timed out")), TIMEOUT_MS)
      promise.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (error) => {
          clearTimeout(timer)
          reject(error)
        },
      )
    })
  }
}
