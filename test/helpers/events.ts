import type { FeedSnapshot, FeedStep } from "../../src/rpc.ts"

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
    delegated: false,
    ...overrides,
  }
}

export function feed(overrides: Partial<FeedSnapshot> = {}): FeedSnapshot {
  return {
    pin: null,
    location: null,
    session: null,
    status: "idle",
    headline: "",
    attention: "",
    steps: [],
    revision: 0,
    dashboardAttached: false,
    primaryClientID: null,
    updatedAt: 1_000_000,
    ...overrides,
  }
}
