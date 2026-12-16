import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { expect, it } from 'vitest'
import { processBundle } from '../../src/adapters/bundle'
import { buildOffline, checkOffline } from '../../src/core'
import { resolveOptions } from '../../src/core/options'
import { writeReports } from '../../src/core/verification-report'

it('collects HTML assets and resolves nested style dependencies without reading excluded files', async () => {
  const assets = new Map([
    ['index.html', 'home'],
    [
      'pages/news.html',
      '<link rel="stylesheet" href="../css/site.css"><img src="/docs/icon.svg"><script src="../load.js"></script>',
    ],
    [
      'css/site.css',
      '@import "theme.css"; .box{background:url(../a%20b.jpg?ver=1#icon)} /* url(../private.png) */',
    ],
    [
      'css/theme.css',
      '@import url("./site.css"); @font-face{src:url(../type.woff2)} body{background:url(https://cdn.test/foreign.png)}',
    ],
    ['a b.jpg', 'image'],
    ['type.woff2', 'font'],
    ['icon.svg', 'svg'],
    ['load.js', 'import "./lazy.js"'],
    ['lazy.js', 'export default 42'],
    ['foreign.png', 'external'],
    ['private.png', 'ignored'],
  ])
  const { report } = await buildOffline(assets, {
    base: '/docs/',
    precache: {
      include: ['index.html'],
      routes: { news: ['pages/news.html'] },
      exclude: ['icon.svg'],
    },
  })

  expect(report.routes['/docs/news']?.map(entry => entry.url)).toStrictEqual([
    '/docs/a%20b.jpg',
    '/docs/css/site.css',
    '/docs/css/theme.css',
    '/docs/lazy.js',
    '/docs/load.js',
    '/docs/pages/news.html',
    '/docs/type.woff2',
  ])
})

it('includes split CSS and referenced assets from bundle metadata', async () => {
  const output = new Map<string, string>()

  await processBundle(
    {
      'entry.js': {
        fileName: 'entry.js',
        type: 'chunk',
        code: 'export default 0',
        imports: [],
        dynamicImports: [],
        viteMetadata: {
          importedCss: new Set(['site.css']),
          importedAssets: new Set(['image.svg']),
        },
      },
      'site.css': { fileName: 'site.css', type: 'asset', source: 'body{}' },
      'image.svg': { fileName: 'image.svg', type: 'asset', source: '<svg/>' },
      'index.html': { fileName: 'index.html', type: 'asset', source: 'index' },
    },
    {
      report: 'json',
      precache: { include: ['index.html'], routes: { guide: ['entry.js'] } },
    },
    (file, source) => output.set(file, source),
  )
  expect(JSON.parse(String(output.get('offline-report.json')))).toMatchObject({
    routes: {
      '/guide': [
        { url: '/entry.js' },
        { url: '/image.svg' },
        { url: '/site.css' },
      ],
    },
  })
})

it('replays the bundle graph when checking a directory and still detects changed CSS', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'offline-graph-'))
  const options = {
    precache: { include: ['entry.js'], routes: { guide: ['entry.js'] } },
  }
  const output = new Map<string, string>([
    ['entry.js', 'export default 0'],
    ['site.css', 'body{}'],
  ])

  try {
    await processBundle(
      {
        'entry.js': {
          fileName: 'entry.js',
          type: 'chunk',
          code: 'export default 0',
          imports: [],
          dynamicImports: [],
          referencedFiles: ['site.css'],
        },
        'site.css': { fileName: 'site.css', type: 'asset', source: 'body{}' },
      },
      options,
      (name, source) => output.set(name, source),
    )
    await Promise.all(
      [...output].map(([name, source]) => writeFile(join(dir, name), source)),
    )
    const report = await checkOffline(dir, options)

    expect(report.errors).toStrictEqual([])
    expect(report.routes['/guide']).toHaveLength(2)
    await writeFile(join(dir, 'site.css'), 'body{color:red}')
    expect((await checkOffline(dir, options)).errors).toContain(
      'Missing or stale output: sw.js',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('checks route names, concurrency, fallback coverage and strategy options', async () => {
  const assets = new Map([
    ['index.html', 'page'],
    ['logo.svg', 'image'],
  ])

  await expect(
    buildOffline(assets, { precache: { concurrency: 0 } }),
  ).rejects.toThrow('concurrency')
  await expect(
    buildOffline(assets, { precache: { idleRoutes: ['missing'] } }),
  ).rejects.toThrow('idleRoutes')
  await expect(
    buildOffline(assets, { fallbacks: { image: 'absent.svg' } }),
  ).rejects.toThrow('absent.svg')
  const { report } = await buildOffline(assets, {
    fallbacks: { image: 'logo.svg' },
    strategy: 'stale-while-revalidate',
    networkTimeout: '2s',
    rules: [
      {
        pattern: 'assets/**',
        extensions: ['svg'],
        destinations: ['image'],
        strategy: 'cache-only',
      },
    ],
  })

  expect(report.version).not.toBe((await buildOffline(assets)).report.version)
})

it('rejects malformed CLI options with paths and escapes CI report content', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'offline-policy-'))

  try {
    const config = join(dir, 'invalid.json')

    await writeFile(
      config,
      JSON.stringify({ precache: { concurrency: -1, include: '*' } }),
    )
    const result = spawnSync(
      process.execPath,
      ['dist/cli.mjs', 'generate', dir, '--config', config],
      { encoding: 'utf8' },
    )

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('precache.concurrency')
    expect(result.stderr).toContain('precache.include')
    const html = join(dir, 'reports/index.html')
    const junit = join(dir, 'reports/test.xml')

    await writeReports(
      [
        {
          browser: 'chromium',
          url: '/?a=1&b="test"',
          errors: ['<script>bad</script>'],
        },
      ],
      { html, junit },
    )
    expect(await readFile(html, 'utf8')).toContain('&lt;script&gt;')
    const xml = await readFile(junit, 'utf8')

    expect(xml).toContain('failures="1"')
    expect(xml).toContain('&amp;b=&quot;test&quot;')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('resolves responsive images, video posters, inline styles and module imports against the document base', async () => {
  const page = `<base href="../media/">
    <link rel="preload" as="image" imagesrcset="small.png 1x, large.png 2x">
    <picture><source srcset="a,b.webp 2x,other.webp 1x"><img srcset="data:image/png;base64,AA== 1x, retina.png 2x"></picture>
    <video poster="poster.jpg"></video>
    <div style="background:url(bg.svg)"></div>
    <script type="module">import './main.js'; import('./lazy.js')</script>
    <script type="application/json">{"ignore":"./unused.js"}</script>`
  const assets = new Map([
    ['index.html', 'home'],
    ['pages/article.html', page],
    ['media/unused.js', ''],
  ])
  const names = [
    'a,b.webp',
    'bg.svg',
    'large.png',
    'lazy.js',
    'main.js',
    'other.webp',
    'poster.jpg',
    'retina.png',
    'small.png',
  ]

  for (const name of names) {
    assets.set(`media/${name}`, '')
  }

  const { report } = await buildOffline(assets, {
    base: '/docs/',
    precache: {
      include: ['index.html'],
      routes: { article: ['pages/article.html'] },
    },
  })

  expect(report.routes['/docs/article']?.map(entry => entry.url)).toStrictEqual(
    [
      ...names.map(name => `/docs/media/${encodeURIComponent(name)}`),
      '/docs/pages/article.html',
    ],
  )
})

it('converts fractional limits and inherits network timeouts unless a rule overrides them', () => {
  const options = resolveOptions({
    update: { checkInterval: 2 ** 31 - 1 },
    networkTimeout: '1.25s',
    rules: [
      { strategy: 'network-first', pattern: 'images/**' },
      { strategy: 'network-first', pattern: 'api/**', networkTimeout: '0.5m' },
    ],
    runtimeCaching: { maxAge: '0.5d', maxFileSize: '1.5KB' },
  })

  expect(options.update.checkInterval).toBe(2 ** 31 - 1)
  expect(options.networkTimeout).toBe(1250)
  expect(options.rules.map(rule => rule.networkTimeout)).toStrictEqual([
    1250, 30_000,
  ])
  expect(options.runtimeCaching).toMatchObject({
    maxAge: 43_200_000,
    maxFileSize: 1536,
  })
})

it.each([0, 2 ** 31, '600h', '0.0001s'] as const)(
  'rejects a check interval of %s outside the browser timer range',
  checkInterval => {
    expect(() => resolveOptions({ update: { checkInterval } })).toThrow(
      `Invalid checkInterval: ${checkInterval}`,
    )
  },
)

it.each([0, -1, 2 ** 31, '600h', '0.0001s'] as const)(
  'identifies invalid global and per-rule network timeouts of %s',
  networkTimeout => {
    const message = `Invalid networkTimeout: ${networkTimeout}`

    expect(() => resolveOptions({ networkTimeout })).toThrow(message)
    expect(() =>
      resolveOptions({
        networkTimeout: '1s',
        rules: [{ strategy: 'network-first', networkTimeout }],
      }),
    ).toThrow(message)
  },
)

it.each(['1KB', '1', -1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN])(
  'rejects a precache entry limit of %s that is not a nonnegative safe integer',
  async maxEntries => {
    const assets = new Map([['index.html', 'home']])

    await expect(
      buildOffline(assets, {
        // @ts-expect-error JavaScript callers can supply strings for numeric limits.
        precache: { maxEntries },
      }),
    ).rejects.toThrow(`Invalid maxEntries: ${maxEntries}`)
  },
)

it.each(['0.1B', '0.1KB', Number.MAX_SAFE_INTEGER + 1] as const)(
  'rejects a file size of %s that cannot be expressed as a safe integer in bytes',
  maxFileSize => {
    expect(() => resolveOptions({ runtimeCaching: { maxFileSize } })).toThrow(
      'Invalid quantity',
    )
  },
)
