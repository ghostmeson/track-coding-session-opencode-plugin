---
title: PM-Level Progress Brief - Plan
type: feat
date: 2026-12-03
topic: pm-progress-brief
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
---

# PM-Level Progress Brief - Plan

## Goal Capsule

- **Objective:** A developer working in another window can glance at the monitor and get the update they would give a project manager: what is being built now, what has landed, what is risky or decided, and what comes next.
- **Means:** A deterministic evidence ledger feeds a four-field brief (Now, Done, Risk, Next) in the bottom live block, with completed milestones streaming above it (KTD1, KTD6).
- **Product authority:** The developer operating OpenCode.
- **Execution profile:** `code`
- **Stop conditions:** Stop and ask if a required source is missing and the four-field brief cannot distinguish an empty item from a truncated source; the brief must show a degradation marker rather than invent a fact. Stop and ask if the row budget would hide Risk or Next; that is a product decision.
- **Who finishes:** The implementing agent ships the plugin change; the developer runs the interactive smoke check against a live session.
- **Open blockers:** None.

---

## Product Contract

### Summary

Replace the single headline with a four-field project-manager brief: Now, Done, Risk, Next. The brief is built from the session's own work — its plan, progress statements, commits, and subagent results — and the model phrases facts the evidence already contains. Completed milestones stream above the live block; child tool calls collapse into the unit they serve.

### Problem Frame

The monitor answers "which tool ran" rather than "what are we building". In a live session, the dashboard shows a session title, one delegation line, and tool-level detail: `Running sed`, `Reading preview — 2 files`, and `Running tests — passed` for a grep. The session's own progress update — six of twelve units committed, the preview retrofit in flight, the AES-256 limitation, the extraction job next — never reaches the dashboard.

The cost is the glance. A developer working in another window wants the update a developer would give a project manager. They get a tool log instead, so they must open the transcript, reconstruct the current unit, and remember the caveat. The monitor cannot replace that glance until the brief carries the feature, the completed work, the risk, and the next step.

### Key Decisions

- K1. **The brief is evidence-first and model-phrased.** (session-settled: user-approved — chosen over model-first summarization and plan-only tracking: keeps caveats faithful and keeps the brief working when the model is unavailable.) Governs R7-R10.
- K2. **Four fixed fields in scan order: Now, Done, Risk, Next.** (session-settled: user-directed — chosen over Now+Risk only and a rolling paragraph: the four questions are answered in one glance.) Governs R1-R5.
- K3. **Risk is sticky for the life of the work it constrains.** (session-settled: user-directed — chosen over end-of-turn clearing and explicit-resolution-only: the caveat stays visible while its work is active and retires when that work moves on.) A caveat that constrains later units is promoted to the task; a unit-local caveat retires with its unit. Governs R4, R11.
- K4. **Milestones stream; tool calls collapse.** The default log carries unit starts and completions, commits, suite results, subagent outcomes, decisions, caveats, blockers, and attention-state transitions. Child tool calls do not print in the default log; the OpenCode TUI keeps that detail. Governs R12-R13, R15.
- K5. **The brief backfills on pin; the log does not.** Pinning reconstructs the current state from the post-compaction context, the active plan, and commits so the first screen is useful, while the log stays a live record. Governs R10, R14.
- K6. **Model failure is visible; a disabled model is normal.** A configured failure is announced once, and a null model is not treated as a failure. Governs R16, R20.
- K7. **Completed milestones stream once; the live block updates in place.** (session-settled: user-directed — chosen over full-screen redraws: the redraw was jarring.) Governs R14.
- K8. **Now lists every in-flight unit in start order.** (session-settled: user-directed — chosen over one primary plus a count and oldest-only: parallel work should be visible.) R21 caps the displayed list at the live block's height limit. Governs R2.
- K9. **Done lists every completed unit with the count.** (session-settled: user-directed — chosen over count plus the latest few and count only: the reader should see what landed without opening the log.) R21 shows the count and latest units instead at the live block's height limit. Governs R3.
- K10. **The latest session finding wins over the plan.** (session-settled: user-directed — chosen over plan-authoritative and showing the conflict: a disproved capability must not read as planned.) Governs R7.

### Requirements

**Brief content**

- R1. The dashboard's primary surface is a four-field brief labeled Now, Done, Risk, and Next, in that order, in the bottom live block; a long field wraps within the terminal width instead of being truncated.
- R2. Now names every feature, plan unit, or task the session is currently advancing, in the session's own vocabulary and in start order, and does not name a tool or a file operation; when no unit is active it shows "No active unit".
- R3. Done reports completed work for the current task: a unit count and every completed unit when a plan exists, otherwise the most recent completed milestones, including at least the latest one. A unit counts only when a commit or a passing suite result lands, a plan-only or narrative-only completion is marked reported, and an empty field shows "No completed work yet".
- R4. Risk shows active decisions, limitations, caveats, or blockers that affect the current work, including a caveat from an earlier unit that still constrains later units, in the session's own terms and with the consequence the session stated; an empty field shows "No active risks".
- R5. Next names the next planned unit or the session's stated next step; when none is known it shows "No next step known".
- R6. An actionable attention state — waiting for input, stalled, looping, execution failed or interrupted, disconnected, or ended — renders above the brief, and both stay visible; precedence governs position and emphasis, not replacement.

**Evidence and faithfulness**

- R7. The brief is grounded in the session's plan, assistant messages, commits, and subagent results; when those sources disagree, the session's latest finding wins over the plan. The model may phrase a field only from source spans it cites, and it may not introduce a fact those spans do not contain.
- R8. A caveat or decision keeps its stated strength: a limitation the session called impossible is not softened into a possibility, and a named affected case stays named. When a phrasing adds, drops, or weakens a fact, that field falls back to deterministic wording.
- R9. The active plan is the plan path the session references; if none is referenced, it is the most recently modified plan under the session location; if no single plan is identifiable, the brief uses the session's own milestones and stated task without inventing a unit count. When a plan is active, the brief tracks unit completion and the next unit, and a new plan or unrelated request resets Done and Risk while the log keeps prior milestones.
- R10. Pinning or reopening a session mid-run reconstructs the brief from the post-compaction context, the active plan, and commits, so the first screen shows where the work stands before new activity arrives. The deterministic fields render as soon as evidence is read, with a "Reading session..." placeholder until then; when the context begins at a compaction, the brief names that boundary as the truncation point.
- R11. The brief updates when the evidence changes — a unit starts or finishes, a caveat appears or resolves, the next step changes — rather than on every tool call or timer tick alone. Every evidence change renders the deterministic fields immediately; model phrasing replaces them asynchronously when it passes validation.

**Log and detail**

- R12. The default log appends project-manager milestones: unit started, unit completed, commit, test or build suite result, subagent started or finished, decision or caveat stated, blocker raised, and attention-state transitions.
- R13. Child-session tool activity collapses into the parent unit or delegation; it does not print as separate top-level log lines.
- R14. Completed milestones stream once into terminal scrollback and are never rewritten; the brief sits in the bottom live block with those milestones above it; the log begins at pin and does not replay earlier history; only the brief reconstructs past state.
- R15. Primary labels use feature and unit vocabulary; tool names and file paths do not appear in the default log. Tool detail stays available in the OpenCode TUI.

**Trustworthy state and classification**

- R16. The deterministic four-field brief renders on every evidence change without waiting for the model. When a configured model errors, times out, or returns unusable text, including text that fails the source-span check, the dashboard shows a one-time visible notice and keeps the deterministic brief; a null or absent model is a normal mode with no notice.
- R17. A command is classified by what it executes and what result it reports: a search or read never renders as a passing test, and success is claimed only when the action reports success.
- R18. Every model response and history read carries the evidence revision it was built from, and one older than the rendered revision is discarded. A response from a previous pin cannot overwrite the current pin's brief.
- R19. When the session has no plan and no stated feature, the brief says only what is known and does not invent a feature name.
- R20. The deterministic brief derives each field from named evidence: plan headings, child titles, and live step or file activity for Now and Next; commits and passing suite results for Done; and decision, caveat, limitation, or blocker sentences for Risk. A field it cannot derive shows a visible degradation marker.
- R21. The brief stays within the live block's height budget. When the combined Now and Done lists exceed it, Done shows the count and the latest completed units, Now shows the count and the earliest in-flight units, and the full lists remain in the brief and reappear when the terminal has room; Risk and Next stay visible.

### Key Flows

- F1. Pin a session already in progress
  - **Trigger:** The developer pins or reopens a dashboard for a session that is already working.
  - **Actors:** Developer, monitor, dashboard
  - **Steps:** The monitor reads the post-compaction context, the active plan, and commits, builds the deterministic fields, and renders them before new activity arrives.
  - **Outcome:** The first screen answers what is being built, what has landed, what is risky, and what comes next.
  - **Covers:** R1-R5, R7-R11
- F2. Work advances
  - **Trigger:** A unit or subagent starts, a unit completes, a commit lands, a suite passes or fails, or a subagent finishes.
  - **Actors:** Monitor, dashboard
  - **Steps:** The monitor updates Done, Risk, and Next, appends the milestone to the log, and updates Now to the units still in flight.
  - **Outcome:** The brief reflects the new state within a few seconds; the log keeps the milestone in scrollback.
  - **Covers:** R2-R5, R11-R13, R14
- F3. A caveat appears
  - **Trigger:** The session states a limitation, decision, or blocker that affects the current work.
  - **Actors:** Monitor, dashboard
  - **Steps:** The monitor adds the Risk line in the session's terms; the line stays while any unit it constrains is active or its task is active, and retires when every owner completes, the task ends, the session adds a working path, or the session resolves it.
  - **Outcome:** The caveat is visible on every glance, not only in the scrollback.
  - **Covers:** R4, R7, R8, R11
- F4. The brief model is unavailable
  - **Trigger:** A configured model errors, times out, or returns unusable text.
  - **Actors:** Monitor, dashboard
  - **Steps:** The dashboard shows a one-time notice and keeps the deterministic brief; model phrasing retries later without blocking updates.
  - **Outcome:** The brief remains useful and truthful.
  - **Covers:** R16, R20

### Acceptance Examples

- AE1. Mid-run pin on the archive session
  - **Covers:** R1-R5, R7-R10, R12, R13
  - **Given:** The Vita session is at U2 of 12, with U1 and U3-U7 committed; the plan expected AES-256 creation, but the session found the SDK's AES path is stubbed.
  - **When:** The developer pins it.
  - **Then:** The brief lists U2 as in flight, all six completed units by name, the AES-256 limitation as a risk, and the extraction job as next; child grep and read calls do not appear as top-level log lines.
- AE2. A search is not a test
  - **Covers:** R17
  - **Given:** A child session runs a shell command such as `grep ... tools/test/...`, where the path contains the word `test`.
  - **When:** The command completes.
  - **Then:** It is treated as a search, not as "Running tests", and it never reports "passed".
- AE3. A session without a plan
  - **Covers:** R9
  - **Given:** A session has no plan file and its messages state a task but no unit breakdown.
  - **When:** The developer pins it.
  - **Then:** Now names the stated task, Done lists known milestones without a fabricated count, and Next shows "No next step known".
- AE17. No plan and no stated feature
  - **Covers:** R19
  - **Given:** A session has no plan and no user or assistant message that states a feature.
  - **When:** The developer pins it.
  - **Then:** The brief shows only known facts, invents no feature name, and uses the empty-state values.
- AE4. Model unavailable
  - **Covers:** R16, R20
  - **Given:** The configured model returns an error.
  - **When:** The brief refreshes.
  - **Then:** A one-time notice says the brief model is unavailable, and the deterministic brief still shows the four fields from named evidence; a field it cannot derive shows a visible degradation marker.
- AE5. Risk resolves
  - **Covers:** R4, R11
  - **Given:** A risk line says a capability is unavailable.
  - **When:** The last unit the risk constrains completes, the session adds a working path, or the task ends.
  - **Then:** The risk line is removed or replaced; it does not linger after it stops being true.
- AE6. Retarget
  - **Covers:** R18
  - **Given:** A dashboard shows session A's brief.
  - **When:** The developer pins session B and a late response from A arrives.
  - **Then:** The brief stays on B and the late A response is ignored.
- AE7. Waiting beats the brief
  - **Covers:** R6
  - **Given:** A permission request is pending while the brief shows a working state.
  - **When:** The dashboard renders.
  - **Then:** The waiting state and its request render above the still-visible brief.
- AE8. Parallel units
  - **Covers:** R2
  - **Given:** U2, U8, and U9 are in flight at the same time.
  - **When:** The brief renders.
  - **Then:** Now lists all three in start order.
- AE9. A caveat outlives its unit
  - **Covers:** R4, R11
  - **Given:** U2 stated the AES-256 limitation, U2 completes, and later units still depend on AES-256.
  - **When:** The brief renders.
  - **Then:** The Risk line stays until the last dependent unit completes, the session adds a working path, the task ends, or the session resolves it.
- AE10. Unlanded unit
  - **Covers:** R3
  - **Given:** A unit is marked complete in the plan before its commit lands.
  - **When:** The brief renders.
  - **Then:** Done marks it reported, not done.
- AE11. Completion before the compaction boundary
  - **Covers:** R10
  - **Given:** A completed unit predates the post-compaction context but is recorded in the plan and a commit.
  - **When:** The developer pins mid-run.
  - **Then:** The brief still lists that unit in Done, and the brief names the compaction boundary.
- AE12. New task resets the brief
  - **Covers:** R9, R11
  - **Given:** The session finishes one plan and starts an unrelated request.
  - **When:** The brief renders.
  - **Then:** Done and Risk reset to the new task, and the log keeps the prior milestones.
- AE13. Softened caveat
  - **Covers:** R7, R8
  - **Given:** The session calls a capability impossible and the model's draft says "limited" or adds an unsupported cause.
  - **When:** The brief renders.
  - **Then:** It keeps the stated impossibility and the named affected case, and drops the unsupported fact.
- AE14. Disabled model
  - **Covers:** R16, R20
  - **Given:** The model is set to null.
  - **When:** A milestone lands.
  - **Then:** The deterministic brief updates immediately with no failure notice.
- AE15. Out-of-order responses
  - **Covers:** R18
  - **Given:** Two model responses for the same pin arrive out of order.
  - **When:** The second, older response arrives.
  - **Then:** It is discarded and the newer brief stays.
- AE16. Short terminal
  - **Covers:** R21
  - **Given:** The brief's Now and Done lists exceed the live block's height budget.
  - **When:** The brief renders on a short terminal.
  - **Then:** Risk and Next stay visible, Done shows the count and latest completed units, Now shows the count and earliest in-flight units, and the full lists remain in the brief and reappear when the terminal has room.

### Success Criteria

- On the Vita session mid-run, a glance within five seconds of pin names the current unit, the completed count, the AES-256 limitation, and the next unit.
- Backfill includes every completed unit recorded in the plan or commits and every active caveat present in the context or compaction summary; a missing pre-compaction caveat is represented by the boundary notice.
- A caveat that constrains later units remains visible after the unit where it surfaced completes.
- The first screen appears within five seconds of pin with a "Reading session..." placeholder; the completed brief follows as soon as evidence is read.
- On a short terminal, Risk and Next remain visible when Now and Done exceed the height budget.
- When several units run at once, Now lists all of them; Done lists every completed unit by name.
- The AES-256 limitation is visible in the brief, not only in scrollback.
- The default log contains no child tool calls and no search or read shown as a passing test.
- A reader who has not seen the transcript can state what is being built, what has landed, what is risky, and what comes next.
- The brief remains useful when the configured model is unavailable.

### Scope Boundaries

**Deferred for later**

- A durable journal across watch periods; the brief backfills from the session's own history, not from stored monitor state.
- Project-management integrations such as Jira or Linear.
- Comparing multiple sessions side by side.
- A model-picker UI or automatic fallback across providers.
- A verbose mode in the dashboard; tool detail stays in the OpenCode TUI.

**Outside this product's identity**

- Editing, approving, interrupting, or steering the watched session.
- A full transcript reader or chat client inside the dashboard.
- Replacing the OpenCode TUI.

### Dependencies / Assumptions

- The monitor can read the post-compaction session context, project plan files, and commits without new write access; a compaction boundary is named in the brief.
- CE-style plan units appear as predictable headings when a plan exists; the active plan is re-resolved when the referenced file changes or the session starts a new task, and the brief falls back to milestones when no single plan is identifiable.
- The configured model may be unavailable; the deterministic brief is the required baseline, not a temporary fallback. A null model is a normal mode.
- Child sessions remain discoverable through the existing session listing.

### Sources / Research

- `src/dashboard/stream.ts` and `src/dashboard/format.ts` show the current headline/badge/attention block and the live/log split.
- `src/monitor/tool-classifier.ts` holds the command-family regexes and the label vocabulary that currently produce tool-level narration.
- `src/monitor/headline.ts` and `src/monitor/prompt.ts` hold the single-line headline prompt, 60-second cap, and title fallback.
- `src/monitor/observer.ts` holds the event handling, the 140-character last-assistant-line capture, and child-session adoption.
- `src/rpc.ts` defines the current feed snapshot and step fields.
- The live Vita session on 2026-12-03 produced the comparison in AE1: the session's own update named six committed units, U2 in flight, the AES-256 limitation, and U8 next; the dashboard showed the session title and tool-level lines.

---

## Planning Contract

Product Contract preservation: changed R10, R20, R21, AE3, AE9, AE11, AE16, added AE17, and the backfill success criterion — clarified the available history source and the short-terminal full-list location with the user; no other product scope changed.

### Key Technical Decisions

- KTD1. **Evidence ledger with a separate milestone stream.** A deterministic ledger turns plan units, context, commits, and child results into the brief, while `milestones` is a live-only append stream and `steps` stays live activity. The brief owns the full Done and Now lists; the log never carries a pin-time snapshot. This keeps backfill out of the log and the brief auditable. Governs R3-R5, R7-R12, R14.
- KTD2. **History is post-compaction context plus plan and git backfill.** The plugin exposes `session.context`, not paged history. The ledger uses the compaction summary, the active plan, and `git log --name-only`; a compaction boundary becomes a named notice. Governs R9-R11.
- KTD3. **Unit attribution by child title, commit files, and plan headings.** Child titles and the parent task input carry `U<N>`; commits match by changed files and title tokens; plan headings provide the unit list; live step and file activity starts a parent-worked unit. A unit counts once, a child claim is reported rather than landed, and a renamed child keeps its original mapping. Governs R2, R3, R7, R12.
- KTD4. **Child sessions settle on explicit terminal signals.** A delegation settles on execution end together with an idle signal whose background list is empty, on deletion, or on a synthetic background result; title, agent, and unit are preserved, and an unsettled delegation is never printed as done. Governs R12, R13.
- KTD5. **Model phrasing is per-field and source-checked.** The model receives the deterministic fields and evidence IDs, returns JSON, and a validator checks clause-level coverage in both directions, including added causes and dropped affected cases; per-field fallback, a one-time notice on validation failure, a timeout, and one in-flight call keep it safe. Governs R7, R8, R11, R16, R18, R20.
- KTD6. **The brief lives in the bottom live block with a row budget.** The log streams above; the brief wraps within the width, compacts Done and Now first when rows run out, and keeps the full lists so a taller terminal reveals them. Governs R1-R5, R14, R21.
- KTD7. **Milestone-only log and truthful command outcomes.** The default log prints milestones, child tool calls collapse, command classification uses the executable, and outcomes come from the command's own result; a search never "passes". Governs R12-R17.
- KTD8. **Structured provenance in the feed.** Each brief field carries its mode, its own evidence revision, and source IDs, and the dashboard renders the same object the tests assert. Governs R1, R7, R18.

### Assumptions

- `session.context` is post-compaction and the plugin has no paged history. Older evidence comes from the plan, commits, and the compaction summary; a compaction boundary is named in the brief.
- The full Done and Now lists live in the brief; the log is a live milestone stream with no pin-time snapshot.
- The active plan is a CE-style markdown plan with `### U<N>.` headings, `**Files:**` lines, and a `Status:` line or checkbox for plan-only completion. A plan without parseable units falls back to milestones.
- `git` is available and the pin location is a working tree. Commit reads are read-only, bounded at the task start, capped, and time-limited.
- Child sessions are titled `Implement U<N> ...` or carry a unit in the parent task input. A child claim is narrative evidence, never a landing signal, and a renamed child keeps its original mapping.
- A parent-worked unit starts from live step or file activity that matches its `Files:`; a child's start comes from its title or the parent task input.
- The configured model may be unavailable, and a null model is a normal mode. The deterministic brief is the baseline.
- The terminal is at least 20 rows tall. The row budget reserves the attention line and footer, and compacts Done and Now before Risk and Next.
- A brief field shows an empty state when its named evidence was read and has no active item; a degradation marker appears only when a required source is missing or truncated; the four fields always render.
- The five-second goal measures first paint; the TUI opens the dashboard before evidence reads finish.

### High-Level Technical Design

The evidence flows from four read-only sources into one ledger, then into a deterministic brief and a live milestone stream. The model is an asynchronous phrasing step on the same evidence, never the source of a fact.

```mermaid
flowchart TB
  EV[Session events] --> OBS[Observer]
  CTX[session.context] --> OBS
  PLAN[Active plan] --> LEDGER[Work ledger]
  GIT[git log] --> LEDGER
  CHILD[Child sessions] --> OBS
  OBS --> LEDGER
  LEDGER --> DET[Deterministic brief]
  DET --> FEED[Feed brief]
  DET --> MODEL[Brief model]
  MODEL --> VAL[Source validator]
  VAL --> FEED
  LEDGER --> MS[Live milestones]
  FEED --> UI[Streaming dashboard]
  MS --> UI
```

A plan unit moves through a small lifecycle. Only a commit or a passing suite moves it to landed; a narrative claim moves it to reported. A new task resets the open states, while the log keeps its milestones.

```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> InFlight: unit starts
  InFlight --> Reported: parent or child says done
  InFlight --> Landed: commit or passing suite
  Reported --> Landed: commit or passing suite
  Reported --> InFlight: child resumes
  InFlight --> Pending: task reset
  Reported --> Pending: task reset
```

### Alternative Approaches Considered

- **Model-first summarizer.** Rejected because a fluent model can soften the AES-256 caveat, the configured model is unavailable, and every field would lose its evidence trail.
- **Paged client history.** Rejected because the plugin domain exposes only `session.context`; a second client connection would add a failure mode without guaranteeing pre-compaction coverage. Plan and git backfill cover the durable evidence.
- **Headline plus a separate brief.** Rejected because two primary surfaces drift; the `headline` field is removed and the brief owns the display.

### Risks & Dependencies

- Compaction can hide a caveat that was never written into the plan. The brief names the boundary; the plan risks a missing caveat on a mid-run pin and covers it with a fixture.
- Unit attribution can confuse two units that share files. A tie-break uses a unit ID or title in the commit subject, then an exclusive file match, then the plan status; an ambiguous commit leaves the unit reported and names the commit.
- A parent editing files not listed under a unit leaves Now incomplete; the plan-file format is the ceiling, and the brief says what it knows.
- Child idle semantics vary by execution path. The idle hook's background list is authoritative; a child with background work stays running, and a synthetic background result settles it.
- A model response can add, drop, or weaken a fact. The validator rejects the field, the deterministic value remains, and a validation failure produces the one-time notice.
- The feed schema is strict and the `revision` field is transport order. A per-field evidence revision prevents presence changes from invalidating a brief.
- A reopened dashboard can replay the feed's accumulated milestones. The dashboard prints only milestones created after its attach revision.
- A heavily delegated session can delay pin. The TUI opens the dashboard before evidence reads finish; direct children are read first, descendants page in after the first brief, and any cap is named.
- Full-suite results have no unit scope. A suite lands a unit only when its path arguments or the unit's test files identify the unit; otherwise it is a session milestone.

### Sequencing

Evidence sources first, then the ledger, brief writer, observer integration, dashboard, classifier, and verification. U1 defines the wire shape; U2 and U3 build the evidence; U4 and U5 make it live; U6 renders; U7 fixes command truth; U8 proves the result.

---

## Implementation Units

### U1. Brief and milestone feed contract

- **Goal:** Extend the feed with a structured four-field brief, a live-only milestone stream, and per-field evidence revisions.
- **Requirements:** R1, R3-R5, R7, R12, R14, R18, R20; AE1, AE4, AE11, AE15.
- **Dependencies:** None.
- **Files:** `src/rpc.ts`, `src/monitor/feed.ts`, `test/helpers/events.ts`, `test/rpc-contract.test.ts`, `scripts/demo-feed.ts`.
- **Approach:** Add a `brief` object with `now`, `done`, `risk`, and `next`; each field carries rendered text, a structured `items` array (unit ID, label, status, source), its own `evidenceRevision`, and source IDs. Add a shared `notices` array for model failure and truncation. Add `milestones` as a live-only array with `id`, `at`, `kind`, `label`, `unit`, `outcome`, and `items`; no milestone carries a pin-time snapshot. Remove the `headline` field. Update the strict feed schema, `emptyFeed`, factories, and the demo fixture.
- **Patterns to follow:** The strict `feedSchema` in `src/rpc.ts`; `emptyFeed` in `src/monitor/feed.ts`; `feed()` in `test/helpers/events.ts`.
- **Test scenarios:**
  - A feed with all brief fields and milestones validates; a missing required field fails.
  - An older field revision is discarded while a sibling field from the current revision stays.
  - Backfilled evidence appears only in the brief; `milestones` contains no pin snapshot.
  - A `reading` mode renders "Reading session..." and empty states appear only after a completed read.
  - The schema has no `headline` field.
- **Verification:** Schema tests and typecheck pass; the demo fixture renders the new shape.

### U2. Plan, context, commit, and child evidence

- **Goal:** Read the active plan, the post-compaction context, commits, and child identity through testable read-only adapters.
- **Requirements:** R7, R9-R11, R16; AE1, AE3, AE11, AE12, AE17.
- **Dependencies:** U1.
- **Files:** `src/monitor/work-plan.ts`, `src/monitor/history.ts`, `src/monitor/git-log.ts`, `src/monitor/child-registry.ts`, `test/work-plan.test.ts`, `test/history.test.ts`, `test/git-log.test.ts`, `test/child-registry.test.ts`.
- **Approach:** Resolve the active plan from `@docs/plans/...` or `Plan artifact: ...` in user, assistant, system, or synthetic text, and in user file attachments. Fall back to the newest plan only when it predates the task and recent activity names one of its units; otherwise fall back to milestones. Parse `### U<N>.` headings, `**Files:**` lines, and a `Status: done` line or checked box. Read `session.context` once, normalize user, assistant, tool, compaction, idle, and synthetic messages, and mark a leading compaction as the truncation boundary; parse `<background-result kind="subagent">` for the child result. Read `git log --name-only` bounded at the task start, with a capped count and timeout, returning hash, subject, at, and files. Preserve child title, agent, parent, and the unit from the parent task input; keep the mapping across `session.renamed`. Return the evidence revision captured at read start from every adapter.
- **Patterns to follow:** `src/monitor/pin.ts` storage seam; `src/launcher.ts` child-process usage; `test/helpers/events.ts` factories.
- **Test scenarios:**
  - A plan with U1-U3, Files, and a Status marker parses into ordered units; a missing Files line still yields a unit.
  - User, assistant, system, and attachment references select the plan; an unrelated newest plan falls back to milestones.
  - A context beginning with compaction reports the boundary; a synthetic background result maps to its child.
  - A pre-plan commit touching the unit's files is ignored; a failed git read returns a notice.
  - A child keeps title, agent, parent, and unit across a rename; the parent task input supplies the unit when the title does not.
  - A history read returns the evidence revision captured at its start.
- **Verification:** Unit tests cover the Vita plan shape, a two-plan repository, a synthetic child result, and a pre-plan commit.

### U3. Work ledger, unit attribution, and risk lifecycle

- **Goal:** Turn evidence into Now, Done, Risk, and Next with unit ownership, no double counting, and deterministic retirement.
- **Requirements:** R1-R5, R7-R9, R11, R19; AE1, AE3, AE5, AE8-AE12, AE17.
- **Dependencies:** U1, U2.
- **Files:** `src/monitor/work-ledger.ts`, `src/monitor/unit-matcher.ts`, `test/work-ledger.test.ts`, `test/unit-matcher.test.ts`, `test/fixtures/vita-archive.ts`.
- **Approach:** Keep unit state as pending, in-flight, reported, or landed. Start a unit from a child title or parent task input, from parent live step or file activity that matches its `Files:`, or from an assistant message naming the current unit. Land a unit only on a commit at or after the task start that matches its subject or files, or on a passing suite whose path arguments or test files identify the unit and whose start precedes the suite; a narrative or plan-only completion is reported. Count a unit once when parent and child both touch it; tie-break a shared-file commit by a unit ID or title in the subject, then an exclusive file match, then the plan status, and leave an ambiguous unit reported with the commit named. Derive risk owners from the units whose `Files:` or capability terms appear in the caveat sentence, reserve task scope for explicitly cross-cutting capabilities, and retire a risk when every owner lands, the task ends, the session states a working path, or the session resolves it. A session finding that names a unit or capability marks it disproved and removes it from Now and Next. Reset Done and Risk only when the active plan path changes or the user explicitly starts a new task; a related follow-up keeps them.
- **Patterns to follow:** `src/monitor/step-grouper.ts` stateful grouping; `src/monitor/attention.ts` precedence.
- **Test scenarios:**
  - A commit titled for the preview card touching `src/ui/preview.c` matches Vita U2 and counts once.
  - An assistant line `Vita U2 is committed (7e685e3)` matches Vita U2; a plain "Vita U2 done" marks it reported.
  - A plan `Status: done` line with no commit marks Vita U2 reported, not landed.
  - A parent editing a Vita U2 file enters Vita U2 in Now without a child.
  - A child `Implement Vita U8` enters Now; its finish marks Vita U8 reported; a later commit lands it.
  - A child with a generic title uses the parent task input and keeps that mapping after a rename.
  - Parent and child both touch Vita U2; Done counts Vita U2 once.
  - A shared-file commit tie-breaks to one unit or leaves both reported with the commit named.
  - A passing suite with Vita U8's test files lands Vita U8; a full suite with no unit scope leaves Done unchanged.
  - The AES-256 risk from Vita U2 remains while Vita U8 and Vita U9 are pending, retires when a working path is stated, and retires at task end.
  - A finding that the SDK AES path is stubbed removes a disproved AES unit from Next.
  - A new plan resets Done and Risk; a related follow-up on the same plan does not.
  - Vita U2, Vita U8, and Vita U9 in flight render in start order (Covers AE8); a no-plan, no-feature session invents no name (Covers AE17).
- **Verification:** The Vita fixture asserts Now, Done, Risk, and Next match AE1, AE5, AE8, AE9, AE10, and AE11.

### U4. Brief writer and clause-level validation

- **Goal:** Render the deterministic brief immediately and use the model only for phrasing that passes clause-level evidence checks.
- **Requirements:** R7, R8, R11, R16, R18, R20; AE4, AE13-AE15.
- **Dependencies:** U1, U3.
- **Files:** `src/monitor/brief.ts`, `src/monitor/brief-prompt.ts`, `src/config.ts`, `test/brief.test.ts`, `test/brief-prompt.test.ts`.
- **Approach:** Build an evidence digest with stable IDs from unit titles, commit subjects, context lines, and decision, caveat, limitation, or blocker sentences. Ask the model for per-field JSON with a per-sentence evidence citation, cap it at one in-flight call, debounce two seconds, cap the cadence at twenty seconds, and time out after eight seconds. Validate both directions: every cited ID exists, every named entity, number, unit ID, or causal connective in a sentence appears in its cited span, and every named affected case in the evidence survives. A field that adds a cause, drops a case, or weakens a caveat falls back to deterministic wording. A validation failure triggers the same one-time notice as an error or timeout. Capture the evidence revision at request time and discard stale responses. Reuse `headlineModel` and `headlineIntervalMs` as the brief model configuration and document the legacy name. A null model is normal.
- **Patterns to follow:** `src/monitor/headline.ts` cache and fallback; `src/monitor/prompt.ts` prompt shape.
- **Test scenarios:**
  - The deterministic brief shows six landed units and the AES risk.
  - A valid model response with cited IDs replaces each field and marks it model.
  - "Cannot" softened to "limited" falls back for Risk while Now keeps the model phrasing.
  - An added unsupported cause, a dropped second risk, an invented unit, or a missing evidence ID falls back and shows one notice.
  - A decision-only risk appears in the digest and the brief.
  - A null model makes no call and shows no notice.
  - A timeout or error shows one notice and keeps the deterministic brief.
  - A response built from an older revision is discarded; two rapid changes produce one in-flight call.
- **Verification:** Tests cover both-direction validation, per-field fallback, the one-time notice, null model, timeout, and revision races.

### U5. Observer integration, child lifecycle, and first paint

- **Goal:** Wire evidence, ledger, and brief into the observer; settle child sessions; open the dashboard before evidence reads finish.
- **Requirements:** R1-R12, R16, R18; AE1, AE6, AE7, AE9, AE12, AE14, AE15.
- **Dependencies:** U1-U4.
- **Files:** `src/monitor/observer.ts`, `src/index.ts`, `src/tui.ts`, `src/monitor/step-grouper.ts`, `test/observer.test.ts`, `test/plugin-setup.test.ts`, `test/child-lifecycle.test.ts`, `test/tui-commands.test.ts`.
- **Approach:** Extend the monitor dependencies with context, plan, git, and child readers. On watch, set the pin, emit a reading brief immediately, and build evidence and model phrasing asynchronously so the TUI can open the dashboard before the reads finish. Backfill goes into the brief only; milestones stay live. On assistant text, update the pinned session's evidence only; child text stays with the child. On tool results, keep the exit code, path arguments, and content so suite outcomes and unit ties are real. On child creation, preserve title, agent, parent, and the unit from the parent task input; keep the mapping across a rename. Settle a delegation only on execution end together with an idle signal whose background list is empty, on deletion, or on a synthetic background result; keep it running while background work remains, and move a resumed child's unit back to in-flight. Re-read evidence after a disconnect. Read direct children first, page descendants after the first brief, and name any cap. Stamp history, plan, and git reads with the pin generation and evidence revision, and discard results older than the current revision.
- **Patterns to follow:** The existing observer switch; `finishDelegation`; `trackChild`; `reconcileAfterDisconnect`; `src/tui.ts` watch and launch sequence.
- **Test scenarios:**
  - A watch returns a reading brief immediately; the full brief arrives after the reads; the TUI opens the dashboard before the reads finish.
  - A mid-run pin renders the brief from context, plan, and commits; no pin snapshot or per-unit backfill enters the log.
  - Execution success with a non-empty background list leaves the child running; an empty list settles it.
  - A synthetic background result settles the child; a spawn result does not.
  - Child failure, interruption, deletion, and reconnect each settle the delegation; a running child is never printed as done.
  - A resumed child moves its unit from reported back to in-flight.
  - Child narration cannot overwrite the parent's caveat or last line.
  - A slow history read from the previous pin is discarded after a retarget.
  - A 500-child session emits the parent brief before full discovery and names any omitted children.
- **Verification:** Observer, child-lifecycle, and TUI tests; the plugin setup fake includes `context` and the idle hook.

### U6. Dashboard brief, row budget, and live milestone log

- **Goal:** Render the brief in the bottom live block, wrap it, respect the row budget, and print only live milestones.
- **Requirements:** R1-R6, R12-R16, R20, R21; AE1, AE3, AE4, AE7, AE8, AE16.
- **Dependencies:** U1, U5.
- **Files:** `src/dashboard/stream.ts`, `src/dashboard/format.ts`, `src/dashboard/log.ts`, `src/dashboard/brief.ts`, `test/dashboard-format.test.tsx`, `test/dashboard-log.test.ts`, `test/dashboard-brief.test.ts`, `scripts/demo-feed.ts`.
- **Approach:** Format the brief as labeled lines from the structured `items`, wrap within the width, and apply a row budget of `rows - 1`; the footer and any attention line count inside it, and the brief gets the remainder. Compact Done and Now first; keep Risk and Next at full wrapped height; if Risk plus Next alone cannot fit, stop for the Goal Capsule's product decision. Render one leading status line above the brief that always carries the text badge and appends the attention or disconnected banner; remove the separate badge-plus-headline line and the current-detail section. Render "Reading session..." until the first evidence revision, empty states only after a completed read, and notices or degradation markers with a dedup key. Print live milestones only, after the dashboard's attach revision, so a close and reopen does not replay the feed's accumulated array. The live block and log contain no tool names or file paths.
- **Patterns to follow:** `writeLive` and `clearLive` in `src/dashboard/stream.ts`; `formatLogStep` in `src/dashboard/log.ts`; `formatFeed` in `src/dashboard/format.ts`.
- **Test scenarios:**
  - The four fields render with labels, structured items, and empty-state values.
  - A long Done list wraps, then compacts to count plus latest units at 20 rows; Risk and Next stay visible.
  - At 40 rows the full Done and Now lists reappear from the brief.
  - The status line shows the text badge once and carries attention or the disconnected banner above the brief.
  - Reading mode shows the placeholder; a completed read with no evidence shows empty states.
  - A model notice and a degradation marker render once and dedup.
  - A live milestone prints once; a close and reopen prints none of the earlier milestones; no pin snapshot exists.
  - The live block and log contain no child tool names, file paths, or current-detail line.
  - Resize re-renders the live block without rewriting scrollback.
- **Verification:** Dashboard tests and the demo cover working, waiting, stalled, looping, 20-row, 40-row, and reopen states.

### U7. Command classification and outcome truth

- **Goal:** Classify commands by executable, carry their outcome and path arguments, and never report a search as a passing test.
- **Requirements:** R12, R16, R17; AE2.
- **Dependencies:** U5.
- **Files:** `src/monitor/tool-classifier.ts`, `src/monitor/step-grouper.ts`, `test/tool-classifier.test.ts`, `test/step-grouper.test.ts`.
- **Approach:** Strip environment assignments and wrappers, read the executable, and match exact families: test, build, lint, install, commit, search, read, and generic command. Carry an outcome mode so a search or read never gets "passed" and a test or build reads success from the exit code. A commit reports "committed" with the hash when available. Expose the command's path arguments so a suite can tie to a unit. Use `id` for skill input.
- **Patterns to follow:** `src/monitor/tool-classifier.ts` categories; `successOutcome` in `src/monitor/step-grouper.ts`.
- **Test scenarios:**
  - `grep ... tools/test/...` is a search and never reports passed.
  - `sed -n` is a read; `bun test` is a test with pass/fail from exit.
  - `git commit` is a commit; `git status` is not.
  - `rg` is a search; `bun run demo` is a command; an unknown command keeps its token.
  - A test command's path arguments survive for unit attribution.
  - A skill call with `{ id }` loads.
- **Verification:** Classifier and grouper tests cover the observed grep bug, every family, and suite path arguments.

### U8. Verification, documentation, and smoke

- **Goal:** Prove the result end to end, update the public docs, and leave a clean manual smoke check.
- **Requirements:** All Product Contract requirements and acceptance examples.
- **Dependencies:** U1-U7.
- **Files:** `README.md`, `test/integration-brief.test.ts`, `test/fixtures/vita-archive.ts`, `scripts/demo-feed.ts`.
- **Approach:** Add an integration fixture with a twelve-unit plan, six landed commits, Vita U2 in flight, the AES-256 caveat, a child session, a plan-only reported unit, a shared-file commit, a full suite with no unit scope, and a resumed child. Assert the brief, the live milestone log, the absence of a pin snapshot and child tool lines, the row budget, the model fallback, the boundary notice, and the no-plan/no-feature case. Add a close-and-reopen case and a first-paint timing check from the watch call to the dashboard's reading brief. Update the README with the brief fields, full lists in the brief, null-model behavior, row budget, legacy model option, and the new test count. Record the manual smoke steps.
- **Patterns to follow:** Existing README development gates; `scripts/demo-feed.ts`.
- **Test scenarios:**
  - The fixture yields Now Vita U2, Done six units, Risk AES-256, Next Vita U8, and no child tool lines (Covers AE1, AE9, AE10, AE11).
  - Vita U2, Vita U8, and Vita U9 in flight render in start order (Covers AE8).
  - The plan-only unit is reported, not counted; the boundary notice is visible.
  - A no-plan, no-feature session invents no name (Covers AE17).
  - A close and reopen prints none of the earlier milestones.
  - A 20-row terminal keeps Risk and Next; a 40-row terminal reveals the full lists.
  - A null model renders the same fields without a notice (Covers AE14).
  - The first paint with the reading placeholder arrives within five seconds of watch.
  - The demo renders every state.
- **Verification:** `bun test`, `bunx tsc --noEmit`, `bun run demo`, and the manual smoke check pass.

---

## Verification Contract

| Gate | Command | Applies | Done signal |
|---|---|---|---|
| Full test suite | `bun test` | All units | 0 failures; new coverage for brief, ledger, plan, history, child lifecycle, dashboard, and classifier |
| Typecheck | `bunx tsc --noEmit` | All units | Clean |
| Demo render | `bun run demo` | U1, U6, U8 | Working, waiting, stalled, looping, 20-row, 40-row, and reopen states render |
| Integration fixture | `bun test test/integration-brief.test.ts` | U8 | AE1, AE8, AE9, AE10, AE11, AE14, AE16, AE17 pass |
| First paint | TUI/observer test or manual smoke | U5, U8 | Reading placeholder on screen within five seconds of watch; full brief follows |
| Manual smoke | README smoke steps | U8 | The Vita session brief matches AE1; retarget, close/reopen, null model, 20-row, and 40-row behave as specified |

---

## Definition of Done

- Every Product Contract requirement is covered by a unit, a test scenario, or the manual smoke check, including R19 and AE8.
- A mid-run pin shows Now, Done, Risk, and Next from the post-compaction context, the plan, and commits without waiting for new events; a compaction boundary is named.
- A caveat that constrains later units stays visible after its unit completes and retires on every owner landing, a stated working path, the task end, or an explicit resolution.
- A running or idle child with background work is never printed as done; a child claim marks a unit reported, not landed; a synthetic background result and a resumed child are handled.
- A unit counts once even when parent and child both touch it; a shared-file commit ties to one unit or stays reported with the commit named.
- A parent-worked unit appears in Now from live file or step activity.
- The full Done and Now lists live in the brief and reappear when the terminal has room; the log is live-only and never replays a pin snapshot.
- The default log and live block print milestones only, with no child tool calls, tool names, or file paths.
- The brief renders on a 20-row terminal with Risk and Next visible.
- A null model and a configured model failure both leave a useful deterministic brief; a validation failure shows the one-time notice.
- The first screen appears with a reading placeholder within five seconds of watch; the completed brief follows.
- `bun test`, `bunx tsc --noEmit`, and `bun run demo` pass; the README and test count are current.
- Abandoned or superseded code from the old headline path is removed, not left in the diff.
