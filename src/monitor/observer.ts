import type { Brief, FeedAlert, FeedMilestone, FeedNotice, FeedSnapshot, FeedStatus, FocusInput } from "../rpc.ts"
import type { MonitorConfig } from "../config.ts"
import { evaluateAttention, FailureTracker, failureSignature, type AttentionResult } from "./attention.ts"
import { BriefWriter } from "./brief.ts"
import { briefDigest, briefSpans, type BriefSpan } from "./brief-prompt.ts"
import { ChildRegistry } from "./child-registry.ts"
import { emptyFeed, readingBrief } from "./feed.ts"
import { parseBackgroundResult, normalizeHistory } from "./history.ts"
import type { GitRead, GitReadInput } from "./git-log.ts"
import type { PlanRead, PlanResolverInput } from "./work-plan.ts"
import type { Commit, HistoryMessage, HistoryRead } from "./types.ts"
import { NotificationPolicy } from "./notify-policy.ts"
import { clearPin, loadPin, savePin, type PinRecord, type PinStorage } from "./pin.ts"
import { StepGrouper } from "./step-grouper.ts"
import { WorkLedger } from "./work-ledger.ts"
import type { TextGenerator } from "./brief.ts"

export interface SessionSummary {
  id: string
  title?: string
  parentID?: string
  agent?: string
  time?: {
    created?: number
    updated?: number
    busy?: number
    idle?: number
  }
}

export interface SessionPage {
  data: SessionSummary[]
  cursor?: {
    next?: string | null
  } | null
}

export interface SessionListInput {
  parentID?: string | null
  limit?: number
  cursor?: string
}

export interface SessionReader {
  get(input: { sessionID: string }): Promise<SessionSummary>
  list?(input?: SessionListInput): Promise<SessionPage>
}

export interface MonitorEvidence {
  history?(sessionID: string, revision: number): Promise<HistoryRead>
  plan?(input: PlanResolverInput, revision: number): Promise<PlanRead>
  commits?(input: GitReadInput, revision: number): Promise<GitRead>
  readFile?(path: string): Promise<string>
  listPlans?(): Promise<import("./work-plan.ts").PlanFileInfo[]>
}

export interface MonitorEvent {
  type: string
  data: Record<string, unknown>
  created: number
}

export interface MonitorDeps {
  session: SessionReader
  storage: PinStorage
  config: MonitorConfig
  now?: () => number
  onFeed?: (feed: FeedSnapshot) => void
  onAlert?: (alert: FeedAlert) => void
  generate?: TextGenerator
  evidence?: MonitorEvidence
  readTimeoutMs?: number
}

interface OpenTool {
  name: string
  input?: unknown
  sessionID: string
  at: number
}

interface PendingPermission {
  action: string
  resources: string[]
}

interface PendingForm {
  title: string
}

export class SessionNotFoundError extends Error {
  readonly sessionID: string
  constructor(sessionID: string) {
    super(`Session not found: ${sessionID}`)
    this.sessionID = sessionID
  }
}

interface PresenceEntry {
  attachedAt: number
  lastSeen: number
}

const PRESENCE_TTL_MS = 30_000
const FEED_THROTTLE_MS = 250
const READ_TIMEOUT_MS = 10_000
const READ_RETRY_MS = 5_000
const READ_RETRIES = 2

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

function text(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function oneLine(value: string, max = 140): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max)
}

function errorLine(error: unknown): string {
  const value = record(error)
  return oneLine(text(value.message) || text(value.type) || "unknown error", 100)
}

function commitHash(value: unknown): string {
  if (!Array.isArray(value)) return ""
  for (const entry of value) {
    const item = record(entry)
    if (typeof item.text !== "string") continue
    const match = item.text.match(/\[[^\]]*?\s([0-9a-f]{7,40})\]/)
    if (match) return match[1]!
  }
  return ""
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

function mergeHistory(history: HistoryRead, live: HistoryMessage[]): HistoryRead {
  if (live.length === 0) return history
  const messages = new Map(history.messages.map((message) => [message.id, message]))
  for (const message of live) messages.set(message.id, message)
  return {
    ...history,
    messages: [...messages.values()].sort((a, b) => a.at - b.at),
  }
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
  status: FeedStatus,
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

export class Monitor {
  readonly config: MonitorConfig
  private readonly session: SessionReader
  private readonly storage: PinStorage
  private readonly now: () => number
  private readonly onFeed: (feed: FeedSnapshot) => void
  private readonly onAlert: (alert: FeedAlert) => void
  private readonly evidence: MonitorEvidence
  private readonly readTimeoutMs: number

  private pin: PinRecord | null = null
  private feed: FeedSnapshot
  private revision = 0
  private evidenceRevision = 0
  private pinGeneration = 0
  private taskStart = 0
  private presence = new Map<string, PresenceEntry>()
  private activeSessionID: string | null = null
  private sessionFocused = false
  private dashboardFocus = new Map<string, boolean>()
  private watchedSessions = new Set<string>()
  private readonly parents = new Map<string, string>()
  private readonly sessionTitles = new Map<string, string>()
  private readonly delegated = new Set<string>()
  private openTools = new Map<string, OpenTool>()
  private openModelSteps = new Set<string>()
  private pendingPermissions = new Map<string, PendingPermission>()
  private pendingForms = new Map<string, PendingForm>()
  private lastAssistantLine = ""
  private lastEventAt = 0
  private lastExecution: "started" | "succeeded" | "failed" | "interrupted" | null = null
  private lastError = ""
  private busySessions = new Set<string>()
  private turnEnded = false
  private retryAttempt = 0
  private feedTimer: ReturnType<typeof setTimeout> | null = null
  private ticker: ReturnType<typeof setInterval> | null = null
  private readonly grouper: StepGrouper
  private readonly failures = new FailureTracker()
  private readonly notifications = new NotificationPolicy()
  private readonly ledger = new WorkLedger()
  private readonly children = new ChildRegistry()
  private readonly writer: BriefWriter
  private history: HistoryRead | null = null
  private plan: PlanRead | null = null
  private commits: Commit[] = []
  private gitNotice: string | null = null
  private evidenceReady = false
  private readPromise: Promise<void> | null = null
  private readGeneration = 0
  private readRetries = 0
  private readRetryTimer: ReturnType<typeof setTimeout> | null = null
  private liveMessages: HistoryMessage[] = []
  private executionEnded = new Set<string>()
  private milestoneSequence = 0
  private ledgerKey = ""
  private lastDeterministic: Brief | null = null
  private lastAttention: AttentionResult | null = null
  private lastAttentionMilestone = ""

  constructor(deps: MonitorDeps) {
    this.session = deps.session
    this.storage = deps.storage
    this.config = deps.config
    this.now = deps.now ?? Date.now
    this.onFeed = deps.onFeed ?? (() => {})
    this.onAlert = deps.onAlert ?? (() => {})
    this.evidence = deps.evidence ?? {}
    this.readTimeoutMs = deps.readTimeoutMs ?? READ_TIMEOUT_MS
    this.feed = emptyFeed(this.now())
    this.grouper = new StepGrouper(deps.config.stepGapMs)
    this.writer = new BriefWriter(deps.config.headlineModel, deps.config.headlineIntervalMs, deps.generate)
  }

  async load(): Promise<FeedSnapshot> {
    const pin = await loadPin(this.storage)
    if (!pin) return this.snapshot()

    this.pin = pin
    this.watchedSessions = new Set([pin.sessionID])
    this.adoptKnownChildren()
    this.ledger.reset()
    this.writer.reset()
    this.feed = {
      ...emptyFeed(this.now()),
      pin: pin.sessionID,
      location: pin.location,
      brief: readingBrief(),
    }

    const generation = ++this.pinGeneration
    let loaded = false
    let direct: string[] = []
    try {
      const info = await this.session.get({ sessionID: pin.sessionID })
      this.rememberSession(info)
      this.taskStart = info.time?.created ?? pin.pinnedAt
      if (this.isActive(info)) {
        this.busySessions.add(info.id)
        this.lastEventAt = Math.max(this.lastEventAt, info.time?.updated ?? info.time?.busy ?? this.now())
      }
      this.feed.session = { id: info.id, title: info.title ?? info.id }
      this.feed.status = "idle"
      direct = await this.discoverDirect(pin.sessionID)
      loaded = true
    } catch {
      this.feed.status = "ended"
      this.feed.attention = "Session ended"
      this.noteAttention("ended", "Session ended")
    }

    if (loaded) {
      this.commitSteps()
      void this.readEvidence(generation)
      void this.discoverDescendants(direct)
    } else {
      this.emitFeed()
    }
    return this.snapshot()
  }

  async watch(sessionID: string, location: string): Promise<FeedSnapshot> {
    let info: SessionSummary
    try {
      info = await this.session.get({ sessionID })
    } catch {
      throw new SessionNotFoundError(sessionID)
    }

    const sameTarget = this.pin?.sessionID === sessionID && this.pin?.location === location
    this.pin = { sessionID, location, pinnedAt: this.now() }
    await savePin(this.storage, this.pin)
    this.watchedSessions = new Set([sessionID])
    this.adoptKnownChildren()
    this.taskStart = info.time?.created ?? this.pin.pinnedAt
    const generation = ++this.pinGeneration

    if (!sameTarget) {
      this.feed = {
        ...emptyFeed(this.now()),
        pin: sessionID,
        location,
        brief: readingBrief(),
      }
      this.resetObservation()
      this.readPromise = null
    } else if (!this.evidenceReady) {
      this.feed.brief = readingBrief(this.evidenceRevision)
    }

    this.rememberSession(info)
    if (this.isActive(info)) {
      this.busySessions.add(info.id)
      this.lastEventAt = Math.max(this.lastEventAt, info.time?.updated ?? info.time?.busy ?? this.now())
    }
    this.feed.session = { id: info.id, title: info.title ?? info.id }
    if (this.feed.status === "ended" || this.feed.status === "disconnected") this.feed.status = "idle"
    this.feed.attention = ""
    const direct = await this.discoverDirect(sessionID)
    this.commitSteps()
    void this.readEvidence(generation)
    void this.discoverDescendants(direct)
    return this.snapshot()
  }

  async unwatch(): Promise<void> {
    this.pin = null
    this.pinGeneration += 1
    this.evidenceRevision += 1
    this.readPromise = null
    this.readGeneration = 0
    this.watchedSessions.clear()
    this.resetObservation()
    await clearPin(this.storage)
    this.feed = emptyFeed(this.now())
    this.emitFeed()
  }

  reconcileAfterDisconnect(): void {
    this.openTools.clear()
    this.openModelSteps.clear()
    this.busySessions.clear()
    this.pendingPermissions.clear()
    this.pendingForms.clear()
    this.retryAttempt = 0
    this.turnEnded = false
    this.lastExecution = null
    for (const child of this.children.active()) this.settleChild(child.id, true)
    this.recompute()
    if (this.pin) void this.readEvidence(this.pinGeneration)
  }

  private resetObservation(): void {
    this.openTools.clear()
    this.openModelSteps.clear()
    this.pendingPermissions.clear()
    this.pendingForms.clear()
    this.lastAssistantLine = ""
    this.lastExecution = null
    this.lastError = ""
    this.busySessions.clear()
    this.turnEnded = false
    this.retryAttempt = 0
    this.lastEventAt = 0
    this.delegated.clear()
    this.parents.clear()
    this.sessionTitles.clear()
    this.liveMessages = []
    this.readRetries = 0
    if (this.readRetryTimer) {
      clearTimeout(this.readRetryTimer)
      this.readRetryTimer = null
    }
    this.executionEnded.clear()
    this.milestoneSequence = 0
    this.ledgerKey = ""
    this.lastDeterministic = null
    this.readPromise = null
    this.readGeneration = 0
    this.grouper.reset()
    this.failures.reset()
    this.notifications.reset()
    this.ledger.reset()
    this.children.reset()
    this.writer.reset()
    this.history = null
    this.plan = null
    this.commits = []
    this.gitNotice = null
    this.evidenceReady = false
    this.lastAttention = null
    this.lastAttentionMilestone = ""
  }

  handleEvent(event: MonitorEvent): void {
    const data = record(event.data)
    const eventAt = number(event.created) ?? this.now()

    if (event.type === "session.created" || event.type === "session.forked") {
      this.trackChild(data, eventAt)
      return
    }

    if (event.type === "session.deleted") {
      const sessionID = text(data.sessionID)
      this.parents.delete(sessionID)
      this.sessionTitles.delete(sessionID)
      if (!this.watchedSessions.has(sessionID)) return
      this.watchedSessions.delete(sessionID)
      if (this.pin?.sessionID === sessionID) {
        this.grouper.flush()
        this.feed.steps = this.grouper.getSteps()
        this.feed.status = "ended"
        this.feed.attention = "Session ended"
        this.noteAttention("ended", "Session ended")
        this.applyLiveEvidence()
        this.emitFeed()
      } else {
        this.settleChild(sessionID, true)
        this.clearSessionTools(sessionID)
        this.openModelSteps.delete(sessionID)
        this.busySessions.delete(sessionID)
        this.commitSteps()
      }
      return
    }

    const sessionID = text(data.sessionID) || text(record(data.form).sessionID)
    if (!sessionID || !this.watchedSessions.has(sessionID)) return

    this.lastEventAt = eventAt

    switch (event.type) {
      case "session.renamed": {
        const title = text(data.title)
        if (title) {
          this.sessionTitles.set(sessionID, title)
          this.children.rename(sessionID, title)
        }
        if (this.pin?.sessionID === sessionID) {
          this.feed.session = { id: sessionID, title: title || this.feed.session?.title || sessionID }
          this.emitFeed()
        }
        return
      }

      case "session.status": {
        const status = record(data.status)
        const type = text(status.type)
        if (type === "busy") {
          this.busySessions.add(sessionID)
          if (sessionID === this.pin?.sessionID) {
            this.turnEnded = false
            this.retryAttempt = 0
          }
        } else if (type === "idle") {
          this.busySessions.delete(sessionID)
        } else if (type === "retry") {
          this.busySessions.add(sessionID)
          if (sessionID === this.pin?.sessionID) this.retryAttempt = number(status.attempt) ?? 0
        }
        this.recompute()
        return
      }

      case "session.execution.started":
        this.busySessions.add(sessionID)
        this.openModelSteps.delete(sessionID)
        if (sessionID === this.pin?.sessionID) {
          this.lastExecution = "started"
          this.executionEnded.delete(sessionID)
          this.turnEnded = false
          this.lastError = ""
          this.retryAttempt = 0
          this.failures.success()
          this.commitSteps(true)
          void this.readEvidence(this.pinGeneration)
        } else {
          this.executionEnded.delete(sessionID)
          this.children.resume(sessionID)
          this.commitSteps(true)
          this.noteDelegation(sessionID, eventAt)
          this.commitSteps()
        }
        return

      case "session.execution.succeeded":
        this.clearSessionTools(sessionID)
        this.openModelSteps.delete(sessionID)
        if (sessionID === this.pin?.sessionID) {
          this.busySessions.delete(sessionID)
          this.lastExecution = "succeeded"
          this.turnEnded = true
          this.failures.success()
        } else if (!this.children.get(sessionID)) {
          this.busySessions.delete(sessionID)
          this.finishDelegation(sessionID, true, eventAt)
        } else {
          this.executionEnded.add(sessionID)
          this.busySessions.add(sessionID)
        }
        this.commitSteps(true)
        return

      case "session.execution.failed":
        this.busySessions.delete(sessionID)
        this.clearSessionTools(sessionID)
        this.openModelSteps.delete(sessionID)
        if (sessionID === this.pin?.sessionID) {
          this.lastExecution = "failed"
          this.turnEnded = true
          this.lastError = errorLine(data.error)
        } else {
          this.settleChild(sessionID, false)
        }
        this.commitSteps(true)
        return

      case "session.execution.interrupted":
        this.busySessions.delete(sessionID)
        this.clearSessionTools(sessionID)
        this.openModelSteps.delete(sessionID)
        if (sessionID === this.pin?.sessionID) {
          this.lastExecution = "interrupted"
          this.turnEnded = true
        } else {
          this.settleChild(sessionID, false)
        }
        this.commitSteps(true)
        return

      case "session.tool.input.started": {
        const id = text(data.id)
        if (!id) return
        this.trackTool(id, eventAt, sessionID, { name: text(data.name) || undefined })
        return
      }

      case "session.tool.called": {
        const id = text(data.id)
        if (!id) return
        this.trackTool(id, eventAt, sessionID, { input: data.input, hasInput: true })
        return
      }

      case "session.tool.success":
      case "session.tool.failed": {
        const id = text(data.id)
        if (!id) return
        const tool = this.openTools.get(id)
        if (event.type === "session.tool.failed") {
          this.lastError = errorLine(data.error)
          this.failures.record(failureSignature(tool?.name, tool?.input))
        } else {
          this.failures.success()
        }
        const hash = event.type === "session.tool.success" ? commitHash(data.content) : ""
        this.grouper.noteOutcome(id, event.type === "session.tool.success", eventAt, hash)
        this.openTools.delete(id)
        this.commitSteps()
        return
      }

      case "session.step.started":
        this.openModelSteps.add(sessionID)
        this.recompute()
        return

      case "session.step.ended":
      case "session.step.failed":
        this.openModelSteps.delete(sessionID)
        if (event.type === "session.step.failed" && sessionID === this.pin?.sessionID) {
          this.lastError = errorLine(data.error)
        }
        if (Array.isArray(data.files)) {
          this.grouper.noteFiles(
            data.files.filter((item): item is string => typeof item === "string"),
            eventAt,
          )
        }
        this.commitSteps()
        return

      case "session.text.ended":
        this.busySessions.add(sessionID)
        if (sessionID === this.pin?.sessionID) {
          const line = oneLine(text(data.text))
          this.lastAssistantLine = line
          this.appendLiveMessage({
            id: `live-text-${eventAt}-${this.evidenceRevision}`,
            at: eventAt,
            role: "assistant",
            text: line,
            files: [],
          })
        }
        this.recompute()
        return

      case "session.synthetic": {
        const value = text(data.text) || text(data.content)
        const result = parseBackgroundResult(value)
        if (result?.kind === "subagent" && (result.sessionID || result.unit || result.title)) {
          const target =
            (result.sessionID && this.children.get(result.sessionID)?.id) ||
            this.children.all().find(
              (child) =>
                (!result.unit || child.unit === result.unit) &&
                (!result.title || child.title.includes(result.title)),
            )?.id
          if (target) this.settleChild(target, true)
        }
        if (this.pin?.sessionID === sessionID && value) {
          this.appendLiveMessage({
            id: `live-synthetic-${eventAt}-${this.evidenceRevision}`,
            at: eventAt,
            role: "synthetic",
            text: value,
            files: [],
          })
        }
        this.recompute()
        return
      }

      case "session.reasoning.started":
      case "session.reasoning.delta":
      case "session.reasoning.ended":
      case "session.text.started":
      case "session.text.delta":
      case "session.step.first-token":
      case "session.step.streamed": {
        const wasBusy = this.busySessions.has(sessionID)
        this.busySessions.add(sessionID)
        if (!wasBusy || this.feed.status === "stalled") this.recompute()
        return
      }

      case "permission.asked": {
        const id = text(data.id)
        if (id) {
          this.pendingPermissions.set(id, {
            action: text(data.action),
            resources: Array.isArray(data.resources) ? data.resources.filter((item): item is string => typeof item === "string") : [],
          })
        }
        this.recompute()
        return
      }

      case "permission.replied":
        this.pendingPermissions.delete(text(data.requestID))
        this.recompute()
        return

      case "form.created": {
        const form = record(data.form)
        const id = text(form.id)
        if (id) this.pendingForms.set(id, { title: text(form.title) || "Input requested" })
        this.recompute()
        return
      }

      case "form.replied":
      case "form.cancelled":
        this.pendingForms.delete(text(data.id))
        this.recompute()
        return

      case "session.idle":
        this.busySessions.delete(sessionID)
        this.recompute()
        return

      default:
        return
    }
  }

  handleIdle(sessionID: string, background: unknown[] = []): void {
    const child = this.children.get(sessionID)
    if (!child) return
    if (background.length === 0) {
      if (!this.executionEnded.has(sessionID)) return
      this.settleChild(sessionID, true)
      this.busySessions.delete(sessionID)
    } else {
      this.busySessions.add(sessionID)
      this.children.resume(sessionID)
      this.commitSteps()
    }
    this.recompute()
  }

  private trackTool(
    id: string,
    at: number,
    sessionID: string,
    patch: { name?: string; input?: unknown; hasInput?: boolean },
  ): void {
    const existing = this.openTools.get(id)
    const tool: OpenTool = {
      name: patch.name || existing?.name || "tool",
      input: patch.hasInput ? patch.input : existing?.input,
      sessionID,
      at: existing?.at ?? at,
    }
    this.openTools.set(id, tool)
    this.grouper.noteTool({
      id,
      name: tool.name,
      input: tool.input,
      at,
      delegated: sessionID !== this.pin?.sessionID,
    })
    this.commitSteps()
  }

  private clearSessionTools(sessionID: string): void {
    for (const [id, tool] of this.openTools) {
      if (tool.sessionID === sessionID) this.openTools.delete(id)
    }
  }

  private trackChild(data: Record<string, unknown>, at: number): void {
    const parentID = text(data.parentID)
    const sessionID = text(data.sessionID)
    if (!parentID || !sessionID) return
    this.parents.set(sessionID, parentID)
    if (!this.isWatched(sessionID)) return
    this.addWatched(sessionID)
    this.registerChild(sessionID, text(data.title), text(data.agent), parentID, at)
  }

  private registerChild(id: string, title: string, agent: string, parentID: string, startedAt: number): void {
    this.children.register({
      id,
      title,
      agent,
      parentID,
      parentTask: this.parentTask(),
      startedAt,
    })
  }

  private parentTask(): string {
    if (!this.history) return ""
    for (let index = this.history.messages.length - 1; index >= 0; index--) {
      const message = this.history.messages[index]!
      if (message.role === "user" && message.text.trim()) return message.text
    }
    return ""
  }

  private adoptKnownChildren(): void {
    for (const sessionID of this.parents.keys()) {
      if (this.isWatched(sessionID)) this.addWatched(sessionID)
    }
  }

  private isWatched(sessionID: string): boolean {
    let current: string | undefined = sessionID
    const seen = new Set<string>()
    while (current && !seen.has(current)) {
      if (this.watchedSessions.has(current)) return true
      seen.add(current)
      current = this.parents.get(current)
    }
    return false
  }

  private addWatched(sessionID: string): void {
    this.watchedSessions.add(sessionID)
    if (this.watchedSessions.size <= 500) return
    for (const id of this.watchedSessions) {
      if (id !== this.pin?.sessionID) {
        this.watchedSessions.delete(id)
        return
      }
    }
  }

  private rememberSession(info: SessionSummary): void {
    if (info.title) this.sessionTitles.set(info.id, info.title)
    if (info.parentID) this.parents.set(info.id, info.parentID)
  }

  private isActive(info: SessionSummary): boolean {
    const busy = info.time?.busy
    if (!busy) return false
    return busy > (info.time?.idle ?? 0)
  }

  private async discoverDirect(root: string): Promise<string[]> {
    if (!this.session.list) {
      this.adoptKnownChildren()
      return []
    }
    try {
      const page = await this.session.list({ parentID: root, limit: 100 })
      this.adoptChildren(page, root)
      if (page.cursor?.next) {
        this.mergeNotices([
          {
            id: "degraded-children",
            kind: "degraded",
            text: "Only the first 100 direct child sessions were read.",
          },
        ])
      }
      return (page.data ?? []).map((child) => child.id).filter((id) => id !== root)
    } catch {
      return []
    }
  }

  private adoptChildren(page: SessionPage, parentID: string): void {
    for (const child of page.data ?? []) this.adoptChild(child, parentID)
  }

  private adoptChild(child: SessionSummary, parentID: string): void {
    if (!child?.id || child.parentID !== parentID) return
    this.rememberSession(child)
    this.addWatched(child.id)
    this.registerChild(
      child.id,
      child.title ?? "",
      child.agent ?? "",
      parentID,
      child.time?.created ?? this.now(),
    )
    if (!this.isActive(child)) {
      this.children.settle(child.id)
      return
    }
    const at = child.time?.updated ?? child.time?.busy ?? this.now()
    this.lastEventAt = Math.max(this.lastEventAt, at)
    this.noteDelegation(child.id, at)
  }

  private async discoverDescendants(direct: string[]): Promise<void> {
    if (!this.session.list) {
      this.adoptKnownChildren()
      return
    }

    const queue = [...direct]
    const visited = new Set<string>()
    while (queue.length > 0 && visited.size < 500) {
      const parentID = queue.shift()!
      let cursor: string | undefined
      const cursors = new Set<string>()
      do {
        let page: SessionPage
        try {
          page = await this.session.list({ parentID, limit: 100, cursor })
        } catch {
          return
        }
        for (const child of page.data ?? []) {
          if (!child?.id || child.parentID !== parentID) continue
          if (visited.has(child.id)) continue
          visited.add(child.id)
          this.adoptChild(child, parentID)
          queue.push(child.id)
        }
        const next = page.cursor?.next ?? undefined
        if (!next || cursors.has(next)) break
        cursors.add(next)
        cursor = next
      } while (true)
    }
  }

  private noteDelegation(sessionID: string, at: number): void {
    if (sessionID === this.pin?.sessionID || this.delegated.has(sessionID)) return
    this.delegated.add(sessionID)
    this.busySessions.add(sessionID)
    const child = this.children.get(sessionID)
    const title = child?.title || this.sessionTitles.get(sessionID) || sessionID
    this.grouper.noteTool({
      id: `delegate:${sessionID}`,
      name: "task",
      input: { description: title },
      at,
      delegated: true,
    })
  }

  private finishDelegation(sessionID: string, ok: boolean, at: number): void {
    const child = this.children.settle(sessionID)
    if (!this.delegated.delete(sessionID) && !child) return
    this.grouper.noteOutcome(`delegate:${sessionID}`, ok, at)
  }

  private settleChild(sessionID: string, ok: boolean): void {
    const child = this.children.get(sessionID)
    if (!child) return
    this.executionEnded.delete(sessionID)
    this.busySessions.delete(sessionID)
    this.finishDelegation(sessionID, ok, this.now())
    this.applyLiveEvidence()
    this.emitFeed()
  }

  private appendLiveMessage(message: HistoryMessage): void {
    const base = this.history ?? normalizeHistory([], this.evidenceRevision)
    this.liveMessages = [...this.liveMessages, message].slice(-100)
    this.history = {
      ...base,
      messages: [...base.messages, message],
      evidenceRevision: this.evidenceRevision,
    }
  }

  private lastStepLabel(): string {
    return this.grouper.getLastStep()?.label ?? "unknown"
  }

  private summary(status: FeedStatus): string {
    const permission = this.pendingPermissions.values().next().value
    if (permission) {
      const resource = permission.resources[0] ?? ""
      return oneLine(`Permission: ${permission.action} ${resource}`)
    }
    const form = this.pendingForms.values().next().value
    if (form) return oneLine(`Form: ${form.title}`)
    if (status === "stalled") {
      const minutes = Math.max(1, Math.ceil((this.lastAttention?.stalledForMs ?? 0) / 60_000))
      return oneLine(`No activity for ${minutes}m; last step: ${this.lastStepLabel()}`)
    }
    if (status === "looping") {
      const count = this.failures.state().count
      return oneLine(`Repeated failure ${count}x: ${this.lastStepLabel()}`)
    }
    if (status === "working") {
      const delegates = [...this.busySessions].filter((id) => id !== this.pin?.sessionID).length
      if (delegates > 0) {
        return oneLine(`${delegates} delegated session${delegates === 1 ? "" : "s"} working`)
      }
    }
    if (this.lastExecution === "failed") {
      const suffix = this.failures.isLooping(this.config.loopThreshold) ? ` after ${this.failures.state().count} failed attempts` : ""
      return oneLine(`Execution failed: ${this.lastError}${suffix}`)
    }
    if (this.lastExecution === "interrupted") return "Execution interrupted"
    if (this.retryAttempt > 0) return `Retrying (attempt ${this.retryAttempt})`
    if (this.turnEnded) {
      const base = this.lastAssistantLine || "Turn complete"
      const suffix = this.failures.isLooping(this.config.loopThreshold) ? ` after ${this.failures.state().count} failed attempts` : ""
      return oneLine(`${base}${suffix}`)
    }
    return ""
  }

  private deriveStatus(): FeedStatus {
    const result = evaluateAttention({
      ended: this.feed.status === "ended",
      pending: this.pendingPermissions.size > 0 || this.pendingForms.size > 0,
      busy: this.busySessions.size > 0,
      turnEnded: this.turnEnded,
      openToolCount: this.openTools.size,
      hasOpenModelStep: this.openModelSteps.size > 0,
      lastEventAt: this.lastEventAt,
      now: this.now(),
      stallThresholdMs: this.config.stallThresholdMs,
      retryAttempt: this.retryAttempt,
      looping: this.failures.isLooping(this.config.loopThreshold),
    })
    this.lastAttention = result
    return result.status
  }

  private applyStatus(): boolean {
    const status = this.deriveStatus()
    const attention = this.summary(status)
    const changed = this.feed.status !== status || this.feed.attention !== attention
    if (changed) {
      this.feed = {
        ...this.feed,
        status,
        attention,
      }
      this.noteAttention(status, attention)
    }
    this.maybeNotify()
    return changed
  }

  private addMilestones(milestones: FeedMilestone[]): void {
    if (milestones.length === 0) return
    const ids = new Set(this.feed.milestones.map((milestone) => milestone.id))
    const merged = [...this.feed.milestones]
    for (const milestone of milestones) {
      if (ids.has(milestone.id)) continue
      ids.add(milestone.id)
      merged.push(milestone)
    }
    this.feed.milestones = merged.length > 200 ? merged.slice(-200) : merged
  }

  private noteAttention(status: FeedStatus, attention: string): void {
    if (!["waiting", "stalled", "looping", "ended"].includes(status)) {
      this.lastAttentionMilestone = ""
      return
    }
    if (status === "waiting" && !attention) return
    const key = `${status}:${attention}`
    if (key === this.lastAttentionMilestone) return
    this.lastAttentionMilestone = key
    this.addMilestones([
      {
        id: `attention:${key}:${++this.milestoneSequence}`,
        revision: this.evidenceRevision,
        at: this.now(),
        kind: "attention",
        label: attention || status,
        unit: null,
        outcome: status,
        items: [],
      },
    ])
  }

  private maybeNotify(): void {
    if (!this.config.notifications) return
    const alert = this.notifications.decide({
      state: this.feed.status,
      focus: this.hasPositiveFocus(),
      sessionLabel: this.feed.session?.title || this.pin?.sessionID || "Session",
      attention: this.feed.attention,
      lastStepLabel: this.lastStepLabel(),
      stallMinutes: Math.max(1, Math.ceil((this.lastAttention?.stalledForMs ?? 0) / 60_000)),
      loopCount: this.failures.state().count,
      now: this.now(),
    })
    if (alert) this.emitAlert(alert)
  }

  tick(): void {
    this.recompute()
  }

  start(): void {
    if (this.ticker) return
    this.ticker = setInterval(() => this.tick(), 5_000)
  }

  private recompute(emit = true): void {
    if (!this.applyStatus()) return
    if (emit) this.emitFeed()
    else this.queueFeed()
  }

  private commitSteps(flush = false): void {
    if (flush) this.grouper.flush()
    const steps = this.grouper.getSteps()
    this.feed.steps = steps.length > 200 ? steps.slice(-200) : steps
    this.applyStatus()
    this.applyLiveEvidence()
    this.emitFeed()
    void this.phraseCurrentBrief()
  }

  private async readEvidence(generation: number): Promise<void> {
    const pin = this.pin
    if (!pin) return
    if (this.readPromise && this.readGeneration === generation) return this.readPromise
    const revision = ++this.evidenceRevision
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
        ? this.evidence.commits({ location: pin.location, since: this.taskStart }, revision).catch(() => ({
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
      if (generation !== this.pinGeneration) return
      this.history = mergeHistory(history, this.liveMessages)
      this.applyParentTask()

      try {
        if (this.evidence.plan) {
          plan = await withDeadline(
            this.evidence.plan(
              {
                messages: this.history.messages,
                taskStart: this.taskStart,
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
      if (generation !== this.pinGeneration) return
      this.plan = plan

      git = await gitPromise
      if (generation !== this.pinGeneration) return
      this.commits = git.notice ? this.commits : git.commits
      this.gitNotice = git.notice
      if (this.gitNotice) failed = true
      this.feed.notices = this.feed.notices.filter(
        (notice) => !["degraded-history", "degraded-plan", "degraded-git"].includes(notice.id),
      )
      this.mergeNotices(notices)
      const backfill = !this.evidenceReady
      this.evidenceReady = true
      this.applyLiveEvidence({ silent: backfill })
      this.emitFeed()
      if (failed) {
        if (this.readRetries < READ_RETRIES && !this.readRetryTimer) {
          this.readRetries += 1
          this.readRetryTimer = setTimeout(() => {
            this.readRetryTimer = null
            if (this.pin) void this.readEvidence(this.pinGeneration)
          }, READ_RETRY_MS)
        }
      } else {
        this.readRetries = 0
        if (this.readRetryTimer) {
          clearTimeout(this.readRetryTimer)
          this.readRetryTimer = null
        }
      }
      void this.phraseCurrentBrief()
    })()
    this.readPromise = task
    try {
      await task
    } finally {
      if (this.readPromise === task) this.readPromise = null
    }
  }

  private applyLiveEvidence(options: { silent?: boolean } = {}): boolean {
    if (!this.evidenceReady && !options.silent) return false
    if (!this.plan && !this.history) return false
    const history = this.history ?? normalizeHistory([], this.evidenceRevision)
    const plan = this.plan ?? { path: null, units: [], evidenceRevision: this.evidenceRevision, notice: null }
    const steps = this.grouper.getSteps()
    const key = evidenceKey(history, plan, this.commits, this.children.all(), steps, this.feed.status)
    if (!options.silent && key === this.ledgerKey) return false
    this.ledgerKey = key
    const result = this.ledger.update(
      {
        revision: this.evidenceRevision,
        now: this.now(),
        messages: history.messages,
        plan,
        commits: this.commits,
        children: this.children.all(),
        steps,
        taskStart: this.taskStart,
        taskEnded: this.feed.status === "ended",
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
      for (const name of fields) {
        if (this.feed.brief[name].mode === "model" && fieldShape(previous[name]) === fieldShape(deterministic[name])) {
          next[name] = this.feed.brief[name]
        }
      }
      result.brief = next
    }
    this.lastDeterministic = deterministic
    this.feed.brief = result.brief
    this.addMilestones(result.milestones)
    this.mergeNotices(result.notices)
    return !previous || briefShape(previous) !== briefShape(deterministic)
  }

  private mergeNotices(notices: FeedSnapshot["notices"]): void {
    const ids = new Set(this.feed.notices.map((notice) => notice.id))
    const merged = [...this.feed.notices]
    for (const notice of notices) {
      if (ids.has(notice.id)) continue
      ids.add(notice.id)
      merged.push(notice)
    }
    this.feed.notices = merged
  }

  private applyParentTask(): void {
    const parentTask = this.parentTask()
    if (!parentTask) return
    for (const child of this.children.all()) {
      if (child.unit) continue
      this.registerChild(child.id, child.title, child.agent, child.parentID, child.startedAt)
    }
  }

  private async phraseCurrentBrief(): Promise<void> {
    if (!this.evidenceReady) return
    const revision = this.evidenceRevision
    const time = this.now()
    if (!this.writer.canPhrase(this.feed.brief, time)) return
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
    const requested = briefDigest(this.feed.brief)
    const result = await this.writer.maybePhrase(this.feed.brief, briefSpans(this.feed.brief, spans), revision, time)
    if (!result) return
    if (briefDigest(this.feed.brief) !== requested) return
    this.feed.brief = result.brief
    if (result.failed) {
      this.mergeNotices([
        {
          id: "model",
          kind: "model",
          text: "Brief model unavailable; showing evidence-based fields.",
        },
      ])
    }
    this.emitFeed()
  }

  emitFeed(): void {
    if (this.feedTimer) {
      clearTimeout(this.feedTimer)
      this.feedTimer = null
    }
    this.revision += 1
    this.feed = { ...this.feed, updatedAt: this.now() }
    this.onFeed(this.snapshotInternal())
  }

  queueFeed(delay = FEED_THROTTLE_MS): void {
    if (this.feedTimer) return
    this.feedTimer = setTimeout(() => {
      this.feedTimer = null
      this.emitFeed()
    }, delay)
  }

  stop(): void {
    if (this.feedTimer) {
      clearTimeout(this.feedTimer)
      this.feedTimer = null
    }
    if (this.readRetryTimer) {
      clearTimeout(this.readRetryTimer)
      this.readRetryTimer = null
    }
    if (this.ticker) {
      clearInterval(this.ticker)
      this.ticker = null
    }
  }

  emitAlert(alert: FeedAlert): void {
    this.onAlert(alert)
  }

  focus(input: FocusInput): void {
    if (input.source === "session") {
      this.activeSessionID = input.sessionID ?? null
      this.sessionFocused = input.focused
      return
    }
    const clientID = input.clientID ?? "dashboard"
    this.dashboardFocus.set(clientID, input.focused)
  }

  hasPositiveFocus(): boolean {
    this.prunePresence()
    const sessionFocused =
      this.sessionFocused && this.activeSessionID !== null && this.activeSessionID === this.pin?.sessionID
    if (sessionFocused) return true
    return [...this.dashboardFocus.values()].some(Boolean)
  }

  attach(clientID: string): { primary: boolean } {
    this.prunePresence()
    if (!this.presence.has(clientID)) {
      const at = this.now()
      this.presence.set(clientID, { attachedAt: at, lastSeen: at })
    } else {
      this.presence.get(clientID)!.lastSeen = this.now()
    }
    this.emitFeed()
    return { primary: this.primaryClientID() === clientID }
  }

  heartbeat(clientID: string): void {
    const entry = this.presence.get(clientID)
    if (entry) {
      entry.lastSeen = this.now()
      return
    }
    this.attach(clientID)
  }

  detach(clientID: string): void {
    this.presence.delete(clientID)
    this.dashboardFocus.delete(clientID)
    this.emitFeed()
  }

  prunePresence(): void {
    const cutoff = this.now() - PRESENCE_TTL_MS
    for (const [clientID, entry] of this.presence) {
      if (entry.lastSeen < cutoff) {
        this.presence.delete(clientID)
        this.dashboardFocus.delete(clientID)
      }
    }
  }

  snapshot(): FeedSnapshot {
    this.prunePresence()
    return this.snapshotInternal()
  }

  private snapshotInternal(): FeedSnapshot {
    return {
      ...this.feed,
      revision: this.revision,
      dashboardAttached: this.presence.size > 0,
      primaryClientID: this.primaryClientID(),
    }
  }

  private primaryClientID(): string | null {
    let oldest: { id: string; at: number } | null = null
    for (const [id, entry] of this.presence) {
      if (!oldest || entry.attachedAt < oldest.at) oldest = { id, at: entry.attachedAt }
    }
    return oldest?.id ?? null
  }
}
