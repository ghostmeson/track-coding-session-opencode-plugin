import type { HeadlineModel } from "../config.ts"
import { buildHeadlinePrompt, headlineDigest, type HeadlineInput } from "./prompt.ts"

export interface TextGenerator {
  generate(input: {
    model: { providerID: string; id: string }
    prompt: string
  }): Promise<{ text: string }>
}

export class HeadlineWriter {
  private readonly model: HeadlineModel | null
  private readonly intervalMs: number
  private readonly generator?: TextGenerator
  private lastAt = 0
  private lastDigest = ""
  private lastHeadline = ""

  constructor(model: HeadlineModel | null, intervalMs: number, generator?: TextGenerator) {
    this.model = model
    this.intervalMs = intervalMs
    this.generator = generator
  }

  reset(): void {
    this.lastAt = 0
    this.lastDigest = ""
    this.lastHeadline = ""
  }

  fallback(input: HeadlineInput): string {
    const title = input.sessionTitle.trim()
    if (title && !/^(new session|untitled)$/i.test(title)) return title
    if (input.currentStep) return input.currentStep
    return "Watching session"
  }

  getLastHeadline(): string {
    return this.lastHeadline
  }

  async maybeGenerate(input: HeadlineInput, now: number): Promise<string | null> {
    if (!this.model || !this.generator) return null
    if (now - this.lastAt < this.intervalMs) return null
    const digest = headlineDigest(input)
    if (digest === this.lastDigest) return null

    this.lastAt = now
    this.lastDigest = digest
    try {
      const result = await this.generator.generate({
        model: { providerID: this.model.providerID, id: this.model.modelID },
        prompt: buildHeadlinePrompt(input),
      })
      const cleaned = sanitizeHeadline(result.text)
      if (!cleaned) {
        this.lastDigest = ""
        return null
      }
      this.lastHeadline = cleaned
      return cleaned
    } catch {
      this.lastDigest = ""
      return null
    }
  }
}

export function sanitizeHeadline(value: string): string {
  let line = value
    .replace(/```/g, "")
    .replace(/`/g, "")
    .replace(/^#+\s*/, "")
    .replace(/^[-*]\s*/, "")
    .replace(/^["']+|["']+$/g, "")
    .trim()
  line = (line.split("\n")[0] ?? "").replace(/\s+/g, " ").replace(/[.]+$/, "").trim()
  if (line.length > 80) line = `${line.slice(0, 77).trimEnd()}...`
  if (line.length < 8) return ""
  return line
}
