import type { Brief, BriefField, BriefItem, FeedMilestone, FeedNotice, FeedStep } from "../rpc.ts"
import { field } from "./feed.ts"
import type { ChildRecord, Commit, HistoryMessage, PlanRead, PlanUnit } from "./types.ts"
import {
  filesMatch,
  matchCommit,
  riskOwners,
  textTerms,
  unitLabel,
  unitsForSuite,
  unitsInText,
} from "./unit-matcher.ts"

export interface LedgerEvidence {
  revision: number
  now: number
  messages: HistoryMessage[]
  plan: PlanRead
  commits: Commit[]
  children: ChildRecord[]
  steps: FeedStep[]
  taskStart: number
  taskEnded?: boolean
  compactionBoundaryLabel?: string
  gitNotice?: string
}

export type UnitStatus = "pending" | "in-flight" | "reported" | "landed"

export interface UnitState {
  id: string
  label: string
  status: UnitStatus
  startedAt: number
  lastActivityAt: number
  source: string
  commit: string | null
  note: string
  files: string[]
  disproved: boolean
}

export interface RiskState {
  id: string
  text: string
  terms: string[]
  owners: string[]
  active: boolean
  announced: boolean
  kind: "risk" | "decision" | "blocker"
  firstAt: number
}

export interface LedgerResult {
  brief: Brief
  milestones: FeedMilestone[]
  notices: FeedNotice[]
  units: UnitState[]
  risks: RiskState[]
}

const RISK_WORDS =
  /\b(cannot|can't|couldn't|won't|will not|impossible|not supported|unsupported|unavailable|stubbed|limitation|blocker|caveat|doesn't work|does not work|doesn't support|not work|risk|decided|decision|trade-?off)\b/i
const WORKING_PATH = /\b(working path|workaround|fallback|now works|instead works|supports it now|available now)\b/i
const RESOLUTION = /\b(resolved|fixed|no longer|supported now|available now|removed the blocker)\b/i
const DISPROVED = /\b(stubbed|not supported|unsupported|impossible|unavailable|cannot|can't)\b/i

function oneLine(value: string, max = 300): string {
  return value.replace(/\s+/g, " ").trim().slice(0, max)
}

function sentences(value: string): string[] {
  return value
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => oneLine(sentence))
    .filter((sentence) => sentence.length >= 6 && sentence.length <= 300)
}

function displayLabel(unit: UnitState): string {
  return unit.note ? `${unit.label} (${unit.note})` : unit.label
}

function firstLine(value: string, max = 120): string {
  return oneLine(value.split(/\n/)[0] ?? "", max)
}

function latestUserTask(messages: HistoryMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!
    if (message.role === "user") {
      const text = firstLine(message.text)
      if (text) return text
    }
  }
  return ""
}

function statedNextStep(messages: HistoryMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!
    if (message.role !== "assistant" && message.role !== "user") continue
    const match = message.text.match(/\b(?:next(?: step)?(?:\s+is)?|up next)\s*[:\-—]?\s*([^\n.!?]{4,160})/i)
    if (match?.[1]) return oneLine(match[1])
  }
  return ""
}

function evidenceFingerprint(evidence: LedgerEvidence): string {
  const messages = evidence.messages
  const recent = messages
    .slice(-20)
    .map((message) => `${message.id}:${message.text.length}:${message.role}`)
    .join("|")
  const units = evidence.plan.units
    .map((unit) => `${unit.id}:${unit.title}:${unit.done}:${unit.files.join(",")}`)
    .join("|")
  const commits = evidence.commits.map((commit) => commit.hash).join(",")
  const children = evidence.children
    .map((child) => `${child.id}:${child.title}:${child.unit}:${child.settled}`)
    .join("|")
  return [
    evidence.plan.path ?? "",
    units,
    `${messages.length}:${recent}`,
    commits,
    children,
    evidence.taskStart,
    evidence.taskEnded ? "ended" : "live",
  ].join(";")
}

export class WorkLedger {
  private units = new Map<string, UnitState>()
  private risks: RiskState[] = []
  private taskKey = ""
  private emitted = new Set<string>()
  private sequence = 0
  private previousChildren = new Map<string, boolean>()
  private evidenceKey = ""
  private stepKeys = new Map<string, string>()

  reset(): void {
    this.units.clear()
    this.risks = []
    this.taskKey = ""
    this.emitted.clear()
    this.sequence = 0
    this.previousChildren.clear()
  }

  update(evidence: LedgerEvidence, options: { silent?: boolean } = {}): LedgerResult {
    const plan = evidence.plan
    const latest = latestUserTask(evidence.messages)
    const taskKey = plan.path ?? (this.taskKey || latest)
    const explicitReset =
      Boolean(this.taskKey && latest && latest !== this.taskKey) &&
      /\b(new task|unrelated|start over|switch to|instead)\b/i.test(latest)
    const planChanged =
      this.taskKey !== "" &&
      ((Boolean(plan.path) && plan.path !== this.taskKey) || explicitReset)
    if (planChanged) {
      this.units.clear()
      this.risks = []
      for (const key of [...this.emitted]) {
        if (key.startsWith("unit-") || key.startsWith("risk:")) this.emitted.delete(key)
      }
    }
    if (taskKey) this.taskKey = taskKey

    const key = evidenceFingerprint(evidence)
    if (key !== this.evidenceKey) {
      this.evidenceKey = key
      this.ensureUnits(plan.units)
      this.applyMessages(evidence)
      this.applyCommits(evidence)
      this.applyChildren(evidence)
      this.applyPlanStatus(plan.units)
      this.applyRisks(evidence)
      this.retireRisks(evidence)
      this.applyDisproved(evidence)
    }
    this.applySteps(evidence)

    const milestones = options.silent ? [] : this.buildMilestones(evidence)
    if (options.silent) this.rememberMilestones(evidence)

    const brief = this.buildBrief(evidence)
    return {
      brief,
      milestones,
      notices: this.buildNotices(evidence),
      units: [...this.units.values()],
      risks: this.risks.map((risk) => ({ ...risk })),
    }
  }

  private ensureUnits(units: PlanUnit[]): void {
    const seen = new Set<string>()
    for (const unit of units) {
      seen.add(unit.id)
      const existing = this.units.get(unit.id)
      if (existing) {
        existing.label = unitLabel(unit)
        existing.files = [...unit.files]
        continue
      }
      this.units.set(unit.id, {
        id: unit.id,
        label: unitLabel(unit),
        status: "pending",
        startedAt: 0,
        lastActivityAt: 0,
        source: "plan",
        commit: null,
        note: "",
        files: [...unit.files],
        disproved: false,
      })
    }
    for (const id of this.units.keys()) {
      if (!seen.has(id)) this.units.delete(id)
    }
  }

  private start(id: string, at: number, source: string): void {
    const unit = this.units.get(id)
    if (!unit || unit.status === "landed") return
    if (unit.disproved) return
    if (unit.status === "pending" || unit.status === "reported") {
      unit.status = "in-flight"
      unit.startedAt = unit.startedAt || at
      unit.lastActivityAt = Math.max(unit.lastActivityAt, at)
      unit.source = source
    }
  }

  private report(id: string, at: number, source: string, note = ""): void {
    const unit = this.units.get(id)
    if (!unit || unit.status === "landed") return
    unit.status = "reported"
    unit.startedAt = unit.startedAt || at
    unit.lastActivityAt = Math.max(unit.lastActivityAt, at)
    unit.source = source
    if (note) unit.note = note
  }

  private land(id: string, at: number, commit: string | null, source: string): void {
    const unit = this.units.get(id)
    if (!unit) return
    unit.status = "landed"
    unit.startedAt = unit.startedAt || at
    unit.lastActivityAt = Math.max(unit.lastActivityAt, at)
    unit.commit = commit
    unit.note = ""
    unit.source = source
  }

  private applyChildren(evidence: LedgerEvidence): void {
    for (const child of evidence.children) {
      if (!child.unit) continue
      if (child.settled) {
        const unit = this.units.get(child.unit)
        if (
          unit &&
          unit.status !== "landed" &&
          unit.status !== "reported" &&
          unit.lastActivityAt <= child.startedAt
        ) {
          unit.status = "reported"
          unit.startedAt = unit.startedAt || child.startedAt
          unit.lastActivityAt = Math.max(unit.lastActivityAt, child.startedAt)
          unit.source = "child"
        }
      } else {
        this.start(child.unit, child.startedAt, "child")
      }
    }
  }

  private applySteps(evidence: LedgerEvidence): void {
    for (const step of evidence.steps) {
      const key = `${step.outcome}:${step.commandKind ?? ""}:${step.files.join(",")}:${step.paths.join(",")}`
      if (this.stepKeys.get(step.id) === key) continue
      this.stepKeys.set(step.id, key)
      if (step.delegated) continue
      if (step.files.length > 0) {
        for (const unit of this.units.values()) {
          if (filesMatch(step.files, unit.files).length > 0) {
            this.start(unit.id, step.at, "step")
          }
        }
      }
      if (step.commandKind === "test" && step.outcome === "passed" && step.paths.length > 0) {
        const planUnits = evidence.plan.units
        for (const id of unitsForSuite(step.paths, planUnits)) {
          this.land(id, step.at, null, "suite")
        }
      }
    }
  }

  private applyMessages(evidence: LedgerEvidence): void {
    for (const message of evidence.messages) {
      if (message.role !== "assistant" && message.role !== "user" && message.role !== "synthetic") continue
      const text = message.text
      if (!text) continue
      for (const sentence of sentences(text)) {
        const ids = unitsInText(sentence, evidence.plan.units)
        if (ids.length === 0) continue
        const lower = sentence.toLowerCase()
        const committed = /\bcommitted\b|\blanded\b|\bmerged\b/.test(lower)
        const negated = /\b(not|never|isn't|aren't|wasn't|weren't|won't|will not|yet to be|to be)\b[^.?!]{0,24}\b(committed|landed|merged)\b/.test(lower)
        const hash = sentence.match(/\b([0-9a-f]{7,40})\b/i)?.[1] ?? null
        const reported = /\b(done|complete|completed|finished|ready)\b/.test(lower)
        const working = /\b(working on|in flight|starting|resuming|implementing|now building)\b/.test(lower)
        for (const id of ids) {
          if (committed && !negated) {
            if (hash) this.land(id, message.at, hash, "context")
            else this.report(id, message.at, "context")
          } else if (working) this.start(id, message.at, "context")
          else if (reported && !negated) this.report(id, message.at, "context")
        }
      }
    }
  }

  private applyCommits(evidence: LedgerEvidence): void {
    for (const commit of evidence.commits) {
      if (commit.at < evidence.taskStart) continue
      const match = matchCommit(commit, evidence.plan.units)
      if (match.unit) {
        this.land(match.unit, commit.at, commit.hash, "commit")
        continue
      }
      for (const id of match.ambiguous) {
        this.report(id, commit.at, `commit:${commit.hash}`, `ambiguous commit ${commit.hash.slice(0, 7)}`)
      }
    }
  }

  private applyPlanStatus(units: PlanUnit[]): void {
    for (const unit of units) {
      if (!unit.done) continue
      const state = this.units.get(unit.id)
      if (state && state.status !== "landed") {
        state.status = "reported"
        state.source = "plan"
      }
    }
  }

  private applyRisks(evidence: LedgerEvidence): void {
    const found = new Map<string, { text: string; at: number }>()
    for (const message of evidence.messages) {
      if (message.role === "tool" || message.role === "idle" || message.role === "shell") continue
      for (const sentence of sentences(message.text)) {
        if (!RISK_WORDS.test(sentence)) continue
        if (/\b(no active risks|no risks)\b/i.test(sentence)) continue
        const key = sentence.toLowerCase()
        if (!found.has(key)) found.set(key, { text: sentence, at: message.at })
      }
    }
    for (const [key, entry] of found) {
      const sentence = entry.text
      const existing = this.risks.find((risk) => risk.id === `risk-${key}`)
      if (existing) {
        existing.text = sentence
        continue
      }
      const terms = textTerms(sentence).filter(
        (term) => !/^(the|and|for|with|from|that|this|because|which|sdk|path|case)$/.test(term),
      )
      this.risks.push({
        id: `risk-${key}`,
        text: sentence,
        terms,
        owners: riskOwners(sentence, evidence.plan.units),
        active: true,
        announced: false,
        kind: /\bblocker\b/i.test(sentence)
          ? "blocker"
          : /\b(decision|decided|trade-?off)\b/i.test(sentence)
            ? "decision"
            : "risk",
        firstAt: entry.at,
      })
    }
  }

  private retireRisks(evidence: LedgerEvidence): void {
    if (evidence.taskEnded) {
      for (const risk of this.risks) risk.active = false
      return
    }
    for (const risk of this.risks) {
      if (!risk.active) continue
      const owners = risk.owners.map((id) => this.units.get(id)).filter((unit): unit is UnitState => Boolean(unit))
      if (risk.owners.length > 0 && owners.length > 0 && owners.every((unit) => unit.status === "landed")) {
        risk.active = false
        continue
      }
      for (const message of evidence.messages) {
        if (message.at <= risk.firstAt) continue
        if (message.role === "tool" || message.role === "idle" || message.role === "shell") continue
        for (const sentence of sentences(message.text)) {
          const lower = sentence.toLowerCase()
          const shares = risk.terms.some((term) => lower.includes(term))
          if (!shares) continue
          const negated = /\b(no|without|not|never)\s+(a\s+)?(working path|workaround|fallback)\b/i.test(sentence)
          if (!negated && (WORKING_PATH.test(sentence) || RESOLUTION.test(sentence))) {
            risk.active = false
            break
          }
        }
        if (!risk.active) break
      }
    }
  }

  private applyDisproved(evidence: LedgerEvidence): void {
    for (const message of evidence.messages) {
      if (message.role !== "assistant" && message.role !== "user" && message.role !== "synthetic") continue
      for (const sentence of sentences(message.text)) {
        if (!DISPROVED.test(sentence)) continue
        const named = unitsInText(sentence, evidence.plan.units)
        if (named.length > 0) {
          for (const id of named) {
            const unit = this.units.get(id)
            if (unit && unit.status !== "landed") {
              unit.disproved = true
              unit.status = "pending"
            }
          }
          continue
        }
        const terms = textTerms(sentence, 4)
        for (const unit of this.units.values()) {
          if (unit.status === "landed") continue
          const haystack = unit.label.toLowerCase()
          if (terms.some((term) => haystack.includes(term))) {
            unit.disproved = true
            unit.status = "pending"
          }
        }
      }
    }
  }

  private buildBrief(evidence: LedgerEvidence): Brief {
    const revision = evidence.revision
    const units = [...this.units.values()]
    const landed = units.filter((unit) => unit.status === "landed")
    const reported = units.filter((unit) => unit.status === "reported")
    const inFlight = units.filter((unit) => unit.status === "in-flight" && !unit.disproved)

    const nowItems: BriefItem[] = inFlight
      .sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id))
      .map((unit) => ({
        id: unit.id,
        label: displayLabel(unit),
        status: "in-flight" as const,
        source: unit.source,
      }))
    let nowText: string
    if (nowItems.length > 0) {
      nowText = nowItems.map((item) => item.label).join(" · ")
    } else if (evidence.plan.units.length === 0 && latestUserTask(evidence.messages)) {
      nowText = latestUserTask(evidence.messages)
      nowItems.push({ id: "task", label: nowText, status: "in-flight", source: "context" })
    } else {
      nowText = "No active unit"
    }

    const doneItems: BriefItem[] = landed.map((unit) => ({
      id: unit.id,
      label: displayLabel(unit),
      status: "landed" as const,
      source: unit.commit ? `commit:${unit.commit}` : unit.source,
    }))
    for (const unit of reported) {
      doneItems.push({
        id: unit.id,
        label: displayLabel(unit),
        status: "reported",
        source: unit.source,
      })
    }
    let doneText: string
    if (evidence.plan.units.length > 0) {
      doneText = `${landed.length} of ${evidence.plan.units.length} units complete`
      if (reported.length > 0) doneText += ` · ${reported.length} reported`
    } else if (evidence.commits.length > 0) {
      doneText = `${evidence.commits.length} completed milestone${evidence.commits.length === 1 ? "" : "s"}`
      const commitItems = evidence.commits.slice(-10).map((commit) => ({
        id: commit.hash,
        label: commit.subject || commit.hash.slice(0, 7),
        status: "landed" as const,
        source: "commit",
      }))
      doneItems.push(...commitItems)
    } else {
      const suites = evidence.steps.filter(
        (step) => step.outcomeMode === "pass-fail" && step.outcome === "passed",
      )
      if (suites.length > 0) {
        doneText = `${suites.length} passing suite${suites.length === 1 ? "" : "s"}`
        for (const suite of suites.slice(-10)) {
          doneItems.push({
            id: `suite:${suite.id}`,
            label: suite.label,
            status: "landed",
            source: "suite",
          })
        }
      } else {
        const settled = evidence.children.filter((child) => child.settled)
        doneText = settled.length > 0 ? `${settled.length} completed delegation${settled.length === 1 ? "" : "s"}` : ""
        for (const child of settled) {
          doneItems.push({
            id: child.id,
            label: child.title,
            status: "landed",
            source: "child",
          })
        }
      }
    }
    if (doneItems.length === 0 && evidence.plan.units.length === 0) {
      doneText = "No completed work yet"
    } else if (doneItems.length > 0 && evidence.compactionBoundaryLabel) {
      doneText += ` · ${evidence.compactionBoundaryLabel}`
    }

    const activeRisks = this.risks.filter((risk) => risk.active)
    const riskItems: BriefItem[] = activeRisks.map((risk) => ({
      id: risk.id,
      label: risk.text,
      status: "active" as const,
      source: "context",
    }))
    const riskText =
      activeRisks.length === 0
        ? "No active risks"
        : activeRisks
            .slice(0, 2)
            .map((risk) => risk.text)
            .join(" · ")

    const nextUnit = this.nextUnit(evidence.plan.units)
    const nextStep = statedNextStep(evidence.messages)
    let nextText: string
    let nextItems: BriefItem[]
    if (nextUnit) {
      nextText = unitLabel(nextUnit)
      nextItems = [
        {
          id: nextUnit.id,
          label: nextText,
          status: "pending",
          source: evidence.plan.path ? "plan" : "context",
        },
      ]
    } else if (nextStep) {
      nextText = nextStep
      nextItems = [{ id: "next-step", label: nextStep, status: "pending", source: "context" }]
    } else {
      nextText = "No next step known"
      nextItems = []
    }

    return {
      now: this.makeField(nowText, nowItems, revision, evidence, inFlight.length === 0 && nowItems.length === 0),
      done: this.makeField(doneText, doneItems, revision, evidence, doneItems.length === 0),
      risk: this.makeField(riskText, riskItems, revision, evidence, activeRisks.length === 0),
      next: this.makeField(nextText, nextItems, revision, evidence, nextItems.length === 0),
    }
  }

  private nextUnit(units: PlanUnit[]): PlanUnit | null {
    for (const unit of units) {
      if (unit.done) continue
      const state = this.units.get(unit.id)
      if (!state || state.disproved) continue
      if (state.status === "pending") return unit
    }
    return null
  }

  private makeField(
    text: string,
    items: BriefItem[],
    revision: number,
    evidence: LedgerEvidence,
    isEmpty: boolean,
  ): BriefField {
    const sources: string[] = []
    if (evidence.plan.path) sources.push(`plan:${evidence.plan.path}`)
    if (evidence.compactionBoundaryLabel) sources.push("compaction")
    for (const item of items) sources.push(`${item.source}:${item.id}`)
    return field(text, items, {
      evidenceRevision: revision,
      sources: [...new Set(sources)],
      mode: isEmpty ? "empty" : "deterministic",
    })
  }

  private buildNotices(evidence: LedgerEvidence): FeedNotice[] {
    const notices: FeedNotice[] = []
    if (evidence.compactionBoundaryLabel) {
      notices.push({
        id: "truncation",
        kind: "truncation",
        text: "Session context starts at a compaction boundary; earlier caveats come from the plan and commits.",
      })
    }
    if (evidence.plan.notice) {
      notices.push({ id: "degraded-plan", kind: "degraded", text: evidence.plan.notice })
    }
    if (evidence.gitNotice) {
      notices.push({ id: "degraded-git", kind: "degraded", text: evidence.gitNotice })
    }
    return notices
  }

  private milestone(
    key: string,
    evidence: LedgerEvidence,
    kind: FeedMilestone["kind"],
    label: string,
    unit: string | null,
    outcome: string,
    at = evidence.now,
  ): FeedMilestone {
    return {
      id: `${key}:${++this.sequence}`,
      revision: evidence.revision,
      at,
      kind,
      label,
      unit,
      outcome,
      items: [],
    }
  }

  private rememberMilestones(evidence: LedgerEvidence): void {
    for (const unit of this.units.values()) {
      if (unit.status === "in-flight") this.emitted.add(`unit-start:${unit.id}`)
      if (unit.status === "landed") this.emitted.add(`unit-done:${unit.id}`)
    }
    for (const risk of this.risks) {
      if (risk.active) risk.announced = true
    }
    for (const commit of evidence.commits) this.emitted.add(`commit:${commit.hash}`)
    for (const step of evidence.steps) {
      if (step.outcomeMode === "pass-fail" && (step.outcome === "passed" || step.outcome === "failed")) {
        this.emitted.add(`suite:${step.id}`)
      }
    }
    for (const child of evidence.children) this.previousChildren.set(child.id, child.settled)
  }

  private buildMilestones(evidence: LedgerEvidence): FeedMilestone[] {
    const milestones: FeedMilestone[] = []
    for (const unit of this.units.values()) {
      if (unit.status === "in-flight") {
        const key = `unit-start:${unit.id}`
        if (!this.emitted.has(key)) {
          this.emitted.add(key)
          milestones.push(
            this.milestone(key, evidence, "unit-start", unit.label, unit.id, "started", unit.startedAt),
          )
        }
      }
      if (unit.status === "landed") {
        const key = `unit-done:${unit.id}`
        if (!this.emitted.has(key)) {
          this.emitted.add(key)
          milestones.push(
            this.milestone(key, evidence, "unit-done", unit.label, unit.id, "landed", unit.lastActivityAt),
          )
        }
      }
    }
    for (const risk of this.risks) {
      if (!risk.active || risk.announced) continue
      risk.announced = true
      milestones.push(
        this.milestone(
          `risk:${risk.id}`,
          evidence,
          risk.kind,
          risk.text,
          risk.owners[0] ?? null,
          "stated",
          risk.firstAt,
        ),
      )
    }
    for (const commit of evidence.commits) {
      const key = `commit:${commit.hash}`
      if (this.emitted.has(key)) continue
      this.emitted.add(key)
      milestones.push(
        this.milestone(
          key,
          evidence,
          "commit",
          commit.subject || commit.hash.slice(0, 7),
          null,
          "committed",
          commit.at,
        ),
      )
    }
    for (const step of evidence.steps) {
      if (step.outcomeMode !== "pass-fail") continue
      if (step.outcome !== "passed" && step.outcome !== "failed") continue
      const key = `suite:${step.id}`
      if (this.emitted.has(key)) continue
      this.emitted.add(key)
      milestones.push(
        this.milestone(key, evidence, "suite", step.label, null, step.outcome, step.at),
      )
    }
    for (const child of evidence.children) {
      const previous = this.previousChildren.get(child.id)
      const key = `delegate:${child.id}:${child.settled ? "finish" : "start"}`
      if (previous === undefined && !child.settled) {
        this.previousChildren.set(child.id, false)
        milestones.push(
          this.milestone(
            key,
            evidence,
            "delegate-start",
            child.title,
            child.unit,
            "started",
            child.startedAt,
          ),
        )
      } else if (previous === false && child.settled) {
        this.previousChildren.set(child.id, true)
        milestones.push(
          this.milestone(
            key,
            evidence,
            "delegate-finish",
            child.title,
            child.unit,
            "finished",
            child.startedAt,
          ),
        )
      } else {
        this.previousChildren.set(child.id, child.settled)
      }
    }
    return milestones
  }
}
