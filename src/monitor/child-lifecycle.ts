import { ChildRegistry } from "./child-registry.ts"
import type { ChildRecord } from "./types.ts"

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

export interface ChildLifecycleHost {
  now(): number
  pinned(): string | null
  watched(): Set<string>
  addWatched(sessionID: string): void
  busyAdd(sessionID: string): void
  busyDelete(sessionID: string): void
  markEvent(at: number): void
  parentTask(): string
  startDelegation(sessionID: string, title: string, at: number): void
  finishDelegation(sessionID: string, ok: boolean, at: number): void
  childSettled(): void
  childActivity(): void
  degradedChildren(): void
}

export class ChildLifecycle {
  private readonly host: ChildLifecycleHost
  private readonly session: { list?(input?: SessionListInput): Promise<SessionPage> }
  private readonly registry = new ChildRegistry()
  private readonly parents = new Map<string, string>()
  private readonly titles = new Map<string, string>()
  private readonly delegated = new Set<string>()
  private readonly executionEnded = new Set<string>()

  constructor(host: ChildLifecycleHost, session: { list?(input?: SessionListInput): Promise<SessionPage> }) {
    this.host = host
    this.session = session
  }

  reset(): void {
    this.registry.reset()
    this.parents.clear()
    this.titles.clear()
    this.delegated.clear()
    this.executionEnded.clear()
  }

  all(): ChildRecord[] {
    return this.registry.all()
  }

  active(): ChildRecord[] {
    return this.registry.active()
  }

  get(id: string): ChildRecord | null {
    return this.registry.get(id)
  }

  trackChild(data: Record<string, unknown>, at: number): void {
    const parentID = text(data.parentID)
    const sessionID = text(data.sessionID)
    if (!parentID || !sessionID) return
    this.parents.set(sessionID, parentID)
    if (!this.isWatched(sessionID)) return
    this.host.addWatched(sessionID)
    this.register(sessionID, text(data.title), text(data.agent), parentID, at)
  }

  register(id: string, title: string, agent: string, parentID: string, startedAt: number): void {
    this.registry.register({
      id,
      title,
      agent,
      parentID,
      parentTask: this.host.parentTask(),
      startedAt,
    })
  }

  adoptKnownChildren(): void {
    for (const sessionID of this.parents.keys()) {
      if (this.isWatched(sessionID)) this.host.addWatched(sessionID)
    }
  }

  rememberSession(info: SessionSummary): void {
    if (info.title) this.titles.set(info.id, info.title)
    if (info.parentID) this.parents.set(info.id, info.parentID)
  }

  async discoverDirect(root: string): Promise<string[]> {
    if (!this.session.list) {
      this.adoptKnownChildren()
      return []
    }
    try {
      const page = await this.session.list({ parentID: root, limit: 100 })
      this.adoptChildren(page, root)
      if (page.cursor?.next) this.host.degradedChildren()
      return (page.data ?? []).map((child) => child.id).filter((id) => id !== root)
    } catch {
      return []
    }
  }

  async discoverDescendants(direct: string[]): Promise<void> {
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

  noteDelegation(sessionID: string, at: number): void {
    if (sessionID === this.host.pinned()) return
    if (this.delegated.has(sessionID)) return
    this.delegated.add(sessionID)
    this.host.busyAdd(sessionID)
    const child = this.registry.get(sessionID)
    const title = child?.title || this.titles.get(sessionID) || sessionID
    this.host.startDelegation(sessionID, title, at)
  }

  finishDelegation(sessionID: string, ok: boolean, at: number): void {
    const child = this.registry.settle(sessionID)
    if (!this.delegated.delete(sessionID) && !child) return
    this.host.finishDelegation(sessionID, ok, at)
  }

  settleChild(sessionID: string, ok: boolean): void {
    const child = this.registry.get(sessionID)
    if (!child) return
    this.executionEnded.delete(sessionID)
    this.host.busyDelete(sessionID)
    this.finishDelegation(sessionID, ok, this.host.now())
    this.host.childSettled()
  }

  handleIdle(sessionID: string, background: unknown[] = []): void {
    const child = this.registry.get(sessionID)
    if (!child) return
    if (background.length === 0) {
      if (!this.executionEnded.has(sessionID)) return
      this.settleChild(sessionID, true)
      this.host.busyDelete(sessionID)
    } else {
      this.host.busyAdd(sessionID)
      this.registry.resume(sessionID)
      this.host.childActivity()
    }
  }

  executionStarted(sessionID: string): void {
    this.executionEnded.delete(sessionID)
    this.registry.resume(sessionID)
  }

  executionSucceeded(sessionID: string): void {
    if (!this.registry.get(sessionID)) return
    this.executionEnded.add(sessionID)
    this.host.busyAdd(sessionID)
  }

  rename(sessionID: string, title: string): void {
    if (!title) return
    this.titles.set(sessionID, title)
    this.registry.rename(sessionID, title)
  }

  delete(sessionID: string): void {
    this.parents.delete(sessionID)
    this.titles.delete(sessionID)
    if (this.registry.get(sessionID)) this.settleChild(sessionID, true)
  }

  applyParentTask(parentTask: string): void {
    if (!parentTask) return
    for (const child of this.registry.all()) {
      if (child.unit) continue
      this.register(child.id, child.title, child.agent, child.parentID, child.startedAt)
    }
  }

  private adoptChildren(page: SessionPage, parentID: string): void {
    for (const child of page.data ?? []) this.adoptChild(child, parentID)
  }

  private adoptChild(child: SessionSummary, parentID: string): void {
    if (!child?.id || child.parentID !== parentID) return
    this.rememberSession(child)
    this.host.addWatched(child.id)
    this.register(
      child.id,
      child.title ?? "",
      child.agent ?? "",
      parentID,
      child.time?.created ?? this.host.now(),
    )
    if (!isActive(child)) {
      this.registry.settle(child.id)
      return
    }
    const at = child.time?.updated ?? child.time?.busy ?? this.host.now()
    this.host.markEvent(at)
    this.noteDelegation(child.id, at)
  }

  private isWatched(sessionID: string): boolean {
    let current: string | undefined = sessionID
    const seen = new Set<string>()
    while (current && !seen.has(current)) {
      if (this.host.watched().has(current)) return true
      seen.add(current)
      current = this.parents.get(current)
    }
    return false
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value : ""
}

function isActive(info: SessionSummary): boolean {
  const busy = info.time?.busy
  if (!busy) return false
  return busy > (info.time?.idle ?? 0)
}
