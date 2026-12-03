import type { FeedStatus } from "../rpc.ts"

export interface FailureState {
  signature: string
  count: number
}

export class FailureTracker {
  private signature = ""
  private count = 0

  record(signature: string): number {
    if (!signature) return this.count
    if (signature === this.signature) {
      this.count += 1
    } else {
      this.signature = signature
      this.count = 1
    }
    return this.count
  }

  success(): void {
    this.signature = ""
    this.count = 0
  }

  reset(): void {
    this.success()
  }

  isLooping(threshold: number): boolean {
    return this.count >= threshold
  }

  state(): FailureState {
    return { signature: this.signature, count: this.count }
  }
}

function stable(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? String(value)
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
    .join(",")}}`
}

export function failureSignature(name: string | undefined, input: unknown): string {
  if (!name) return ""
  return `${name}:${stable(input ?? null)}`.slice(0, 240)
}

export interface AttentionInput {
  ended: boolean
  pending: boolean
  busy: boolean
  turnEnded: boolean
  openToolCount: number
  hasOpenModelStep: boolean
  lastEventAt: number
  now: number
  stallThresholdMs: number
  retryAttempt: number
  looping: boolean
}

export interface AttentionResult {
  status: FeedStatus
  stalledForMs: number
  loopCount: number
}

export function evaluateAttention(input: AttentionInput): AttentionResult {
  if (input.ended) return { status: "ended", stalledForMs: 0, loopCount: 0 }
  if (input.pending) return { status: "waiting", stalledForMs: 0, loopCount: 0 }
  if (input.turnEnded && !input.busy) return { status: "waiting", stalledForMs: 0, loopCount: 0 }
  if (input.looping) return { status: "looping", stalledForMs: 0, loopCount: 0 }
  if (input.retryAttempt > 0) return { status: "working", stalledForMs: 0, loopCount: 0 }

  const stalledForMs = input.busy ? Math.max(0, input.now - input.lastEventAt) : 0
  if (
    input.busy &&
    input.openToolCount === 0 &&
    !input.hasOpenModelStep &&
    stalledForMs >= input.stallThresholdMs
  ) {
    return { status: "stalled", stalledForMs, loopCount: 0 }
  }

  if (input.busy || input.openToolCount > 0 || input.hasOpenModelStep) {
    return { status: "working", stalledForMs, loopCount: 0 }
  }

  return { status: "idle", stalledForMs: 0, loopCount: 0 }
}
