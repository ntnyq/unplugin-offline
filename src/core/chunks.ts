import { Buffer } from 'node:buffer'
import type { Asset } from '../types'
import { WORKER_MARKER } from './outputs'

/**
 * @param script - Existing script in the output directory, possibly from
 *   another tool.
 * @returns Chunk relationships saved at build time. Directory checks parse only
 *   JSON and hash the actual files again.
 */
export async function readChunks(script: Asset | undefined) {
  const chunks = new Map<string, string[]>()

  if (script === undefined) {
    return chunks
  }

  const source = Buffer.from(
    typeof script === 'function' ? await script() : script,
  ).toString()
  const prefix = `${WORKER_MARKER}self.offlineConfig = `

  if (!source.startsWith(prefix)) {
    return chunks
  }

  const end = source.indexOf(';\n', prefix.length)

  try {
    const record: unknown = JSON.parse(source.slice(prefix.length, end))

    if (!hasChunks(record)) {
      return chunks
    }

    for (const [file, items] of Object.entries(record.chunks)) {
      if (
        Array.isArray(items) &&
        items.every((item: unknown) => typeof item === 'string')
      ) {
        chunks.set(file, items)
      }
    }
  } catch {
    // The check command reports corrupt scripts by comparing their bytes with
    // the expected output.
  }

  return chunks
}

/**
 * @param record - Parsed worker configuration.
 * @returns Whether the configuration includes a chunk map.
 */
function hasChunks(
  record: unknown,
): record is { chunks: Record<string, unknown> } {
  return (
    typeof record === 'object' &&
    record !== null &&
    'chunks' in record &&
    typeof record.chunks === 'object' &&
    record.chunks !== null
  )
}

/**
 * @param graph - Bundler dependency graph or chunk map from a previous build in
 *   this directory.
 * @param groups - Asset groups after applying exclusions.
 * @param inspect - Preserve links to excluded outputs for directory diagnostics.
 * @returns Chunk relationships used by this build, sorted by file name for
 *   reproducible versions.
 */
export function routeChunks(
  graph: Map<string, string[]>,
  groups: Map<string, string[]>,
  inspect = false,
) {
  const files = new Set([...groups.values()].flat())
  const sources = inspect ? graph.keys() : files
  const chunks = new Map<string, string[]>()

  for (const file of [...sources].toSorted()) {
    const imports =
      graph.get(file)?.filter(item => inspect || files.has(item)) ?? []

    if (imports.length) {
      chunks.set(file, [...new Set(imports)].toSorted())
    }
  }

  return chunks.size ? Object.fromEntries(chunks) : undefined
}
