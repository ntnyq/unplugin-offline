import { expect, it } from 'vitest'
import { buildOffline } from '../../src/core'
import { previewNetwork } from '../../src/core/preview-network'
import { validateOptions } from '../../src/core/schema'
import { validateSetup } from '../../src/core/verification-setup'

const assets = new Map([
  ['index.html', 'home'],
  ['guide/index.html', '<script src="../assets/app.js"></script>'],
  ['assets/app.js', "import './view.css'"],
  ['assets/view.css', 'body{background:url(./icon.png)}'],
  ['assets/icon.png', 'icon'],
  ['页面.html', '<main>test</main>'],
  ['admin/index.html', 'admin'],
])

it.each(['/docs/', './'])(
  'discovers HTML and nested assets under %s with exclusions, overrides and budgets',
  async base => {
    const precache = {
      include: ['index.html'],
      exclude: ['admin/**'],
      discoverRoutes: true,
      routeBudgets: { guide: { maxEntries: 4 } },
    }
    const { report, files } = await buildOffline(assets, { base, precache })

    expect(report.entries.map(item => item.url)).toStrictEqual([
      `${base}index.html`,
    ])
    expect(Object.keys(report.routes).toSorted()).toStrictEqual(
      [`${base + encodeURIComponent('页面')}.html`, `${base}guide`].toSorted(),
    )
    expect(report.routeStats[`${base}guide`]?.files).toBe(4)
    const repeated = await buildOffline(new Map([...assets, ...files]), {
      base,
      precache,
    })

    expect(repeated.report).toStrictEqual(report)
    const explicit = await buildOffline(assets, {
      base,
      precache: { ...precache, routes: { '/guide/': ['assets/icon.png'] } },
    })

    expect(explicit.report.routes[`${base}guide`]).toHaveLength(1)
    await expect(
      buildOffline(assets, {
        base,
        precache: { ...precache, routeBudgets: { guide: { maxEntries: 3 } } },
      }),
    ).rejects.toThrow('maxEntries')
  },
)

it('merges literal framework entries with HTML and deduplicates shared dependencies', async () => {
  const input = new Map([
    ...assets,
    ['a[1].png', 'image'],
    [
      'routes.json',
      JSON.stringify({
        routes: {
          '/guide/': ['a[1].png', 'assets/icon.png'],
          editor: ['assets/app.js'],
        },
      }),
    ],
  ])
  const { report } = await buildOffline(input, {
    precache: {
      include: ['index.html'],
      discoverRoutes: { manifest: 'routes.json' },
    },
  })

  expect(report.routes['/guide']).toHaveLength(5)
  expect(report.routes['/editor']).toHaveLength(3)
  expect(report.routes['/guide']?.map(item => item.url)).toContain(
    '/a%5B1%5D.png',
  )
})
it('resolves cyclic Vite manifest imports without guessing dynamic page parameters', async () => {
  const manifest = 'data.json'
  const input = new Map([
    ...assets,
    [
      manifest,
      JSON.stringify({
        'src/pages/account/index.vue': {
          file: 'assets/app.js',
          imports: ['_shared'],
          dynamicImports: ['_lazy'],
        },
        _shared: {
          file: 'assets/icon.png',
          imports: ['src/pages/account/index.vue'],
        },
        _lazy: { file: '页面.html' },
        'src/pages/[id].tsx': { file: 'admin/index.html' },
      }),
    ],
  ])
  const { report } = await buildOffline(input, {
    precache: { discoverRoutes: { html: false, manifest } },
  })

  expect(Object.keys(report.routes)).toStrictEqual(['/account'])
  expect(report.routes['/account']).toHaveLength(4)
})

it('keeps discovery opt-in and rejects invalid manifests and config options', async () => {
  expect((await buildOffline(assets)).report.routes).toStrictEqual({})
  const config = { precache: { discoverRoutes: { manifest: 'routes.json' } } }

  await expect(buildOffline(assets, config)).rejects.toThrow(
    'Missing route manifest',
  )
  await expect(
    buildOffline(
      new Map([...assets, ['routes.json', '{"routes":{"missing":[]}}']]),
      config,
    ),
  ).rejects.toThrow('Invalid route manifest')
  expect(() =>
    validateOptions(
      { precache: { discoverRoutes: { html: 'yes' } } },
      'options',
    ),
  ).toThrow('discoverRoutes')
})
it('rejects unsupported browser and network combinations before setup', () => {
  expect(() =>
    validateSetup({ 'multi-tab': true }, ['chromium'], false, false),
  ).toThrow('--upgrade-from')
  expect(() =>
    validateSetup({ 'cold-start': true }, ['firefox'], false, false),
  ).toThrow('Chromium')
  expect(() =>
    validateSetup({ quota: '1MB' }, ['webkit'], false, false),
  ).toThrow('Chromium')
  expect(() =>
    validateSetup({ latency: '50' }, ['chromium'], true, false),
  ).toThrow('local')
  expect(() => previewNetwork({ bandwidth: '0' })).toThrow('--bandwidth')
  expect(() => previewNetwork({ latency: '-1' })).toThrow('--latency')
})

it('retains explicit route order and version when discovery is disabled', async () => {
  const routes = { account: ['index.html'], '/help/': ['assets/icon.png'] }
  const normal = await buildOffline(assets, { precache: { routes } })
  const disabled = await buildOffline(assets, {
    precache: { routes, discoverRoutes: false },
  })

  expect(Object.keys(normal.report.routes)).toStrictEqual(['/help', '/account'])
  expect(normal.report.version).toBe(disabled.report.version)
})
