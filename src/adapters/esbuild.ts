import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve, relative, sep } from 'node:path'
import process from 'node:process'
import type { PluginBuild } from 'esbuild'
import { writeFiles } from '../core/directory'
import { prepare } from '../core/manifest'
import type { Asset, Options } from '../types'

/**
 * @param build - Native esbuild plugin context.
 * @param options - Options for this build's outputs only, to avoid scanning the
 *   source directory.
 */
export function setupEsbuild(build: PluginBuild, options: Options) {
  const config = build.initialOptions
  const cwd = config.absWorkingDir ?? process.cwd()

  if (config.outdir === undefined || config.outdir === '') {
    throw new Error('unplugin-offline requires esbuild outdir')
  }

  const dir = resolve(cwd, config.outdir)
  const base =
    config.publicPath?.startsWith('/') === true ? config.publicPath : '/'

  const filename = (name: string) =>
    relative(dir, resolve(cwd, name)).split(sep).join('/')

  config.metafile = true

  build.onEnd(async result => {
    if (result.errors.length || !result.metafile) {
      return
    }

    const assets = new Map<string, Asset>()

    const chunks = new Map<string, string[]>()

    for (const [name, meta] of Object.entries(result.metafile.outputs)) {
      const path = resolve(cwd, name)
      const file = filename(name)
      const imports = meta.imports
        .filter(item => item.external !== true)
        .map(item => filename(item.path))

      imports.push(
        ...[meta.cssBundle].filter(item => item !== undefined).map(filename),
      )

      chunks.set(file, imports)
      const output = result.outputFiles?.find(item => item.path === path)

      assets.set(file, output?.contents ?? (() => readFile(path)))
    }

    const { files } = await prepare(assets, { base, ...options }, chunks)

    if (!result.outputFiles) {
      await writeFiles(dir, files)

      return
    }

    for (const [name, text] of files) {
      const path = resolve(dir, name)
      const contents = new TextEncoder().encode(text)
      const hash = createHash('sha256').update(contents).digest('hex')
      const index = result.outputFiles.findIndex(item => item.path === path)

      result.outputFiles.splice(
        index < 0 ? result.outputFiles.length : index,
        1,
        { path, contents, text, hash },
      )
    }
  })
}
