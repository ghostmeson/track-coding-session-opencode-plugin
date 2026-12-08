import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/service"
import { MonitorRpc, type FeedAlert, type FeedSnapshot, type FocusInput } from "../rpc.ts"
import type { Connection } from "./format.ts"

interface RequestOptions {
  location?: { directory: string }
}

export interface MonitorApi {
  state(input: Record<string, never>, options?: RequestOptions): Promise<FeedSnapshot>
  attach(input: { clientID: string }, options?: RequestOptions): Promise<{ primary: boolean }>
  heartbeat(input: { clientID: string }, options?: RequestOptions): Promise<void>
  detach(input: { clientID: string }, options?: RequestOptions): Promise<void>
  focus(input: FocusInput, options?: RequestOptions): Promise<void>
  events: {
    on(name: "feed.updated", listener: (event: { data: { feed: FeedSnapshot } }) => void): () => void
    on(name: "alert", listener: (event: { data: { alert: FeedAlert } }) => void): () => void
  }
}

export interface MonitorConnection {
  api: MonitorApi
  close(): void
}

export interface DashboardClientOptions {
  location?: string
  clientID?: string
  onFeed: (feed: FeedSnapshot) => void
  onAlert: (alert: FeedAlert) => void
  onStatus: (status: Connection) => void
  connect?: (location?: string) => Promise<MonitorConnection>
  requestTimeoutMs?: number
}

export async function connectMonitor(): Promise<MonitorConnection> {
  const endpoint = await Service.ensure()
  const client = OpenCode.make({
    baseUrl: endpoint.url,
    headers: Service.headers(endpoint),
  })
  const api = client.rpc(MonitorRpc) as unknown as MonitorApi
  return { api, close: () => {} }
}

export class DashboardClient {
  private readonly options: DashboardClientOptions
  private readonly clientID: string
  private api: MonitorApi | null = null
  private unsubscribers: Array<() => void> = []
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = false
  private connecting = false
  private generation = 0
  private primary = false
  private revision = -1
  private lastFeed: FeedSnapshot | null = null
  private backoff = 1_000
  private readonly requestTimeoutMs: number

  constructor(options: DashboardClientOptions) {
    this.options = options
    this.clientID = options.clientID ?? globalThis.crypto.randomUUID()
    this.requestTimeoutMs = options.requestTimeoutMs ?? 10_000
  }

  start(): void {
    this.stopped = false
    void this.run()
  }

  stop(): void {
    this.stopped = true
    this.generation += 1
    this.cleanup()
  }

  resync(): Promise<void> {
    if (!this.api) return Promise.resolve()
    return this.request(() => this.api!.state({}, this.requestOptions()))
      .then((feed) => this.applyFeed(feed, true))
      .catch(() => this.disconnect())
  }

  private request<T>(run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("monitor request timed out")), this.requestTimeoutMs)
      run().then(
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

  setFocus(focused: boolean): void {
    if (!this.api) return
    void this.api
      .focus(
        { source: "dashboard", clientID: this.clientID, focused },
        this.requestOptions(),
      )
      .catch(() => {})
  }

  async startOnce(generation = this.generation): Promise<void> {
    const stale = () => this.stopped || generation !== this.generation
    const connect = this.options.connect ?? connectMonitor
    const connection = await connect(this.options.location)
    if (stale()) {
      connection.close()
      return
    }

    const api = connection.api
    this.api = api
    const buffered: FeedSnapshot[] = []
    let buffering = true

    const offFeed = api.events.on("feed.updated", (event) => {
      if (buffering) {
        buffered.push(event.data.feed)
        return
      }
      this.applyFeed(event.data.feed)
    })
    const offAlert = api.events.on("alert", (event) => {
      if (this.primary) this.options.onAlert(event.data.alert)
    })
    this.unsubscribers = [offFeed, offAlert, connection.close]

    const attached = await this.request(() => api.attach({ clientID: this.clientID }, this.requestOptions()))
    if (stale()) {
      this.cleanup()
      return
    }
    this.primary = attached.primary
    const snapshot = await this.request(() => api.state({}, this.requestOptions()))
    if (stale()) {
      this.cleanup()
      return
    }
    this.applyFeed(snapshot, true)
    this.options.onStatus("live")

    buffering = false
    for (const feed of buffered) {
      if (feed.revision > snapshot.revision) this.applyFeed(feed)
    }

    this.heartbeatTimer = setInterval(() => {
      void this.request(() => api.heartbeat({ clientID: this.clientID }, this.requestOptions())).catch(() =>
        this.disconnect(),
      )
    }, 10_000)
    this.pollTimer = setInterval(() => {
      void this.request(() => api.state({}, this.requestOptions()))
        .then((feed) => {
          if (feed.revision !== this.revision) this.applyFeed(feed, true)
        })
        .catch(() => this.disconnect())
    }, 10_000)
    this.backoff = 1_000
  }

  private async run(): Promise<void> {
    if (this.stopped || this.connecting) return
    this.connecting = true
    const generation = ++this.generation
    try {
      await this.startOnce(generation)
    } catch {
      if (generation !== this.generation) return
      this.options.onStatus("disconnected")
      this.cleanup()
      if (this.stopped) return
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null
        void this.run()
      }, this.backoff)
      this.backoff = Math.min(this.backoff * 2, 10_000)
    } finally {
      this.connecting = false
      if (!this.stopped && generation !== this.generation) void this.run()
    }
  }

  private disconnect(): void {
    if (this.stopped) return
    this.generation += 1
    this.options.onStatus("disconnected")
    this.cleanup()
    if (!this.connecting) void this.run()
  }

  private cleanup(): void {
    for (const unsubscribe of this.unsubscribers) {
      try {
        unsubscribe()
      } catch {}
    }
    this.unsubscribers = []
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    if (this.pollTimer) clearInterval(this.pollTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.heartbeatTimer = null
    this.pollTimer = null
    this.reconnectTimer = null
    if (this.api) {
      void this.api.detach({ clientID: this.clientID }, this.requestOptions()).catch(() => {})
    }
    this.api = null
    this.primary = false
    this.revision = -1
    this.lastFeed = null
  }

  private requestOptions(): RequestOptions | undefined {
    return this.options.location ? { location: { directory: this.options.location } } : undefined
  }

  private applyFeed(feed: FeedSnapshot, force = false): void {
    if (!force && feed.revision < this.revision) return
    const merged = mergeFeed(this.lastFeed, feed)
    this.lastFeed = merged
    this.revision = feed.revision
    if (merged.dashboardAttached && merged.primaryClientID) {
      this.primary = merged.primaryClientID === this.clientID
    }
    this.options.onFeed(merged)
  }
}

export function mergeFeed(previous: FeedSnapshot | null, next: FeedSnapshot): FeedSnapshot {
  if (!previous || previous.pin !== next.pin || previous.location !== next.location) return next
  const field = <K extends keyof FeedSnapshot["brief"]>(name: K) =>
    next.brief[name].evidenceRevision < previous.brief[name].evidenceRevision
      ? previous.brief[name]
      : next.brief[name]
  return {
    ...next,
    brief: {
      now: field("now"),
      done: field("done"),
      risk: field("risk"),
      next: field("next"),
    },
    milestones: mergeMilestones(previous.milestones, next.milestones),
    notices: mergeNotices(previous.notices, next.notices),
  }
}

function mergeMilestones(previous: FeedSnapshot["milestones"], next: FeedSnapshot["milestones"]) {
  const map = new Map(previous.map((milestone) => [milestone.id, milestone]))
  for (const milestone of next) map.set(milestone.id, milestone)
  return [...map.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

function mergeNotices(previous: FeedSnapshot["notices"], next: FeedSnapshot["notices"]) {
  const map = new Map(previous.map((notice) => [notice.id, notice]))
  for (const notice of next) map.set(notice.id, notice)
  return [...map.values()]
}
