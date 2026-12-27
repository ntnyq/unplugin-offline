import { Buffer } from 'node:buffer'
import type { Asset, PrecacheOptions } from '../types'
import { createMatcher, routeUrl } from './options'

/**
 * @param assets - Files remaining after exclusions.
 * @param groups - Map of routes to entry files.
 * @param base - Deployment base path.
 * @param chunks - Chunk and asset relationships supplied by the bundler.
 * @returns Route groups, entry files and parsed references for diagnostics.
 */
export async function collectRoutes(
  assets: Map<string, Asset>,
  groups: PrecacheOptions['routes'],
  base: string,
  chunks = new Map<string, string[]>(),
) {
  const result = new Map<string, string[]>()
  const graph = new Map<string, Awaited<ReturnType<typeof readImports>>>()
  const roots = new Set<string>()

  const definitions = Object.entries(groups ?? {}).toSorted(([a], [b]) =>
    a < b ? -1 : 1,
  )

  for (const [route, patterns] of definitions) {
    const url = routeUrl(base, route)
    const match = createMatcher(patterns)
    const files = new Set([...assets.keys()].filter(file => match(file)))

    files.forEach(file => roots.add(file))

    if (!files.size || result.has(url)) {
      throw new Error(`Empty or duplicate offline route: ${route}`)
    }

    for (const name of files) {
      // Add unseen dependencies while iterating the Set so shared modules are
      // parsed only once.
      const imports =
        // oxlint-disable-next-line no-await-in-loop
        graph.get(name) ?? (await readImports(name, assets, base))

      graph.set(name, imports)

      for (const dependency of [
        ...imports.files,
        ...(chunks.get(name) ?? []),
      ].filter(item => assets.has(item))) {
        files.add(dependency)
      }
    }

    result.set(url, [...files].toSorted())
  }

  return {
    groups: result,
    graph,
    roots,
  }
}

/**
 * @param name - Output file name of the module.
 * @param assets - File map local to this analysis.
 * @param base - Deployment base path.
 * @returns Resolved file names, external URLs and computed imports.
 */
export async function readImports(
  name: string,
  assets: Map<string, Asset>,
  base: string,
) {
  if (!/\.(?:m?js|css|html?)$/i.test(name)) {
    return {
      files: [],
      external: [],
      computed: [],
    }
  }

  const asset = assets.get(name)

  if (asset === undefined) {
    throw new Error(`Missing module: ${name}`)
  }

  // Only dependency analysis needs the CSS and JavaScript parsers.
  const { parseDependencies } = await import('./dependencies').catch(
    (err: unknown) => {
      if (
        err instanceof Error &&
        'code' in err &&
        err.code === 'ERR_MODULE_NOT_FOUND' &&
        /['"](?:css-tree|es-module-lexer)['"]/.test(err.message)
      ) {
        throw new Error(
          'Dependency analysis for precache.routes or diagnostics requires optional parsers. Run pnpm add -D css-tree@^3.2.1 es-module-lexer@^3.0.6',
          { cause: err },
        )
      }

      throw err
    },
  )
  const body = typeof asset === 'function' ? await asset() : asset

  assets.set(name, body)

  return parseDependencies(
    name,
    Buffer.from(body).toString(),
    base === './' ? '/' : base,
  )
}
