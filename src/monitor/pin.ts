export const PIN_KEY = "session-monitor/pin"

export interface PinRecord {
  sessionID: string
  location: string
  pinnedAt: number
}

export interface PinStorage {
  get(key: string): Promise<unknown>
  set(key: string, value: PinRecord): Promise<void>
  remove(key: string): Promise<void>
}

function isPin(value: unknown): value is PinRecord {
  if (!value || typeof value !== "object") return false
  const record = value as Record<string, unknown>
  return (
    typeof record.sessionID === "string" &&
    record.sessionID.length > 0 &&
    typeof record.location === "string" &&
    record.location.length > 0 &&
    typeof record.pinnedAt === "number"
  )
}

export async function loadPin(storage: PinStorage): Promise<PinRecord | null> {
  const value = await storage.get(PIN_KEY)
  return isPin(value) ? value : null
}

export async function savePin(storage: PinStorage, pin: PinRecord): Promise<void> {
  await storage.set(PIN_KEY, pin)
}

export async function clearPin(storage: PinStorage): Promise<void> {
  await storage.remove(PIN_KEY)
}
