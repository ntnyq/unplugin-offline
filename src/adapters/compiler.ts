import type { WebpackCompiler, RspackCompiler } from 'unplugin'
import { prepare } from '../core/manifest'
import type { Asset, Options } from '../types'

/**
 * @param compiler - Webpack or Rspack compiler.
 * @param options - Shared options. The base defaults to a static `publicPath`.
 */
export function attachCompiler(
  compiler: WebpackCompiler | RspackCompiler,
  options: Options,
) {
  if (compiler.options.mode === 'development') {
    return
  }

  const name = 'unplugin-offline'
  const path = compiler.options.output.publicPath
  const base = typeof path === 'string' && path.startsWith('/') ? path : '/'
  const { RawSource } = compiler.webpack.sources

  compiler.hooks.thisCompilation.tap(name, compilation => {
    compilation.hooks.processAssets.tapPromise(
      {
        name,
        stage: compiler.webpack.Compilation.PROCESS_ASSETS_STAGE_REPORT,
      },
      async () => {
        const assets = new Map<string, Asset>()

        for (const item of compilation.getAssets()) {
          assets.set(item.name, item.source.source())
        }

        const { files } = await prepare(assets, { base, ...options })

        for (const [file, source] of files) {
          // Each compiler supplies its own RawSource. The types differ only in
          // unused source map fields.
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          const content = new RawSource(source) as InstanceType<
            WebpackCompiler['webpack']['sources']['RawSource']
          > &
            InstanceType<RspackCompiler['webpack']['sources']['RawSource']>

          if (assets.has(file)) {
            compilation.updateAsset(file, content)
          } else {
            compilation.emitAsset(file, content, { minimized: true })
          }
        }
      },
    )
  })
}
