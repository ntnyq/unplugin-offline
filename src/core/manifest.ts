import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
// Both the build and test plugins compile the worker into a standalone script string.
// oxlint-disable-next-line import/default
import queueSource from '../sw/queue.ts?offline-queue'
// oxlint-disable-next-line import/default
import workerSource from '../sw/worker.ts?offline'
import type {
  AdditionalAsset,
  Asset,
  OfflineReport,
  Options,
  PrecacheEntry,
} from '../types'
import { addResources } from './additional'
import { readChunks, routeChunks } from './chunks'
import { diagnose } from './diagnostics'
import { syncRegistration, externalRegistration, REGISTER_FILE } from './html'
import { requiredFiles, runBuild, transformSelection } from './lifecycle'
import { encodePath, createMatcher, resolveOptions } from './options'
import type { ResolvedOptions } from './options'
import {
  checkOutput,
  REPORT_FILE,
  HTML_REPORT_FILE,
  emitFiles,
  REGISTER_MARKER,
} from './outputs'
import { compareReports, validate, printReport, routeStats } from './report'
import { collectRoutes } from './routes'

/**
 * @param data - Raw output bytes or a serialized manifest.
 * @returns The full SHA-256 digest in hexadecimal.
 */
function digest(data: string | Uint8Array) {
  return createHash('sha256').update(data).digest('hex')
}

/**
 * @param asset - File content or a lazy loader.
 * @returns File content as bytes or a string.
 */
async function read(asset: Asset) {
  return typeof asset === 'function' ? asset() : asset
}

/**
 * @param assets - All outputs keyed by paths relative to the output directory.
 * @param options - User configuration.
 * @param file - Generated script file name.
 * @returns Sorted candidates and reasons for exclusions.
 */
function selectAssets(
  assets: Map<string, Asset>,
  options: Options,
  file: string,
) {
  const {
    navigateFallback: fallback = assets.has('index.html') && 'index.html',
    precache = {},
  } = options
  const { include: patterns = ['**/*'], exclude: ignored = [] } = precache
  const include = createMatcher(patterns)
  const exclude = createMatcher(
    precache.excludeSourceMaps === false ? ignored : [...ignored, /\.map$/],
    true,
  )

  const allowed = new Map(assets)
  const excluded: OfflineReport['excluded'] = []
  const selected: string[] = []

  allowed.delete(file)
  allowed.delete(REPORT_FILE)
  allowed.delete(HTML_REPORT_FILE)

  for (const name of [...allowed.keys()].toSorted()) {
    if (exclude(name)) {
      allowed.delete(name)
      excluded.push({ file: name, reason: 'exclude' })
    } else if (!include(name)) {
      excluded.push({ file: name, reason: 'include' })
    } else {
      selected.push(name)
    }
  }

  return transformSelection({ fallback, selected, allowed, excluded }, options)
}

/**
 * @param assets - Build assets keyed by output-relative paths.
 * @param options - Shared generation options.
 * @param chunks - Bundler dependency graph. Directory mode recovers chunk links
 *   from the existing script.
 * @returns The precache analysis and files to add or replace.
 */
export async function analyze(
  assets: Map<string, Asset>,
  options: Options,
  chunks?: Map<string, string[]>,
) {
  return runBuild(assets, options.hooks, () => compile(assets, options, chunks))
}

/**
 * @param assets - Outputs available during the build.
 * @param options - Generation settings shared by all adapters.
 * @param chunks - Optional relationships supplied by the bundler.
 * @returns Worker, registration changes and the validated manifest analysis.
 */
async function compile(
  assets: Map<string, Asset>,
  options: Options,
  chunks?: Map<string, string[]>,
) {
  const config = resolveOptions(options)
  const inputs = await registrationInputs(assets, options, config.file)
  const selection = await selectAssets(inputs, options, config.file)
  const { allowed, required } = selection
  const precache = {
    incremental: options.preset !== 'minimal',
    ...options.precache,
  }
  const analysis = await resolveRoutes(allowed, precache, config.base, {
    chunks,
    script: assets.get(config.file),
    diagnostics: options.diagnostics,
  })

  const { groups, links } = analysis
  const files = new Map<string, string>()
  const input = { assets, ...selection }
  const entryByFile = await collectEntries(input, groups, files, {
    config,
    injectRegister: options.injectRegister ?? true,
  })

  const { report, fallback } = createReport(selection, groups, entryByFile, {
    ...config,
    additional: precache.additional ?? [],
  })

  if (options.previousReport) {
    report.diff = compareReports(
      options.previousReport,
      report,
      precache.incremental,
    )
  }

  report.missing = [...required]
  report.errors = validate(report, precache, config.base)
  Object.assign(
    report,
    await diagnose(report, options.diagnostics, {
      ...analysis,
      assets: allowed,
      base: config.base,
      selected: selection.selected,
      required: [...requiredFiles(options, selection.fallback), REGISTER_FILE],
    }),
  )

  const payload = {
    ...workerConfig(config, report, precache, fallback),
    chunks: links,
  }

  // Use the first 80 bits of the digest for the cache name. Include the worker
  // template so a failed installation after a template change leaves the old
  // cache intact.
  const worker = generateWorker(payload, options, groups.size > 0)

  report.version = digest(JSON.stringify(payload) + worker).slice(0, 20)
  emitFiles(report, files, { payload, worker }, options)

  return {
    files,
    report,
  }
}

/**
 * @param payload - Final manifest and runtime settings.
 * @param options - Requested features and preset.
 * @param routes - Whether the build includes on-demand route groups.
 * @returns The precompiled script for the enabled features.
 */
function generateWorker(
  payload: ReturnType<typeof workerConfig>,
  options: Options,
  routes: boolean,
) {
  const config = payload.options

  const source = workerSource({
    runtime:
      Boolean(config.runtimeCaching) ||
      config.rules.some(rule => Boolean(rule.cache)),
    retry: Boolean(config.retry),
    routes,
    incremental: config.incremental,
    range: options.rangeRequests === true,
    diagnostics: options.diagnostics?.requests === true,
    custom: Boolean(
      options.diagnostics?.requests === true ||
      (options.preset === 'minimal' &&
        config.strategy === 'stale-while-revalidate') ||
      config.rules.length ||
      config.scripts.length ||
      payload.entries.some(entry => entry.additional),
    ),
    management: options.preset !== 'minimal' || routes,
  })

  return appendQueue(source, Boolean(config.requestQueue))
}

/**
 * @param source - Compiled service worker.
 * @param enabled - Whether the application opted into deferred writes.
 * @returns Worker with optional queue support.
 */
function appendQueue(source: string, enabled: boolean) {
  return enabled ? `${source}\n${queueSource}` : source
}

/**
 * @param name - Output path.
 * @param asset - File that passed the selection rules.
 * @param files - Output map that collects HTML changes.
 * @param settings - Registration script settings and injection mode.
 * @returns A manifest entry with the digest of the final published content.
 */
async function createEntry(
  name: string,
  asset: Asset | undefined,
  files: Map<string, string>,
  settings: {
    config: ResolvedOptions
    injectRegister: NonNullable<Options['injectRegister']>
  },
) {
  const { config, injectRegister } = settings

  if (asset === undefined) {
    throw new Error(`Missing asset: ${name}`)
  }

  let body = await read(asset)

  if (/\.html?$/i.test(name)) {
    const source = Buffer.from(body).toString()

    body = syncRegistration(source, config, name, injectRegister)

    if (body !== source) {
      files.set(name, body)
    }
  }

  const entry = {
    url: config.base + encodePath(name),
    size: Buffer.byteLength(body),
    revision: digest(body),
  }

  return entry
}

/**
 * @param assets - Assets from the bundler or file system.
 * @param options - Generation rules and build budgets.
 * @param chunks - Chunk dependencies supplied by the bundler.
 * @returns Validated files ready to write and the build report.
 */
export async function prepare(
  assets: Map<string, Asset>,
  options: Options,
  chunks?: Map<string, string[]>,
) {
  return runBuild(assets, options.hooks, async () => {
    const result = await compile(assets, options, chunks)
    const { report } = result

    for (const [name, output] of result.files) {
      const existing = assets.get(name)

      if (
        existing !== undefined &&
        (name === HTML_REPORT_FILE || !/\.html?$/i.test(name))
      ) {
        // Check only the scripts and report this run will write.
        // oxlint-disable-next-line no-await-in-loop
        checkOutput(name, Buffer.from(await read(existing)).toString(), output)
      }
    }

    printReport(report, options.report)

    return result
  })
}

/**
 * @param selection - Selected local files and reasons for exclusions.
 * @param groups - Files available for each route download.
 * @param entryByFile - Shared entries so each file is hashed only once.
 * @param config - Additional download URLs and deployment path.
 * @returns Complete manifests for each route and initial precache statistics.
 */
function createReport(
  selection: Pick<
    Awaited<ReturnType<typeof selectAssets>>,
    'excluded' | 'selected' | 'fallback'
  >,
  groups: Map<string, string[]>,
  entryByFile: Map<string, PrecacheEntry>,
  config: {
    base: string
    file: string
    additional: (string | AdditionalAsset)[]
    idleRoutes: string[]
  },
): { report: OfflineReport; fallback: string | false } {
  const { excluded, selected } = selection

  for (const route of config.idleRoutes) {
    if (!groups.has(route)) {
      throw new Error(`Unknown precache.idleRoutes route: ${route}`)
    }
  }

  function entry(name: string) {
    const item = entryByFile.get(name)

    if (!item) {
      throw new Error(`Missing asset: ${name}`)
    }

    return item
  }

  const routes = Object.fromEntries(
    [...groups].map(([path, names]) => [path, names.map(entry)]),
  )
  const { entries, fallback } = addResources(
    { entries: selected.map(entry), routes },
    config.additional,
    config,
    selection.fallback,
  )

  return {
    fallback,
    report: {
      version: '',
      errors: [],
      missing: [],
      entries,
      totalSize: entries.reduce((sum, item) => sum + item.size, 0),
      largest: entries.reduce<PrecacheEntry | null>(
        (largest, item) =>
          (!item.additional || item.size > 0 || item.empty) &&
          (!largest || item.size > largest.size)
            ? item
            : largest,
        null,
      ),
      routes,
      routeStats: routeStats(routes, entries),
      excluded: excluded.filter(item => !entryByFile.has(item.file)),
    },
  }
}

/**
 * @param config - Validated service worker settings.
 * @param report - Build report kept in file name order.
 * @param precache - Precache priorities and incremental update settings.
 * @param fallback - Fallback page for offline navigation.
 * @returns The installation manifest in priority order and the runtime
 *   configuration.
 */
function workerConfig(
  config: ResolvedOptions,
  report: OfflineReport,
  precache: NonNullable<Options['precache']>,
  fallback: string | false,
) {
  const priority = createMatcher(
    precache.priority ?? ['**/*.html', '**/*.css', '**/*.js'],
  )

  const rank = (item: PrecacheEntry) =>
    Number(
      !item.additional &&
        priority(decodeURIComponent(item.url.slice(config.base.length))),
    )

  return {
    // The registration script already contains the page update settings. Only
    // custom extensions may need these fields.
    options: {
      ...config,
      update: config.scripts.length ? config.update : undefined,
      incremental: precache.incremental !== false,
    },
    entries: report.entries.toSorted((a, b) => rank(b) - rank(a)),
    routes: report.routes,
    fallback,
  }
}

/**
 * @param allowed - Candidates remaining after exclusions.
 * @param precache - Route entry patterns and discovery options.
 * @param base - Deployment base path.
 * @param source - Bundler graph when available, or saved chunk relationships in
 *   directory mode.
 * @returns Route manifests and chunk relationships for later directory checks.
 */
async function resolveRoutes(
  allowed: Map<string, Asset>,
  precache: NonNullable<Options['precache']>,
  base: string,
  source: {
    chunks: Map<string, string[]> | undefined
    script: Asset | undefined
    diagnostics: Options['diagnostics']
  },
) {
  const inspect = Object.keys(source.diagnostics ?? {}).some(
    key => key !== 'requests',
  )
  const graph =
    source.chunks ??
    (await readChunks(
      precache.routes || Boolean(precache.discoverRoutes) || inspect
        ? source.script
        : undefined,
    ))
  const analysis = await collectRoutes(allowed, precache, base, graph)

  return {
    ...analysis,
    chunks: graph,
    links: routeChunks(graph, analysis.groups, inspect),
  }
}

/**
 * @param assets - Current build outputs or directory contents after the
 *   previous run.
 * @param options - HTML registration mode.
 * @param file - Current service worker file name.
 * @returns Inputs without the old registration script, keeping it out of the
 *   manifest after mode changes.
 */
async function registrationInputs(
  assets: Map<string, Asset>,
  options: Options,
  file: string,
) {
  const existing = assets.get(REGISTER_FILE)
  const external =
    options.injectRegister === 'script' || options.injectRegister === 'module'

  if (external && file === REGISTER_FILE) {
    throw new Error('Conflicting serviceWorkerFileName and registration script')
  }

  if (existing === undefined) {
    return assets
  }

  if (
    Buffer.from(await read(existing))
      .toString()
      .startsWith(REGISTER_MARKER)
  ) {
    const inputs = new Map(assets)

    inputs.delete(REGISTER_FILE)

    return inputs
  }

  if (external) {
    throw new Error(`Refusing to overwrite existing ${REGISTER_FILE}`)
  }

  return assets
}

/**
 * @param input - Local files and initial precache selection.
 * @param groups - Route files to download on demand.
 * @param files - HTML and registration scripts to publish.
 * @param settings - Registration mode and worker settings.
 * @returns File digests shared by initial and on-demand downloads.
 */
async function collectEntries(
  input: Pick<
    Awaited<ReturnType<typeof selectAssets>>,
    'selected' | 'required' | 'allowed'
  > & { assets: Map<string, Asset> },
  groups: Map<string, string[]>,
  files: Map<string, string>,
  settings: Parameters<typeof createEntry>[3],
) {
  const { assets, allowed, selected, required } = input
  const { config } = settings
  const entryByFile = new Map<string, PrecacheEntry>()
  const all = new Set([...selected, ...[...groups.values()].flat()])

  const mode = settings.injectRegister

  if (
    (mode === 'script' || mode === 'module') &&
    [...all].some(name => /\.html?$/i.test(name))
  ) {
    const script = REGISTER_MARKER + externalRegistration(config, mode)

    files.set(REGISTER_FILE, script)
    allowed.set(REGISTER_FILE, script)
    all.add(REGISTER_FILE)
    selected.push(REGISTER_FILE)
    selected.sort()
    required.delete(REGISTER_FILE)
  }

  for (const name of all) {
    // Read files one at a time to avoid loading the entire output directory
    // into memory.
    entryByFile.set(
      name,
      // oxlint-disable-next-line no-await-in-loop
      await createEntry(name, allowed.get(name), files, settings),
    )
  }

  // After a filter change, excluded pages may still contain a previously
  // injected registration script.
  for (const [name, asset] of assets) {
    if (name !== HTML_REPORT_FILE && !all.has(name) && /\.html?$/i.test(name)) {
      // oxlint-disable-next-line no-await-in-loop
      const source = Buffer.from(await read(asset)).toString()
      const clean = syncRegistration(source, config, name, false)

      if (clean !== source) {
        files.set(name, clean)
      }
    }
  }

  return entryByFile
}
