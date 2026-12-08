import { Rpc } from "@opencode/plugin/rpc"

export type ToolCategory = "read" | "search" | "edit" | "command" | "delegate" | "skill" | "plan" | "other"

export type FeedStatus = "idle" | "working" | "waiting" | "stalled" | "looping" | "ended" | "disconnected"

export type AlertState = "waiting" | "stalled" | "looping"

export interface FocusInput {
  source: "session" | "dashboard"
  sessionID?: string | null
  focused: boolean
  clientID?: string | null
}

export interface ClientIDInput {
  clientID: string
}

export type OutcomeMode = "none" | "success" | "pass-fail" | "commit"

export interface FeedStep {
  id: string
  at: number
  category: ToolCategory
  label: string
  hint: string
  outcome: string
  files: string[]
  paths: string[]
  outcomeMode: OutcomeMode
  commandKind: string | null
  delegated: boolean
}

export interface FeedSession {
  id: string
  title: string
}

export type BriefMode = "reading" | "deterministic" | "model" | "empty"

export type BriefItemStatus = "pending" | "in-flight" | "reported" | "landed" | "active" | "resolved"

export interface BriefItem {
  id: string
  label: string
  status: BriefItemStatus
  source: string
}

export interface BriefField {
  text: string
  items: BriefItem[]
  evidenceRevision: number
  sources: string[]
  mode: BriefMode
}

export interface Brief {
  now: BriefField
  done: BriefField
  risk: BriefField
  next: BriefField
}

export type MilestoneKind =
  | "unit-start"
  | "unit-done"
  | "commit"
  | "suite"
  | "delegate-start"
  | "delegate-finish"
  | "decision"
  | "risk"
  | "blocker"
  | "attention"

export interface FeedMilestone {
  id: string
  revision: number
  at: number
  kind: MilestoneKind
  label: string
  unit: string | null
  outcome: string
  items: string[]
}

export interface FeedNotice {
  id: string
  kind: "model" | "truncation" | "degraded"
  text: string
}

export interface FeedSnapshot {
  pin: string | null
  location: string | null
  session: FeedSession | null
  status: FeedStatus
  brief: Brief
  milestones: FeedMilestone[]
  notices: FeedNotice[]
  attention: string
  steps: FeedStep[]
  revision: number
  dashboardAttached: boolean
  primaryClientID: string | null
  updatedAt: number
}

export interface FeedAlert {
  id: string
  state: AlertState
  title: string
  body: string
  sessionLabel: string
  at: number
}

const empty = { type: "object", properties: {}, additionalProperties: false } as const

const nullableString = {
  anyOf: [{ type: "string" }, { type: "null" }],
} as const

const stepSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    at: { type: "number" },
    category: { type: "string", enum: ["read", "search", "edit", "command", "delegate", "skill", "plan", "other"] },
    label: { type: "string" },
    hint: { type: "string" },
    outcome: { type: "string" },
    files: { type: "array", items: { type: "string" } },
    paths: { type: "array", items: { type: "string" } },
    outcomeMode: { type: "string", enum: ["none", "success", "pass-fail", "commit"] },
    commandKind: {
      anyOf: [
        { type: "string", enum: ["test", "build", "lint", "install", "commit", "search", "read", "generic"] },
        { type: "null" },
      ],
    },
    delegated: { type: "boolean" },
  },
  required: ["id", "at", "category", "label", "hint", "outcome", "files", "paths", "outcomeMode", "commandKind", "delegated"],
  additionalProperties: false,
} as const

const briefItemSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    status: { type: "string", enum: ["pending", "in-flight", "reported", "landed", "active", "resolved"] },
    source: { type: "string" },
  },
  required: ["id", "label", "status", "source"],
  additionalProperties: false,
} as const

const briefFieldSchema = {
  type: "object",
  properties: {
    text: { type: "string" },
    items: { type: "array", items: briefItemSchema },
    evidenceRevision: { type: "number" },
    sources: { type: "array", items: { type: "string" } },
    mode: { type: "string", enum: ["reading", "deterministic", "model", "empty"] },
  },
  required: ["text", "items", "evidenceRevision", "sources", "mode"],
  additionalProperties: false,
} as const

const briefSchema = {
  type: "object",
  properties: {
    now: briefFieldSchema,
    done: briefFieldSchema,
    risk: briefFieldSchema,
    next: briefFieldSchema,
  },
  required: ["now", "done", "risk", "next"],
  additionalProperties: false,
} as const

const milestoneSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    revision: { type: "number" },
    at: { type: "number" },
    kind: {
      type: "string",
      enum: [
        "unit-start",
        "unit-done",
        "commit",
        "suite",
        "delegate-start",
        "delegate-finish",
        "decision",
        "risk",
        "blocker",
        "attention",
      ],
    },
    label: { type: "string" },
    unit: nullableString,
    outcome: { type: "string" },
    items: { type: "array", items: { type: "string" } },
  },
  required: ["id", "revision", "at", "kind", "label", "unit", "outcome", "items"],
  additionalProperties: false,
} as const

const noticeSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    kind: { type: "string", enum: ["model", "truncation", "degraded"] },
    text: { type: "string" },
  },
  required: ["id", "kind", "text"],
  additionalProperties: false,
} as const

const feedSchema = {
  type: "object",
  properties: {
    pin: nullableString,
    location: nullableString,
    session: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          properties: {
            id: { type: "string" },
            title: { type: "string" },
          },
          required: ["id", "title"],
          additionalProperties: false,
        },
      ],
    },
    status: {
      type: "string",
      enum: ["idle", "working", "waiting", "stalled", "looping", "ended", "disconnected"],
    },
    brief: briefSchema,
    milestones: { type: "array", items: milestoneSchema },
    notices: { type: "array", items: noticeSchema },
    attention: { type: "string" },
    steps: { type: "array", items: stepSchema },
    revision: { type: "number" },
    dashboardAttached: { type: "boolean" },
    primaryClientID: nullableString,
    updatedAt: { type: "number" },
  },
  required: [
    "pin",
    "location",
    "session",
    "status",
    "brief",
    "milestones",
    "notices",
    "attention",
    "steps",
    "revision",
    "dashboardAttached",
    "primaryClientID",
    "updatedAt",
  ],
  additionalProperties: false,
} as const

const alertSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    state: { type: "string", enum: ["waiting", "stalled", "looping"] },
    title: { type: "string" },
    body: { type: "string" },
    sessionLabel: { type: "string" },
    at: { type: "number" },
  },
  required: ["id", "state", "title", "body", "sessionLabel", "at"],
  additionalProperties: false,
} as const

export const MonitorRpc = Rpc.define({
  id: "session-monitor",
  methods: {
    watch: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          location: { type: "string" },
        },
        required: ["sessionID", "location"],
        additionalProperties: false,
      },
      output: feedSchema,
      errors: {
        session_not_found: {
          type: "object",
          properties: { sessionID: { type: "string" } },
          required: ["sessionID"],
          additionalProperties: false,
        },
      },
    },
    unwatch: {
      input: empty,
      output: empty,
    },
    state: {
      input: empty,
      output: feedSchema,
    },
    focus: {
      input: {
        type: "object",
        properties: {
          source: { type: "string", enum: ["session", "dashboard"] },
          sessionID: nullableString,
          focused: { type: "boolean" },
          clientID: nullableString,
        },
        required: ["source", "focused"],
        additionalProperties: false,
      },
      output: empty,
    },
    attach: {
      input: {
        type: "object",
        properties: { clientID: { type: "string" } },
        required: ["clientID"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { primary: { type: "boolean" } },
        required: ["primary"],
        additionalProperties: false,
      },
    },
    heartbeat: {
      input: {
        type: "object",
        properties: { clientID: { type: "string" } },
        required: ["clientID"],
        additionalProperties: false,
      },
      output: empty,
    },
    detach: {
      input: {
        type: "object",
        properties: { clientID: { type: "string" } },
        required: ["clientID"],
        additionalProperties: false,
      },
      output: empty,
    },
  },
  events: {
    "feed.updated": {
      schema: {
        type: "object",
        properties: { feed: feedSchema },
        required: ["feed"],
        additionalProperties: false,
      },
    },
    alert: {
      schema: {
        type: "object",
        properties: { alert: alertSchema },
        required: ["alert"],
        additionalProperties: false,
      },
    },
  },
})
