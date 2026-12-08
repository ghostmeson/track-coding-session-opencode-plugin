import { describe, expect, test } from "bun:test"
import { normalizeHistory, parseBackgroundResult } from "../src/monitor/history.ts"

describe("history normalization", () => {
  test("normalizes user, assistant, tool, compaction, idle, and shell messages", () => {
    const history = normalizeHistory(
      [
        {
          id: "c1",
          type: "compaction",
          status: "completed",
          summary: "Earlier: U1 landed.",
          time: { created: 1 },
        },
        { id: "u1", type: "user", text: "Build it", files: [{ name: "docs/plans/a.md" }], time: { created: 2 } },
        {
          id: "a1",
          type: "assistant",
          time: { created: 3 },
          content: [
            { type: "text", text: "U1 is committed." },
            {
              type: "tool",
              id: "t1",
              name: "bash",
              time: { created: 4 },
              state: {
                status: "completed",
                input: { command: "bun test" },
                content: [{ type: "text", text: "2 passed" }],
              },
            },
          ],
        },
        { id: "i1", type: "idle", outcome: "succeeded", time: { created: 5 } },
        {
          id: "s1",
          type: "shell",
          command: "bun run demo",
          status: "exited",
          time: { created: 6 },
        },
      ],
      9,
    )

    expect(history.evidenceRevision).toBe(9)
    expect(history.compactionBoundary?.summary).toContain("U1 landed")
    expect(history.messages.map((message) => message.role)).toEqual([
      "compaction",
      "user",
      "assistant",
      "tool",
      "idle",
      "shell",
    ])
    expect(history.messages[1]?.files).toEqual(["docs/plans/a.md"])
    expect(history.messages[3]?.tool).toMatchObject({
      name: "bash",
      status: "completed",
      input: { command: "bun test" },
    })
    expect(history.messages[3]?.text).toBe("2 passed")
  })

  test("parses synthetic background results for child settlement", () => {
    const result = parseBackgroundResult(
      '<background-result kind="subagent" sessionID="child-1" title="Implement U2">\nU2 finished.\n</background-result>',
    )
    expect(result).toMatchObject({
      kind: "subagent",
      sessionID: "child-1",
      title: "Implement U2",
      unit: "U2",
    })
    expect(result?.text).toContain("U2 finished")
    expect(parseBackgroundResult("plain text")).toBeNull()
  })
})
