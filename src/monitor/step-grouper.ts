import type { FeedStep } from "../rpc.ts"
import { classifyTool, normalizeFile, type ToolClassification } from "./tool-classifier.ts"

export interface ToolNote {
  id: string
  name: string
  input?: unknown
  at: number
  delegated?: boolean
}

interface CurrentStep {
  step: FeedStep
  key: string
  lastAt: number
}

export class StepGrouper {
  private readonly gapMs: number
  private steps: FeedStep[] = []
  private current: CurrentStep | null = null
  private byID = new Map<string, FeedStep>()
  private toolStep = new Map<string, string>()
  private toolName = new Map<string, string>()
  private sequence = 0

  constructor(gapMs: number) {
    this.gapMs = gapMs
  }

  reset(): void {
    this.steps = []
    this.current = null
    this.byID.clear()
    this.toolStep.clear()
    this.toolName.clear()
    this.sequence = 0
  }

  getSteps(): FeedStep[] {
    return this.current ? [...this.steps, this.current.step] : [...this.steps]
  }

  getCurrentStep(): FeedStep | null {
    return this.current?.step ?? null
  }

  getLastStep(): FeedStep | null {
    return this.current?.step ?? this.steps.at(-1) ?? null
  }

  noteTool(note: ToolNote): boolean {
    const existingID = this.toolStep.get(note.id)
    if (existingID) {
      const existing = this.byID.get(existingID)
      if (existing) {
        const classification = classifyTool(note.name, note.input)
        this.updateStep(existing, classification)
        this.toolName.set(note.id, note.name)
        return true
      }
    }

    const classification = classifyTool(note.name, note.input)
    const key = `${note.delegated ? "child:" : ""}${classification.category}:${classification.area}`
    this.toolName.set(note.id, note.name)

    if (this.current && this.current.key === key && note.at - this.current.lastAt < this.gapMs) {
      this.current.lastAt = note.at
      this.updateStep(this.current.step, classification)
      this.toolStep.set(note.id, this.current.step.id)
      return true
    }

    this.flush()
    const step: FeedStep = {
      id: `step-${++this.sequence}`,
      at: note.at,
      category: classification.category,
      label: classification.label,
      hint: classification.hint,
      outcome: "",
      files: [...classification.files],
      delegated: note.delegated === true,
    }
    this.current = {
      step,
      key,
      lastAt: note.at,
    }
    this.byID.set(step.id, step)
    this.toolStep.set(note.id, step.id)
    return true
  }

  noteInput(id: string, input: unknown, at: number): boolean {
    const stepID = this.toolStep.get(id)
    if (!stepID) return false
    const step = this.byID.get(stepID)
    const name = this.toolName.get(id)
    if (!step || !name) return false
    const classification = classifyTool(name, input)
    this.updateStep(step, classification)
    if (this.current?.step.id === step.id) this.current.lastAt = at
    return true
  }

  noteOutcome(id: string, ok: boolean, at: number): boolean {
    const stepID = this.toolStep.get(id)
    if (!stepID) return false
    const step = this.byID.get(stepID)
    if (!step) return false
    step.outcome = ok ? this.successOutcome(step) : "failed"
    if (this.current?.step.id === step.id) this.current.lastAt = at
    this.toolStep.delete(id)
    this.toolName.delete(id)
    this.releaseStep(step.id)
    return true
  }

  noteFiles(files: string[], at: number): boolean {
    const normalized = files.map(normalizeFile).filter(Boolean)
    if (normalized.length === 0) return false
    const step = this.current?.step ?? this.steps.at(-1)
    if (!step) return false
    const before = step.files.length
    step.files = [...new Set([...step.files, ...normalized])]
    if (this.current?.step.id === step.id) this.current.lastAt = at
    return step.files.length !== before
  }

  flush(): FeedStep | null {
    if (!this.current) return null
    const step = this.current.step
    if (!step.outcome) step.outcome = "done"
    this.steps.push(step)
    this.current = null
    this.releaseStep(step.id)
    return step
  }

  private releaseStep(stepID: string): void {
    if (this.current?.step.id === stepID) return
    for (const value of this.toolStep.values()) {
      if (value === stepID) return
    }
    this.byID.delete(stepID)
  }

  private updateStep(step: FeedStep, classification: ToolClassification): void {
    step.category = classification.category
    step.label = classification.label
    step.hint = classification.hint
    step.files = [...new Set([...step.files, ...classification.files])]
  }

  private successOutcome(step: FeedStep): string {
    if (step.category === "command") return "passed"
    if (step.category === "delegate") return "finished"
    if (step.category === "skill") return "loaded"
    if (step.category === "plan") return "updated"
    if (step.category === "read" || step.category === "search" || step.category === "edit") {
      return step.files.length > 0 ? `${step.files.length} file${step.files.length === 1 ? "" : "s"}` : "done"
    }
    return "done"
  }
}
