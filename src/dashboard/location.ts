export function resolveLocation(env: NodeJS.ProcessEnv, args: string[]): string | undefined {
  return env.OPENCODE_MONITOR_LOCATION ?? (args[0] === "--location" ? args[1] : args[0])
}
