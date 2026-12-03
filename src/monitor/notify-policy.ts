import type { AlertState, FeedAlert, FeedStatus } from "../rpc.ts"

export interface AlertInput {
  state: FeedStatus
  focus: boolean
  sessionLabel: string
  attention: string
  lastStepLabel: string
  stallMinutes: number
  loopCount: number
  now: number
}

function actionable(state: FeedStatus): state is AlertState {
  return state === "waiting" || state === "stalled" || state === "looping"
}

export class NotificationPolicy {
  private lastState: FeedStatus | null = null
  private counter = 0

  decide(input: AlertInput): FeedAlert | null {
    const previous = this.lastState
    this.lastState = input.state

    if (!actionable(input.state)) return null
    if (previous === input.state) return null
    if (input.focus) return null

    const title = `${input.sessionLabel} — ${input.state}`
    const body =
      input.state === "waiting"
        ? input.attention || "Turn complete"
        : input.state === "stalled"
          ? `No activity for ${input.stallMinutes} minutes; last step: ${input.lastStepLabel || "unknown"}`
          : `Repeated failure (${input.loopCount}): ${input.lastStepLabel || "same action"}`

    return {
      id: `alert-${++this.counter}-${input.now}`,
      state: input.state,
      title,
      body,
      sessionLabel: input.sessionLabel,
      at: input.now,
    }
  }

  reset(): void {
    this.lastState = null
  }
}
