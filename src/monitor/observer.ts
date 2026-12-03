import type { FeedAlert, FeedSnapshot, FeedStatus, FocusInput } from "../rpc.ts"
import type { MonitorConfig } from "../config.ts"
import { evaluateAttention, FailureTracker, failureSignature, type AttentionResult } from "./attention.ts"
import { emptyFeed } from "./feed.ts"
import { HeadlineWriter, type TextGenerator } from "./headline.ts"
import { NotificationPolicy } from "./notify-policy.ts"
import type { HeadlineInput } from "./prompt.ts"
import { clearPin, loadPin, savePin, type PinRecord, type PinStorage } from "./pin.ts"
import { StepGrouper } from "./step-grouper.ts"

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
}

interface OpenTool {
  name: string
  input?: unknown
  sessionID: string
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
  private readonly headlines: HeadlineWriter
  private lastAttention: AttentionResult | null = null

  constructor(deps: MonitorDeps) {
    this.session = deps.session
    this.storage = deps.storage
    this.config = deps.config
    this.now = deps.now ?? Date.now
    this.onFeed = deps.onFeed ?? (() => {})
    this.onAlert = deps.onAlert ?? (() => {})
    this.feed = emptyFeed(this.now())
    this.grouper = new StepGrouper(deps.config.stepGapMs)
    this.headlines = new HeadlineWriter(deps.config.headlineModel, deps.config.headlineIntervalMs, deps.generate)
  }

  async load(): Promise<FeedSnapshot> {
    const pin = await loadPin(this.storage)
    if (!pin) return this.snapshot()

    this.pin = pin
    this.watchedSessions = new Set([pin.sessionID])
    this.adoptKnownChildren()
    this.headlines.reset()
    this.feed = {
      ...emptyFeed(this.now()),
      pin: pin.sessionID,
      location: pin.location,
    }

    let loaded = false
    try {
      const info = await this.session.get({ sessionID: pin.sessionID })
      this.rememberSession(info)
      if (this.isActive(info)) {
        this.busySessions.add(info.id)
        this.lastEventAt = Math.max(this.lastEventAt, info.time?.updated ?? info.time?.busy ?? this.now())
      }
      this.feed.session = { id: info.id, title: info.title ?? info.id }
      this.feed.headline = this.headlines.fallback(this.headlineInput())
      this.feed.status = "idle"
      await this.discoverDescendants(pin.sessionID)
      loaded = true
    } catch {
      this.feed.status = "ended"
      this.feed.attention = "Session ended"
    }

    if (loaded) this.commitSteps()
    else this.emitFeed()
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

    if (!sameTarget) {
      this.feed = {
        ...emptyFeed(this.now()),
        pin: sessionID,
        location,
      }
      this.resetObservation()
    }

    this.rememberSession(info)
    if (this.isActive(info)) {
      this.busySessions.add(info.id)
      this.lastEventAt = Math.max(this.lastEventAt, info.time?.updated ?? info.time?.busy ?? this.now())
    }
    this.feed.session = { id: info.id, title: info.title ?? info.id }
    if (!this.headlines.getLastHeadline()) {
      this.feed.headline = this.headlines.fallback(this.headlineInput())
    }
    if (this.feed.status === "ended" || this.feed.status === "disconnected") this.feed.status = "idle"
    this.feed.attention = ""
    await this.discoverDescendants(sessionID)
    this.commitSteps()
    return this.snapshot()
  }

  async unwatch(): Promise<void> {
    this.pin = null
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
    this.recompute()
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
    this.sessionTitles.clear()
    this.grouper.reset()
    this.failures.reset()
    this.notifications.reset()
    this.headlines.reset()
    this.lastAttention = null
  }

  handleEvent(event: MonitorEvent): void {
    const data = record(event.data)
    const eventAt = number(event.created) ?? this.now()

    if (event.type === "session.created" || event.type === "session.forked") {
      this.trackChild(data)
      return
    }

    if (event.type === "session.deleted") {
      const sessionID = text(data.sessionID)
      if (!this.watchedSessions.has(sessionID)) return
      this.watchedSessions.delete(sessionID)
      this.parents.delete(sessionID)
      if (this.pin?.sessionID === sessionID) {
        this.grouper.flush()
        this.feed.steps = this.grouper.getSteps()
        this.feed.status = "ended"
        this.feed.attention = "Session ended"
        this.emitFeed()
      } else {
        this.finishDelegation(sessionID, true, eventAt)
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
        if (title) this.sessionTitles.set(sessionID, title)
        if (this.pin?.sessionID === sessionID) {
          this.feed.session = { id: sessionID, title: title || this.feed.session?.title || sessionID }
          this.emitFeed()
          this.refreshHeadline()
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
          this.turnEnded = false
          this.lastError = ""
          this.retryAttempt = 0
          this.failures.success()
          this.commitSteps(true)
        } else {
          this.commitSteps(true)
          this.noteDelegation(sessionID, eventAt)
          this.commitSteps()
        }
        return

      case "session.execution.succeeded":
        this.busySessions.delete(sessionID)
        this.finishDelegation(sessionID, true, eventAt)
        this.clearSessionTools(sessionID)
        this.openModelSteps.delete(sessionID)
        if (sessionID === this.pin?.sessionID) {
          this.lastExecution = "succeeded"
          this.turnEnded = true
          this.failures.success()
        }
        this.commitSteps(true)
        return

      case "session.execution.failed":
        this.busySessions.delete(sessionID)
        this.finishDelegation(sessionID, false, eventAt)
        this.clearSessionTools(sessionID)
        this.openModelSteps.delete(sessionID)
        if (sessionID === this.pin?.sessionID) {
          this.lastExecution = "failed"
          this.turnEnded = true
          this.lastError = errorLine(data.error)
        }
        this.commitSteps(true)
        return

      case "session.execution.interrupted":
        this.busySessions.delete(sessionID)
        this.finishDelegation(sessionID, false, eventAt)
        this.clearSessionTools(sessionID)
        this.openModelSteps.delete(sessionID)
        if (sessionID === this.pin?.sessionID) {
          this.lastExecution = "interrupted"
          this.turnEnded = true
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
        this.grouper.noteOutcome(id, event.type === "session.tool.success", eventAt)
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
        this.lastAssistantLine = oneLine(text(data.text))
        this.recompute()
        this.refreshHeadline()
        return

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

  private trackChild(data: Record<string, unknown>): void {
    const parentID = text(data.parentID)
    const sessionID = text(data.sessionID)
    if (!parentID || !sessionID) return
    this.parents.set(sessionID, parentID)
    if (this.isWatched(sessionID)) this.addWatched(sessionID)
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

  private async discoverDescendants(root: string): Promise<void> {
    if (!this.session.list) {
      this.adoptKnownChildren()
      return
    }

    const queue = [root]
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
          if (!child?.id || child.id === root || child.parentID !== parentID) continue
          this.rememberSession(child)
          if (visited.has(child.id)) continue
          visited.add(child.id)
          this.addWatched(child.id)
          if (this.isActive(child)) {
            const at = child.time?.updated ?? child.time?.busy ?? this.now()
            this.lastEventAt = Math.max(this.lastEventAt, at)
            this.noteDelegation(child.id, at)
          }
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
    const title = this.sessionTitles.get(sessionID) || sessionID
    this.grouper.noteTool({
      id: `delegate:${sessionID}`,
      name: "task",
      input: { description: title },
      at,
      delegated: true,
    })
  }

  private finishDelegation(sessionID: string, ok: boolean, at: number): void {
    if (!this.delegated.delete(sessionID)) return
    this.grouper.noteOutcome(`delegate:${sessionID}`, ok, at)
  }

  private lastStepLabel(): string {
    return this.grouper.getLastStep()?.label ?? "unknown"
  }

  private headlineInput(steps = this.grouper.getSteps()): HeadlineInput {
    const files: string[] = []
    for (let index = steps.length - 1; index >= 0 && files.length < 10; index--) {
      for (const file of steps[index]!.files) {
        if (!files.includes(file)) files.push(file)
        if (files.length >= 10) break
      }
    }
    return {
      sessionTitle: this.feed.session?.title ?? "",
      currentStep: this.grouper.getCurrentStep()?.label ?? "",
      recentSteps: steps.slice(-5).map((step) => step.label),
      files,
      lastAssistantLine: this.lastAssistantLine,
      status: this.feed.status,
    }
  }

  private refreshHeadline(steps = this.grouper.getSteps()): void {
    const input = this.headlineInput(steps)
    const fallback = this.headlines.fallback(input)
    if (!this.headlines.getLastHeadline() && this.feed.headline !== fallback) {
      this.feed.headline = fallback
      this.emitFeed()
    }
    const target = this.pin?.sessionID
    void this.headlines.maybeGenerate(input, this.now()).then((headline) => {
      if (!headline || this.pin?.sessionID !== target) return
      if (this.feed.headline === headline) return
      this.feed.headline = headline
      this.emitFeed()
    })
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
    }
    this.maybeNotify()
    return changed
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
    this.feed.steps = steps
    this.applyStatus()
    this.emitFeed()
    this.refreshHeadline(steps)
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
