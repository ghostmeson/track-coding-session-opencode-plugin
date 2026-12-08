export type HistoryRole = "user" | "assistant" | "system" | "synthetic" | "compaction" | "idle" | "tool" | "shell"

export interface HistoryTool {
  name: string
  input: Record<string, unknown>
  status: "running" | "completed" | "error"
  error?: string
}

export interface HistoryMessage {
  id: string
  at: number
  role: HistoryRole
  text: string
  files: string[]
  outcome?: "succeeded" | "failed" | "interrupted"
  tool?: HistoryTool
}

export interface HistoryRead {
  messages: HistoryMessage[]
  compactionBoundary: { at: number; summary: string } | null
  evidenceRevision: number
}

export interface PlanUnit {
  id: string
  title: string
  files: string[]
  done: boolean
}

export interface PlanRead {
  path: string | null
  units: PlanUnit[]
  evidenceRevision: number
  notice: string | null
}

export interface Commit {
  hash: string
  subject: string
  at: number
  files: string[]
}

export interface GitRead {
  commits: Commit[]
  evidenceRevision: number
  notice: string | null
}

export interface ChildRecord {
  id: string
  title: string
  agent: string
  parentID: string
  unit: string | null
  startedAt: number
  settled: boolean
}
