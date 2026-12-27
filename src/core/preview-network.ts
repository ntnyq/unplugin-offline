import type { ServerResponse } from 'node:http'
import type { Readable } from 'node:stream'
import { parseSize } from './options'
import type { SetupOptions } from './verification-setup'

/**
 * @param settings - Per-response latency and rate, plus transient faults.
 * @returns Local response hooks with independent state for each browser.
 */
export function previewNetwork(settings: SetupOptions) {
  const latency = Number(settings.latency ?? 0)
  const rate = parseSize(settings.bandwidth?.replace(/\/s$/, ''))

  if (!Number.isSafeInteger(latency) || latency < 0 || latency > 2 ** 31 - 1) {
    throw new Error('Invalid --latency in milliseconds')
  }

  if (!rate) {
    throw new Error('Expected a positive --bandwidth')
  }

  const pending = new Set(
    (settings['fail-request'] ?? []).map(
      path => new URL(path.replace(/^\//, ''), 'http://localhost/').pathname,
    ),
  )

  return {
    fail(path: string) {
      return pending.delete(path.split('?')[0] ?? path)
    },
    check() {
      if (pending.size) {
        throw new Error(
          `No matching request for --fail-request: ${[...pending].join(', ')}`,
        )
      }
    },
    setHeaders(
      response: ServerResponse,
      _path: string,
      stats: { size: number },
    ) {
      // Delay the body by its modeled transfer time. Each concurrent response
      // has its own rate. Pausing the source avoids buffering entire files.
      const delay = latency + Math.ceil((stats.size * 1000) / rate)

      if (delay > 0) {
        response.once('pipe', (source: Readable) => {
          // Node resumes the source as pipe() returns, before the first file read.
          queueMicrotask(() => source.pause())
          const timer = setTimeout(
            () => source.resume(),
            Math.min(delay, 2 ** 31 - 1),
          )

          response.once('close', () => {
            clearTimeout(timer)
            source.destroy()
          })
        })
      }
    },
  }
}
