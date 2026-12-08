import type { ChildRecord, Commit, HistoryMessage } from "../../src/monitor/types.ts"

export const VITA_PLAN = `# Vita archive plan

### U1. Archive core
- **Files:** \`src/archive/core.ts\`, \`test/archive-core.test.ts\`
- **Status:** done

### U2. Vita preview card
- **Files:** \`src/ui/preview.c\`, \`test/preview.test.ts\`

### U3. ZIP reader
- **Files:** \`src/archive/zip.ts\`, \`test/zip.test.ts\`

### U4. Settings screen
- **Files:** \`src/ui/settings.c\`

### U5. FTP lane
- **Files:** \`src/net/ftp.ts\`

### U6. Progress bar
- **Files:** \`src/ui/progress.c\`

### U7. Bundle export
- **Files:** \`src/archive/bundle.ts\`

### U8. Extraction job
- **Files:** \`src/archive/aes.ts\`, \`test/aes.test.ts\`

### U9. Preview list
- **Files:** \`src/archive/aes-worker.ts\`

### U10. AES-256 creation
- **Files:** \`src/crypto/aes.ts\`

### U11. Cleanup pass
- **Files:** \`src/archive/cleanup.ts\`

### U12. Docs pass
- **Files:** \`docs/vita.md\`
- **Status:** done
`

export const VITA_PLAN_PATH = "docs/plans/vita-archive.md"

const SUBJECTS: Record<string, string> = {
  U1: "Archive core",
  U3: "ZIP reader",
  U4: "Settings screen",
  U5: "FTP lane",
  U6: "Progress bar",
  U7: "Bundle export",
}

const commit = (hash: string, unit: string, files: string[], at: number): Commit => ({
  hash,
  subject: `${unit} ${SUBJECTS[unit] ?? unit}`,
  at,
  files,
})

export const VITA_COMMITS: Commit[] = [
  commit("aaa1111", "U1", ["src/archive/core.ts", "test/archive-core.test.ts"], 1_000_010),
  commit("bbb2222", "U3", ["src/archive/zip.ts", "test/zip.test.ts"], 1_000_020),
  commit("ccc3333", "U4", ["src/ui/settings.c"], 1_000_030),
  commit("ddd4444", "U5", ["src/net/ftp.ts"], 1_000_040),
  commit("eee5555", "U6", ["src/ui/progress.c"], 1_000_050),
  commit("fff6666", "U7", ["src/archive/bundle.ts"], 1_000_060),
]

export const VITA_MESSAGES: HistoryMessage[] = [
  {
    id: "compaction",
    at: 1_000_000,
    role: "compaction",
    text: "Earlier work completed the archive core and the ZIP reader.",
    files: [],
    outcome: "succeeded",
  },
  {
    id: "user",
    at: 1_000_001,
    role: "user",
    text: "Implement the Vita archive feature. Plan: docs/plans/vita-archive.md",
    files: [],
  },
  {
    id: "assistant-1",
    at: 1_000_010,
    role: "assistant",
    text: "U1 Archive core is committed (aaa1111).",
    files: [],
  },
  {
    id: "assistant-3",
    at: 1_000_020,
    role: "assistant",
    text: "U3 ZIP reader is committed (bbb2222).",
    files: [],
  },
  {
    id: "assistant-4",
    at: 1_000_030,
    role: "assistant",
    text: "U4 Settings screen is committed (ccc3333).",
    files: [],
  },
  {
    id: "assistant-5",
    at: 1_000_040,
    role: "assistant",
    text: "U5 FTP lane is committed (ddd4444).",
    files: [],
  },
  {
    id: "assistant-6",
    at: 1_000_050,
    role: "assistant",
    text: "U6 Progress bar is committed (eee5555).",
    files: [],
  },
  {
    id: "assistant-7",
    at: 1_000_060,
    role: "assistant",
    text: "U7 Bundle export is committed (fff6666).",
    files: [],
  },
  {
    id: "assistant-2",
    at: 1_000_070,
    role: "assistant",
    text: "U2 Vita preview card is in flight.",
    files: [],
  },
  {
    id: "assistant-risk",
    at: 1_000_080,
    role: "assistant",
    text: "AES-256 creation is impossible because the SDK's AES path is stubbed.",
    files: [],
  },
  {
    id: "assistant-next",
    at: 1_000_090,
    role: "assistant",
    text: "Next: U8 Extraction job.",
    files: [],
  },
]

export const VITA_CHILDREN: ChildRecord[] = [
  {
    id: "child-u2",
    title: "Implement U2 Vita preview card",
    agent: "general",
    parentID: "vita",
    unit: "U2",
    startedAt: 1_000_070,
    settled: false,
  },
]
