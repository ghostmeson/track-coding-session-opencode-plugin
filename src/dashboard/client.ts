import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/service"
import { MonitorRpc, type FeedAlert, type FeedSnapshot } from "../rpc.ts"

export type DashboardConnection = "live" | "disconnected"

interface RequestOptions {
  location?: { directory: string }
}

export interface MonitorApi {
  state(input: Record<string, never>, options?: RequestOptions): Promise<FeedSnapshot>
  attach(input: { clientID: string }, options?: RequestOptions): Promise<{ primary: boolean }>
  heartbeat(input: { clientID: string }, options?: RequestOptions): Promise<void>
  detach(input: { clientID: string }, options?: RequestOptions): Promise<void>
  focus(
    input: {
      source: "session" | "dashboard"
      sessionID?: string | null
      focused: boolean
      clientID?: string | null
    },
    options?: RequestOptions,
  ): Promise<void>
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
  onStatus: (status: DashboardConnection) => void
  connect?: (location?: string) => Promise<MonitorConnection>
}

export async function connectMonitor(location?: string): Promise<MonitorConnection> {
  const endpoint = (await Service.discover()) ?? (await Service.ensure())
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
  private primary = false
  private revision = -1
  private backoff = 1_000

  constructor(options: DashboardClientOptions) {
    this.options = options
    this.clientID = options.clientID ?? globalThis.crypto.randomUUID()
  }

  start(): void {
    this.stopped = false
    void this.run()
  }

  stop(): void {
    this.stopped = true
    this.cleanup()
  }

  resync(): void {
    if (!this.api) return
    void this.api
      .state({}, this.requestOptions())
      .then((feed) => this.applyFeed(feed, true))
      .catch(() => this.disconnect())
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

  async startOnce(): Promise<void> {
    const connect = this.options.connect ?? connectMonitor
    const connection = await connect(this.options.location)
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

    const attached = await api.attach({ clientID: this.clientID }, this.requestOptions())
    this.primary = attached.primary
    const snapshot = await api.state({}, this.requestOptions())
    this.applyFeed(snapshot, true)
    this.options.onStatus("live")

    buffering = false
    for (const feed of buffered) {
      if (feed.revision > snapshot.revision) this.applyFeed(feed)
    }

    this.heartbeatTimer = setInterval(() => {
      void api
        .heartbeat({ clientID: this.clientID }, this.requestOptions())
        .catch(() => this.disconnect())
    }, 10_000)
    this.pollTimer = setInterval(() => {
      void api
        .state({}, this.requestOptions())
        .then((feed) => this.applyFeed(feed, true))
        .catch(() => this.disconnect())
    }, 10_000)
    this.backoff = 1_000
  }

  private async run(): Promise<void> {
    if (this.stopped) return
    try {
      await this.startOnce()
    } catch {
      this.options.onStatus("disconnected")
      this.cleanup()
      if (this.stopped) return
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null
        void this.run()
      }, this.backoff)
      this.backoff = Math.min(this.backoff * 2, 10_000)
    }
  }

  private disconnect(): void {
    if (this.stopped) return
    this.options.onStatus("disconnected")
    this.cleanup()
    void this.run()
  }

  private cleanup(): void {
    for (const unsubscribe of this.unsubscribers) {
      try {
        unsubscribe()
      } catch {
        // best effort
      }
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
  }

  private requestOptions(): RequestOptions | undefined {
    return this.options.location ? { location: { directory: this.options.location } } : undefined
  }

  private applyFeed(feed: FeedSnapshot, force = false): void {
    if (!force && feed.revision < this.revision) return
    this.revision = feed.revision
    this.options.onFeed(feed)
  }
}
