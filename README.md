# Track Coding Session

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**A read-only OpenCode plugin that pins one coding session and streams a live progress dashboard to a separate terminal.**

The dashboard gives the update you would give a project manager: what is being built now, what has landed, what is risky or decided, and what comes next. Completed milestones stream above it, while a small live block at the bottom updates in place.

```text
Session Monitor · PS Vita FTP client and file manager
watching since 14:30 · q quit

14:31  U1 Archive core — committed
14:32  U3 ZIP reader — committed
14:34  U2 Vita preview card — started
14:35  AES-256 creation is impossible because the SDK's AES path is stubbed — stated

[WORKING]
Now   U2 Vita preview card
Done  6 of 12 units complete: U1 Archive core; U3 ZIP reader; U4 Settings
      screen; U5 FTP lane; U6 Progress bar; U7 Bundle export
Risk  AES-256 creation is impossible because the SDK's AES path is stubbed.
Next  U8 Extraction job
live · updated 2s ago · q quit
```

## Why

An OpenCode session is a long-running process. Watching it means keeping the terminal in front of you, which defeats the point of delegating work. This plugin moves the progress view somewhere else:

- one session is pinned as the subject;
- a server-side observer turns the session's plan, context, commits, and child sessions into an evidence ledger;
- a standalone streaming dashboard appends completed milestones to a terminal log and keeps the four-field brief in a small live block at the bottom;
- alerts tell you when the session is waiting, stalled, or looping.

The monitor never writes to the session. It does not answer permissions, interrupt work, or send prompts.

## Features

- **One pinned session.** The pin is global and survives TUI restarts. Watching another session retargets the existing dashboard instead of opening a second one.
- **A project-manager brief.** Now, Done, Risk, and Next are built from the active plan, progress statements, commits, and subagent results. The brief backfills when you pin mid-run.
- **Evidence first.** Each field cites the plan units, commit subjects, child titles, or decision and caveat sentences it came from. A model may phrase those facts but cannot add a number, unit, affected case, or cause.
- **A live milestone log.** Unit starts and completions, commits, suite results, delegations, decisions, risks, blockers, and attention transitions appear once in scrollback. Child tool calls and file paths stay out of the default log.
- **Full lists in the brief.** Done lists every landed unit and Now lists every in-flight unit; on a short terminal the lists compact to counts and latest or earliest units, and the full lists reappear when the window has room.
- **Attention states.** The dashboard distinguishes working, idle, waiting for input, stalled, looping, ended, and disconnected.
- **Alerts that respect focus.** Waiting, stall, and loop transitions raise one native notification each, suppressed while you are looking at the watched session or the dashboard.
- **A real separate process.** The dashboard keeps updating while the session window is minimized or closed. If the connection drops, it says so instead of presenting a stale feed as live.
- **Log-like output.** Completed milestones are printed once and stay in terminal scrollback. Only the brief and status line update in place, so the screen does not rewrite itself.
- **Child activity is attributed.** A child session is mapped to its plan unit by title or the parent's task text. Its tool calls collapse into that unit; a child claim marks the unit reported, and only a commit or passing suite marks it landed. A child with background work is never printed as done.
- **Reasoning counts as activity.** A session that is streaming model output stays `WORKING` instead of looking idle while no tool call is open.

## Requirements

- OpenCode `2.4.3` or newer, with the V2 plugin API.
- Bun `1.3` or newer.
- macOS with Terminal or iTerm, or Linux with `x-terminal-emulator`, for automatic window launching. Other terminals and platforms get the exact command to run instead.
- Optional: access to a model provider for the brief phrasing. The default is `opencode/deepseek-v4.1-flash-free`. Set it to `null` to use only the deterministic brief.

## Install

Clone the repository and install its dependencies:

```sh
git clone https://github.com/ghostmeson/track-coding-session-opencode-plugin.git
cd track-coding-session-opencode-plugin
bun install
```

Add the plugin directory to your global or project `opencode.json` / `opencode.jsonc`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/track-coding-session-opencode-plugin"]
}
```

To set options, use the object form:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/absolute/path/to/track-coding-session-opencode-plugin",
      "options": {
        "headlineModel": {
          "providerID": "opencode",
          "modelID": "deepseek-v4.1-flash-free"
        }
      }
    }
  ]
}
```

One plugin entry loads every part of the package: the server observer, the TUI commands, and the RPC contract.

OpenCode reloads plugin configuration live. If the plugin does not appear, restart OpenCode once.

The pin is stored in OpenCode plugin storage. The feed and milestone log are kept in memory for the current watch period only; the brief backfills from the session context, plan, and commits.

## Use

Open an OpenCode session and run one of these commands from the command palette or as a slash command:

| Command | Slash | What it does |
| --- | --- | --- |
| **Watch this session** | `/watch-session` | Pins the current session and opens the dashboard. If a dashboard is already attached, it retargets that window. |
| **Open monitor** | `/monitor` | Opens the dashboard for the pinned session, or shows the empty state when nothing is pinned. |
| **Stop watching** | `/monitor-stop` | Clears the pin and resets the feed. |

On macOS, the launcher opens a new Terminal or iTerm window. If it cannot, OpenCode shows a warning toast containing the exact command to run.

### Dashboard keys

| Key | Action |
| --- | --- |
| `q` / `Esc` | Quit the dashboard. This stops its alerts but keeps the pin. |
| `r` | Resync from the server. |

Completed milestones stay in the terminal scrollback. Use the terminal's normal scrollback and search instead of an in-app pager.

The dashboard also reports terminal focus and sends a heartbeat every 10 seconds. Closing it releases the presence lease and stops alerts; the pin remains.

## States and alerts

| State | Meaning |
| --- | --- |
| `WORKING` | The session is running and has recent activity. |
| `IDLE` | The session is not running and is not waiting on a request. |
| `WAITING` | A permission request or form is pending, or the agent finished its turn and is waiting for you. Shows a one-line summary. |
| `STALLED` | The session reports busy but no meaningful activity has arrived past the threshold. Long-running tools and in-flight model calls still read as running. |
| `LOOPING` | The same failing action has repeated the configured number of times. |
| `ENDED` | The watched session was deleted or can no longer be read. |
| `DISCONNECTED` | The dashboard lost its connection to the server. The last feed is dimmed and labeled, not presented as live. |

Alerts fire for `WAITING`, `STALLED`, and `LOOPING` only. Each transition raises at most one alert, and an alert is suppressed while either the watched session or the dashboard has focus. Notifications use `osascript` on macOS and `notify-send` on Linux, with a terminal bell in the dashboard when no notifier is available. Session focus detection is macOS-only; the dashboard's own input focus works everywhere.

## Configuration

All options are optional.

| Option | Default | Meaning |
| --- | --- | --- |
| `headlineModel` | `{ "providerID": "opencode", "modelID": "deepseek-v4.1-flash-free" }` | Model used to phrase the brief. The option keeps its legacy name. Set it to `null` to use only the deterministic brief, with no model notice. |
| `headlineIntervalMs` | `60000` | Minimum gap between model brief calls; the brief caps the cadence at 20 seconds. A call is also skipped when the brief digest has not changed. |
| `stallThresholdMs` | `180000` | No-activity window before a busy session is labeled stalled. |
| `loopThreshold` | `3` | Consecutive identical failures before a loop is labeled. Values below 2 fall back to the default. |
| `stepGapMs` | `90000` | Inactivity gap that closes an intent-level step. |
| `notifications` | `true` | Enables native alerts while the dashboard is attached and neither the session nor the dashboard is focused. |

Example with a different model:

```json
{
  "plugins": [
    {
      "package": "/absolute/path/to/track-coding-session-opencode-plugin",
      "options": {
        "headlineModel": {
          "providerID": "opencode",
          "modelID": "deepseek-v4.1-flash-free"
        },
        "stallThresholdMs": 300000,
        "loopThreshold": 4,
        "notifications": true
      }
    }
  ]
}
```

To run without model calls:

```json
{
  "plugins": [
    {
      "package": "/absolute/path/to/track-coding-session-opencode-plugin",
      "options": { "headlineModel": null }
    }
  ]
}
```

## How it works

```mermaid
flowchart LR
  A[OpenCode session events] --> B[Monitor observer]
  B --> C[RPC feed and alert events]
  C --> D[Streaming dashboard]
  D --> E[Terminal UI and native alerts]
  D -->|attach, heartbeat, focus| C
```

- `src/index.ts` is the server plugin. It subscribes to session events, owns the observer, registers the RPC surface, and forwards feed and alert events.
- `src/monitor/observer.ts` routes events, owns pin state, attention, and alert policy; `evidence.ts`, `child-lifecycle.ts`, and `presence.ts` hold the evidence read, child, and presence collaborators.
- `src/monitor/work-plan.ts`, `history.ts`, and `git-log.ts` read the active plan, the post-compaction session context, and bounded commits.
- `src/monitor/work-ledger.ts`, `unit-matcher.ts`, and `child-registry.ts` turn that evidence into Now, Done, Risk, and Next without double counting.
- `src/monitor/brief.ts` and `brief-prompt.ts` phrase the deterministic fields with the configured model and reject added, dropped, or weakened facts.
- `src/monitor/step-grouper.ts` and `tool-classifier.ts` produce live activity and truthful command outcomes.
- `src/monitor/attention.ts` and `notify-policy.ts` decide the current state and whether a transition should alert.
- `src/tui.ts` registers the commands, launches the terminal, and reports the current route and terminal focus.
- `src/dashboard/` is the standalone streaming dashboard, its RPC client, log formatting, and notification adapter.
- `src/rpc.ts` is the typed contract shared by the server, TUI, and dashboard.

The server owns one observer for the whole OpenCode instance. The dashboard is a client: it attaches with a 30-second lease, sends a heartbeat every 10 seconds, and is the primary notifier while attached. A second dashboard cannot be opened by the TUI; the existing one is retargeted instead.

## Privacy and safety

- **Read-only.** The plugin never calls session write methods. It does not approve permissions, interrupt a turn, or send prompts.
- **No file contents in model prompts.** The brief digest contains plan unit labels, commit subjects, short context sentences, and evidence IDs. It does not include file contents or diffs.
- **Content stays local except model calls.** The brief phrasing is generated through the configured provider. Set `headlineModel` to `null` to avoid model calls entirely.
- **No durable feed.** The feed lives in the observer's memory and resets when the watch changes or the plugin restarts. The brief reconstructs state from the session's own evidence; the pin is durable.

## Run the dashboard directly

If the launcher cannot open a window, run the dashboard with Bun:

```sh
bun run /absolute/path/to/track-coding-session-opencode-plugin/src/dashboard/main.tsx --location /absolute/path/to/project
```

The dashboard discovers the shared OpenCode service and attaches to the current pin. `--location` is optional when only one project is open.

The TUI launcher runs that command with `bun` from `PATH`. Set `OPENCODE_BUN_PATH` when Bun is not on the session's `PATH`:

```sh
OPENCODE_BUN_PATH=/absolute/path/to/bun opencode
```

## Troubleshooting

**No dashboard window appears.** macOS may have denied Automation permission for Terminal or iTerm. Allow it in System Settings, or copy the command from the warning toast and run it manually.

**"The monitor is already open."** A dashboard process is still holding its 30-second presence lease. Close the old window, or wait for the lease to expire, then run **Open monitor** again.

**No alerts.** Check that `notifications` is enabled, that the dashboard is attached, and that neither the session nor the dashboard is focused. On macOS, check notification permission for the terminal app.

**The brief does not use model phrasing.** The model is capped at one call per 20 seconds and skipped when the digest is unchanged, and a response that adds or weakens a fact falls back to deterministic wording. Set `headlineModel` to `null` to skip the model, or wait for new evidence.

**The dashboard says disconnected.** The OpenCode server is unavailable or the connection dropped. It reconnects automatically; the last feed is labeled as stale rather than shown as live.

**No session is pinned.** Run **Watch this session** first, or open an existing session from the dashboard after pinning.

## Development

```sh
bun install
bun test
bun run typecheck
bun run demo
```

`bun run demo` renders every dashboard state from a fake feed without a live session. The test suite covers event ingestion, plan and commit evidence, the work ledger, brief validation, child lifecycle, grouping and command truth, attention and alert policy, pin and presence behavior, the RPC contract, formatting and the row budget, the dashboard client, the launcher, focus probes, and the TUI commands.

The implementation plan and verification contract live at [docs/plans/2026-12-03-1508-feat-pm-progress-brief-plan.md](docs/plans/2026-12-03-1508-feat-pm-progress-brief-plan.md).

Current verification:

```text
bun test        225 pass, 0 fail
tsc --noEmit    clean
bun run demo    all dashboard states render
```

## Manual smoke check

The interactive path still needs to be exercised against a real OpenCode install:

1. Install the plugin and open a session with a CE-style plan.
2. Run **Watch this session**; confirm the dashboard opens before the evidence read finishes and shows `Reading session...`, then the four fields.
3. On a mid-run pin, confirm Now names the in-flight unit, Done lists the landed units, Risk names the caveat, and Next names the following unit.
4. Confirm the log above the brief shows milestones only, with no child tool calls, tool names, or file paths.
5. Run **Watch this session** in a second session; confirm the same dashboard retargets and no second window opens.
6. Resize the terminal to about 20 rows; confirm Risk and Next stay visible and the Done and Now lists compact. Resize to 40 rows; confirm the full lists return.
7. Minimize the session and switch to another app; confirm the dashboard keeps updating.
8. Trigger a permission request while the watched session is still the TUI's active route but the terminal is unfocused; confirm one notification and that the waiting line sits above the still-visible brief.
9. Run a long command; confirm it reads as running, not stalled. Repeat a failing command three times; confirm one loop alert.
10. Run a search whose path contains `test`; confirm it never renders as a passing test.
11. Set `headlineModel` to `null`; confirm the deterministic brief still renders with no model notice. Restore it and force a model failure; confirm one notice and the deterministic fields.
12. Kill the OpenCode server; confirm the dashboard shows disconnected and does not present the last feed as live.
13. Close and reopen the dashboard; confirm the pin survives and the earlier milestones do not replay.
14. Run **Stop watching**; confirm the pin clears and the feed shows the empty state.

## Limitations

- Automatic window launching supports Terminal and iTerm on macOS and `x-terminal-emulator` on Linux. Other terminals use the printed command.
- One session is pinned at a time for the whole OpenCode instance.
- The log covers the current watch period only. It is not durable. The brief backfills from the post-compaction context, the active plan, and commits; a compaction boundary is named when earlier context is unavailable.
- Unit attribution relies on plan headings, child titles, and changed-file matching. A plan without parseable units falls back to milestones.
- Session focus detection is macOS-only and works at the application level. Two windows or tabs of the same terminal are indistinguishable.
- This is a local plugin, not an npm package. Install it from a clone.

## Project layout

```text
src/
  index.ts               server plugin: observer wiring, RPC handlers, event stream
  tui.ts                 TUI commands, launcher call, focus reporting
  rpc.ts                 typed RPC methods, events, and schemas
  launcher.ts            Terminal/iTerm launch and fallback command
  focus.ts               macOS frontmost-terminal probe
  applescript.ts         shared AppleScript string escaping
  monitor/
    observer.ts          pin, event routing, feed state, alerts
    evidence.ts          evidence reads, ledger calls, model phrasing
    child-lifecycle.ts   child discovery, delegation, settlement
    presence.ts          dashboard leases, focus state, primary client
    step-grouper.ts      intent-level grouping and live activity
    tool-classifier.ts   tool name/input to category and label
    attention.ts         waiting, stalled, and looping precedence
    brief.ts             capped model phrasing with deterministic fallback
    brief-prompt.ts      evidence digest, prompt, and clause-level validation
    child-registry.ts    child title, agent, parent, and unit mapping
    history.ts           post-compaction context normalization
    git-log.ts           bounded commit evidence
    work-plan.ts         active plan resolution and unit parsing
    work-ledger.ts       Now, Done, Risk, and Next from evidence
    unit-matcher.ts      unit attribution, suite scope, and risk owners
    notify-policy.ts     one-alert-per-transition policy
    pin.ts               durable pin record
    feed.ts              empty and reading feed factories
  dashboard/
    main.tsx             standalone entrypoint
    stream.ts            streaming terminal renderer and input handling
    log.ts               live milestone log selection and formatting
    client.ts            service discovery, attach, heartbeat, reconnect
    format.ts            pure view model
    notify.ts            native notification and bell fallback
test/                    behavior, contract, and UI-format tests
scripts/demo-feed.ts     terminal preview for every dashboard state
docs/plans/              the implementation plan and verification contract
```

## Status

`v0.1.0`. The code, unit tests, type check, and demo preview are complete. The interactive smoke check above is the remaining verification step before calling the plugin shipped.

## License

MIT. See [LICENSE](LICENSE).

You can use, copy, modify, merge, publish, distribute, sublicense, and sell copies of this plugin, provided the copyright notice and permission notice are retained. Forks and commercial use are welcome.

---

Built with [Bun](https://bun.sh) and the [OpenCode plugin API](https://opencode.ai/docs/build/plugins/).
