export interface HeadlineInput {
  sessionTitle: string
  currentStep: string
  recentSteps: string[]
  files: string[]
  lastAssistantLine: string
  status: string
}

export function buildHeadlinePrompt(input: HeadlineInput): string {
  const recent = input.recentSteps.length > 0 ? input.recentSteps.join(" | ") : "(none yet)"
  const files = input.files.length > 0 ? input.files.join(", ") : "(none)"
  return [
    "You are a concise progress narrator for a coding session.",
    "Write one short present-tense line naming the feature or task the agent is currently building.",
    "Use the session title, current step, recent steps, files, and the last assistant line.",
    "Maximum 70 characters. No markdown, no quotes, no trailing punctuation.",
    "If the activity is ambiguous, name the current action.",
    "",
    `Session title: ${input.sessionTitle || "(untitled)"}`,
    `Current step: ${input.currentStep || "(none)"}`,
    `Recent steps: ${recent}`,
    `Files: ${files}`,
    `Last assistant line: ${input.lastAssistantLine.slice(0, 400) || "(none)"}`,
    `State: ${input.status}`,
  ].join("\n")
}

export function headlineDigest(input: HeadlineInput): string {
  return JSON.stringify({
    sessionTitle: input.sessionTitle,
    currentStep: input.currentStep,
    recentSteps: input.recentSteps,
    files: input.files,
    lastAssistantLine: input.lastAssistantLine.slice(0, 400),
    status: input.status,
  })
}
