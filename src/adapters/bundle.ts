import { scanAssets } from '../core/directory'
import { prepare } from '../core/manifest'
import type { Asset, Options } from '../types'

/**
 * Output fields shared by all three bundlers in `generateBundle`.
 */
type Output = { fileName: string } & (
  | {
      type: 'chunk'
      code: string
      imports: string[]
      dynamicImports: string[]
      referencedFiles?: string[]
      viteMetadata?: { importedCss: Set<string>; importedAssets: Set<string> }
    }
  | { type: 'asset'; source: string | Uint8Array }
)

/**
 * @param bundle - Output after chunking and HTML processing.
 * @param options - Generation rules for the site.
 * @param emit - Bundler callback for emitting new assets.
 * @param publicDir - Public directory that Vite copies during this build.
 */
export async function processBundle(
  bundle: Record<string, Output>,
  options: Options,
  emit: (fileName: string, source: string) => void,
  publicDir?: string,
) {
  const assets =
    publicDir !== undefined
      ? await scanAssets(publicDir)
      : new Map<string, Asset>()

  const chunks = new Map<string, string[]>()

  for (const item of Object.values(bundle)) {
    if (item.type === 'chunk') {
      chunks.set(item.fileName, chunkFiles(item))
    }

    assets.set(item.fileName, item.type === 'chunk' ? item.code : item.source)
  }

  const { files } = await prepare(assets, options, chunks)

  for (const [name, source] of files) {
    const output = bundle[name]

    if (output?.type === 'asset') {
      output.source = source
    } else {
      emit(name, source)
    }
  }
}

/**
 * @param item - Module after chunking.
 * @returns Static imports, dynamic imports, and related assets recorded by the
 *   bundler.
 */
function chunkFiles(item: Extract<Output, { type: 'chunk' }>) {
  return [
    ...item.imports,
    ...item.dynamicImports,
    ...(item.referencedFiles ?? []),
    ...(item.viteMetadata?.importedCss ?? []),
    ...(item.viteMetadata?.importedAssets ?? []),
  ]
}
