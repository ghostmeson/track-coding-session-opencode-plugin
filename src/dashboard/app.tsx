import { useEffect, useMemo, useRef, useState } from "react"
import { Box, Text, useApp, useInput, useWindowSize } from "ink"
import { terminalIsFrontmost } from "../focus.ts"
import { emptyFeed } from "../monitor/feed.ts"
import type { FeedAlert, FeedSnapshot, FeedStatus } from "../rpc.ts"
import { DashboardClient, type DashboardConnection } from "./client.ts"
import { formatFeed, type DashboardView } from "./format.ts"
import { notifyAlert } from "./notify.ts"

const tones: Record<FeedStatus, string> = {
  working: "green",
  idle: "cyan",
  waiting: "yellow",
  stalled: "red",
  looping: "magenta",
  ended: "gray",
  disconnected: "red",
}

export interface AppProps {
  location?: string
  clientID?: string
  initialFeed?: FeedSnapshot
}

export function App({ location, clientID, initialFeed }: AppProps) {
  const { exit } = useApp()
  const { columns, rows } = useWindowSize()
  const [feed, setFeed] = useState<FeedSnapshot>(initialFeed ?? emptyFeed())
  const [connection, setConnection] = useState<DashboardConnection>("disconnected")
  const [scroll, setScroll] = useState(0)
  const [now, setNow] = useState(Date.now())
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const focusSent = useRef(false)

  const client = useMemo(
    () =>
      new DashboardClient({
        location,
        clientID,
        onFeed: setFeed,
        onAlert: (alert: FeedAlert) => {
          if (!focusSent.current) void notifyAlert(alert)
        },
        onStatus: setConnection,
      }),
    [location, clientID],
  )

  useEffect(() => {
    client.start()
    return () => client.stop()
  }, [client])

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    return () => {
      if (focusTimer.current) clearTimeout(focusTimer.current)
      if (focusSent.current) {
        focusSent.current = false
        client.setFocus(false)
      }
    }
  }, [client])

  const width = columns || 80
  const height = rows || 24
  const visible = Math.max(4, height - 9)
  const view: DashboardView = formatFeed(feed, {
    width,
    now,
    connection,
    scroll,
    visible,
  })

  const setFocusFalse = () => {
    if (!focusSent.current) return
    focusSent.current = false
    client.setFocus(false)
  }

  const markInput = () => {
    if (focusTimer.current) clearTimeout(focusTimer.current)
    focusTimer.current = setTimeout(setFocusFalse, 30_000)
    if (focusSent.current) return
    focusSent.current = true
    client.setFocus(true)
  }

  useInput((input, key) => {
    if (input === "q" || key.escape) {
      setFocusFalse()
      exit()
      return
    }
    markInput()
    if (key.upArrow) setScroll((value) => value + 1)
    if (key.downArrow) setScroll((value) => Math.max(0, value - 1))
    if (key.pageUp) setScroll((value) => value + visible)
    if (key.pageDown) setScroll((value) => Math.max(0, value - visible))
    if (input === "g") setScroll(Math.max(0, feed.steps.length - visible))
    if (input === "G") setScroll(0)
    if (input === "r") void client.resync()
  })

  useEffect(() => {
    const timer = setInterval(() => {
      void terminalIsFrontmost({ termProgram: process.env.TERM_PROGRAM }).then((focused) => {
        if (focused) markInput()
        else setFocusFalse()
      })
    }, 5_000)
    return () => clearInterval(timer)
  }, [])

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text dimColor>{view.header}</Text>
      {view.banner ? <Text color={tones[view.tone]}>{view.banner}</Text> : null}
      <Box marginTop={1}>
        <Text bold>{view.headline}</Text>
        <Text> </Text>
        <Text color={tones[view.tone]}>{view.badge}</Text>
      </Box>
      {view.attention ? <Text color={tones[view.tone]}>{view.attention}</Text> : null}
      <Box marginTop={1} flexDirection="column">
        {view.timeline.length === 0 ? (
          view.empty ? null : (
            <Box flexDirection="column">
              <Text dimColor>No steps yet. The timeline starts when this session is pinned.</Text>
              <Text dimColor>New activity appears here as the agent reads, edits, runs commands, or delegates.</Text>
            </Box>
          )
        ) : (
          view.timeline.map((line, index) => (
            <Text key={`${line.time}-${index}`} wrap="truncate">
              <Text dimColor>{line.time} </Text>
              {line.delegated ? <Text color="magenta">delegated </Text> : null}
              <Text>{line.label}</Text>
              {line.hint ? <Text dimColor> · {line.hint}</Text> : null}
              {line.outcome ? (
                <Text color={line.outcome === "failed" ? "red" : "green"}> — {line.outcome}</Text>
              ) : null}
              {line.current && line.elapsed ? <Text dimColor> ({line.elapsed})</Text> : null}
            </Text>
          ))
        )}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>{view.footer}</Text>
      </Box>
    </Box>
  )
}
