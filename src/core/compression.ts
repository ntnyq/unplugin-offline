import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import type { CompressedSizes, OfflineReport } from '../types'

/**
 * @returns A per-build collector. Measure each local output while its final
 *   bytes are in memory and keep the estimates out of the worker manifest.
 */
export function compressionStats() {
  const files = new Map<string, CompressedSizes>()

  function sum(urls: Iterable<string>) {
    const result = { gzip: 0, brotli: 0 }

    for (const url of urls) {
      const sizes = files.get(url)

      if (sizes) {
        result.gzip += sizes.gzip
        result.brotli += sizes.brotli
      }
    }

    return result
  }

  return {
    measure(url: string, body: string | Uint8Array) {
      files.set(url, {
        gzip: gzipSync(body).length,
        // Quality four bounds analysis time for large bundles.
        brotli: brotliCompressSync(body, {
          params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
        }).length,
      })
    },
    summary(report: OfflineReport) {
      const routes = Object.entries(report.routes)

      return {
        initial: sum(report.entries.map(entry => entry.url)),
        total: sum(files.keys()),
        routes: Object.fromEntries(
          routes.map(([path, group]) => [
            path,
            sum(group.map(entry => entry.url)),
          ]),
        ),
        files: Object.fromEntries(files),
      }
    },
  }
}
