import type { SessionReader, SessionSummary } from "../../src/monitor/observer.ts"
import type { PinStorage } from "../../src/monitor/pin.ts"

export function memoryStorage(): PinStorage & { values: Map<string, unknown> } {
  const values = new Map<string, unknown>()
  return {
    values,
    get: async (key) => values.get(key),
    set: async (key, value) => {
      values.set(key, value)
    },
    remove: async (key) => {
      values.delete(key)
    },
  }
}

export function sessionReader(entries: SessionSummary[]): SessionReader {
  const sessions = new Map(entries.map((entry) => [entry.id, entry]))
  return {
    get: async ({ sessionID }) => {
      const session = sessions.get(sessionID)
      if (!session) throw new Error("missing")
      return session
    },
    list: async (input) => ({
      data: entries.filter((entry) => !input?.parentID || entry.parentID === input.parentID),
      cursor: null,
    }),
  }
}
