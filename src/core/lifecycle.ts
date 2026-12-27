import type { Options, Asset, BuildHooks, OfflineReport } from '../types'

/**
 * @param assets - Current output directory or bundler asset map.
 * @param hooks - User callbacks, never serialized into the service worker.
 * @param run - Analysis and optional generation checks.
 * @returns The unmodified build result after the observer completes.
 */
export async function runBuild<T extends { report: OfflineReport }>(
  assets: Map<string, Asset>,
  hooks: BuildHooks | undefined,
  run: () => Promise<T>,
) {
  if (!hooks) {
    return run()
  }

  try {
    await hooks.beforeBuild?.([...assets.keys()].toSorted())
    const result = await run()

    await hooks.afterBuild?.(structuredClone(result.report))

    return result
  } catch (error) {
    await hooks.onError?.(error)

    throw error
  }
}

/**
 * @param selection - Initial selection before route expansion and hashing.
 * @param options - Mandatory installation files and optional callbacks.
 * @returns Validated selection with new exclusions and required-file checks.
 */
export async function transformSelection(
  selection: {
    fallback: string | false
    allowed: Map<string, Asset>
    selected: string[]
    excluded: OfflineReport['excluded']
  },
  options: Options,
) {
  const transform = options.hooks?.transformManifest
  const { allowed, selected, fallback } = selection
  const required = new Set(requiredFiles(options, fallback))

  if (!transform) {
    for (const file of selected) {
      required.delete(file)
    }

    return {
      ...selection,
      required,
    }
  }

  const names = await transform([...selected], [...allowed.keys()].toSorted())

  if (!Array.isArray(names)) {
    throw new Error('Expected an array from hooks.transformManifest')
  }

  const chosen = new Set<string>(names)

  for (const name of chosen) {
    required.delete(name)

    if (!allowed.has(name)) {
      throw new Error(`Unavailable hooks.transformManifest file: ${name}`)
    }
  }

  const excluded = selection.excluded.filter(item => !chosen.has(item.file))

  for (const file of selected) {
    if (!chosen.has(file)) {
      excluded.push({ file, reason: 'hooks.transformManifest' })
    }
  }

  return {
    ...selection,
    selected: [...chosen].toSorted(),
    excluded,
    required,
  }
}

/**
 * @param options - Extension scripts and destination-specific fallbacks.
 * @param fallback - Only relative navigation fallbacks must point to files in
 *   the output directory.
 * @returns Files required in the initial precache.
 */
export function requiredFiles(options: Options, fallback: string | false) {
  return [
    ...(fallback !== false && !fallback.startsWith('/') ? [fallback] : []),
    ...(options.precache?.required ?? []),
    ...(options.importScripts ?? []),
    ...Object.values(options.navigateFallbacks ?? {}),
    ...Object.values(options.fallbacks ?? {}),
  ]
}
