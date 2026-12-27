import type { PrecacheEntry } from '../types'
import { fetchEntry, scope } from './storage'

/**
 * @param error - Fetch or verification failure.
 * @returns Minimum delay in milliseconds, or Infinity for permanent failures.
 */
function retryAfter(error: unknown) {
  // Fetch and interrupted response bodies reject with TypeError.
  if (error instanceof TypeError) {
    return 0
  }

  if (!(
    error instanceof Error &&
    'response' in error &&
    error.response instanceof Response
  )) {
    return Infinity
  }

  const { status, headers } = error.response

  if (status !== 429 && (status < 500 || status >= 600)) {
    return Infinity
  }

  return parseRetryAfter(headers.get('retry-after'))
}

/**
 * @param value - Retry-After header of a transient HTTP response.
 * @returns A nonnegative wait in milliseconds, ignoring missing or invalid dates.
 */
function parseRetryAfter(value: string | null) {
  if (value === null) {
    return 0
  }

  // HTTP permits either delay-seconds or an absolute HTTP date.
  return /^\d+$/.test(value)
    ? Number(value) * 1000
    : Math.max(0, Date.parse(value) - Date.now()) || 0
}

/**
 * @param delay - Backoff interval in milliseconds.
 * @param signal - Aborts the wait on pause, cancellation, or sibling failure.
 * @returns A promise that settles immediately if the batch is interrupted.
 */
function waitForRetry(delay: number, signal: AbortSignal) {
  signal.throwIfAborted()

  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(new DOMException('Download interrupted', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, delay)

    signal.addEventListener('abort', abort, { once: true })
  })
}

/**
 * @param entry - Manifest asset to fetch and verify.
 * @param signal - Shared batch cancellation signal.
 * @returns The first verified response. Exhaustion preserves the last error.
 */
export async function fetchWithRetry(
  entry: PrecacheEntry,
  signal: AbortSignal,
) {
  const retry = scope.offlineConfig.options.retry

  if (!retry) {
    return fetchEntry(entry, signal)
  }

  let delay = retry.delay

  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted()

    try {
      // Attempts for one file share a single download concurrency slot.
      // oxlint-disable-next-line no-await-in-loop
      return await fetchEntry(entry, signal)
    } catch (err) {
      const wait = Math.max(delay, retryAfter(err))

      if (attempt >= retry.attempts || wait > retry.maxDelay) {
        throw err
      }

      // oxlint-disable-next-line no-await-in-loop
      await waitForRetry(wait, signal)

      if (retry.backoff === 'exponential') {
        delay = Math.min(retry.maxDelay, delay * 2)
      }
    }
  }
}
