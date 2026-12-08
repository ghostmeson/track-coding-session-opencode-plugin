import type { Brief, BriefField, BriefItem, FeedSnapshot } from "../rpc.ts"

export function emptyField(mode: BriefField["mode"] = "empty"): BriefField {
  return {
    text: "",
    items: [],
    evidenceRevision: 0,
    sources: [],
    mode,
  }
}

export function emptyBrief(): Brief {
  return {
    now: emptyField(),
    done: emptyField(),
    risk: emptyField(),
    next: emptyField(),
  }
}

export function readingBrief(revision = 0): Brief {
  const reading = (): BriefField =>
    field("Reading session...", [], { evidenceRevision: revision, mode: "reading" })
  return { now: reading(), done: reading(), risk: reading(), next: reading() }
}

export function field(
  text: string,
  items: BriefItem[] = [],
  options: Partial<Omit<BriefField, "text" | "items">> = {},
): BriefField {
  return {
    text,
    items,
    evidenceRevision: options.evidenceRevision ?? 0,
    sources: options.sources ?? [],
    mode: options.mode ?? "deterministic",
  }
}

export function emptyFeed(now = Date.now()): FeedSnapshot {
  return {
    pin: null,
    location: null,
    session: null,
    status: "idle",
    brief: emptyBrief(),
    milestones: [],
    notices: [],
    attention: "",
    steps: [],
    revision: 0,
    dashboardAttached: false,
    primaryClientID: null,
    updatedAt: now,
  }
}
