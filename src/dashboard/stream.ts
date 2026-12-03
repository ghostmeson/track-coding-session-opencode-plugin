import { terminalIsFrontmost } from "../focus.ts"
import { emptyFeed } from "../monitor/feed.ts"
import type { FeedAlert, FeedSnapshot, FeedStatus } from "../rpc.ts"
import { DashboardClient, type DashboardConnection } from "./client.ts"
import { formatElapsed, formatFeed, formatTime, truncate } from "./format.ts"
import {
  formatLogStep,
  formatStateNotice,
  nextLogSteps,
  pendingSteps,
  shouldFlushSteps,
  stateNoticeKey,
} from "./log.ts"
import { notifyAlert } from "./notify.ts"

type Tone = FeedStatus | "connecting"

const tones: Record<Tone, string> = {
  working: "32",
  idle: "36",
  waiting: "33",
  stalled: "31",
  looping: "35",
  ended: "90",
  disconnected: "31",
  connecting: "36",
}

const useColor = process.stdout.isTTY !== false

function paint(value: string, tone: Tone): string {
  return useColor ? `\x1b[${tones[tone]}m${value}\x1b[0m` : value
}

function dim(value: string): string {
  return useColor ? `\x1b[2m${value}\x1b[0m` : value
}

function bold(value: string): string {
  return useColor ? `\x1b[1m${value}\x1b[0m` : value
}

export interface StreamingDashboardOptions {
  location?: string
  clientID?: string
}

export class StreamingDashboard {
  private readonly client: DashboardClient
  private feed: FeedSnapshot = emptyFeed()
  private connection: DashboardConnection = "disconnected"
  private hasFeed = false
  private started = false
  private readonly startedAt = Date.now()
  private lastPin: string | null = null
  private lastStateKey = ""
  private readonly printed = new Set<string>()
  private liveHeight = 0
  private focusSent = false
  private focusTimer: ReturnType<typeof setTimeout> | null = null
  private ticker: ReturnType<typeof setInterval> | null = null
  private focusTicker: ReturnType<typeof setInterval> | null = null
  private stopped = false
  private resolveRun: (() => void) | null = null

  constructor(options: StreamingDashboardOptions = {}) {
    this.client = new DashboardClient({
      location: options.location,
      clientID: options.clientID,
      onFeed: (feed) => {
        this.feed = feed
        this.hasFeed = true
        if (this.connection === "disconnected") this.connection = "live"
        this.render()
      },
      onAlert: (alert: FeedAlert) => {
        if (!this.focusSent) void notifyAlert(alert)
      },
      onStatus: (status) => {
        this.connection = status
        this.render()
      },
    })
  }

  run(): Promise<void> {
    return new Promise((resolve) => {
      this.resolveRun = resolve
      this.start()
    })
  }

  private start(): void {
    process.stdout.write("\x1b[2J\x1b[H\x1b[?25l")
    this.installInput()
    process.stdout.on("resize", this.onResize)
    this.ticker = setInterval(() => this.render(), 1_000)
    this.focusTicker = setInterval(() => this.probeFocus(), 5_000)
    this.client.start()
    this.render()
  }

  private installInput(): void {
    if (!process.stdin.isTTY) return
    process.stdin.setRawMode(true)
    process.stdin.resume()
    process.stdin.setEncoding("utf8")
    process.stdin.on("data", this.onInput)
    process.once("SIGINT", this.onSignal)
    process.once("SIGTERM", this.onSignal)
  }

  private removeInput(): void {
    process.stdin.off("data", this.onInput)
    process.off("SIGINT", this.onSignal)
    process.off("SIGTERM", this.onSignal)
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false)
      process.stdin.pause()
    }
  }

  private readonly onInput = (data: string): void => {
    if (data === "\u0003" || data === "q" || data === "\u001b") {
      this.shutdown()
      return
    }
    this.markInput()
    if (data === "r") void this.client.resync()
  }

  private readonly onSignal = (): void => {
    this.shutdown()
  }

  private readonly onResize = (): void => {
    this.clearLive()
    this.render()
  }

  private markInput(): void {
    if (this.focusTimer) clearTimeout(this.focusTimer)
    this.focusTimer = setTimeout(() => this.setFocusFalse(), 30_000)
    if (this.focusSent) return
    this.focusSent = true
    this.client.setFocus(true)
  }

  private setFocusFalse(): void {
    if (!this.focusSent) return
    this.focusSent = false
    this.client.setFocus(false)
  }

  private probeFocus(): void {
    void terminalIsFrontmost({ termProgram: process.env.TERM_PROGRAM }).then((focused) => {
      if (focused) this.markInput()
      else this.setFocusFalse()
    })
  }

  private render(): void {
    if (this.stopped) return
    const now = Date.now()
    const width = Math.max(20, process.stdout.columns ?? 80)
    const view = formatFeed(this.feed, {
      width,
      now,
      connection: this.connection,
      visible: 1,
    })

    if (!this.hasFeed) {
      this.renderLive(view, width, now)
      return
    }

    const first = !this.started
    if (first) {
      this.started = true
      this.clearLive()
      this.write(`${this.header()}\n`)
      this.lastPin = this.feed.pin
      this.lastStateKey = stateNoticeKey(this.feed, this.connection)
    }

    const lines: string[] = []
    if (!first && this.feed.pin !== this.lastPin) {
      this.printed.clear()
      this.lastStateKey = ""
      this.lastPin = this.feed.pin
      lines.push("")
      lines.push(
        this.feed.pin
          ? bold(`-- Now watching ${this.feed.session?.title || this.feed.pin} --`)
          : dim("-- Monitor cleared --"),
      )
      lines.push("")
    }

    const notice = formatStateNotice(this.feed, this.connection, now)
    const key = stateNoticeKey(this.feed, this.connection)
    if (!first && notice && key !== this.lastStateKey) {
      lines.push(this.paintNotice(notice))
    }
    this.lastStateKey = key

    const flush = shouldFlushSteps(this.feed, this.connection)
    for (const step of nextLogSteps(this.feed, this.printed, flush)) {
      this.printed.add(step.id)
      lines.push(formatLogStep(step, { width, now, fallbackOutcome: "done" }))
    }

    if (lines.length > 0) {
      this.clearLive()
      this.write(`${lines.join("\n")}\n`)
    }
    this.renderLive(view, width, now)
  }

  private header(): string {
    const title = this.feed.session?.title ?? (this.feed.pin ? "watching" : "no session pinned")
    return [
      `${bold("Session Monitor")}${dim(` · ${title}`)}`,
      dim(`watching since ${formatTime(this.startedAt)} · q quit`),
      "",
    ].join("\n")
  }

  private paintNotice(notice: string): string {
    if (this.connection === "disconnected") return paint(notice, "disconnected")
    if (this.feed.status === "waiting") return paint(notice, "waiting")
    if (this.feed.status === "stalled") return paint(notice, "stalled")
    if (this.feed.status === "looping") return paint(notice, "looping")
    if (this.feed.status === "ended") return paint(notice, "ended")
    return notice
  }

  private renderLive(view: ReturnType<typeof formatFeed>, width: number, now: number): void {
    const lines: string[] = []

    if (!this.hasFeed) {
      lines.push(paint(truncate("[CONNECTING] Waiting for OpenCode...", width), "connecting"))
      lines.push(dim(truncate("q quit", width)))
      this.writeLive(lines)
      return
    }

    const tone: Tone = this.connection === "disconnected" ? "disconnected" : this.feed.status
    lines.push(paint(truncate(`${view.badge} ${view.headline}`, width), tone))
    if (view.banner) lines.push(paint(truncate(view.banner, width), tone))
    if (view.attention && view.attention !== view.banner) {
      lines.push(paint(truncate(view.attention, width), tone))
    }

    if (this.feed.pin && this.feed.steps.length === 0) {
      lines.push(dim(truncate("No steps yet. New activity will appear here.", width)))
    }

    const active = pendingSteps(this.feed, this.printed)
    for (const step of active.slice(0, 5)) {
      const line = formatLogStep(step, { width: width - 4, now, active: true })
      lines.push(dim(truncate(`  > ${line}`, width)))
    }
    if (active.length > 5) lines.push(dim(truncate(`  +${active.length - 5} more active`, width)))

    const footer =
      this.connection === "disconnected"
        ? "Reconnecting... · q quit · r resync"
        : this.feed.pin
          ? `live · updated ${formatElapsed(Math.max(0, now - this.feed.updatedAt))} ago · q quit · r resync`
          : "Waiting for a pinned session · q quit"
    lines.push(dim(truncate(footer, width)))

    this.writeLive(lines)
  }

  private writeLive(lines: string[]): void {
    this.clearLive()
    this.write(`${lines.map((line) => `\x1b[2K${line}`).join("\n")}\n`)
    this.liveHeight = lines.length
  }

  private clearLive(): void {
    if (this.liveHeight <= 0) return
    this.write(`\x1b[${this.liveHeight}A\r\x1b[0J`)
    this.liveHeight = 0
  }

  private write(value: string): void {
    process.stdout.write(value)
  }

  private readonly shutdown = (): void => {
    if (this.stopped) return
    this.stopped = true
    if (this.ticker) clearInterval(this.ticker)
    if (this.focusTicker) clearInterval(this.focusTicker)
    if (this.focusTimer) clearTimeout(this.focusTimer)
    this.ticker = null
    this.focusTicker = null
    this.focusTimer = null
    this.setFocusFalse()
    this.client.stop()
    this.removeInput()
    process.stdout.off("resize", this.onResize)
    this.clearLive()
    this.write(`\x1b[?25h${dim(this.feed.pin ? "Monitor closed; the pin is kept." : "Monitor closed.")}\n`)
    this.resolveRun?.()
    this.resolveRun = null
  }
}
