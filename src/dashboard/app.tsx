import React, { useEffect, useMemo, useRef, useState } from "react"
import { Box, Text, useApp, useInput, useWindowSize } from "ink"
import { emptyFeed } from "../monitor/feed.ts"
import type { FeedAlert, FeedSnapshot } from "../rpc.ts"
import { DashboardClient, type DashboardConnection } from "./client.ts"
import { formatFeed, type DashboardView } from "./format.ts"
import { notifyAlert } from "./notify.ts"

const tones: Record<string, string> = {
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

  const client = useMemo(
    () =>
      new DashboardClient({
        location,
        clientID,
        onFeed: setFeed,
        onAlert: (alert: FeedAlert) => {
          void notifyAlert(alert)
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
      client.setFocus(false)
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

  const markInput = () => {
    client.setFocus(true)
    if (focusTimer.current) clearTimeout(focusTimer.current)
    focusTimer.current = setTimeout(() => client.setFocus(false), 30_000)
  }

  useInput((input, key) => {
    markInput()
    if (input === "q" || key.escape) {
      exit()
      return
    }
    if (key.upArrow) setScroll((value) => value + 1)
    if (key.downArrow) setScroll((value) => Math.max(0, value - 1))
    if (key.pageUp) setScroll((value) => value + visible)
    if (key.pageDown) setScroll((value) => Math.max(0, value - visible))
    if (input === "g") setScroll(Math.max(0, feed.steps.length - visible))
    if (input === "G") setScroll(0)
    if (input === "r") client.resync()
  })

  return (
    <Box flexDirection="column" paddingX={1}>
      <Text dimColor>{view.header}</Text>
      {view.banner ? <Text color={tones[view.tone] ?? "red"}>{view.banner}</Text> : null}
      <Box marginTop={1}>
        <Text bold>{view.headline}</Text>
        <Text> </Text>
        <Text color={tones[view.tone] ?? "white"}>{view.badge}</Text>
      </Box>
      {view.attention ? <Text color={tones[view.tone] ?? "yellow"}>{view.attention}</Text> : null}
      <Box marginTop={1} flexDirection="column">
        {view.timeline.length === 0 ? (
          <Text dimColor>{view.empty ? "No session pinned." : "No steps yet."}</Text>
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
