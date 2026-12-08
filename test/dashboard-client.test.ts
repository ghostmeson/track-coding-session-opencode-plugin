import { describe, expect, test } from "bun:test"
import { DashboardClient, type MonitorApi } from "../src/dashboard/client.ts"
import type { FeedAlert, FeedSnapshot } from "../src/rpc.ts"
import { brief, briefField, feed } from "./helpers/events.ts"

function fakeApi(overrides: Partial<MonitorApi> & { onState?: () => void } = {}) {
  const listeners: Record<string, (event: any) => void> = {}
  let attachCalls = 0
  let stateCalls = 0
  const focusCalls: unknown[] = []
  const api: MonitorApi = {
    state: async () => {
      stateCalls += 1
      overrides.onState?.()
      return feed({ pin: "s1", revision: 1, status: "working" })
    },
    attach: async () => {
      attachCalls += 1
      return { primary: true }
    },
    heartbeat: async () => {},
    detach: async () => {},
    focus: async (input) => {
      focusCalls.push(input)
    },
    events: {
      on: ((name: string, listener: (event: any) => void) => {
        listeners[name] = listener
        return () => {}
      }) as MonitorApi["events"]["on"],
    },
    ...overrides,
  }
  return {
    api,
    listeners,
    attachCalls: () => attachCalls,
    stateCalls: () => stateCalls,
    focusCalls,
  }
}

describe("DashboardClient", () => {
  test("attaches, snapshots, and applies live feed events", async () => {
    const fake = fakeApi()
    const feeds: FeedSnapshot[] = []
    const statuses: string[] = []
    const client = new DashboardClient({
      onFeed: (value) => feeds.push(value),
      onAlert: () => {},
      onStatus: (value) => statuses.push(value),
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await client.startOnce()
    expect(fake.attachCalls()).toBe(1)
    expect(fake.stateCalls()).toBe(1)
    expect(statuses).toEqual(["live"])
    fake.listeners["feed.updated"]?.({ data: { feed: feed({ pin: "s1", revision: 2 }) } })
    expect(feeds.at(-1)?.revision).toBe(2)
    client.stop()
  })

  test("does not lose an event that races the initial snapshot", async () => {
    const fake = fakeApi()
    const feeds: FeedSnapshot[] = []
    fake.api.state = async () => {
      fake.listeners["feed.updated"]?.({ data: { feed: feed({ pin: "s1", revision: 2 }) } })
      return feed({ pin: "s1", revision: 1 })
    }
    const client = new DashboardClient({
      onFeed: (value) => feeds.push(value),
      onAlert: () => {},
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await client.startOnce()
    expect(feeds.map((value) => value.revision)).toEqual([1, 2])
    client.stop()
  })

  test("only the primary dashboard raises alerts", async () => {
    const fake = fakeApi({ attach: async () => ({ primary: false }) })
    const alerts: FeedAlert[] = []
    const client = new DashboardClient({
      onFeed: () => {},
      onAlert: (alert) => alerts.push(alert),
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await client.startOnce()
    fake.listeners["alert"]?.({
      data: {
        alert: {
          id: "a1",
          state: "waiting",
          title: "Build archive — waiting",
          body: "Permission requested",
          sessionLabel: "Build archive",
          at: 1,
        },
      },
    })
    expect(alerts).toEqual([])
    client.stop()
  })

  test("keeps a newer field when a sibling field arrives with older evidence", async () => {
    const first = feed({
      pin: "s1",
      revision: 2,
      brief: brief({
        done: briefField({ text: "6 of 12 units complete", evidenceRevision: 5 }),
        now: briefField({ text: "U2 preview", evidenceRevision: 5 }),
      }),
    })
    const second = feed({
      pin: "s1",
      revision: 3,
      brief: brief({
        done: briefField({ text: "stale count", evidenceRevision: 4 }),
        now: briefField({ text: "U8 extraction", evidenceRevision: 6 }),
      }),
    })
    const feeds: FeedSnapshot[] = []
    const fake = fakeApi({ state: async () => first })
    const client = new DashboardClient({
      onFeed: (value) => feeds.push(value),
      onAlert: () => {},
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await client.startOnce()
    fake.listeners["feed.updated"]?.({ data: { feed: second } })
    expect(feeds.at(-1)?.brief.done.text).toBe("6 of 12 units complete")
    expect(feeds.at(-1)?.brief.now.text).toBe("U8 extraction")
    client.stop()
  })

  test("ignores an out-of-order feed event", async () => {
    const fake = fakeApi()
    const feeds: FeedSnapshot[] = []
    const client = new DashboardClient({
      onFeed: (value) => feeds.push(value),
      onAlert: () => {},
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await client.startOnce()
    fake.listeners["feed.updated"]?.({ data: { feed: feed({ pin: "s1", revision: 0 }) } })
    expect(feeds.at(-1)?.revision).toBe(1)
    client.stop()
  })

  test("a wedged request reconnects instead of showing a stale feed", async () => {
    const fake = fakeApi({ state: () => new Promise<FeedSnapshot>(() => {}) })
    const statuses: string[] = []
    const client = new DashboardClient({
      onFeed: () => {},
      onAlert: () => {},
      onStatus: (value) => statuses.push(value),
      connect: async () => ({ api: fake.api, close: () => {} }),
      requestTimeoutMs: 10,
    })
    client.start()
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(statuses).toContain("disconnected")
    client.stop()
  })

  test("a primary dashboard forwards alerts", async () => {
    const fake = fakeApi()
    const alerts: FeedAlert[] = []
    const client = new DashboardClient({
      onFeed: () => {},
      onAlert: (alert) => alerts.push(alert),
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await client.startOnce()
    const alert: FeedAlert = {
      id: "a1",
      state: "waiting",
      title: "Build archive — waiting",
      body: "Permission requested",
      sessionLabel: "Build archive",
      at: 1,
    }
    fake.listeners["alert"]?.({ data: { alert } })
    expect(alerts).toEqual([alert])
    client.stop()
  })

  test("a surviving dashboard becomes primary when the feed says so", async () => {
    const fake = fakeApi()
    const alerts: FeedAlert[] = []
    const client = new DashboardClient({
      clientID: "dashboard-2",
      onFeed: () => {},
      onAlert: (alert) => alerts.push(alert),
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await client.startOnce()
    fake.listeners["feed.updated"]?.({
      data: {
        feed: feed({
          pin: "s1",
          revision: 2,
          dashboardAttached: true,
          primaryClientID: "dashboard-2",
        }),
      },
    })
    const alert: FeedAlert = {
      id: "a1",
      state: "waiting",
      title: "Build archive — waiting",
      body: "Permission requested",
      sessionLabel: "Build archive",
      at: 1,
    }
    fake.listeners["alert"]?.({ data: { alert } })
    expect(alerts).toEqual([alert])
    client.stop()
  })

  test("reports focus and resyncs on demand", async () => {
    const fake = fakeApi()
    const feeds: FeedSnapshot[] = []
    const client = new DashboardClient({
      location: "/project",
      onFeed: (value) => feeds.push(value),
      onAlert: () => {},
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await client.startOnce()
    client.setFocus(true)
    expect(fake.focusCalls[0]).toMatchObject({ source: "dashboard", focused: true })
    const state = fake.api.state
    fake.api.state = async (input, options) => ({ ...(await state(input, options)), revision: 2 })
    await client.resync()
    expect(fake.stateCalls()).toBe(2)
    expect(feeds.at(-1)?.revision).toBe(2)
    client.stop()
  })

  test("cleanup keeps going when an unsubscribe throws", async () => {
    const fake = fakeApi()
    let closed = 0
    let detached = 0
    fake.api.events.on = ((name: string) => {
      if (name === "feed.updated") {
        return () => {
          throw new Error("socket already gone")
        }
      }
      return () => {}
    }) as MonitorApi["events"]["on"]
    fake.api.detach = async () => {
      detached += 1
    }

    const client = new DashboardClient({
      onFeed: () => {},
      onAlert: () => {},
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => (closed += 1) }),
    })
    await client.startOnce()
    expect(() => client.stop()).not.toThrow()
    expect(closed).toBe(1)
    expect(detached).toBe(1)
  })

  test("rejects a failed initial snapshot", async () => {
    const fake = fakeApi()
    fake.api.state = async () => {
      throw new Error("offline")
    }
    const client = new DashboardClient({
      onFeed: () => {},
      onAlert: () => {},
      onStatus: () => {},
      connect: async () => ({ api: fake.api, close: () => {} }),
    })
    await expect(client.startOnce()).rejects.toThrow("offline")
    client.stop()
  })
})
