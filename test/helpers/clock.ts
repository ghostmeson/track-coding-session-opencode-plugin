export interface TestClock {
  now(): number
  advance(ms: number): number
  set(value: number): number
}

export function createClock(start = 1_000_000): TestClock {
  let current = start
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms
      return current
    },
    set: (value: number) => {
      current = value
      return current
    },
  }
}
