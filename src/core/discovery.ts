import { Buffer } from 'node:buffer'
import { z } from 'zod'
import type { Asset, PrecacheOptions } from '../types'
import { createMatcher, routeUrl } from './options'

/**
 * Explicit framework export. File names are literal output paths, not globs.
 */
const framework = z.strictObject({
  routes: z.record(z.string(), z.array(z.string().min(1)).min(1)),
})

/**
 * Vite manifest records use source keys for imports and output paths for assets.
 */
const vite = z.record(
  z.string(),
  z.object({
    file: z.string().min(1),
    src: z.string().optional(),
    imports: z.array(z.string()).optional(),
    dynamicImports: z.array(z.string()).optional(),
    css: z.array(z.string()).optional(),
    assets: z.array(z.string()).optional(),
  }),
)

/**
 * @param path - Output-relative HTML path.
 * @returns A directory route for nested index pages, or a literal HTML URL.
 */
function htmlRoute(path: string) {
  if (path === 'index.html' || !/\.html?$/i.test(path)) {
    return undefined
  }

  return path.replace(/\/index\.html$/, '')
}

/**
 * @param source - Vite source path, such as src/pages/help/index.vue.
 * @returns A concrete page path. Route parameters need explicit mappings.
 */
function pageRoute(source: string) {
  const page = /(?:^|\/)pages\/(.+)\.(?:vue|svelte|[jt]sx?|astro)$/i.exec(
    source,
  )?.[1]

  if (page === undefined || /[[\]:*?#]/.test(page)) {
    return undefined
  }

  return page.replace(/(^|\/)index$/, '') || '/'
}

/**
 * @param path - Manifest path inside the output directory.
 * @param assets - Build outputs after exclusions.
 * @returns Literal entry files per route, including metadata-only dependencies.
 */
async function manifestRoutes(path: string, assets: Map<string, Asset>) {
  const asset = assets.get(path)

  if (asset === undefined) {
    throw new Error(`Missing route manifest: ${path}`)
  }

  const body = typeof asset === 'function' ? await asset() : asset

  assets.set(path, body)
  const raw: unknown = JSON.parse(Buffer.from(body).toString())
  const parsed = framework.safeParse(raw)

  if (parsed.success) {
    return Object.entries(parsed.data.routes)
  }

  const result = vite.safeParse(raw)

  if (!result.success) {
    throw new Error(`Invalid route manifest: ${path} (${result.error.message})`)
  }

  const entries = new Map(Object.entries(result.data))
  const routes: [string, string[]][] = []

  for (const [key, entry] of entries) {
    const route = pageRoute(entry.src ?? key) ?? htmlRoute(entry.src ?? key)

    if (route !== undefined) {
      routes.push([route, viteFiles(key, entries)])
    }
  }

  return routes
}

/**
 * @param key - Page entry in the Vite manifest.
 * @param entries - All chunks indexed by source key.
 * @returns Files reachable via static and dynamic edges, including CSS and assets.
 */
function viteFiles(
  key: string,
  entries: Map<string, z.infer<typeof vite>[string]>,
) {
  const files = new Set<string>()
  const queue = new Set([key])

  for (const id of queue) {
    const item = entries.get(id)

    if (!item) {
      throw new Error(`Missing route manifest import: ${id}`)
    }

    files.add(item.file)

    for (const file of [...(item.css ?? []), ...(item.assets ?? [])]) {
      files.add(file)
    }

    for (const next of [
      ...(item.imports ?? []),
      ...(item.dynamicImports ?? []),
    ]) {
      queue.add(next)
    }
  }

  return [...files]
}

/**
 * @param assets - Outputs after exclusions, including route-only candidates.
 * @param options - Discovery sources and explicit route overrides.
 * @param base - Normalized deployment prefix.
 * @returns Explicit groups followed by discovered paths in stable order.
 */
export async function routeEntries(
  assets: Map<string, Asset>,
  options: PrecacheOptions,
  base: string,
) {
  const result = new Map<string, Set<string>>()
  // Preserve the original raw-key order for explicit configurations because
  // route order contributes to the generated worker version.
  const definitions = Object.entries(options.routes ?? {}).toSorted(
    ([a], [b]) => (a < b ? -1 : 1),
  )
  const discovered = new Map<string, Set<string>>()

  for (const [route, patterns] of definitions) {
    const url = routeUrl(base, route)
    const match = createMatcher(patterns)
    const files = new Set([...assets.keys()].filter(file => match(file)))

    if (!files.size || result.has(url)) {
      throw new Error(`Empty or duplicate offline route: ${route}`)
    }

    result.set(url, files)
  }

  const add = (route: string, files: string[]) => {
    const url = routeUrl(base, route)

    if (result.has(url)) {
      return
    }

    const group = discovered.get(url) ?? new Set<string>()

    for (const file of files) {
      if (assets.has(file)) {
        group.add(file)
      }
    }

    if (group.size) {
      discovered.set(url, group)
    }
  }

  await discover(assets, options.discoverRoutes, add)

  for (const path of [...discovered.keys()].toSorted()) {
    const files = discovered.get(path)

    if (files) {
      result.set(path, files)
    }
  }

  return result
}

/**
 * @param assets - Candidate output files.
 * @param discovery - HTML and manifest source selection.
 * @param add - Merge each discovered entry into a group.
 */
async function discover(
  assets: Map<string, Asset>,
  discovery: PrecacheOptions['discoverRoutes'],
  add: (route: string, files: string[]) => void,
) {
  if (discovery === false || discovery === undefined) {
    return
  }

  if (discovery === true || discovery.html !== false) {
    for (const file of assets.keys()) {
      const path = htmlRoute(file)

      if (path !== undefined) {
        add(path, [file])
      }
    }
  }

  if (discovery !== true && discovery.manifest !== undefined) {
    for (const [route, files] of await manifestRoutes(
      discovery.manifest,
      assets,
    )) {
      add(route, files)
    }
  }
}
