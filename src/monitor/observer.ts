import type { FeedAlert, FeedSession, FeedSnapshot, FeedStatus } from "../rpc.ts"
import type { MonitorConfig } from "../config.ts"
import { emptyFeed } from "./feed.ts"
import { clearPin, loadPin, savePin, type PinRecord, type PinStorage } from "./pin.ts"

export interface SessionSummary {
  id: string
  title?: string
  parentID?: string
}

export interface SessionReader {
  get(input: { sessionID: string }): Promise<SessionSummary>
}

export interface MonitorDeps {
  session: SessionReader
  storage: PinStorage
  config: MonitorConfig
  now?: () => number
  onFeed?: (feed: FeedSnapshot) => void
  onAlert?: (alert: FeedAlert) => void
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
  private lastAlert: { key: string; state: string } | null = null

  constructor(deps: MonitorDeps) {
    this.session = deps.session
    this.storage = deps.storage
    this.config = deps.config
    this.now = deps.now ?? Date.now
    this.onFeed = deps.onFeed ?? (() => {})
    this.onAlert = deps.onAlert ?? (() => {})
    this.feed = emptyFeed(this.now())
  }

  async load(): Promise<FeedSnapshot> {
    const pin = await loadPin(this.storage)
    if (!pin) return this.snapshot()

    this.pin = pin
    this.feed = {
      ...emptyFeed(this.now()),
      pin: pin.sessionID,
      location: pin.location,
    }

    try {
      const info = await this.session.get({ sessionID: pin.sessionID })
      this.feed.session = { id: info.id, title: info.title ?? info.id }
      this.feed.headline = info.title ?? info.id
      this.feed.status = "idle"
    } catch {
      this.feed.status = "ended"
      this.feed.attention = "Session ended"
    }

    this.emitFeed()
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

    if (!sameTarget) {
      this.feed = {
        ...emptyFeed(this.now()),
        pin: sessionID,
        location,
      }
    }

    this.feed.session = { id: info.id, title: info.title ?? info.id }
    this.feed.headline = info.title ?? info.id
    if (this.feed.status === "ended" || this.feed.status === "disconnected") this.feed.status = "idle"
    this.feed.attention = ""
    this.emitFeed()
    return this.snapshot()
  }

  async unwatch(): Promise<void> {
    this.pin = null
    await clearPin(this.storage)
    this.feed = emptyFeed(this.now())
    this.emitFeed()
  }

  getPin(): PinRecord | null {
    return this.pin
  }

  getFeed(): FeedSnapshot {
    return this.feed
  }

  getConfig(): MonitorConfig {
    return this.config
  }

  isWatched(sessionID: string): boolean {
    return this.pin?.sessionID === sessionID
  }

  updateFeed(patch: Partial<FeedSnapshot>, emit = true): void {
    this.feed = { ...this.feed, ...patch, updatedAt: this.now() }
    if (emit) this.emitFeed()
  }

  setStatus(status: FeedStatus, attention?: string, emit = true): void {
    this.feed = {
      ...this.feed,
      status,
      attention: attention === undefined ? this.feed.attention : attention,
      updatedAt: this.now(),
    }
    if (emit) this.emitFeed()
  }

  emitFeed(): void {
    this.revision += 1
    this.feed = { ...this.feed, updatedAt: this.now() }
    this.onFeed(this.snapshotInternal())
  }

  emitAlert(alert: FeedAlert): void {
    this.lastAlert = { key: alert.id, state: alert.state }
    this.onAlert(alert)
  }

  getLastAlert(): { key: string; state: string } | null {
    return this.lastAlert
  }

  clearLastAlert(): void {
    this.lastAlert = null
  }

  focus(input: {
    source: "session" | "dashboard"
    sessionID?: string | null
    focused: boolean
    clientID?: string | null
  }): void {
    if (input.source === "session") {
      this.activeSessionID = input.sessionID ?? null
      this.sessionFocused = input.focused
      return
    }
    const clientID = input.clientID ?? "dashboard"
    this.dashboardFocus.set(clientID, input.focused)
  }

  hasPositiveFocus(): boolean {
    const sessionFocused =
      this.sessionFocused && this.activeSessionID !== null && this.activeSessionID === this.pin?.sessionID
    if (sessionFocused) return true
    return [...this.dashboardFocus.values()].some(Boolean)
  }

  attach(clientID: string): { primary: boolean } {
    this.prunePresence(false)
    if (!this.presence.has(clientID)) {
      const at = this.now()
      this.presence.set(clientID, { attachedAt: at, lastSeen: at })
    } else {
      this.presence.get(clientID)!.lastSeen = this.now()
    }
    this.syncPresence()
    this.emitFeed()
    return { primary: this.primaryClientID() === clientID }
  }

  heartbeat(clientID: string): void {
    const entry = this.presence.get(clientID)
    if (entry) entry.lastSeen = this.now()
  }

  detach(clientID: string): void {
    this.presence.delete(clientID)
    this.dashboardFocus.delete(clientID)
    this.syncPresence()
    this.emitFeed()
  }

  prunePresence(emit = true): void {
    const before = this.presence.size
    const cutoff = this.now() - PRESENCE_TTL_MS
    for (const [clientID, entry] of this.presence) {
      if (entry.lastSeen < cutoff) {
        this.presence.delete(clientID)
        this.dashboardFocus.delete(clientID)
      }
    }
    if (this.presence.size !== before) {
      this.syncPresence()
      if (emit) this.emitFeed()
    }
  }

  snapshot(): FeedSnapshot {
    this.prunePresence(false)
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

  private syncPresence(): void {
    this.feed = {
      ...this.feed,
      dashboardAttached: this.presence.size > 0,
      primaryClientID: this.primaryClientID(),
      updatedAt: this.now(),
    }
  }
}
