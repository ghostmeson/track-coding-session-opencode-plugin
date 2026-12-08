import type { HistoryMessage, PlanRead, PlanUnit } from "./types.ts"
import { normalizeUnitID } from "./unit-matcher.ts"

export type { PlanRead } from "./types.ts"

export interface PlanFileInfo {
  path: string
  mtime: number
}

export interface PlanResolverInput {
  messages: HistoryMessage[]
  taskStart: number
  readFile(path: string): Promise<string>
  listPlans(): Promise<PlanFileInfo[]>
}

const HEADING = /^###\s+((?:[A-Za-z][\w-]*\s+)?U\d+)[.:)]\s*(.+?)\s*$/

export function parsePlan(text: string, path: string, evidenceRevision = 0): PlanRead {
  const units: PlanUnit[] = []
  let current: PlanUnit | null = null
  let inFiles = false

  const finish = () => {
    if (current) units.push(current)
    current = null
    inFiles = false
  }

  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(HEADING)
    if (heading) {
      finish()
      current = {
        id: normalizeUnitID(heading[1]!) ?? heading[1]!,
        title: heading[2]!.replace(/\*\*/g, "").trim(),
        files: [],
        done: false,
      }
      continue
    }
    if (!current) continue

    if (/^\s*[-*]?\s*\*\*Files:\*\*/i.test(line)) {
      inFiles = true
      const files = line.split("**").slice(2).join("**")
      current.files.push(...extractFiles(files))
      continue
    }
    if (inFiles) {
      const continuation = line.match(/^\s{2,}[-*]?\s*(.+)$/)
      if (continuation) {
        current.files.push(...extractFiles(continuation[1]!))
        continue
      }
      inFiles = false
    }
    if (/^\s*[-*]?\s*status\s*:\s*done\b/i.test(line.replace(/\*/g, ""))) current.done = true
    if (/^\s*[-*]\s*\[[xX]\]/.test(line)) current.done = true
  }
  finish()

  return {
    path,
    units: units.map((unit) => ({ ...unit, files: [...new Set(unit.files)] })),
    evidenceRevision,
    notice: null,
  }
}

function extractFiles(value: string): string[] {
  const backticked = [...value.matchAll(/`([^`]+)`/g)].map((match) => match[1]!.trim())
  if (backticked.length > 0) return backticked.filter(Boolean)
  return value
    .split(",")
    .map((part) => part.replace(/[`*]/g, "").trim())
    .filter((part) => part.length > 0 && !/^\+?\d+$/.test(part))
}

export function planReference(messages: HistoryMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!
    for (const file of message.files) {
      const match = file.match(/((?:[\w.-]+\/)*docs\/plans\/[\w./-]+\.md)/)
      if (match) return match[1]!
    }
    const text = message.text
    const artifact = text.match(/Plan artifact:\s*`?([^\s`\n]+\.md)`?/i)
    if (artifact) return artifact[1]!
    const mentioned = text.match(/@?((?:[\w.-]+\/)*docs\/plans\/[\w./-]+\.md)/)
    if (mentioned) return mentioned[1]!
  }
  return null
}

function activityNamesUnit(messages: HistoryMessage[], units: PlanUnit[]): boolean {
  if (units.length === 0) return false
  const text = messages
    .slice(-20)
    .map((message) => message.text)
    .join("\n")
  return units.some((unit) => new RegExp(`\\b${unit.id}\\b`, "i").test(text))
}

export async function resolveWorkPlan(input: PlanResolverInput, evidenceRevision = 0): Promise<PlanRead> {
  const empty = (notice: string | null = null): PlanRead => ({
    path: null,
    units: [],
    evidenceRevision,
    notice,
  })

  const referenced = planReference(input.messages)
  if (referenced) {
    try {
      const text = await input.readFile(referenced)
      const parsed = parsePlan(text, referenced, evidenceRevision)
      return parsed
    } catch {
      return empty(`Plan not readable: ${referenced}`)
    }
  }

  let plans: PlanFileInfo[]
  try {
    plans = await input.listPlans()
  } catch {
    return empty(null)
  }
  if (plans.length === 0) return empty(null)

  const newest = [...plans].sort((a, b) => b.mtime - a.mtime)[0]!
  if (newest.mtime > input.taskStart) return empty(null)

  try {
    const text = await input.readFile(newest.path)
    const parsed = parsePlan(text, newest.path, evidenceRevision)
    if (!activityNamesUnit(input.messages, parsed.units)) return empty(null)
    return parsed
  } catch {
    return empty(null)
  }
}
