---
title: Session Progress Monitor - Plan
type: feat
date: 2026-12-03
topic: session-progress-monitor
artifact_contract: ce-unified-plan/v1
product_contract_source: ce-brainstorm
execution: code
deepened: 2026-12-03
---

# Session Progress Monitor - Plan

## Goal Capsule

- **Objective:** A developer can keep working in another app while a dedicated monitor window shows what one OpenCode session is building, what it just did, and whether it needs attention, without opening transcript items or keeping the session window visible.
- **Means:** A server-owned observer plus a standalone Ink dashboard over plugin RPC (KTD1, KTD6).
- **Product authority:** The developer operating OpenCode.
- **Stop conditions:** Stop and ask if the plugin API cannot open a terminal and the printed command fallback is unacceptable, if the standalone dashboard cannot run under the installed Bun/Node runtime, or if the v2.4.3 event schema cannot support the waiting, stall, and loop states.
- **Execution profile:** `code`
- **Who finishes:** The implementing agent completes the units; the developer installs the plugin and runs the manual smoke check.
- **Open blockers:** None.

---

## Product Contract

### Summary

A read-only monitor for one OpenCode session, opened as its own terminal window. A server-side observer turns raw activity into a model-written headline and an intent-level step timeline; the dashboard stays live while the session window is minimized or closed, and raises one native notification when the session waits for input, stalls, or repeats a failing action.

### Problem Frame

An OpenCode session reports thoughts, tool calls, and diffs at the same visual level. To work out what the agent is building, the developer opens each item, reads it, and holds the thread across dozens of entries. The transcript answers "what happened" but not "what is happening now" without that manual reconstruction.

The developer is often in another app entirely, such as Lightroom. A view tied to the session window only works when that window is visible and focused, and checking the transcript means leaving the work in front of them. A session that waits for permission, stalls, or retries the same failure can sit in that state until they switch back.

### Key Decisions

- **One watched session, one dedicated window.** The pin is global to the OpenCode instance; the dashboard is a standalone terminal window, not a panel inside the session. Governs R1, R2, R3.
- **One observer, shared by every dashboard window.** A single server-side observer owns collection, narration, and detection; dashboards render its state. Reopening or attaching another dashboard does not duplicate work or alerts. Governs R2, R13, R16.
- **Hybrid narration.** Steps come from deterministic session signals; only the feature-level headline uses a model. This keeps the story readable without continuous token spend. Governs R6, R7, R8.
- **Live view, not a journal.** The timeline covers the current watch period. A durable journal is a later upgrade, not a v1 requirement. Governs R9.
- **Conservative, deduplicated attention.** States come from deterministic signals, and each transition notifies once. False alarms would make the dashboard untrustworthy. Governs R10, R11, R12, R13, R14.
- **Read-only observer.** The monitor reports and alerts; it does not approve, interrupt, or steer the watched session. Governs R15.
- **Child work is visible.** Delegated activity counts as activity of the watched session, so a busy subagent does not look like a stall. Governs R18.

### Actors

- A1. Developer: pins and unpins the watched session, opens or closes the dashboard, and receives notifications.
- A2. Watched session: the coding agent under observation. It produces activity and receives no input from the monitor.
- A3. Monitor: the single server-side observer that turns session activity into feed state and attention alerts.
- A4. Dashboard: the standalone terminal window that renders the monitor's feed and raises notifications.

### Key Flows

- F1. Start monitoring
  - **Trigger:** The developer runs "Watch this session" inside the target session.
  - **Actors:** A1, A3, A4
  - **Steps:** The command pins the target; the monitor starts or retargets; the dashboard opens in a new terminal window. If a dashboard is already open, it switches to the new target instead of opening a second.
  - **Outcome:** The dashboard shows the watched session and keeps updating while the session window is minimized.
  - **Covers:** R1, R2, R3, R4

- F2. Follow the work
  - **Trigger:** The watched session produces new activity.
  - **Actors:** A2, A3, A4
  - **Steps:** The monitor reads the activity, groups it into an intent-level step, appends only when the activity changed, and refreshes the headline when the cap allows. The dashboard renders the updated state.
  - **Outcome:** The headline names the current feature; the timeline shows the recent path; the current step's elapsed time advances.
  - **Covers:** R5, R6, R7, R8, R9, R18

- F3. Raise attention
  - **Trigger:** The session starts waiting for input, looks stalled, or repeats a failing action.
  - **Actors:** A3, A4, A1
  - **Steps:** The monitor labels the state; the dashboard raises one notification for the transition when neither the session nor the dashboard is focused; the label holds until activity resumes or the condition clears.
  - **Outcome:** The developer is pulled in once, with enough context to decide what to do.
  - **Covers:** R10, R11, R12, R13, R14

- F4. Reopen the dashboard
  - **Trigger:** The developer closes the dashboard or restarts the TUI while a session remains pinned.
  - **Actors:** A1, A3, A4
  - **Steps:** The developer runs the reopen command or the printed shell command; the dashboard attaches to the pinned session and renders its current feed.
  - **Outcome:** Monitoring resumes without repinning the session.
  - **Covers:** R3, R4, R19

- F5. End the watch
  - **Trigger:** The developer runs "Stop watching", or the watched session ends or is removed.
  - **Actors:** A1, A3, A4
  - **Steps:** The feed is marked ended; the pin remains until the developer clears it or pins another session; live updates and alerts stop; the dashboard shows the ended state.
  - **Outcome:** No window shows a stale live indicator, and no further alerts fire.
  - **Covers:** R1, R16, R17

### Requirements

**Pin and launch**

- R1. The developer can start monitoring with a "Watch this session" command that pins the current session and opens the dashboard in a new terminal window; if the window cannot be opened, the command prints the exact command to run.
- R2. The pin is global and singular: one watched session for the whole OpenCode instance. If a dashboard is already open, starting a watch for another session retargets it instead of opening a second window.
- R3. The pin survives TUI restarts, and the dashboard can be reopened for the pinned session without repinning via an "Open monitor" command or the printed shell command.

**Dashboard surface**

- R4. The dashboard is a standalone terminal window, separate from the session window, and keeps updating while the session window is minimized or closed.
- R5. The dashboard names the watched session and shows a headline for the current feature or task, a state badge, and a chronological step timeline.
- R6. Timeline steps are intent-level groups: consecutive actions that serve the same purpose collapse into one step, and each step pairs a plain-language action with a dim file-path or command hint and a short outcome when the action produced one.
- R7. A step is appended only when the activity meaningfully changes; an unchanged stretch does not repeat a line, and the current step shows elapsed time.
- R8. The headline is model-written, capped at about one call a minute and only when new activity warrants it; when the model is unavailable, a deterministic headline is shown instead.
- R9. The timeline covers the current watch period and is not presented as a permanent or replayable record.

**Dashboard composition**

```mermaid
flowchart TB
  subgraph Dashboard["Standalone terminal dashboard"]
    H["Session label + headline — current feature or task"]
    B["Badge — working, idle, waiting, stalled, looping, or ended"]
    W["Attention line — pending request or agent's last line"]
    T["Timeline — intent-level steps, newest last; current step shows elapsed time"]
    F["Footer — watch hint, reopen hint, or session ended"]
  end
```

**Attention states**

- R10. The dashboard labels the session as waiting for input when a permission request or form is pending, or when the session is idle with the agent's turn complete; it shows a one-line summary of the request or the agent's last line.
- R11. The dashboard labels the session as stalled when it reports busy but produces no meaningful activity past a configurable threshold; a long-running command or an in-flight model call is shown as running.
- R12. The dashboard labels a loop when the session reaches the configured repetition count of identical failing actions; a single retry is not labelled a loop.
- R13. Each actionable state raises one native notification per transition and does not notify again until the state resolves.
- R14. Notifications are suppressed while the developer is focused on the watched session or the dashboard, and fire when attention is elsewhere.
- R15. The monitor is read-only: it never approves permissions, interrupts, or sends prompts to the watched session.

**Lifecycle**

- R16. When the watched session ends or is removed, the dashboard shows it as ended and stops live updates and alerts.
- R17. When no session is pinned, the dashboard shows a short empty state with the "Watch this session" hint.
- R18. Activity in child sessions counts as activity of the watched session and is attributed as delegated work.
- R19. Closing the dashboard stops its alerts but keeps the pin; reopening restores the feed and alerts.
- R20. The dashboard shows when it has lost its connection to the monitor and stops presenting the last feed as live.

### Acceptance Examples

- AE1. Start from the session
  - **Covers:** R1, R4, R5
  - **Given:** The developer is in session S1.
  - **When:** They run "Watch this session".
  - **Then:** A new terminal window opens with S1's dashboard, and minimizing S1 does not stop the updates.

- AE2. Retarget the open dashboard
  - **Covers:** R2
  - **Given:** A dashboard is open for session S1.
  - **When:** The developer runs "Watch this session" in S2.
  - **Then:** The same dashboard switches to S2, and no second window opens.

- AE3. Reopen after closing
  - **Covers:** R3, R19
  - **Given:** The dashboard is closed and S1 remains pinned.
  - **When:** The dashboard is closed, then reopened with the reopen command.
  - **Then:** Alerts stop while it is closed. On reopen, the dashboard shows S1's current feed and alerts resume, without repinning.

- AE4. Quiet stretch
  - **Covers:** R7, R8
  - **Given:** The agent spends four minutes editing one file.
  - **When:** No meaningful activity change occurs.
  - **Then:** The timeline does not append repeated lines, the current step's elapsed time advances, and the headline refreshes at most once.

- AE5. Waiting and focus
  - **Covers:** R10, R13, R14
  - **Given:** A permission request is pending, or the agent has just finished a turn.
  - **When:** The monitor evaluates whether to notify.
  - **Then:** The dashboard shows a one-line summary of the request or the agent's last line. It fires one notification only if neither the session nor the dashboard is focused. If either is focused, the badge updates without a notification. No further notification fires until the session becomes busy again.

- AE6. Long command versus stall
  - **Covers:** R11
  - **Given:** A test command runs for three minutes.
  - **When:** The monitor evaluates the session state.
  - **Then:** The dashboard shows "Running tests", not "Stalled". If the session reports busy but produces no meaningful activity past the threshold, the dashboard shows "Stalled" and notifies once.

- AE7. Repeated failure
  - **Covers:** R12, R13
  - **Given:** The same failing command runs with identical arguments three times.
  - **When:** The configured repetition count is reached.
  - **Then:** The dashboard labels a loop and notifies once. A single failure followed by a different action does not produce a loop label.

- AE8. Session ends
  - **Covers:** R16
  - **Given:** The watched session is removed.
  - **When:** The monitor observes the removal.
  - **Then:** The dashboard shows the session as ended, live updates stop, and no further alerts fire.

- AE9. No pin
  - **Covers:** R17
  - **Given:** No session is pinned.
  - **When:** The dashboard opens.
  - **Then:** It shows the empty state and the watch hint instead of a stale feed.

- AE10. Child session works
  - **Covers:** R18
  - **Given:** A subagent works on a delegated task for several minutes.
  - **When:** The parent session itself produces no new messages.
  - **Then:** The dashboard keeps showing activity attributed as delegated work, not a stall.

- AE11. Intent-level steps
  - **Covers:** R6
  - **Given:** The agent reads three files in the archive module, edits two of them, and runs the archive tests.
  - **When:** The monitor builds the timeline.
  - **Then:** It shows one step for reading the module (3 files), one for writing the archive logic, and one for running the tests (failed), not six separate lines.

- AE12. Monitor disconnects
  - **Covers:** R20
  - **Given:** The dashboard is open and receiving updates.
  - **When:** The connection to the monitor drops.
  - **Then:** The dashboard shows a disconnected state and stops presenting the last feed as live.

### Success Criteria

- From the dashboard, while working in another app, the developer can answer "what is being built, what changed recently, and does it need me" in one glance.
- The dashboard stays live when the session window is minimized or closed.
- The timeline is complete enough that the developer trusts it instead of falling back to the raw transcript.
- No duplicate alerts, and headline spend stays bounded.

### Scope Boundaries

**Deferred for later**

- A floating desktop app window or an always-on-top monitor.
- An in-TUI panel alongside the session.
- A durable journal with replay after a restart.
- Watching multiple sessions side by side.
- Interactive controls beyond the read-only monitor.
- Expandable steps that reveal the raw tool call, path, and result.
- Custom alert channels such as Slack, Telegram, or ntfy.
- Alerting without the dashboard window open.
- Remote or browser viewing.
- Post-run analytics, cost dashboards, and historical search.

**Outside this product's identity**

- A replacement for the session transcript or a debugging console. The monitor gives a glanceable account of progress; it does not reproduce the full record.
- A control plane for the agent. It observes and reports; it does not act on the session.

### Dependencies / Assumptions

- OpenCode V2 plugin APIs are available in the installed version (v2.4.3): server event subscription, session context reads, transient text generation, RPC events, TUI commands, and plugin storage.
- The plugin ships a standalone terminal entrypoint that connects to the same server; planning verifies the client or RPC path and the packaging.
- A TUI command can open a new terminal window on supported platforms. When it cannot, it prints the exact command.
- The dashboard can connect to the shared OpenCode server while the session TUI is minimized or closed.
- Native notifications can be raised from the dashboard process, and focus checks distinguish session focus, dashboard focus, and elsewhere.
- A small model is available for headlines. When it is not, the deterministic fallback keeps the dashboard useful.
- Headline generation uses the developer's configured model provider and a compact activity digest; it introduces no separate external service.
- Session data exposes enough signal to derive steps, waiting states, stalls, and repeated failures.
- Child-session relationships are discoverable from the session data.
- The stall threshold, loop count, headline model, terminal launch, and dashboard layout are configurable or decided during planning.

### Outstanding Questions

None. The technical questions deferred here are resolved in the Planning Contract: stall and loop thresholds, headline model selection, dashboard stack, terminal launch, and child-session attribution.

### Sources / Research

- OpenCode plugin overview: https://opencode.ai/docs/build/plugins
- Server plugin API, including events, sessions, generation, storage, and hooks: https://opencode.ai/docs/build/plugins/server
- TUI plugin API, including commands and session data: https://opencode.ai/docs/build/plugins/cli
- Plugin RPC methods and events: https://opencode.ai/docs/build/plugins/rpc
- OpenCode client and local service discovery: https://opencode.ai/docs/build/client
- OpenCode API schema for event types and message parts: https://opencode.ai/docs/openapi.json
- Installed runtime: OpenCode v2.4.3, Bun 1.3.14, Node v26.10.0 on macOS.
- The project directory is empty; no existing implementation or repository conventions constrain the design.

---

## Planning Contract

**Product Contract preservation:** unchanged in meaning. R12 and F5 were clarified to match AE7 and R16, and the dashboard composition gained an idle badge and attention line for R5 and R10; no IDs or scope changed.

### Key Technical Decisions

- KTD1. **Server-owned observer with an RPC event feed and a dashboard lease.** The server plugin owns event ingestion, narration, pin state, and attention detection; the dashboard is a client that attaches with a heartbeat and is the primary notifier while attached. This keeps one model bill and one alert stream while supporting a separate window and reconnects. Rejected a TUI-local observer because every open window would duplicate work, and a durable journal because it adds storage before the live view is proven. Governs R2, R13, R16.
- KTD2. **Event-driven ingestion with revisioned snapshot resync.** The observer subscribes to OpenCode's typed session events and exposes a `state()` snapshot carrying a monotonic feed revision. The dashboard subscribes before taking the snapshot, buffers events, then drops events at or below the snapshot revision. Subscriptions are live-only, so this closes both the connect and reconnect gaps. Rejected polling-only ingestion because it adds latency and loses tool boundaries, and event-only trust because a dropped subscriber would show stale state. Governs R5, R10, R11, R12, R20.
- KTD3. **Intent-level grouping over a 90-second inactivity gap.** Group consecutive tool actions by category, target area, and outcome, using `session.tool.*` and `session.step.ended.files`. A step stays open while actions continue; it flushes after 90 seconds without a matching action. This matches the confirmed step granularity without a model call per step. Rejected per-tool lines as transcript noise and model-per-step as cost and latency. Governs R6, R7.
- KTD4. **Configured small model for the headline, deterministic otherwise.** Use `ctx.experimental.generate.text` with a model named in plugin options, a 60-second cap, digest caching, and a deterministic fallback. The timeline remains the evidence; the headline is a summary. Rejected the session's main model for cost and deterministic-only narration for losing feature-level naming. Governs R8.
- KTD5. **Pin in plugin storage, feed in memory.** The pin survives TUI restarts; the feed is live-only and resets with the observer. This is the smallest shape consistent with R3 and R9. Rejected TUI storage because the pin must remain available when the TUI is closed, and a durable feed because it is out of scope. Governs R3, R9.
- KTD6. **Ink for the standalone dashboard.** OpenTUI stays in the TUI part where OpenCode supplies the renderer. Ink gives the separate process a small, stable terminal UI without coupling it to OpenTUI's renderer lifecycle. Rejected OpenTUI for the separate process because of renderer lifecycle coupling and a plain ANSI loop because scrolling and focus would be hand-built. Governs R4, R5.
- KTD7. **Platform launcher with a printed-command fallback.** Open a new Terminal or iTerm window on macOS; elsewhere, print the exact command and show it in a toast. Terminal automation is best-effort, never a hard dependency. Rejected requiring a manual command as friction and hard-coding one terminal app as brittle. Governs R1.
- KTD8. **Focus-aware, transition-deduped alerts.** The TUI reports the active session route for identity and, separately, whether its terminal has focus; the dashboard reports its own focus best-effort. The observer suppresses an alert only on a positive focus signal from the watched session or the dashboard; an active route without terminal focus counts as elsewhere. Rejected always-notify as noise and panel-only as easy to miss while away. Governs R13, R14.
- KTD9. **Child-session activity folded into the parent feed.** Descendant sessions are watched as part of the pinned family and labelled as delegated work. A busy subagent stays visible as activity. Rejected separate subagent feeds as noise and ignoring children as false stalls. Governs R11, R18.

### High-Level Technical Design

The observer is the single writer. The TUI part only issues commands and reports route identity and terminal focus; the dashboard renders snapshots, reports focus, and raises native notifications.

```mermaid
flowchart LR
  TUI["TUI commands<br/>Watch / Open / Stop"] -->|"rpc: watch, unwatch, focus"| OBS["Server observer"]
  EV["OpenCode event stream"] --> OBS
  SESS["Session API<br/>get + context"] --> OBS
  MODEL["Small model<br/>generate.text"] -.->|"capped headline"| OBS
  STORE["Plugin storage"] <-->|"pin"| OBS
  OBS -->|"rpc: state, feed.updated, alert"| DASH["Ink dashboard<br/>separate terminal"]
  DASH -->|"attach, heartbeat, focus"| OBS
  DASH -->|"native notification"| OS["macOS / Linux notifier"]
```

Data moves through four stages: raw events are routed and filtered to the pinned family, the grouper turns tool actions into steps, the feed state combines steps with status and headline, and the dashboard receives snapshots and deltas.

```mermaid
flowchart LR
  A["Events + session context"] --> B["Route and filter<br/>pinned session family"]
  B --> C["Group tools into<br/>intent-level steps"]
  C --> D["Feed state<br/>status + headline + timeline"]
  D --> E["Dashboard snapshot<br/>and feed.updated"]
  D --> F["Attention policy<br/>alert or hold"]
  D --> G["Headline digest<br/>capped model call"]
```

The dashboard lifecycle distinguishes live, disconnected, ended, and empty states. The session state machine is separate and feeds the badge.

```mermaid
sequenceDiagram
  participant Dev
  participant TUI
  participant Obs
  participant Dash
  participant Model
  Dev->>TUI: Watch this session
  TUI->>Obs: watch(sessionID)
  Obs->>Obs: validate, pin, attach
  TUI->>Dash: spawn terminal
  Dash->>Obs: attach + state()
  Obs-->>Dash: feed snapshot
  Obs->>Model: headline digest
  Model-->>Obs: headline
  Obs-->>Dash: feed.updated
  Dash-->>Dev: render headline + timeline
  Obs-->>Dash: alert
  Dash-->>Dev: native notification
```

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Working: execution.started or tool event
  Working --> Waiting: execution succeeded and idle
  Working --> Waiting: permission asked or form created
  Waiting --> Working: permission replied or new prompt
  Working --> Stalled: no activity for threshold, no open tool
  Stalled --> Working: new event
  Working --> Looping: repeated identical failures
  Looping --> Working: different success or new turn
  Working --> Ended: session deleted
  Waiting --> Ended: session deleted
  Stalled --> Ended: session deleted
  Looping --> Ended: session deleted
```

When conditions overlap, ended is terminal and wins; otherwise waiting wins over looping, looping over stalled, and stalled over working. Idle applies only before the first activity; after an agent turn completes, the same posture reads as waiting. A loop that goes idle reads as waiting and mentions the loop in the attention line; a permission request during a loop reads as waiting.

U2 and U3 implement the observer boundary; U4, U5, and U6 implement the data stages; U7 and U8 implement the dashboard and command surfaces. KTD1 is the observer/client split; KTD2 is the resync path; KTD3 to KTD5 are the feed stages; KTD6 to KTD8 are the dashboard and alert surfaces; KTD9 is the child-session path.

### Assumptions

- The installed OpenCode v2.4.3 event schema matches the published event types used here; unknown events are ignored and logged.
- The TUI plugin can read the current session route and its terminal focus, and spawn a child process. If terminal focus is unreadable, the session is reported unfocused; if spawning is blocked, the fallback command is the supported path.
- The dashboard process can discover the shared local service through `@opencode/client/service`.
- The live-while-closed behavior requires the shared background service. With `--standalone`, closing the TUI stops the server and the dashboard shows disconnected.
- The pin records the session's location directory, and the dashboard passes it on RPC calls so a multi-project server addresses the right session.
- Ink runs under the installed Bun and Node runtimes. If it cannot, the view-model layer is renderer-independent and a minimal ANSI renderer is the fallback.
- The developer configures a headline model. Without one, the deterministic headline is the supported mode.
- Child-session parent IDs are available from session data and remain stable for the watch period.

### System-Wide Impact

- The observer adds one event subscription and one small-model call per minute at most, scoped to the pinned session family. Other sessions are filtered out.
- The monitor performs no session writes: no prompts, permission replies, interrupts, or approvals.
- One extra terminal process runs while the dashboard is open. The dashboard holds the watch-period timeline; each step is small.
- The pin lives in plugin storage. The dashboard holds the watch-period timeline; each step is small and the feed ends with the watch.

### Risks & Dependencies

| Risk | Mitigation | Units |
|---|---|---|
| Terminal automation differs across terminal apps | Support Terminal and iTerm on macOS first; print the exact command everywhere else | U8 |
| The TUI route or child-process spawn is unavailable | Read the documented active route first; if spawn is blocked, print the command; if the route is missing, require a session argument or add a picker | U8 |
| Terminal focus is not universally observable | The route identifies the session; suppression requires a positive terminal-focus signal. Unknown focus defaults to unfocused, so alerts fire. The dashboard uses last-input as a best-effort proxy. | U7, U8 |
| Dashboard presence can go stale after a crash | The attach lease expires after 30 seconds; the next Watch spawns a fresh dashboard | U2, U8 |
| The shared background service is disabled | Documented limitation: closing the TUI also stops the server, and the dashboard shows disconnected | U7 |
| `experimental.generate.text` changes or is unavailable | Guard the call, keep the deterministic fallback, pin the tested OpenCode version | U6 |
| Event subscriptions are live-only | `state()` resync on every dashboard connect and reconnect; feed reset is explicit | U3, U7 |
| Ink cannot run in the spawned environment | Keep the render model pure and swap the renderer; the data path does not change | U7 |
| Headline cost or latency surprises the user | Model is opt-in, capped at once a minute, and skipped when the digest is unchanged | U6 |
| The headline misnames the feature | The deterministic timeline remains the evidence; the headline is a summary and falls back deterministically on model failure | U6 |
| Child sessions are missed if created after the pin | Watch `session.created` and `session.forked`; resolve parent IDs on attach | U3 |
| Native notifications are denied by the OS | The badge still updates and the dashboard rings the terminal bell as a fallback | U7 |

### Deferred to Implementation

- Exact terminal-app detection beyond Terminal and iTerm.
- Exact Ink layout, spacing, and color palette.
- Exact headline prompt wording.
- Classification entries for tools beyond the common read, search, edit, command, delegate, skill, and plan tools.
- Packaging and npm publishing; the plan targets a local plugin install.

### Sequencing

U1 establishes the package. U2 adds the RPC and pin. U3 adds ingestion. U4, U5, and U6 build on the feed in that order. U7 consumes the feed. U8 wires the commands and launcher, then the manual smoke test closes the loop.

---

## Output Structure

```text
package.json
tsconfig.json
.gitignore
README.md
src/
  index.ts
  tui.tsx
  rpc.ts
  config.ts
  launcher.ts
  monitor/
    observer.ts
    event-router.ts
    feed.ts
    pin.ts
    step-grouper.ts
    tool-classifier.ts
    attention.ts
    notify-policy.ts
    headline.ts
    prompt.ts
  dashboard/
    main.tsx
    app.tsx
    client.ts
    format.ts
    notify.ts
test/
  config.test.ts
  pin.test.ts
  rpc-contract.test.ts
  event-router.test.ts
  observer.test.ts
  step-grouper.test.ts
  tool-classifier.test.ts
  attention.test.ts
  notify-policy.test.ts
  headline.test.ts
  dashboard-format.test.tsx
  dashboard-client.test.ts
  notify.test.ts
  launcher.test.ts
  tui-commands.test.ts
  helpers/
    events.ts
    clock.ts
scripts/
  demo-feed.ts
```

---

## Implementation Units

### U1. Project scaffold and plugin wiring

- **Goal:** A loadable OpenCode plugin package with server, TUI, RPC, config, and a test harness.
- **Requirements:** Enables R1-R20; no direct product behavior.
- **Dependencies:** None.
- **Files:** `package.json`, `tsconfig.json`, `.gitignore`, `README.md`, `src/index.ts`, `src/tui.tsx`, `src/rpc.ts`, `src/config.ts`, `test/helpers/events.ts`, `test/helpers/clock.ts`, `test/config.test.ts`.
- **Approach:**
  1. Create the package as `opencode-session-monitor` with `type: module` and exports for `.`, `./tui`, and `./rpc`; add a bin entry for the dashboard.
  2. Define the server plugin id `session-monitor` and the TUI plugin id `session-monitor.tui`; both return cleanup functions.
  3. Define the option schema and defaults: optional `headlineModel` as `{ providerID, modelID }`, 60s headline interval, 180s stall threshold, 3 consecutive loop repetitions, 90s step inactivity gap, notifications on.
  4. Add runtime dependencies `@opencode/plugin`, `@opencode/client`, `ink`, `react`, and `picocolors`; peer dependencies `@opentui/core`, `@opentui/solid`, and `solid-js`; dev dependencies `typescript`, `@types/node`, `@types/react`, and `bun-types`.
  5. Add package scripts for `test`, `typecheck`, and `demo`.
  6. Add the shared test factories for events, feed snapshots, and a controllable clock.
  7. Document local installation in `README.md`: add the package path to `opencode.json` plugins, restart is not required because config reloads live, and run the dashboard manually if the launcher falls back.
- **Patterns to follow:** `Plugin.define` from `@opencode/plugin`, `Plugin.define` from `@opencode/plugin/tui`, `Rpc.define` from `@opencode/plugin/rpc`, and the package `exports` shape in the OpenCode plugin docs.
- **Test scenarios:**
  - Missing options produce the documented defaults.
  - Invalid numeric options fall back to defaults and emit one warning.
  - Explicit valid options override defaults.
  - Plugin setup returns a cleanup function; cleanup aborts subscriptions and timers in the fake harness.
  - `bun test` discovers the test tree.
- **Verification:** `bun test test/config.test.ts` passes; `bunx tsc --noEmit` passes; the plugin loader smoke test loads the package without throwing.

### U2. RPC contract and watch pin

- **Goal:** A typed RPC surface for watch, unwatch, state, focus, and dashboard presence, with a durable pin that retargets cleanly.
- **Requirements:** R1, R2, R3, R14.
- **Flows:** F1, F4.
- **Dependencies:** U1.
- **Files:** `src/rpc.ts`, `src/monitor/pin.ts`, `src/monitor/observer.ts`, `test/pin.test.ts`, `test/rpc-contract.test.ts`.
- **Approach:**
  1. Define methods `watch`, `unwatch`, `state`, `focus`, `attach`, `heartbeat`, and `detach`, plus events `feed.updated` and `alert`.
  2. Store the pin as the session ID plus its location directory under a single plugin-storage key; load and validate it at setup. When the session no longer exists, keep the pin, mark the feed ended, and clear only on explicit unwatch or repin.
  3. `watch` validates the session, writes the pin, retargets the observer, and returns the new snapshot including `dashboardAttached`.
  4. `unwatch` clears the pin and the feed. `state` returns the snapshot plus a monotonic `revision` and the presence fields. `focus` records the active session and terminal focus without emitting a feed update. `attach`/`heartbeat`/`detach` maintain a 30-second dashboard lease; the oldest live client is the primary notifier, and the next oldest is promoted when it detaches or expires.
  5. Keep the observer's public surface small: pin access, snapshot access, feed emission, alert emission, and presence.
- **Patterns to follow:** the `Rpc.define` method and event shapes, and the session-validation pattern in the plugin docs.
- **Test scenarios:**
  - Watching a valid session stores the pin and location and starts observation.
  - Covers AE2. Watching a second session replaces the first pin and clears the old feed.
  - Unwatching clears storage and returns an empty snapshot.
  - Watching a missing session returns the declared `session_not_found` error.
  - A session that disappears keeps the pin and returns an ended snapshot.
  - `state` includes pin, location, session label, status, headline, steps, revision, and `dashboardAttached`.
  - Attach marks the dashboard present; heartbeat extends the lease; expiry clears it; the oldest client is primary and the next is promoted.
  - Focus updates are idempotent and never emit a feed update.
  - RPC input and output schemas reject malformed payloads.
- **Verification:** `bun test test/pin.test.ts test/rpc-contract.test.ts` passes; the observer never calls a session write method.

### U3. Event ingestion and feed state

- **Goal:** Turn OpenCode's event stream into one feed for the pinned session family.
- **Requirements:** R5, R10, R11, R12, R15, R16, R18.
- **Flows:** F2, F3, F5.
- **Dependencies:** U1, U2.
- **Files:** `src/monitor/observer.ts`, `src/monitor/event-router.ts`, `src/monitor/feed.ts`, `test/event-router.test.ts`, `test/observer.test.ts`.
- **Approach:**
  1. Subscribe once with an abort signal; route events by type and session ID.
  2. Maintain the watched family: the pinned session plus descendants discovered from `session.created`, `session.forked`, and parent IDs.
  3. Handle execution started, succeeded, failed, and interrupted; session status; `session.tool.input.started`, tool called, success, and failed; `session.step.started`, first-token, streamed, ended, and failed; `session.text.started`, delta, and ended; permission asked and replied; form created, replied, and cancelled; session deleted; and session creation or forking.
  4. Keep feed state with the session label, status, headline, steps, open tools keyed by call ID (name from `session.tool.input.started`, input from `session.tool.called`), an open model step from `session.step.started`, pending permission or form, last assistant line, last meaningful event time, updated time, and revision.
  5. Coalesce feed events to at most one per 250ms; emit immediately on a state transition. Increment the monotonic revision on every emitted feed event.
  6. Ignore events for sessions outside the family and events that arrive before a pin exists.
- **Patterns to follow:** the published event payloads for `session.tool.input.started`, `session.tool.called`, `session.tool.success`, `session.tool.failed`, `session.step.started`, `session.step.ended`, `session.execution.*`, `session.text.ended`, `permission.*`, and `form.*`.
- **Test scenarios:**
  - An event for an unrelated session is ignored.
  - Execution started moves the feed to working.
  - Tool called opens a tool; success and failure close it.
  - The tool name comes from `session.tool.input.started` while its input comes from `session.tool.called`; a failure still has both.
  - A model step opens on `session.step.started` and closes on `session.step.ended`; stream events refresh activity.
  - Feed revisions increase monotonically with each emitted event.
  - Execution succeeded followed by idle moves the feed to waiting.
  - Permission asked sets waiting with a one-line summary; permission replied clears it.
  - Form created sets waiting; form replied clears it.
  - Covers AE8. Session deleted moves the feed to ended and stops further updates.
  - Covers AE10. A child-session event appears in the parent feed with the delegated marker.
  - A burst of events within the throttle window produces one feed update.
  - Cleanup aborts the event subscription.
- **Verification:** `bun test test/event-router.test.ts test/observer.test.ts` passes; no session write API is called.

### U4. Step grouping and deterministic narration

- **Goal:** Convert tool activity into intent-level steps with readable labels, hints, and outcomes.
- **Requirements:** R6, R7, R18.
- **Flows:** F2.
- **Dependencies:** U3.
- **Files:** `src/monitor/step-grouper.ts`, `src/monitor/tool-classifier.ts`, `test/step-grouper.test.ts`, `test/tool-classifier.test.ts`.
- **Approach:**
  1. Classify each tool call into a category, verb, area key, and hint. Cover read, search, edit/write, command, delegate, skill, plan update, and a generic fallback.
  2. Keep the step open while consecutive actions share the same category and area key and the gap from the previous action is under 90 seconds.
  3. Flush on a category or area change, a turn end, or 90 seconds of inactivity. Use `session.step.ended` only to attach the outcome and files to the open step. Record a short outcome from tool success, failure, exit status, or file count.
  4. Keep the full watch-period timeline; the feed lives only for the watch, so there is no fixed step cap.
  5. Prefix child-session steps with the delegated marker.
- **Patterns to follow:** `session.tool.input.started` for the tool name, `session.tool.called` for the input, `session.tool.success` and `session.tool.failed` for outcomes, and `session.step.ended.files` for touched files.
- **Test scenarios:**
  - Covers AE11. Three reads in `src/archive` become one step labelled with the module and 3 files.
  - Covers AE4. A four-minute same-file edit remains one step; the elapsed time advances without a new line.
  - A read followed by an edit in the same area becomes two steps.
  - Edits in two different areas become two steps.
  - A failed test command records a failed outcome.
  - An open long-running command records no completion outcome.
  - A child-session step carries the delegated marker.
  - The timeline keeps all steps for the watch period.
  - An unknown tool falls back to its tool name and a stable hint.
  - Absolute paths normalize to a stable area key.
- **Verification:** `bun test test/step-grouper.test.ts test/tool-classifier.test.ts` passes; the expected AE11 sequence produces exactly three steps.

### U5. Attention state machine and notification policy

- **Goal:** Detect waiting, stalled, and looping states and emit one gated alert per transition.
- **Requirements:** R10, R11, R12, R13, R14.
- **Flows:** F3.
- **Dependencies:** U3, U4.
- **Files:** `src/monitor/attention.ts`, `src/monitor/notify-policy.ts`, `test/attention.test.ts`, `test/notify-policy.test.ts`.
- **Approach:**
  1. Derive the feed state with the precedence waiting > looping > stalled > working. A loop that goes idle reads as waiting and mentions the loop in the attention line; a permission request during a loop reads as waiting.
  2. Treat a pending permission or form, or an idle feed after an agent turn, as waiting.
  3. Treat busy with no open tool, no open model step, and no activity past 180 seconds as stalled. An open tool or an open model step keeps the session in working.
  4. Build a failure signature from the tool name and normalized input. The configured count of consecutive identical failures becomes a loop; a different success or a new turn clears it. There is no time window, so a slow retry loop still alerts.
  5. Emit one alert per transition only when neither surface has a positive focus signal. The watched session counts as focused only when its route is active and the TUI reports terminal focus; an active route alone does not suppress the alert. The dashboard counts as focused only when it reports focus. Do not re-alert while the state holds.
- **Patterns to follow:** the event payloads for execution, permission, form, and tool failure; the focus RPC input; the open tool and open model step fields from U3.
- **Test scenarios:**
  - Covers AE5. Permission asked produces waiting and one alert when unfocused.
  - Covers AE5. The watched session is the TUI's active route but the terminal is unfocused; the alert fires.
  - Idle after a successful turn produces waiting and one alert.
  - A positively focused session or focused dashboard suppresses the alert but updates the badge.
  - A held waiting state produces no second alert.
  - Covers AE6. A busy session with an open command for five minutes is running, not stalled.
  - A model step longer than 180 seconds is running, not stalled. If the step ends while the execution is still busy and no further activity follows, the session stalls.
  - A busy session with no open tool, no open model step, and no activity for 180 seconds is stalled; the next event clears it.
  - A retry status is working, not stalled.
  - Covers AE7. Three identical failures produce one loop alert; two do not; slow failures still count.
  - A loop that goes idle shows waiting; a permission request during a loop shows waiting.
  - A different success clears the loop state.
  - Configurable thresholds change the transition points.
- **Verification:** `bun test test/attention.test.ts test/notify-policy.test.ts` passes; a transition matrix test covers every state pair.

### U6. Model headline with cap and fallback

- **Goal:** Produce a short feature-level headline from a small model, with strict cost control and a deterministic fallback.
- **Requirements:** R8.
- **Flows:** F2.
- **Dependencies:** U3, U4.
- **Files:** `src/monitor/headline.ts`, `src/monitor/prompt.ts`, `test/headline.test.ts`.
- **Approach:**
  1. Accept an optional model from plugin options. Without one, use the deterministic headline.
  2. Build a compact digest from the session title, current step, last five step labels, up to ten file paths, the last assistant line truncated to 400 characters, and the feed state. Never include file contents or diffs.
  3. Skip the call when the digest is unchanged or the last call was under 60 seconds ago.
  4. Call the transient text generation API with the configured model; sanitize the result to one line between 8 and 80 characters; reject markdown, quotes, and newlines.
  5. Cache the headline, log failures, and fall back to the session title or current step label.
- **Patterns to follow:** `ctx.experimental.generate.text` in the server plugin docs; the existing deterministic label map in U4.
- **Test scenarios:**
  - No configured model produces the deterministic headline.
  - Covers AE4. A changed digest after the cap calls the model once.
  - An unchanged digest makes no call.
  - A call inside the cap makes no call.
  - Invalid model output falls back without throwing.
  - A model error falls back to the deterministic session title or current step label, matching R8.
  - The digest excludes file contents and truncates long assistant text.
  - The prompt includes the recent steps and current state.
  - An overlong model line is truncated or rejected.
- **Verification:** `bun test test/headline.test.ts` passes; a fake generator records call count and input digest.

### U7. Standalone Ink dashboard

- **Goal:** A separate terminal window that renders the live feed, handles reconnects, reports presence, and raises native notifications.
- **Requirements:** R2, R4, R5, R9, R13, R14, R16, R17, R19, R20.
- **Flows:** F2, F3, F4, F5.
- **Dependencies:** U2, U3, U5.
- **Files:** `src/dashboard/main.tsx`, `src/dashboard/app.tsx`, `src/dashboard/client.ts`, `src/dashboard/format.ts`, `src/dashboard/notify.ts`, `test/dashboard-format.test.tsx`, `test/dashboard-client.test.ts`, `test/notify.test.ts`, `scripts/demo-feed.ts`.
- **Approach:**
  1. Discover the local service, create the client with its headers, and build the monitor RPC subclient using the location passed by the launcher.
  2. Attach to the observer and send a heartbeat every 10 seconds. Subscribe to `feed.updated` and `alert` before taking the `state()` snapshot, buffer incoming events, apply the snapshot, then discard events at or below its revision. Resync on reconnect with bounded backoff.
  3. Render the header, headline, state badge, attention line, timeline, and footer. The attention line shows R10's one-line summary; truncate it at terminal width and fall back to "Turn complete" when no text exists. Use text labels for states so color is never the only signal.
  4. Auto-follow the newest step unless the developer scrolled up. Support quit, line scroll, page scroll, top, bottom, and resync keys.
  5. Render empty, ended, and disconnected states explicitly. Disconnected replaces the badge with a full-width "Disconnected — last update HH:MM" banner, dims the timeline, keeps the last headline, hides the live indicator, and shows a reconnecting note.
  6. Report dashboard focus from terminal focus events when available, otherwise from input within the last 30 seconds. The oldest attached dashboard is primary and raises notifications; later viewers render without notifying, and the next oldest is promoted if the primary detaches. Closing detaches the lease and stops alerts, which is the R19 behavior.
  7. Send native notifications through `osascript` on macOS and `notify-send` on Linux, with a terminal bell fallback. The title is `<session label> — waiting|stalled|looping`; the waiting body uses R10's summary, with "after N failed attempts" appended when a loop signature is active; the stalled body uses "No activity for N minutes; last step: <label>"; the looping body uses "<tool> failed N times: <hint>". On reopen, do not send a catch-up alert for a state that began while closed; the badge shows the held state.
  8. Keep `format.ts` as a pure view model so the renderer can be swapped without touching the data path. Use `scripts/demo-feed.ts` to preview every state.
- **Patterns to follow:** Ink's `useInput`, `useStdout`, and box/text components; `@opencode/client/service` discovery; the RPC subscription shape.
- **Test scenarios:**
  - The formatter renders working, idle, waiting, stalled, looping, ended, empty, and disconnected states.
  - The waiting attention line truncates to one line and falls back to "Turn complete" when no text exists.
  - Long headlines and step lines truncate at the terminal width.
  - Auto-follow stays at the newest step; scrolling up stops it; a new-step indicator appears.
  - The client subscribes before `state()` and applies an event that arrives during the snapshot after the snapshot.
  - The client calls `state()` after a dropped subscription and recovers the current revision.
  - Covers AE12. A failed discovery shows the disconnected state and retries.
  - The disconnected layout keeps the last headline, dims the timeline, and shows the last update time.
  - The notification payload names the session and includes the waiting summary, stall duration, or loop signature.
  - The notification helper builds the macOS and Linux commands; an unavailable notifier falls back to the bell.
  - Reopening during a held waiting state shows the badge without a catch-up alert.
  - Attach marks the oldest dashboard primary; a second viewer renders without notifying, and detaching the primary promotes the second.
  - Focus reporting dedupes repeated values.
  - Covers AE3. Closing the dashboard process stops alerts by construction.
- **Verification:** `bun test test/dashboard-format.test.tsx test/dashboard-client.test.ts test/notify.test.ts` passes; `bun run demo` renders each state in a real terminal.

### U8. TUI commands, launcher, and documentation

- **Goal:** Make the monitor usable from OpenCode: watch, open, stop, launch a terminal, report focus, and document installation.
- **Requirements:** R1, R2, R3, R14.
- **Flows:** F1, F4, F5.
- **Dependencies:** U1, U2, U7.
- **Files:** `src/tui.tsx`, `src/launcher.ts`, `README.md`, `test/launcher.test.ts`, `test/tui-commands.test.ts`.
- **Approach:**
  1. Register palette and slash commands for "Watch this session", "Open monitor", and "Stop watching".
  2. Watch reads the current session route and location, calls the watch RPC, and checks `dashboardAttached`. If a dashboard is attached, show a toast that it was retargeted and do not spawn; otherwise launch it with the location. Open checks `dashboardAttached` and launches only when none is attached; otherwise it leaves the existing dashboard in place. Stop calls unwatch and confirms with a toast.
  3. On launcher failure, show the exact shell command in a toast and leave it available in the README.
  4. Poll the current route every two seconds for session identity and report it when it changes. Report terminal focus and blur separately; when the TUI cannot observe terminal focus, report unfocused. Deduplicate repeated values.
  5. Launch a new Terminal or iTerm window on macOS with the dashboard command, passing the watched session's location; escape paths and arguments. Use the printed-command fallback on other terminals and platforms.
  6. Document install, configuration, the model option, the fallback launch, and the manual smoke checklist.
- **Patterns to follow:** the TUI `keymap.layer` command shape, `context.ui.router.current()`, `context.ui.toast.show`, and `context.client.rpc`.
- **Test scenarios:**
  - Covers AE1. Watch uses the current session ID and calls the watch RPC.
  - Covers AE2. Watch with `dashboardAttached` true does not spawn a second window; the existing dashboard receives the new pin.
  - A launcher failure shows a toast containing the exact command.
  - Open with no pin launches the dashboard into its empty state, or shows the fallback command when the launcher is unavailable.
  - Stop calls unwatch and shows a confirmation.
  - The launcher builds Terminal and iTerm commands with escaped paths and passes the location.
  - An unsupported terminal returns the fallback command.
  - Covers AE5. The route is the watched session but the terminal reports blur; the observer receives an unfocused signal.
  - The focus reporter sends session identity and terminal focus separately, and dedupes each.
- **Verification:** `bun test test/launcher.test.ts test/tui-commands.test.ts` passes; the manual smoke checklist in `README.md` completes on macOS Terminal or iTerm.

---

## Verification Contract

| Gate | Command | Applies to | Pass condition |
|---|---|---|---|
| Full test suite | `bun test` | All units | Every test passes |
| Type check | `bunx tsc --noEmit` | All units | No type errors |
| Grouping suite | `bun test test/step-grouper.test.ts test/tool-classifier.test.ts` | U4 | AE11 sequence yields three steps |
| Attention suite | `bun test test/attention.test.ts test/notify-policy.test.ts` | U5 | Every state transition and alert gate covered |
| Headline suite | `bun test test/headline.test.ts` | U6 | Cap, digest skip, and fallback covered |
| Dashboard preview | `bun run demo` | U7 | Every dashboard state renders in a terminal |
| Launcher suite | `bun test test/launcher.test.ts test/tui-commands.test.ts` | U8 | Terminal, iTerm, and fallback paths covered |

### Manual Smoke Check

1. Install the plugin by adding its absolute path to `opencode.json` and opening a session.
2. Run "Watch this session". Confirm a new terminal opens with the dashboard, or the exact command is shown.
3. In a second session, run "Watch this session" while the dashboard is open. Confirm no second window opens and the dashboard retargets.
4. Minimize the session and switch to another app. Confirm the dashboard continues to update.
5. Trigger a permission request while the watched session is still the TUI's active route but the terminal is unfocused. Confirm one notification.
6. Run a long command and confirm it reads as running, not stalled.
7. Repeat a failing command three times and confirm one loop alert.
8. Kill the OpenCode server and confirm the dashboard shows disconnected, then reconnects or stays honest.
9. Close and reopen the dashboard; confirm the pin survives and a held waiting state shows the badge without a catch-up alert.
10. Run "Stop watching" and confirm the pin clears and the feed shows the empty state.

---

## Definition of Done

**Global**

- The plugin loads in OpenCode v2.4.3 without errors, and all three parts resolve.
- `bun test` and `bunx tsc --noEmit` pass.
- The watch command pins the session, launches the dashboard, retargets an attached dashboard instead of opening a second, and falls back to the exact command when the terminal cannot be opened.
- The dashboard updates while the session window is minimized or closed and shows working, idle, waiting, stalled, looping, ended, empty, and disconnected states.
- Waiting, stall, and loop alerts fire once per transition, respect focus, and never repeat while the state holds.
- The monitor performs no session writes.
- The README covers install, configuration, the optional headline model, the fallback launch, and the manual smoke check.
- Abandoned experiments and dead code are removed before the work is declared done.

| Unit | Done when |
|---|---|
| U1 | The package loads, defaults resolve, cleanup runs, and the test harness works |
| U2 | Watch, unwatch, state, focus, and presence work; the pin retargets and survives; the RPC schemas validate |
| U3 | The pinned family feeds one observer; unrelated sessions are ignored; ended and child states are correct |
| U4 | Tool activity becomes intent-level steps with outcomes and the full watch-period timeline |
| U5 | Waiting, stalled, and looping states are correct, precedence is explicit, and each transition alerts once under the focus policy |
| U6 | The headline is model-written when configured, capped, cached, and deterministic when not |
| U7 | The dashboard renders every state including idle, stays live, reconnects honestly, owns presence, and notifies natively |
| U8 | Commands, launcher, focus reporting, and README are complete and the manual smoke check passes |
