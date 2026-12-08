import { execFile } from "node:child_process"
import { promisify } from "node:util"
import type { Commit, GitRead } from "./types.ts"

export type { GitRead } from "./types.ts"

const run = promisify(execFile)

export type GitExec = (
  args: string[],
  options: { cwd: string; timeout: number; maxBuffer: number },
) => Promise<{ stdout: string }>

export interface GitReadInput {
  location: string
  since: number
}

export const COMMIT_LIMIT = 200
export const COMMIT_TIMEOUT_MS = 4_000

export function parseGitLog(output: string): Commit[] {
  const commits: Commit[] = []
  for (const chunk of output.split("\x1e")) {
    const trimmed = chunk.replace(/^\s+/, "")
    if (!trimmed) continue
    const lines = trimmed.split(/\r?\n/)
    const header = lines[0] ?? ""
    const [hash, seconds, subject] = header.split("\x1f")
    if (!hash || !seconds) continue
    commits.push({
      hash,
      subject: (subject ?? "").trim(),
      at: Number(seconds) * 1_000,
      files: lines
        .slice(1)
        .map((line) => line.trim())
        .filter(Boolean),
    })
  }
  return commits
}

export async function readGitLog(
  input: GitReadInput,
  evidenceRevision = 0,
  exec: GitExec = async (args, options) => run("git", args, options),
): Promise<GitRead> {
  const args = [
    "log",
    `-n`,
    String(COMMIT_LIMIT),
    ...(input.since > 0 ? [`--since=${new Date(input.since).toISOString()}`] : []),
    "--name-only",
    "--format=%x1e%H%x1f%ct%x1f%s",
    "--",
  ]
  try {
    const { stdout } = await exec(args, {
      cwd: input.location,
      timeout: COMMIT_TIMEOUT_MS,
      maxBuffer: 2 * 1024 * 1024,
    })
    return {
      commits: parseGitLog(stdout),
      evidenceRevision,
      notice: null,
    }
  } catch {
    return {
      commits: [],
      evidenceRevision,
      notice: "Commit history unavailable",
    }
  }
}
