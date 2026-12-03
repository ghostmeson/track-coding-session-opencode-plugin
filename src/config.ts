export interface HeadlineModel {
  providerID: string
  modelID: string
}

export interface MonitorConfig {
  headlineModel: HeadlineModel | null
  headlineIntervalMs: number
  stallThresholdMs: number
  loopThreshold: number
  stepGapMs: number
  notifications: boolean
}

export const defaultConfig: MonitorConfig = {
  headlineModel: { providerID: "opencode", modelID: "deepseek-v4.1-flash-free" },
  headlineIntervalMs: 60_000,
  stallThresholdMs: 180_000,
  loopThreshold: 3,
  stepGapMs: 90_000,
  notifications: true,
}

function positiveNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback
}

function readModel(value: unknown, fallback: HeadlineModel | null): HeadlineModel | null {
  if (value === null) return null
  if (value === undefined || typeof value !== "object") return fallback
  const record = value as Record<string, unknown>
  if (typeof record.providerID !== "string" || typeof record.modelID !== "string") return fallback
  if (!record.providerID.trim() || !record.modelID.trim()) return fallback
  return { providerID: record.providerID, modelID: record.modelID }
}

export function parseOptions(raw: unknown): MonitorConfig {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const defaults = defaultConfig

  return {
    headlineModel: readModel(source.headlineModel, defaults.headlineModel),
    headlineIntervalMs: positiveNumber(source.headlineIntervalMs, defaults.headlineIntervalMs),
    stallThresholdMs: positiveNumber(source.stallThresholdMs, defaults.stallThresholdMs),
    loopThreshold: Math.max(2, Math.floor(positiveNumber(source.loopThreshold, defaults.loopThreshold))),
    stepGapMs: positiveNumber(source.stepGapMs, defaults.stepGapMs),
    notifications: source.notifications !== false,
  }
}
