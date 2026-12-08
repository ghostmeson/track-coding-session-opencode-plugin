import type { Brief, FeedMilestone, FeedNotice, FeedSnapshot, FeedStep } from "../rpc.ts"
import type { GitRead } from "./git-log.ts"
import type { PinRecord } from "./pin.ts"
import type { PlanRead } from "./work-plan.ts"
import type { PlanResolverInput } from "./work-plan.ts"
import type { TextGenerator, BriefWriter } from "./brief.ts"
import { briefDigest, briefSpans, type BriefSpan } from "./brief-prompt.ts"
import type { ChildRecord, Commit, HistoryMessage, HistoryRead } from "./types.ts"
import { normalizeHistory } from "./history.ts"
import type { WorkLedger } from "./work-ledger.ts"

export interface MonitorEvidence {
  history?(sessionID: string, revision: number): Promise<HistoryRead>
  plan?(input: PlanResolverInput, revision: number): Promise<PlanRead>
  commits?(input: { location: string; since: number }, revision: number): Promise<GitRead>
  readFile?(path: string): Promise<string>
  listPlans?(): Promise<import("./work-plan.ts").PlanFileInfo[]>
}

export interface EvidenceHost {
  now(): number
  pin(): PinRecord | null
  generation(): number
  taskStart(): number
  taskEnded(): boolean
  feed(): FeedSnapshot
  setBrief(brief: Brief): void
  setNotices(notices: FeedNotice[]): void
  addMilestones(milestones: FeedMilestone[]): void
  mergeNotices(notices: FeedNotice[]): void
  emitFeed(): void
  children(): ChildRecord[]
  steps(): FeedStep[]
  ledger(): WorkLedger
  writer(): BriefWriter
  onHistoryReady(parentTask: string): void
}

const READ_TIMEOUT_MS = 10_000
const READ_RETRY_MS = 5_000
const READ_RETRIES = 2

export class EvidenceCoordinator {
  private readonly host: EvidenceHost
  private readonly evidence: MonitorEvidence
  private readonly readTimeoutMs: number
  private history: HistoryRead | null = null
  private plan: PlanRead | null = null
  private commits: Commit[] = []
  private gitNotice: string | null = null
  private ready = false
  private revisionValue = 0
  private readPromise: Promise<void> | null = null
  private readGeneration = 0
  private readRetries = 0
  private readRetryTimer: ReturnType<typeof setTimeout> | null = null
  private liveMessages: HistoryMessage[] = []
  private ledgerKey = ""
  private lastDeterministic: Brief | null = null

  constructor(host: EvidenceHost, evidence: MonitorEvidence, readTimeoutMs = READ_TIMEOUT_MS) {
    this.host = host
    this.evidence = evidence
    this.readTimeoutMs = readTimeoutMs
  }

  revision(): number {
    return this.revisionValue
  }

  refreshPhrasing(): void {
    void this.phraseCurrentBrief()
  }

  readyState(): boolean {
    return this.ready
  }

  parentTask(): string {
    if (!this.history) return ""
    for (let index = this.history.messages.length - 1; index >= 0; index--) {
      const message = this.history.messages[index]!
      if (message.role === "user" && message.text.trim()) return message.text
    }
    return ""
  }

  reset(): void {
    this.history = null
    this.plan = null
    this.commits = []
    this.gitNotice = null
    this.ready = false
    this.readPromise = null
    this.readGeneration = 0
    this.readRetries = 0
    this.clearRetry()
    this.liveMessages = []
    this.ledgerKey = ""
    this.lastDeterministic = null
  }

  stop(): void {
    this.clearRetry()
  }

  appendLiveMessage(message: HistoryMessage): void {
    const base = this.history ?? normalizeHistory([], this.revisionValue)
    this.liveMessages = [...this.liveMessages, message].slice(-100)
    this.history = {
      ...base,
      messages: [...base.messages, message],
      evidenceRevision: this.revisionValue,
    }
  }

  async readEvidence(generation: number): Promise<void> {
    const pin = this.host.pin()
    if (!pin) return
    if (this.readPromise && this.readGeneration === generation) return this.readPromise
    const revision = ++this.revisionValue
    this.readGeneration = generation
    const task = (async () => {
      const notices: FeedNotice[] = []
      let history: HistoryRead = this.history ?? normalizeHistory([], revision)
      let plan: PlanRead =
        this.plan ?? {
          path: null,
          units: [],
          evidenceRevision: revision,
          notice: null,
        }
      let git: GitRead = { commits: this.commits, evidenceRevision: revision, notice: null }
      let failed = false
      const gitPromise = this.evidence.commits
        ? this.evidence.commits({ location: pin.location, since: this.host.taskStart() }, revision).catch(() => ({
            commits: this.commits,
            evidenceRevision: revision,
            notice: "Commit history unavailable",
          }))
        : Promise.resolve(git)

      try {
        if (this.evidence.history) {
          history = await withDeadline(
            this.evidence.history(pin.sessionID, revision),
            this.readTimeoutMs,
            "session context",
          )
        }
      } catch {
        failed = true
        notices.push({
          id: "degraded-history",
          kind: "degraded",
          text: "Session context unavailable; showing the last known brief.",
        })
      }
      if (generation !== this.host.generation()) return
      this.history = mergeHistory(history, this.liveMessages)
      this.host.onHistoryReady(this.parentTask())

      try {
        if (this.evidence.plan) {
          plan = await withDeadline(
            this.evidence.plan(
              {
                messages: this.history.messages,
                taskStart: this.host.taskStart(),
                readFile: this.evidence.readFile ?? (async () => ""),
                listPlans: this.evidence.listPlans ?? (async () => []),
              },
              revision,
            ),
            this.readTimeoutMs,
            "plan evidence",
          )
        }
      } catch {
        failed = true
        notices.push({ id: "degraded-plan", kind: "degraded", text: "Plan evidence unavailable." })
      }
      if (generation !== this.host.generation()) return
      this.plan = plan

      git = await gitPromise
      if (generation !== this.host.generation()) return
      this.commits = git.notice ? this.commits : git.commits
      this.gitNotice = git.notice
      if (this.gitNotice) failed = true
      const feed = this.host.feed()
      const filtered = feed.notices.filter(
        (notice) =>
          !["degraded-history", "degraded-plan", "degraded-git"].includes(notice.id) ||
          notices.some((item) => item.id === notice.id),
      )
      this.host.setNotices(filtered)
      this.host.mergeNotices(notices)
      const backfill = !this.ready
      this.ready = true
      this.applyLiveEvidence({ silent: backfill })
      this.host.emitFeed()
      this.scheduleRetry(failed)
      void this.phraseCurrentBrief()
    })()
    this.readPromise = task
    try {
      await task
    } finally {
      if (this.readPromise === task) this.readPromise = null
    }
  }

  applyLiveEvidence(options: { silent?: boolean } = {}): boolean {
    if (!this.ready && !options.silent) return false
    if (!this.plan && !this.history) return false
    const history = this.history ?? normalizeHistory([], this.revisionValue)
    const plan =
      this.plan ?? { path: null, units: [], evidenceRevision: this.revisionValue, notice: null }
    const steps = this.host.steps()
    const key = evidenceKey(history, plan, this.commits, this.host.children(), steps, this.host.feed().status)
    if (!options.silent && key === this.ledgerKey) return false
    this.ledgerKey = key
    const result = this.host.ledger().update(
      {
        revision: this.revisionValue,
        now: this.host.now(),
        messages: history.messages,
        plan,
        commits: this.commits,
        children: this.host.children(),
        steps,
        taskStart: this.host.taskStart(),
        taskEnded: this.host.taskEnded(),
        compactionBoundaryLabel: history.compactionBoundary ? "since compaction" : undefined,
        gitNotice: this.gitNotice ?? undefined,
      },
      { silent: options.silent },
    )
    const deterministic = result.brief
    const previous = this.lastDeterministic
    if (!options.silent && previous) {
      const fields = ["now", "done", "risk", "next"] as const
      const next: Brief = { ...result.brief }
      const current = this.host.feed().brief
      for (const name of fields) {
        if (current[name].mode === "model" && fieldShape(previous[name]) === fieldShape(deterministic[name])) {
          next[name] = current[name]
        }
      }
      result.brief = next
    }
    this.lastDeterministic = deterministic
    this.host.setBrief(result.brief)
    this.host.addMilestones(result.milestones)
    this.host.mergeNotices(result.notices)
    return !previous || briefShape(previous) !== briefShape(deterministic)
  }

  private async phraseCurrentBrief(): Promise<void> {
    if (!this.ready) return
    const revision = this.revisionValue
    const time = this.host.now()
    const brief = this.host.feed().brief
    if (!this.host.writer().canPhrase(brief, time)) return
    const spans: BriefSpan[] = []
    if (this.history) {
      for (const message of this.history.messages.slice(-12)) {
        if (!message.text) continue
        if (message.role === "tool" || message.role === "shell") continue
        spans.push({ id: `message:${message.id}`, text: oneLine(message.text, 400) })
      }
    }
    for (const commit of this.commits.slice(-20)) {
      spans.push({ id: `commit:${commit.hash}`, text: `${commit.subject} ${commit.files.join(" ")}` })
    }
    const requested = briefDigest(brief)
    const result = await this.host.writer().maybePhrase(brief, briefSpans(brief, spans), revision, time)
    if (!result) return
    if (briefDigest(this.host.feed().brief) !== requested) return
    this.host.setBrief(result.brief)
    if (result.failed) {
      this.host.mergeNotices([
        {
          id: "model",
          kind: "model",
          text: "Brief model unavailable; showing evidence-based fields.",
        },
      ])
    }
    this.host.emitFeed()
  }

  private scheduleRetry(failed: boolean): void {
    if (failed) {
      if (this.readRetries < READ_RETRIES && !this.readRetryTimer) {
        this.readRetries += 1
        this.readRetryTimer = setTimeout(() => {
          this.readRetryTimer = null
          if (this.host.pin()) void this.readEvidence(this.host.generation())
        }, READ_RETRY_MS)
      }
      return
    }
    this.readRetries = 0
    this.clearRetry()
  }

  private clearRetry(): void {
    if (this.readRetryTimer) {
      clearTimeout(this.readRetryTimer)
      this.readRetryTimer = null
    }
  }

}

function oneLine(value: string, max = 400): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max)
}

function mergeHistory(history: HistoryRead, live: HistoryMessage[]): HistoryRead {
  if (live.length === 0) return history
  const messages = new Map(history.messages.map((message) => [message.id, message]))
  for (const message of live) messages.set(message.id, message)
  return {
    ...history,
    messages: [...messages.values()].sort((a, b) => a.at - b.at),
  }
}

function withDeadline<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function fieldShape(field: Brief["now"]): string {
  return JSON.stringify({ text: field.text, items: field.items, mode: field.mode })
}

function briefShape(brief: Brief): string {
  return JSON.stringify([brief.now, brief.done, brief.risk, brief.next].map(fieldShape))
}

function evidenceKey(
  history: HistoryRead,
  plan: PlanRead,
  commits: Commit[],
  children: { id: string; unit: string | null; settled: boolean; title: string }[],
  steps: { id: string; outcome: string; files: string[]; paths: string[]; outcomeMode: string }[],
  status: string,
): string {
  const unitKey = plan.units.map((unit) => `${unit.id}:${unit.title}:${unit.done}:${unit.files.join(",")}`)
  const messageKey = `${history.messages.length}:${history.messages.at(-1)?.id ?? ""}`
  const commitKey = commits.map((commit) => commit.hash).join(",")
  const childKey = children.map((child) => `${child.id}:${child.unit}:${child.settled}:${child.title}`)
  const stepKey = steps
    .filter(
      (step) =>
        step.files.length > 0 ||
        (step.outcomeMode === "pass-fail" && (step.outcome === "passed" || step.outcome === "failed")),
    )
    .map((step) => `${step.id}:${step.outcome}:${step.files.join(",")}:${step.paths.join(",")}`)
  return [plan.path ?? "", unitKey.join("|"), messageKey, commitKey, childKey.join("|"), stepKey.join("|"), status].join(";")
}

export type { TextGenerator }
