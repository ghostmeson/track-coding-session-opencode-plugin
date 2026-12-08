import type { ChildRecord } from "./types.ts"
import { normalizeUnitID } from "./unit-matcher.ts"

export interface ChildInput {
  id: string
  title?: string
  agent?: string
  parentID: string
  parentTask?: string
  startedAt: number
}

export class ChildRegistry {
  private readonly records = new Map<string, ChildRecord>()

  register(input: ChildInput): ChildRecord {
    const existing = this.records.get(input.id)
    const title = input.title || existing?.title || input.id
    const unit =
      existing?.unit ??
      normalizeUnitID(title) ??
      (input.parentTask ? normalizeUnitID(input.parentTask) : null)
    const record: ChildRecord = {
      id: input.id,
      title,
      agent: input.agent || existing?.agent || "",
      parentID: input.parentID || existing?.parentID || "",
      unit,
      startedAt: existing?.startedAt ?? input.startedAt,
      settled: existing?.settled ?? false,
    }
    this.records.set(input.id, record)
    return record
  }

  rename(id: string, title: string): ChildRecord | null {
    const record = this.records.get(id)
    if (!record || !title) return record ?? null
    record.title = title
    record.unit = record.unit ?? normalizeUnitID(title)
    return record
  }

  settle(id: string): ChildRecord | null {
    const record = this.records.get(id)
    if (!record) return null
    record.settled = true
    return record
  }

  resume(id: string): ChildRecord | null {
    const record = this.records.get(id)
    if (!record) return null
    record.settled = false
    return record
  }

  get(id: string): ChildRecord | null {
    return this.records.get(id) ?? null
  }

  all(): ChildRecord[] {
    return [...this.records.values()]
  }

  active(): ChildRecord[] {
    return this.all().filter((record) => !record.settled)
  }

  reset(): void {
    this.records.clear()
  }
}
