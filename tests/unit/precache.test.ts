import { Buffer } from 'node:buffer'
import { gzipSync } from 'node:zlib'
import { expect, it } from 'vitest'
import { buildOffline } from '../../src/core'
import { resolveOptions } from '../../src/core/options'
import { validateOptions } from '../../src/core/schema'

const assets = new Map([
  ['index.html', '<body>Home</body>'],
  ['a.txt', 'asset'],
])

it('keeps source map exclusion independent of user filters, routes and build revisions', async () => {
  const files = new Map([
    ...assets,
    ['chunk.js.map', 'map'],
    ['hidden.js', 'ignore'],
  ])
  const precache = { exclude: [/hidden/], routes: { docs: ['**/*'] } }
  const { report } = await buildOffline(files, { precache })

  expect(report.excluded).toStrictEqual([
    { file: 'chunk.js.map', reason: 'exclude' },
    { file: 'hidden.js', reason: 'exclude' },
  ])
  expect(report.routes['/docs']).toStrictEqual(report.entries)
  files.set('chunk.js.map', 'different')
  expect((await buildOffline(files, { precache })).report.version).toBe(
    report.version,
  )
  const allowed = await buildOffline(files, {
    precache: { ...precache, excludeSourceMaps: false },
  })

  expect(allowed.report.entries.map(entry => entry.url)).toContain(
    '/chunk.js.map',
  )
  expect(allowed.report.excluded).toStrictEqual([
    { file: 'hidden.js', reason: 'exclude' },
  ])
})

it.each(['/app/', './'])(
  'precaches absolute fallbacks only once and respects declared limits under %s',
  async base => {
    const url = '/shared/离线.html?lang=zh'
    const normalized = '/shared/%E7%A6%BB%E7%BA%BF.html?lang=zh'
    const options = { base, navigateFallback: url }
    const { report, files } = await buildOffline(assets, options)

    expect(report.entries).toContainEqual({
      url: normalized,
      additional: true,
      size: 0,
      revision: '',
    })
    expect(files.get('sw.js')).toContain(`"fallback":"${normalized}"`)
    expect(files.get('sw.js')).toContain('sha256-')
    const precache = {
      additional: [{ url: normalized, size: 4, revision: '1' }],
    }
    const pinned = await buildOffline(assets, { ...options, precache })

    expect(pinned.report.entries).toHaveLength(3)
    expect(pinned.report.totalSize).toBe(report.totalSize + 4)
    expect(pinned.report.version).not.toBe(report.version)
    await expect(
      buildOffline(assets, { ...options, precache: { maxEntries: 2 } }),
    ).rejects.toThrow('maxEntries')
  },
)

it('uses the canonical digest and cache key when a fallback already exists in the local manifest', async () => {
  const { files, report } = await buildOffline(
    new Map([['@offline+.html', 'local']]),
    {
      base: '/app/',
      navigateFallback: '/app/@offline+.html',
    },
  )

  expect(report.entries).toHaveLength(1)
  expect(report.entries[0]?.revision).toMatch(/^[a-f0-9]{64}$/)
  expect(files.get('sw.js')).toContain('"fallback":"/app/%40offline%2B.html"')
})

it.each([
  '//external.test/page',
  '/\\external.test/page',
  'https://external.test/page',
  '/page#anchor',
  '/app/sw.js',
  'missing.html',
])('rejects an invalid or missing fallback %j', async navigateFallback => {
  await expect(
    buildOffline(assets, { base: '/app/', navigateFallback }),
  ).rejects.toThrow(
    /Invalid (?:navigateFallback|asset path)|Missing required asset/,
  )
})

it('limits out-of-scope requests to selected static destinations in assets mode', () => {
  const options = {
    runtimeCaching: {
      includeOutsideScope: true,
      destinations: ['script', '', 'document'],
    },
    precache: { excludeSourceMaps: false },
  }

  validateOptions(options, 'offline.json')
  expect(resolveOptions(options).runtimeCaching).toMatchObject({
    outsideAssets: ['script'],
  })
  expect(
    resolveOptions({ preset: 'offline-first' }).runtimeCaching,
  ).toMatchObject({ outsideAssets: undefined })
  expect(() =>
    validateOptions(
      { runtimeCaching: { includeOutsideScope: 1 } },
      'offline.json',
    ),
  ).toThrow('offline.json')
  expect(() =>
    validateOptions(
      { precache: { excludeSourceMaps: 'true' } },
      'offline.json',
    ),
  ).toThrow('offline.json')
})

it('keeps the minimal worker below the previous size with integrity checks enabled', async () => {
  const { files } = await buildOffline(assets, { preset: 'minimal' })
  const worker = String(files.get('sw.js'))

  expect(worker).toContain('SHA-256')
  expect(worker).not.toContain('downloading')
  expect(worker).not.toContain('totalBytes')
  expect(Buffer.byteLength(worker)).toBeLessThan(9800)
  expect(gzipSync(worker).length).toBeLessThan(4000)
})

it('versions route-only changes without charging them to initial budgets or downloads', async () => {
  const files = new Map([
    ['home.txt', 'home'],
    ['guide.txt', 'guide'],
  ])
  const precache = {
    include: ['home.txt'],
    routes: { '/用户 手册/': ['guide.txt'] },
    idleRoutes: ['用户 手册'],
    maxEntries: 1,
    maxFileSize: 4,
    maxTotalSize: 4,
  }
  const { report: previous } = await buildOffline(files, {
    base: '/app/',
    precache,
  })

  files.set('guide.txt', 'updated guide')
  const { report } = await buildOffline(files, {
    base: '/app/',
    precache,
    previousReport: previous,
  })

  expect(report.version).not.toBe(previous.version)
  expect(report.entries).toStrictEqual(previous.entries)
  expect(report.totalSize).toBe(4)
  expect(report.largest?.url).toBe('/app/home.txt')
  expect(
    report.routes[`/app/${encodeURIComponent('用户 手册')}`],
  ).toMatchObject([{ url: '/app/guide.txt', size: 13 }])
  expect(report.diff).toStrictEqual({
    previousVersion: previous.version,
    added: [],
    changed: [],
    removed: [],
    downloadSize: 0,
    reusedSize: 4,
  })
})

it('rejects duplicate route paths after normalizing their slashes', async () => {
  await expect(
    buildOffline(assets, {
      precache: { routes: { news: ['a.txt'], '/news/': ['index.html'] } },
    }),
  ).rejects.toThrow('Empty or duplicate offline route')
})

it('rejects a route when every matching file is excluded', async () => {
  await expect(
    buildOffline(assets, {
      precache: { routes: { news: ['*.txt'] }, exclude: ['a.txt'] },
    }),
  ).rejects.toThrow('Empty or duplicate offline route: news')
})

it('rejects an empty installation manifest even when a route has files', async () => {
  await expect(
    buildOffline(assets, {
      navigateFallback: false,
      precache: { include: [], routes: { news: ['a.txt'] } },
    }),
  ).rejects.toThrow('Empty precache manifest')
})

it('budgets the full route graph and reports bytes shared with installation', async () => {
  const files = new Map([
    ['shared.js', 'export default 1'],
    ['page.js', 'import "./shared.js"'],
  ])
  const precache = {
    include: ['shared.js'],
    maxEntries: 1,
    routes: { '/用户/': ['page.js'] },
  }
  const base = '/app/'
  const path = base + encodeURIComponent('用户')
  const result = await buildOffline(files, {
    base,
    precache: {
      ...precache,
      routeBudgets: { 用户: { maxEntries: 2, maxTotalSize: '36B' } },
    },
  })

  expect(result.report.routeStats[path]).toStrictEqual({
    files: 2,
    totalSize: 36,
    sharedSize: 16,
    downloadSize: 20,
  })
  expect(result.report.version).toBe(
    (await buildOffline(files, { base, precache })).report.version,
  )
  await expect(
    buildOffline(files, {
      base,
      precache: {
        ...precache,
        routeBudgets: {
          用户: { maxEntries: 1, maxTotalSize: 35, maxFileSize: 19 },
        },
      },
    }),
  ).rejects.toThrow(
    [
      `Route ${path}: /app/page.js: 20 bytes exceed maxFileSize (19)`,
      `Route ${path}: 36 bytes exceed maxTotalSize (35)`,
      `Route ${path}: 2 files exceed maxEntries (1)`,
    ].join('\n'),
  )
})

it('rejects budgets for unknown or duplicate route paths', async () => {
  const routes = { docs: ['a.txt'] }

  await expect(
    buildOffline(assets, {
      precache: { routes, routeBudgets: { news: {}, docs: {}, '/docs/': {} } },
    }),
  ).rejects.toThrow(/routeBudgets route: news\n.*routeBudgets route: \/docs\//)
})

it('validates route, runtime and upgrade settings in JSON', () => {
  const options = {
    precache: {
      routes: { docs: ['a.txt'] },
      routeBudgets: {
        docs: { maxEntries: 0, maxTotalSize: '2MB', maxFileSize: 4 },
      },
    },
    runtimeCaching: { maxTotalSize: '1.5KB' },
    update: { preserveRoutes: true },
  } as const

  validateOptions(options, 'offline.json')
  expect(resolveOptions(options)).toMatchObject({
    runtimeCaching: { maxTotalSize: 1536 },
    preserveRoutes: true,
  })

  for (const invalid of [
    { precache: { routeBudgets: { docs: { maxEntries: -1 } } } },
    { runtimeCaching: { maxTotalSize: -1 } },
    { update: { preserveRoutes: 1 } },
  ]) {
    expect(() => validateOptions(invalid, 'offline.json')).toThrow(
      'offline.json',
    )
  }
})

it('validates retry settings and inherits runtime limits per rule', () => {
  const options = {
    precache: {
      retry: { attempts: 4, delay: '0.5s', maxDelay: '2s', backoff: 'fixed' },
    },
    runtimeCaching: {
      maxAge: '3d',
      maxEntries: 10,
      maxFileSize: '1KB',
      maxTotalSize: '10MB',
    },
    rules: [
      { strategy: 'network-first', cache: { maxEntries: 2, maxAge: '5m' } },
      { strategy: 'cache-first', cache: false },
      { strategy: 'network-only' },
    ],
  }

  validateOptions(options, 'offline.json')
  const config = resolveOptions(options)

  expect(config.retry).toStrictEqual({
    attempts: 4,
    delay: 500,
    maxDelay: 2000,
    backoff: 'fixed',
  })
  expect(config.rules.map(rule => rule.cache)).toStrictEqual([
    {
      maxAge: 300000,
      maxEntries: 2,
      maxFileSize: 1024,
      maxTotalSize: 10485760,
    },
    false,
    undefined,
  ])
  expect(resolveOptions({}).retry).toBeUndefined()
  expect(resolveOptions({ precache: { retry: {} } }).retry).toStrictEqual({
    attempts: 3,
    delay: 1000,
    maxDelay: 30000,
    backoff: 'exponential',
  })
})

it('rejects invalid backoff, timers and rule limits', () => {
  for (const retry of [
    { attempts: 0 },
    { attempts: 1.5 },
    { delay: 0 },
    { delay: 100, maxDelay: 99 },
    { maxDelay: 2 ** 31 },
  ]) {
    expect(() => resolveOptions({ precache: { retry } })).toThrow(/retry/)
  }

  for (const invalid of [
    { precache: { retry: { backoff: 'linear' } } },
    { precache: { retry: { attempts: -1 } } },
    { rules: [{ strategy: 'cache-first', cache: { maxEntries: 0 } }] },
    { rules: [{ strategy: 'cache-first', cache: { mode: 'same-origin' } }] },
  ]) {
    expect(() => validateOptions(invalid, 'offline.json')).toThrow(
      'offline.json',
    )
  }
})

it('omits retry timers unless configured, including in minimal builds', async () => {
  const plain = await buildOffline(assets, { preset: 'minimal' })
  const retry = await buildOffline(assets, {
    preset: 'minimal',
    precache: { retry: {} },
  })

  expect(plain.files.get('sw.js')).not.toContain('retry-after')
  expect(retry.files.get('sw.js')).toContain('retry-after')
  expect(retry.report.version).not.toBe(plain.report.version)
})

it('rejects malformed JavaScript settings before enabling caching or retries', () => {
  for (const cache of [
    null,
    'false',
    true,
    [],
    { maxEntires: 1 },
    { maxAge: null },
  ]) {
    expect(() =>
      resolveOptions({
        // @ts-expect-error JavaScript callers can bypass the rule cache type.
        rules: [{ strategy: 'cache-first', cache }],
      }),
    ).toThrow('rules[].cache')
  }

  for (const retry of [
    false,
    null,
    [],
    '3',
    { attempts: '3' },
    { delai: 10 },
  ]) {
    expect(() =>
      resolveOptions({
        // @ts-expect-error JavaScript callers can bypass the retry type.
        precache: { retry },
      }),
    ).toThrow('precache.retry')
  }
})
