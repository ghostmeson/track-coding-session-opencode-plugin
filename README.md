# OpenCode Session Monitor

A read-only progress monitor for one OpenCode session. Pin a session from the TUI, and a separate terminal dashboard shows a model-written headline, an intent-level step timeline, and the session's attention state while you work in another app.

## What it shows

- The watched session's title and current feature headline.
- An intent-level timeline: reading, writing, running commands, delegating, and outcomes.
- One attention state: working, idle, waiting, stalled, looping, or ended.
- A one-line summary when the session needs you.
- A disconnected state instead of pretending a stale feed is live.

The monitor is read-only. It never approves permissions, interrupts a session, or sends prompts.

## Install locally

This package is loaded as a local OpenCode plugin.

1. Add the package directory to `~/.config/opencode/opencode.json` (or a project `opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/absolute/path/to/opencode-session-monitor"]
}
```

2. Open an OpenCode session and run **Watch this session** from the command palette or the `/watch-session` slash command.
3. The monitor opens in a new Terminal or iTerm window on macOS. If it cannot open one, the exact shell command is printed and shown in a toast.

No restart is required; OpenCode reloads plugin configuration live.

## Commands

- **Watch this session** (`/watch-session`): pin the current session and open the dashboard.
- **Open monitor** (`/monitor`): open the dashboard for the pinned session, or show the empty state when nothing is pinned.
- **Stop watching** (`/monitor-stop`): clear the pin and stop the monitor.

The pin survives TUI restarts. Closing the dashboard stops its alerts and keeps the pin; reopening restores the feed.

## Configuration

Options are passed through the plugin entry:

```json
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-session-monitor",
      "options": {
        "headlineModel": { "providerID": "opencode", "modelID": "deepseek-v4.1-flash-free" },
        "headlineIntervalMs": 60000,
        "stallThresholdMs": 180000,
        "loopThreshold": 3,
        "stepGapMs": 90000,
        "notifications": true
      }
    }
  ]
}
```

- `headlineModel`: small model for the feature headline. Defaults to `opencode/deepseek-v4.1-flash-free`. Set it to `null` to use only the deterministic headline.
- `headlineIntervalMs`: minimum gap between model headline calls.
- `stallThresholdMs`: no-activity window before a busy session is labelled stalled.
- `loopThreshold`: consecutive identical failures before a loop is labelled.
- `stepGapMs`: inactivity gap that closes an intent-level step.
- `notifications`: enables native notifications while the dashboard is attached and neither the watched session nor the dashboard has focus.

The headline digest contains the session title, step labels, file paths, and a short assistant line. It never includes file contents or diffs.

## Run the dashboard directly

If the launcher cannot open a terminal, run the dashboard with Bun:

```sh
bun run /absolute/path/to/opencode-session-monitor/src/dashboard/main.tsx
```

It discovers the shared OpenCode service and attaches to the current pin.

The TUI launcher runs that command with `bun` from `PATH`. Set
`OPENCODE_BUN_PATH` when Bun is not on the session's `PATH`.

## Development

```sh
bun install
bun test
bun run typecheck
bun run demo
```

`bun run demo` renders a fake feed so you can preview the dashboard states without a live session.

## Manual smoke check

1. Install the plugin and open a session.
2. Run **Watch this session**; confirm a new terminal opens or the exact command is shown.
3. Run **Watch this session** in a second session; confirm the same dashboard retargets and no second window opens.
4. Minimize the session and switch to another app; confirm the dashboard keeps updating.
5. Trigger a permission request while the watched session is still the TUI's active route but the terminal is unfocused; confirm one notification.
6. Run a long command; confirm it reads as running, not stalled.
7. Repeat a failing command three times; confirm one loop alert.
8. Kill the OpenCode server; confirm the dashboard shows disconnected and does not present the last feed as live.
9. Close and reopen the dashboard; confirm the pin survives and a held waiting state shows the badge without a catch-up alert.
10. Run **Stop watching**; confirm the pin clears and the feed shows the empty state.
