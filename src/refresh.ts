import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

function defaultIsExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/**
 * Resolves the colab CLI binary from either a user-configured path or standard public locations.
 */
export function resolveColabBin(
  customPath: string,
  checkExecutable: (path: string) => boolean = defaultIsExecutable,
  home: string = homedir()
): string | null {
  const trimmed = customPath.trim()
  if (trimmed) {
    const expanded = trimmed.startsWith('~/') ? join(home, trimmed.slice(2)) : trimmed
    return checkExecutable(expanded) ? expanded : null
  }
  const candidates = [
    join(home, '.local/bin/colab'),
    '/opt/homebrew/bin/colab',
    '/usr/local/bin/colab'
  ]
  for (const c of candidates) {
    if (checkExecutable(c)) return c
  }
  return null
}

/**
 * Single-flight refresh runner that always clears its active promise lock in `finally`,
 * preventing permanent deadlocks on early returns (such as missing CLI) or thrown errors.
 */
export function createRefreshRunner<T, Args extends unknown[]>(
  fn: (...args: Args) => Promise<T>
): {
  run: (...args: Args) => Promise<T>
  isRunning: () => boolean
} {
  let inflight: Promise<T> | null = null

  return {
    run(...args: Args): Promise<T> {
      if (inflight) return inflight

      let task!: Promise<T>
      task = (async (): Promise<T> => {
        try {
          return await fn(...args)
        } finally {
          if (inflight === task) {
            inflight = null
          }
        }
      })()

      inflight = task
      return task
    },
    isRunning(): boolean {
      return inflight !== null
    }
  }
}
