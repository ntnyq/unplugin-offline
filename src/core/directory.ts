import { readdir, readFile, writeFile, lstat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import type { Asset } from '../types'
import { checkOutput, HTML_REPORT_FILE } from './outputs'

/**
 * @param dir - Static site output directory.
 * @returns Lazy readers for regular files only, so filters run before large
 *   files are read.
 */
export async function scanAssets(dir: string) {
  const assets = new Map<string, Asset>()

  const items = await readdir(dir, { recursive: true, withFileTypes: true })

  for (const item of items) {
    if (item.isFile()) {
      const path = join(item.parentPath, item.name)
      const name = relative(dir, path).split(sep).join('/')

      assets.set(name, () => readFile(path))
    }
  }

  return assets
}

/**
 * @param dir - Static site output directory.
 * @param files - Files to add or replace as returned by the generator.
 */
export async function writeFiles(dir: string, files: Map<string, string>) {
  // Reject links outside the directory before writing to avoid changing files
  // on other sites.
  await Promise.all(
    [...files].map(async ([name, output]) => {
      const stat = await lstat(join(dir, name)).catch((err: unknown) => {
        if (!(err instanceof Error && 'code' in err && err.code === 'ENOENT')) {
          throw err
        }
      })

      if (stat && !stat.isFile()) {
        throw new Error(`Invalid output file: ${name}`)
      }

      // Check actual targets before writing because esbuild omits pre-existing
      // files from its output list.
      if (stat && (name === HTML_REPORT_FILE || !/\.html?$/i.test(name))) {
        checkOutput(name, await readFile(join(dir, name), 'utf8'), output)
      }
    }),
  )

  await Promise.all(
    [...files].map(([name, body]) => writeFile(join(dir, name), body)),
  )
}
