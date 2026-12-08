import type { Brief, BriefField } from "../rpc.ts"
import { textTerms } from "./unit-matcher.ts"

export interface BriefSpan {
  id: string
  text: string
}

export interface BriefPromptInput {
  brief: Brief
  spans: BriefSpan[]
}

export function buildBriefPrompt(input: BriefPromptInput): string {
  const fields = ["now", "done", "risk", "next"] as const
  const evidence = input.spans
    .map((span) => `[${span.id}] ${span.text}`)
    .join("\n")
  return [
    "You phrase a project-manager progress brief for a coding session.",
    "Return ONLY a JSON object with this shape:",
    '{"now":{"text":"","citations":["span-id"]},"done":{...},"risk":{...},"next":{...}}',
    "Rules:",
    "- Keep every fact, number, unit ID, named case, and the stated strength of every caveat.",
    "- Do not add a cause, a consequence, or a risk that is not in the cited spans.",
    "- Cite the span IDs that support each field. Never cite an ID that is not listed.",
    "- Keep each field under 240 characters. Plain text, no markdown.",
    "- Use the deterministic text as the baseline; shorten or phrase it, never weaken it.",
    "",
    "Deterministic fields:",
    ...fields.map((name) => `${name}: ${input.brief[name].text}`),
    "",
    "Evidence spans:",
    evidence,
  ].join("\n")
}

export function briefSpans(brief: Brief, extra: BriefSpan[] = []): BriefSpan[] {
  const spans: BriefSpan[] = []
  for (const name of ["now", "done", "risk", "next"] as const) {
    const field = brief[name]
    spans.push({ id: `field:${name}`, text: field.text })
    for (const item of field.items) {
      const text = `${item.id} ${item.label} (${item.status})`
      if (!spans.some((span) => span.text === text)) {
        spans.push({ id: `item:${item.source}:${item.id}`, text })
      }
    }
  }
  for (const span of extra) {
    if (!spans.some((item) => item.id === span.id)) spans.push(span)
  }
  return spans
}

export function briefDigest(brief: Brief): string {
  return JSON.stringify({
    now: brief.now.text,
    done: brief.done.text,
    risk: brief.risk.text,
    next: brief.next.text,
  })
}

export interface PhraseDraft {
  text: string
  citations: string[]
}

export interface PhraseResponse {
  now?: PhraseDraft
  done?: PhraseDraft
  risk?: PhraseDraft
  next?: PhraseDraft
}

export function parsePhraseResponse(value: string): PhraseResponse | null {
  const cleaned = value.replace(/```(?:json)?/g, "").trim()
  const start = cleaned.indexOf("{")
  const end = cleaned.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>
    const result: PhraseResponse = {}
    for (const name of ["now", "done", "risk", "next"] as const) {
      const raw = parsed[name]
      if (!raw || typeof raw !== "object") continue
      const record = raw as Record<string, unknown>
      if (typeof record.text !== "string") continue
      result[name] = {
        text: record.text.replace(/\s+/g, " ").trim().slice(0, 240),
        citations: Array.isArray(record.citations)
          ? record.citations.filter((item): item is string => typeof item === "string")
          : [],
      }
    }
    return result
  } catch {
    return null
  }
}

function namedCases(value: string): string[] {
  const cases = new Set<string>()
  for (const match of value.matchAll(/\b(?:[A-Z][A-Z0-9-]{2,}|U\d+)\b/g)) {
    cases.add(match[0])
  }
  return [...cases]
}

function numbers(value: string): string[] {
  return [...new Set(value.match(/\b\d+\b/g) ?? [])]
}

const CAVEAT = /\b(impossible|cannot|can't|couldn't|won't|not supported|unsupported|stubbed|unavailable)\b/i

function preservesCaveat(evidence: string, output: string): boolean {
  if (!CAVEAT.test(evidence)) return true
  const weakened = /\b(limited|may|might|could|possible|challenging|difficult)\b/i.test(output)
  return CAVEAT.test(output) && !weakened
}

const CAUSAL = /\b(because|therefore|due to|since|as a result|which causes)\b/i

function hasUnsupportedCause(evidence: string, output: string): boolean {
  const cause = output.match(
    /\b(?:because|therefore|due to|since|as a result|which causes)\b\s+(.+)/i,
  )
  if (!cause) return false
  if (!CAUSAL.test(evidence)) return true
  const lower = evidence.toLowerCase()
  return textTerms(cause[1] ?? "", 4).some((term) => !lower.includes(term))
}

export interface FieldValidation {
  ok: boolean
  reason: string
}

export function validateField(
  name: keyof Brief,
  field: BriefField,
  draft: PhraseDraft,
  spans: BriefSpan[],
): FieldValidation {
  if (draft.text.length < 3) return { ok: false, reason: "empty" }
  if (draft.citations.length === 0) return { ok: false, reason: "missing citation" }
  const cited = draft.citations.map((id) => spans.find((span) => span.id === id))
  if (cited.some((span) => !span)) return { ok: false, reason: "unknown citation" }
  const evidence = cited.map((span) => span!.text).join(" ")
  const baseline = `${field.text} ${field.items.map((item) => `${item.id} ${item.label}`).join(" ")}`
  const combinedEvidence = `${evidence} ${baseline}`

  const allowedUnits = new Set(namedCases(combinedEvidence))
  for (const token of namedCases(draft.text)) {
    if (token.startsWith("U") && !allowedUnits.has(token)) {
      return { ok: false, reason: "invented unit" }
    }
  }
  if (name === "done") {
    for (const item of field.items) {
      if (item.status === "landed" && item.id.startsWith("U") && !draft.text.includes(item.id)) {
        return { ok: false, reason: "dropped unit" }
      }
    }
  }
  for (const value of numbers(draft.text)) {
    if (!numbers(combinedEvidence).includes(value)) {
      return { ok: false, reason: "invented number" }
    }
  }
  if (name === "risk") {
    if (!preservesCaveat(combinedEvidence, draft.text)) {
      return { ok: false, reason: "weakened caveat" }
    }
    for (const token of namedCases(field.text)) {
      if (token.length >= 3 && !draft.text.includes(token)) {
        return { ok: false, reason: "dropped affected case" }
      }
    }
  }
  if (hasUnsupportedCause(combinedEvidence, draft.text)) {
    return { ok: false, reason: "unsupported cause" }
  }
  return { ok: true, reason: "" }
}

export function applyPhrase(
  brief: Brief,
  response: PhraseResponse,
  spans: BriefSpan[],
): { brief: Brief; failed: boolean; reasons: string[] } {
  const next: Brief = { ...brief }
  const reasons: string[] = []
  for (const name of ["now", "done", "risk", "next"] as const) {
    const draft = response[name]
    if (!draft) continue
    const validation = validateField(name, brief[name], draft, spans)
    if (!validation.ok) {
      reasons.push(`${name}: ${validation.reason}`)
      continue
    }
    next[name] = {
      ...brief[name],
      text: draft.text,
      sources: [...new Set(draft.citations)],
      mode: "model",
    }
  }
  return { brief: next, failed: reasons.length > 0, reasons }
}
