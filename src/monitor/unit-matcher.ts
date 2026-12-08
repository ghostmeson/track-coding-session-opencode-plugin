import type { Commit, PlanUnit } from "./types.ts"
import { normalizeFile } from "./tool-classifier.ts"

export interface UnitMatch {
  unit: string | null
  ambiguous: string[]
}

export function normalizeUnitID(value: string): string | null {
  return value.match(/\bU(\d+)\b/i)?.[0]?.toUpperCase() ?? null
}

export function unitLabel(unit: PlanUnit): string {
  return `${unit.id} ${unit.title}`.trim()
}

export function unitsInText(value: string, units: PlanUnit[]): string[] {
  const ids = new Set<string>()
  for (const match of value.matchAll(/\b(U\d+)\b/gi)) ids.add(match[1]!.toUpperCase())
  return units.filter((unit) => ids.has(unit.id)).map((unit) => unit.id)
}

export function filesMatch(a: string[], b: string[]): string[] {
  const left = a.map(normalizeFile)
  const right = b.map(normalizeFile)
  const matched: string[] = []
  for (const file of left) {
    for (const candidate of right) {
      if (file === candidate || file.endsWith(`/${candidate}`) || candidate.endsWith(`/${file}`)) {
        matched.push(file)
        break
      }
    }
  }
  return [...new Set(matched)]
}

export function unitForFiles(files: string[], units: PlanUnit[]): UnitMatch {
  const candidates = units.filter((unit) => filesMatch(files, unit.files).length > 0)
  if (candidates.length === 0) return { unit: null, ambiguous: [] }
  if (candidates.length === 1) return { unit: candidates[0]!.id, ambiguous: [] }
  return { unit: null, ambiguous: candidates.map((unit) => unit.id) }
}

function titleTokens(unit: PlanUnit): string[] {
  return unit.title
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((token) => token.length >= 4)
}

export function matchCommit(commit: Commit, units: PlanUnit[]): UnitMatch {
  const bySubject = unitsInText(commit.subject, units)
  if (bySubject.length === 1) return { unit: bySubject[0]!, ambiguous: [] }

  const candidates = units.filter((unit) => filesMatch(commit.files, unit.files).length > 0)
  if (candidates.length === 0) return { unit: null, ambiguous: [] }
  if (candidates.length === 1) return { unit: candidates[0]!.id, ambiguous: [] }

  const subject = commit.subject.toLowerCase()
  const titleMatches = candidates.filter((unit) =>
    titleTokens(unit).some((token) => subject.includes(token)),
  )
  if (titleMatches.length === 1) return { unit: titleMatches[0]!.id, ambiguous: [] }

  const exclusive = candidates.filter((unit) => {
    const matched = filesMatch(commit.files, unit.files)
    return matched.some(
      (file) =>
        !candidates.some(
          (other) => other.id !== unit.id && filesMatch([file], other.files).length > 0,
        ),
    )
  })
  if (exclusive.length === 1) return { unit: exclusive[0]!.id, ambiguous: [] }

  const done = candidates.filter((unit) => unit.done)
  if (done.length === 1) return { unit: done[0]!.id, ambiguous: [] }

  return { unit: null, ambiguous: candidates.map((unit) => unit.id) }
}

export function testCandidates(unit: PlanUnit): string[] {
  const paths = new Set(unit.files.map(normalizeFile))
  for (const file of unit.files.map(normalizeFile)) {
    const base = file.split("/").pop() ?? file
    const stem = base.replace(/\.[^.]+$/, "")
    paths.add(`test/${stem}.test.ts`)
    paths.add(`test/${stem}.test.tsx`)
    paths.add(`test/${stem}.test.js`)
    paths.add(`src/${stem}.test.ts`)
  }
  return [...paths]
}

export function unitsForSuite(paths: string[], units: PlanUnit[]): string[] {
  if (paths.length === 0) return []
  return units
    .filter((unit) => filesMatch(paths, testCandidates(unit)).length > 0)
    .map((unit) => unit.id)
}

const CAPABILITY_STOPWORDS = new Set([
  "this",
  "that",
  "with",
  "from",
  "will",
  "cannot",
  "can't",
  "could",
  "would",
  "should",
  "because",
  "which",
  "their",
  "there",
  "when",
  "then",
  "than",
  "into",
  "also",
  "only",
  "have",
  "does",
  "doesn't",
  "won't",
  "work",
  "works",
  "path",
  "case",
  "session",
  "current",
  "unit",
  "task",
])

export function textTerms(value: string, minLength = 3): string[] {
  return [
    ...new Set(
      value
        .toLowerCase()
        .match(/[a-z0-9][a-z0-9-]+/g)
        ?.filter((token) => token.length >= minLength) ?? [],
    ),
  ]
}

export function capabilityTerms(sentence: string): string[] {
  return textTerms(sentence).filter((token) => !CAPABILITY_STOPWORDS.has(token))
}

export function riskOwners(sentence: string, units: PlanUnit[]): string[] {
  const terms = capabilityTerms(sentence)
  const owners = units.filter((unit) => {
    const haystack = `${unit.id} ${unit.title} ${unit.files.join(" ")}`.toLowerCase()
    return terms.some((term) => haystack.includes(term))
  })
  return owners.map((unit) => unit.id)
}
