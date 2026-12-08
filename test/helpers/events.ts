import type { Brief, BriefField, BriefItem, FeedMilestone, FeedSnapshot, FeedStep } from "../../src/rpc.ts"
import { emptyFeed, field } from "../../src/monitor/feed.ts"

export interface TestEvent {
  type: string
  data: Record<string, unknown>
  created: number
}

export function event(type: string, data: Record<string, unknown>, created = 1_000_000): TestEvent {
  return { type, data, created }
}

export function step(overrides: Partial<FeedStep> = {}): FeedStep {
  return {
    id: "step-1",
    at: 1_000_000,
    category: "read",
    label: "Reading archive module",
    hint: "src/archive",
    outcome: "2 files",
    files: ["src/archive/a.ts", "src/archive/b.ts"],
    paths: [],
    outcomeMode: "success",
    commandKind: null,
    delegated: false,
    ...overrides,
  }
}

export function briefField(overrides: Partial<BriefField> = {}): BriefField {
  return { ...field(""), ...overrides }
}

export function brief(overrides: Partial<Brief> = {}): Brief {
  return {
    now: briefField(),
    done: briefField(),
    risk: briefField(),
    next: briefField(),
    ...overrides,
  }
}

export function item(overrides: Partial<BriefItem> = {}): BriefItem {
  return {
    id: "U1",
    label: "U1 Archive export",
    status: "in-flight",
    source: "plan",
    ...overrides,
  }
}

export function milestone(overrides: Partial<FeedMilestone> = {}): FeedMilestone {
  return {
    id: "m1",
    revision: 1,
    at: 1_000_000,
    kind: "unit-start",
    label: "U1 Archive export",
    unit: "U1",
    outcome: "started",
    items: [],
    ...overrides,
  }
}

export function feed(overrides: Partial<FeedSnapshot> = {}): FeedSnapshot {
  return {
    ...emptyFeed(1_000_000),
    brief: brief(),
    ...overrides,
  }
}
