import type { FocusInput } from "../rpc.ts"

const PRESENCE_TTL_MS = 30_000

interface PresenceEntry {
  attachedAt: number
  lastSeen: number
}

export class PresenceTracker {
  private readonly map = new Map<string, PresenceEntry>()
  private readonly dashboardFocus = new Map<string, boolean>()
  private activeSessionID: string | null = null
  private sessionFocused = false

  constructor(private readonly now: () => number) {}

  focus(input: FocusInput): void {
    if (input.source === "session") {
      this.activeSessionID = input.sessionID ?? null
      this.sessionFocused = input.focused
      return
    }
    this.dashboardFocus.set(input.clientID ?? "dashboard", input.focused)
  }

  hasPositiveFocus(pinSessionID: string | null): boolean {
    this.prune()
    if (this.sessionFocused && this.activeSessionID !== null && this.activeSessionID === pinSessionID) {
      return true
    }
    return [...this.dashboardFocus.values()].some(Boolean)
  }

  attach(clientID: string): { primary: boolean } {
    this.prune()
    if (!this.map.has(clientID)) {
      const at = this.now()
      this.map.set(clientID, { attachedAt: at, lastSeen: at })
    } else {
      this.map.get(clientID)!.lastSeen = this.now()
    }
    return { primary: this.primaryClientID() === clientID }
  }

  heartbeat(clientID: string): void {
    const entry = this.map.get(clientID)
    if (entry) {
      entry.lastSeen = this.now()
      return
    }
    this.attach(clientID)
  }

  detach(clientID: string): void {
    this.map.delete(clientID)
    this.dashboardFocus.delete(clientID)
  }

  prune(): void {
    const cutoff = this.now() - PRESENCE_TTL_MS
    for (const [clientID, entry] of this.map) {
      if (entry.lastSeen < cutoff) {
        this.map.delete(clientID)
        this.dashboardFocus.delete(clientID)
      }
    }
  }

  hasClients(): boolean {
    return this.map.size > 0
  }

  primaryClientID(): string | null {
    let oldest: { id: string; at: number } | null = null
    for (const [id, entry] of this.map) {
      if (!oldest || entry.attachedAt < oldest.at) oldest = { id, at: entry.attachedAt }
    }
    return oldest?.id ?? null
  }
}
