import { expect, it } from 'vitest'
import { buildOffline, type Options } from '../../src/core'
import { analyze } from '../../src/core/manifest'
import { validateOptions } from '../../src/core/schema'

const assets = new Map([
  [
    'index.html',
    '<script type="module" src="./main.js"></script><img src="https://cdn.test/logo">',
  ],
  ['main.js', "import('./view.js');import(name)"],
  ['view.js', "import './main.js';import './view.css'"],
  ['view.css', 'body{background:url(./a.png)}'],
  ['a.png', 'data'],
  ['b.png', 'data'],
])

it('reports computed imports, external URLs and excluded dependencies through cycles', async () => {
  const config: Options = {
    diagnostics: {
      missingDependencies: 'error',
      dynamicImports: 'warn',
      externalResources: 'warn',
      unreachableAssets: 'warn',
    },
    precache: { exclude: ['a.png'] },
  }
  const { report } = await analyze(assets, config)

  expect(report.diagnostics).toMatchObject([
    {
      code: 'externalResources',
      chain: ['index.html', 'https://cdn.test/logo'],
    },
    {
      code: 'dynamicImports',
      chain: ['index.html', 'main.js', 'import(name)'],
    },
    {
      code: 'missingDependencies',
      chain: ['index.html', 'main.js', 'view.js', 'view.css', 'a.png'],
      reason: 'Excluded by precache.exclude',
    },
    { code: 'unreachableAssets', chain: ['b.png'] },
  ])
  expect(report.errors).toHaveLength(1)
  await expect(
    buildOffline(assets, {
      ...config,
      diagnostics: { missingDependencies: 'error' },
    }),
  ).rejects.toThrow('view.css → a.png')
})

it('checks inline references and route roots while skipping data URLs and additional resources', async () => {
  const { report } = await analyze(
    new Map([
      [
        'index.html',
        '<style>p{background:url(data:,ok)}</style><img src="/shared.png"><script type="module">import("./omitted.js")</script>',
      ],
      ['omitted.js', ''],
      ['page.js', "import './missing.js'"],
    ]),
    {
      base: '/app/',
      precache: {
        include: ['index.html'],
        routes: { page: ['page.js'] },
        additional: ['/shared.png'],
      },
      diagnostics: { missingDependencies: 'warn', externalResources: 'warn' },
    },
  )

  expect(report.errors).toStrictEqual([])
  expect(report.diagnostics).toMatchObject([
    {
      reason: 'Excluded by precache.include',
      chain: ['index.html', 'omitted.js'],
    },
    { chain: ['page.js', 'missing.js'] },
  ])
})

it('keeps standalone HTML reports escaped, reproducible and outside the manifest', async () => {
  const input = new Map([...assets, ['<script>.txt', '']])
  const options = {
    report: 'html' as const,
    precache: {
      maxEntries: 12,
      exclude: ['*.txt'],
      routes: { one: ['view.js'], two: ['main.js'] },
    },
    previousReport: { version: '<old>', entries: [] },
  }
  const { report, files } = await buildOffline(input, options)
  const html = files.get('offline-report.html')

  expect(html).toContain('50.0%')
  expect(html).toContain('Duplicate content')
  expect(html).toContain('Shared dependencies')
  expect(html).toContain('&lt;script&gt;.txt')
  expect(html).toContain('Changes since &lt;old&gt;')
  expect(html).not.toContain('<script')
  expect(
    await buildOffline(new Map([...input, ...files]), options),
  ).toMatchObject({ report })
  input.set('offline-report.html', 'mine')
  await expect(buildOffline(input, options)).rejects.toThrow(
    'Refusing to overwrite',
  )
})

it('rejects unknown severities and omits request inspection by default', async () => {
  expect(() =>
    validateOptions({ diagnostics: { dynamicImports: 'warning' } }, 'config'),
  ).toThrow('dynamicImports')
  const normal = await buildOffline(assets)

  expect(normal.report.diagnostics).toBeUndefined()
  expect(normal.files.get('sw.js')).not.toContain('navigation-excluded')
  const enabled = await buildOffline(assets, {
    diagnostics: { requests: true },
  })

  expect(enabled.files.get('sw.js')).toContain('navigation-excluded')
})

it('preserves bundler-only links and excluded targets for subsequent directory checks', async () => {
  const input = new Map([
    ['index.html', '<script src="app.js"></script>'],
    ['app.js', ''],
    ['chunk.css', ''],
    ['excluded.png', 'image'],
  ])
  const config: Options = {
    diagnostics: { missingDependencies: 'warn', unreachableAssets: 'warn' },
    report: 'html',
    precache: { exclude: ['excluded.png'] },
  }
  const graph = new Map([['app.js', ['chunk.css', 'excluded.png']]])
  const first = await analyze(input, config, graph)

  expect(first.report.diagnostics).toMatchObject([
    { chain: ['index.html', 'app.js', 'excluded.png'] },
  ])
  const next = await analyze(new Map([...input, ...first.files]), config)

  expect(next.report).toStrictEqual(first.report)
  expect(next.files.get('offline-report.html')).toBe(
    first.files.get('offline-report.html'),
  )
})
