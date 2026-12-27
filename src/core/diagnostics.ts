import type {
  Asset,
  DependencyDiagnostic,
  DiagnosticsOptions,
  OfflineReport,
} from '../types'
import { encodePath } from './options'
import { readImports, type collectRoutes } from './routes'

/**
 * @param report - Final manifest including additional URLs.
 * @param settings - Independent severity switches.
 * @param input - Selected outputs and the graph already parsed for routes.
 * @returns Findings in breadth-first order with one shortest path per source.
 */
export async function diagnose(
  report: OfflineReport,
  settings: DiagnosticsOptions | undefined,
  input: Awaited<ReturnType<typeof collectRoutes>> & {
    assets: Map<string, Asset>
    base: string
    chunks: Map<string, string[]>
    required: string[]
    selected: string[]
  },
) {
  if (!settings || !Object.keys(settings).some(key => key !== 'requests')) {
    return {}
  }

  const { assets, base, graph, roots, groups, chunks, selected, required } =
    input
  const available = new Set([...selected, ...[...groups.values()].flat()])
  const urls = new Set(report.entries.map(entry => entry.url))
  const excluded = new Map(
    report.excluded.map(item => [item.file, item.reason]),
  )
  const { findings, parents, add } = collector(settings)

  // Map iteration includes newly discovered files. Record parents only once
  // so cyclic imports cannot cause an infinite walk.
  for (const name of [
    ...selected.filter(file => /\.html?$/i.test(file)),
    ...required,
    ...roots,
  ]) {
    if (available.has(name)) {
      parents.set(name, null)
    }
  }

  async function check(name: string) {
    const refs = graph.get(name) ?? (await readImports(name, assets, base))

    visit(
      name,
      refs,
      { parents, add, findings },
      { available, urls, base, excluded, chunks },
    )
  }

  for (const name of parents.keys()) {
    // oxlint-disable-next-line no-await-in-loop
    await check(name)
  }

  // Check disconnected components too, without treating them as reachable.
  const disconnected = selected.filter(name => !parents.has(name))

  for (const name of disconnected) {
    add('unreachableAssets', name, 'Unreachable initial asset')
    parents.set(name, null)
  }

  for (const name of disconnected) {
    // oxlint-disable-next-line no-await-in-loop
    await check(name)
  }

  report.errors.push(
    ...findings
      .filter(issue => issue.severity === 'error')
      .map(formatDiagnostic),
  )

  return {
    diagnostics: findings,
  }
}

/**
 * @param issue - Structured dependency check result.
 * @returns Text shared by build warnings, CI and the HTML report.
 */
export function formatDiagnostic(issue: DependencyDiagnostic) {
  return `[${issue.code}] ${issue.chain.join(' → ')} (${issue.reason})`
}

/**
 * @param settings - Severity of each enabled check.
 * @returns A shared parent map and a recorder for shortest reference paths.
 */
function collector(settings: DiagnosticsOptions) {
  const findings: DependencyDiagnostic[] = []
  const parents = new Map<string, string | null>()
  const add = (
    code: DependencyDiagnostic['code'],
    source: string,
    reason: string,
    target?: string,
  ) => {
    const severity = settings[code]

    if (!severity) {
      return
    }

    const chain = target === undefined ? [] : [target]
    let current: string | null = source

    while (current !== null) {
      chain.push(current)
      current = parents.get(current) ?? null
    }

    findings.push({ code, severity, reason, chain: chain.toReversed() })
  }

  return {
    findings,
    parents,
    add,
  }
}

/**
 * @param name - Referring output path.
 * @param refs - Parsed local and external references.
 * @param context - Shared traversal state.
 * @param lookup - Final manifest membership, filters and bundler links.
 */
function visit(
  name: string,
  refs: Awaited<ReturnType<typeof readImports>>,
  context: ReturnType<typeof collector>,
  lookup: {
    available: Set<string>
    urls: Set<string>
    base: string
    excluded: Map<string, string>
    chunks: Map<string, string[]>
  },
) {
  const { parents, add } = context
  const { available, urls, base, excluded, chunks } = lookup

  for (const expression of new Set(refs.computed)) {
    add('dynamicImports', name, 'Computed import', expression)
  }

  for (const url of new Set(refs.external)) {
    if (!urls.has(url)) {
      add('externalResources', name, 'Outside deployment base', url)
    }
  }

  for (const file of new Set([...refs.files, ...(chunks.get(name) ?? [])])) {
    if (available.has(file)) {
      if (!parents.has(file)) {
        parents.set(file, name)
      }
    } else if (!urls.has(base + encodePath(file))) {
      const filter = excluded.get(file)

      add('missingDependencies', name, missingReason(filter), file)
    }
  }
}

/**
 * @param filter - Initial selection rule that skipped the dependency.
 * @returns The corresponding configuration path or missing file reason.
 */
function missingReason(filter?: string) {
  if (filter === undefined) {
    return 'Missing offline dependency'
  }

  return `Excluded by ${filter === 'hooks.transformManifest' ? filter : `precache.${filter}`}`
}
