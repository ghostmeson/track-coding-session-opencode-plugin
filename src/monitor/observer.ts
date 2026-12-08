import type { FeedAlert, FeedMilestone, FeedSnapshot, FeedStatus, FocusInput } from "../rpc.ts"
import type { MonitorConfig } from "../config.ts"
import { evaluateAttention, FailureTracker, failureSignature, type AttentionResult } from "./attention.ts"
import { BriefWriter } from "./brief.ts"
import { EvidenceCoordinator, type MonitorEvidence } from "./evidence.ts"

export type { MonitorEvidence } from "./evidence.ts"
import { ChildLifecycle, type SessionListInput, type SessionPage, type SessionSummary } from "./child-lifecycle.ts"
import { emptyFeed, readingBrief } from "./feed.ts"
import { parseBackgroundResult } from "./history.ts"
import { NotificationPolicy } from "./notify-policy.ts"
import { clearPin, loadPin, savePin, type PinRecord, type PinStorage } from "./pin.ts"
import { PresenceTracker } from "./presence.ts"
import { StepGrouper } from "./step-grouper.ts"
import { WorkLedger } from "./work-ledger.ts"
import type { TextGenerator } from "./brief.ts"

export type { SessionListInput, SessionPage, SessionSummary } from "./child-lifecycle.ts"

export interface SessionReader {
  get(input: { sessionID: string }): Promise<SessionSummary>
  list?(input?: SessionListInput): Promise<SessionPage>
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

const FEED_THROTTLE_MS = 250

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

function isActiveSession(info: SessionSummary): boolean {
  const busy = info.time?.busy
  if (!busy) return false
  return busy > (info.time?.idle ?? 0)
}

export class Monitor {
  readonly config: MonitorConfig
  private readonly session: SessionReader
  private readonly storage: PinStorage
  private readonly now: () => number
  private readonly onFeed: (feed: FeedSnapshot) => void
  private readonly onAlert: (alert: FeedAlert) => void

  private pin: PinRecord | null = null
  private feed: FeedSnapshot
  private revision = 0
  private pinGeneration = 0
  private taskStart = 0
  private readonly presence: PresenceTracker
  private watchedSessions = new Set<string>()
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
  private readonly lifecycle: ChildLifecycle
  private readonly writer: BriefWriter
  private readonly evidenceCoordinator: EvidenceCoordinator
  private milestoneSequence = 0
  private lastAttention: AttentionResult | null = null
  private lastAttentionMilestone = ""

  constructor(deps: MonitorDeps) {
    this.session = deps.session
    this.storage = deps.storage
    this.config = deps.config
    this.now = deps.now ?? Date.now
    this.onFeed = deps.onFeed ?? (() => {})
    this.onAlert = deps.onAlert ?? (() => {})
    this.feed = emptyFeed(this.now())
    this.grouper = new StepGrouper(deps.config.stepGapMs)
    this.writer = new BriefWriter(deps.config.headlineModel, deps.config.headlineIntervalMs, deps.generate)
    this.presence = new PresenceTracker(() => this.now())
    this.lifecycle = new ChildLifecycle(
      {
        now: () => this.now(),
        pinned: () => this.pin?.sessionID ?? null,
        watched: () => this.watchedSessions,
        addWatched: (sessionID) => this.addWatched(sessionID),
        busyAdd: (sessionID) => this.busySessions.add(sessionID),
        busyDelete: (sessionID) => this.busySessions.delete(sessionID),
        markEvent: (at) => {
          this.lastEventAt = Math.max(this.lastEventAt, at)
        },
        parentTask: () => this.evidenceCoordinator.parentTask(),
        startDelegation: (sessionID, title, at) => this.startDelegation(sessionID, title, at),
        finishDelegation: (sessionID, ok, at) => {
          this.grouper.noteOutcome(`delegate:${sessionID}`, ok, at)
        },
        childSettled: () => {
          this.evidenceCoordinator.applyLiveEvidence()
          this.emitFeed()
        },
        childActivity: () => this.commitSteps(),
        degradedChildren: () => {
          this.mergeNotices([
            {
              id: "degraded-children",
              kind: "degraded",
              text: "Only the first 100 direct child sessions were read.",
            },
          ])
        },
      },
      deps.session,
    )
    this.evidenceCoordinator = new EvidenceCoordinator(
      {
        now: () => this.now(),
        pin: () => this.pin,
        generation: () => this.pinGeneration,
        taskStart: () => this.taskStart,
        taskEnded: () => this.feed.status === "ended",
        feed: () => this.feed,
        setBrief: (brief) => {
          this.feed.brief = brief
        },
        setNotices: (notices) => {
          this.feed.notices = notices
        },
        addMilestones: (milestones) => this.addMilestones(milestones),
        mergeNotices: (notices) => this.mergeNotices(notices),
        emitFeed: () => this.emitFeed(),
        children: () => this.lifecycle.all(),
        steps: () => this.grouper.getSteps(),
        ledger: () => this.ledger,
        writer: () => this.writer,
        onHistoryReady: (parentTask) => this.lifecycle.applyParentTask(parentTask),
      },
      deps.evidence ?? {},
      deps.readTimeoutMs,
    )
  }

  async load(): Promise<FeedSnapshot> {
    const pin = await loadPin(this.storage)
    if (!pin) return this.snapshot()

    this.pin = pin
    this.watchedSessions = new Set([pin.sessionID])
    this.lifecycle.adoptKnownChildren()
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
      this.lifecycle.rememberSession(info)
      this.taskStart = info.time?.created ?? pin.pinnedAt
      if (isActiveSession(info)) {
        this.busySessions.add(info.id)
        this.lastEventAt = Math.max(this.lastEventAt, info.time?.updated ?? info.time?.busy ?? this.now())
      }
      this.feed.session = { id: info.id, title: info.title ?? info.id }
      this.feed.status = "idle"
      direct = await this.lifecycle.discoverDirect(pin.sessionID)
      loaded = true
    } catch {
      this.feed.status = "ended"
      this.feed.attention = "Session ended"
      this.noteAttention("ended", "Session ended")
    }

    if (loaded) {
      this.commitSteps()
      void this.evidenceCoordinator.readEvidence(generation)
      void this.lifecycle.discoverDescendants(direct)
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
    this.lifecycle.adoptKnownChildren()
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
    } else if (!this.evidenceCoordinator.readyState()) {
      this.feed.brief = readingBrief(this.evidenceCoordinator.revision())
    }

    this.lifecycle.rememberSession(info)
    if (isActiveSession(info)) {
      this.busySessions.add(info.id)
      this.lastEventAt = Math.max(this.lastEventAt, info.time?.updated ?? info.time?.busy ?? this.now())
    }
    this.feed.session = { id: info.id, title: info.title ?? info.id }
    if (this.feed.status === "ended" || this.feed.status === "disconnected") this.feed.status = "idle"
    this.feed.attention = ""
    const direct = await this.lifecycle.discoverDirect(sessionID)
    this.commitSteps()
    void this.evidenceCoordinator.readEvidence(generation)
    void this.lifecycle.discoverDescendants(direct)
    return this.snapshot()
  }

  async unwatch(): Promise<void> {
    this.pin = null
    this.pinGeneration += 1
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
    for (const child of this.lifecycle.active()) this.lifecycle.settleChild(child.id, true)
    this.recompute()
    if (this.pin) void this.evidenceCoordinator.readEvidence(this.pinGeneration)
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
    this.lifecycle.reset()
    this.evidenceCoordinator.reset()
    this.milestoneSequence = 0
    this.grouper.reset()
    this.failures.reset()
    this.notifications.reset()
    this.ledger.reset()
    this.writer.reset()
    this.lastAttention = null
    this.lastAttentionMilestone = ""
  }

  handleEvent(event: MonitorEvent): void {
    const data = record(event.data)
    const eventAt = number(event.created) ?? this.now()

    if (event.type === "session.created" || event.type === "session.forked") {
      this.lifecycle.trackChild(data, eventAt)
      return
    }

    if (event.type === "session.deleted") {
      const sessionID = text(data.sessionID)
      if (!this.watchedSessions.has(sessionID)) {
        this.lifecycle.delete(sessionID)
        return
      }
      this.watchedSessions.delete(sessionID)
      this.lifecycle.delete(sessionID)
      if (this.pin?.sessionID === sessionID) {
        this.grouper.flush()
        this.feed.steps = this.grouper.getSteps()
        this.feed.status = "ended"
        this.feed.attention = "Session ended"
        this.noteAttention("ended", "Session ended")
        this.evidenceCoordinator.applyLiveEvidence()
        this.emitFeed()
      } else {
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
        if (title) this.lifecycle.rename(sessionID, title)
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
          this.lifecycle.executionStarted(sessionID)
          this.turnEnded = false
          this.lastError = ""
          this.retryAttempt = 0
          this.failures.success()
          this.commitSteps(true)
          void this.evidenceCoordinator.readEvidence(this.pinGeneration)
        } else {
          this.lifecycle.executionStarted(sessionID)
          this.commitSteps(true)
          this.lifecycle.noteDelegation(sessionID, eventAt)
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
        } else if (!this.lifecycle.get(sessionID)) {
          this.busySessions.delete(sessionID)
          this.lifecycle.finishDelegation(sessionID, true, eventAt)
        } else {
          this.lifecycle.executionSucceeded(sessionID)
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
          this.lifecycle.settleChild(sessionID, false)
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
          this.lifecycle.settleChild(sessionID, false)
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
          this.evidenceCoordinator.appendLiveMessage({
            id: `live-text-${eventAt}-${this.evidenceCoordinator.revision()}`,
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
            (result.sessionID && this.lifecycle.get(result.sessionID)?.id) ||
            this.lifecycle.all().find(
              (child) =>
                (!result.unit || child.unit === result.unit) &&
                (!result.title || child.title.includes(result.title)),
            )?.id
          if (target) this.lifecycle.settleChild(target, true)
        }
        if (this.pin?.sessionID === sessionID && value) {
          this.evidenceCoordinator.appendLiveMessage({
            id: `live-synthetic-${eventAt}-${this.evidenceCoordinator.revision()}`,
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
    this.lifecycle.handleIdle(sessionID, background)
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

  private startDelegation(sessionID: string, title: string, at: number): void {
    this.grouper.noteTool({
      id: `delegate:${sessionID}`,
      name: "task",
      input: { description: title },
      at,
      delegated: true,
    })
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
        revision: this.evidenceCoordinator.revision(),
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
    this.evidenceCoordinator.applyLiveEvidence()
    this.emitFeed()
    void this.evidenceCoordinator.refreshPhrasing()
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
    this.evidenceCoordinator.stop()
    if (this.ticker) {
      clearInterval(this.ticker)
      this.ticker = null
    }
  }

  emitAlert(alert: FeedAlert): void {
    this.onAlert(alert)
  }

  focus(input: FocusInput): void {
    this.presence.focus(input)
  }

  hasPositiveFocus(): boolean {
    return this.presence.hasPositiveFocus(this.pin?.sessionID ?? null)
  }

  attach(clientID: string): { primary: boolean } {
    const result = this.presence.attach(clientID)
    this.emitFeed()
    return result
  }

  heartbeat(clientID: string): void {
    this.presence.heartbeat(clientID)
  }

  detach(clientID: string): void {
    this.presence.detach(clientID)
    this.emitFeed()
  }

  prunePresence(): void {
    this.presence.prune()
  }

  snapshot(): FeedSnapshot {
    this.prunePresence()
    return this.snapshotInternal()
  }

  private snapshotInternal(): FeedSnapshot {
    return {
      ...this.feed,
      revision: this.revision,
      dashboardAttached: this.presence.hasClients(),
      primaryClientID: this.presence.primaryClientID(),
    }
  }

}
