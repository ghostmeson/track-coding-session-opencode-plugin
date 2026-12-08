import { describe, expect, test } from "bun:test"
import { readGitLog, parseGitLog } from "../src/monitor/git-log.ts"

const output = [
  "\x1eaaa1111\x1f1000010000\x1fU1 Archive core",
  "src/archive/core.ts",
  "test/archive-core.test.ts",
  "",
  "\x1ebbb2222\x1f1000020000\x1fU3 ZIP reader",
  "src/archive/zip.ts",
  "",
].join("\n")

describe("git log evidence", () => {
  test("parses commits with files", () => {
    const commits = parseGitLog(output)
    expect(commits).toHaveLength(2)
    expect(commits[0]).toMatchObject({
      hash: "aaa1111",
      subject: "U1 Archive core",
      files: ["src/archive/core.ts", "test/archive-core.test.ts"],
    })
    expect(commits[1]?.at).toBe(1_000_020_000_000)
  })

  test("bounds the read at the task start and caps the count", async () => {
    let args: string[] = []
    const read = await readGitLog(
      { location: "/project", since: 1_000_000 },
      4,
      async (input) => {
        args = input
        return { stdout: output }
      },
    )
    expect(args).toContain("--since=1970-01-01T00:16:40.000Z")
    expect(args).toContain("-n")
    expect(args).toContain("200")
    expect(read.evidenceRevision).toBe(4)
    expect(read.commits).toHaveLength(2)
  })

  test("returns a notice when git fails", async () => {
    const read = await readGitLog({ location: "/missing", since: 0 }, 1, async () => {
      throw new Error("not a repository")
    })
    expect(read.commits).toEqual([])
    expect(read.notice).toBe("Commit history unavailable")
  })
})
