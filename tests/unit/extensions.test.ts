import { expect, it } from 'vitest'
import { buildOffline } from '../../src/core'
import { resolveOptions } from '../../src/core/options'
import { validateOptions } from '../../src/core/schema'

const assets = new Map([
  ['index.html', 'Home'],
  ['b.js', 'b'],
  ['a.js', 'a'],
  ['skip.map', 'map'],
])

it('awaits each build hook, normalizes selected files and isolates report mutations', async () => {
  const order: string[] = []
  const { report, files } = await buildOffline(assets, {
    precache: { include: ['index.html', 'b.js'] },
    hooks: {
      async beforeBuild(names) {
        await Promise.resolve()
        expect(names).toStrictEqual(['a.js', 'b.js', 'index.html', 'skip.map'])
        order.push('before')
      },
      transformManifest(selected, available) {
        expect(selected).toStrictEqual(['b.js', 'index.html'])
        expect(available).toStrictEqual(['a.js', 'b.js', 'index.html'])
        order.push('transform')

        return Promise.resolve(['index.html', 'a.js', 'a.js'])
      },
      afterBuild(copy) {
        order.push('after')
        copy.entries.splice(0)
      },
    },
  })

  expect(order).toStrictEqual(['before', 'transform', 'after'])
  expect(report.entries.map(entry => entry.url)).toStrictEqual([
    '/a.js',
    '/index.html',
  ])
  expect(report.excluded).toContainEqual({
    file: 'b.js',
    reason: 'hooks.transformManifest',
  })
  expect(files.get('sw.js')).not.toContain('transformManifest')
  expect(files.get('sw.js')).not.toContain('indexedDB')
})

it.each(['skip.map', 'missing', 'sw.js'])(
  'rejects unavailable manifest path %s',
  async name => {
    await expect(
      buildOffline(assets, { hooks: { transformManifest: () => [name] } }),
    ).rejects.toThrow('Unavailable hooks.transformManifest')
  },
)

it('applies mandatory files and budgets after transformation', async () => {
  await expect(
    buildOffline(assets, { hooks: { transformManifest: () => [] } }),
  ).rejects.toThrow('Missing required asset: index.html')
  await expect(
    buildOffline(assets, {
      precache: { include: ['index.html'], maxEntries: 1 },
      hooks: { transformManifest: (_, all) => all },
    }),
  ).rejects.toThrow(/maxEntries/)
})

it('reports rejected hooks once and propagates the original failure', async () => {
  const error = new Error('stop')
  const caught: unknown[] = []

  await expect(
    buildOffline(assets, {
      hooks: {
        afterBuild: () => Promise.reject(error),
        onError(value) {
          caught.push(value)
        },
      },
    }),
  ).rejects.toBe(error)
  expect(caught).toStrictEqual([error])
})

it('normalizes exact origins, endpoint names, defaults and units for the worker', async () => {
  const options = {
    requestQueue: { paths: ['api/记录'] },
    runtimeCaching: {
      allowedOrigins: ['https://CDN.example:443/', 'https://cdn.example'],
    },
  }

  validateOptions(options, 'config')
  const resolved = resolveOptions(options)

  expect(resolved.requestQueue).toStrictEqual({
    paths: ['api/%E8%AE%B0%E5%BD%95'],
    methods: ['POST'],
    maxAge: 86400000,
    maxEntries: 50,
    maxBodySize: 262144,
  })
  expect(resolved.runtimeCaching).toMatchObject({
    allowedOrigins: ['https://cdn.example'],
  })
  const result = await buildOffline(assets, options)

  expect(result.files.get('sw.js')).toContain('indexedDB')
  expect(result.files.get('index.html')).toContain('unplugin-offline:flush')
})

it.each([
  '*',
  'https://*.example',
  'https://user@cdn.example',
  'https://cdn.example/x',
  'file://cdn',
  'https://cdn?x',
])('rejects invalid origin %s', origin => {
  expect(() =>
    resolveOptions({ runtimeCaching: { allowedOrigins: [origin] } }),
  ).toThrow('allowedOrigins')
})

it.each(['../api', 'api/*', 'api?key', '/api', 'https://example/api', 'a/%2e'])(
  'rejects ambiguous endpoint %s',
  path => {
    expect(() => resolveOptions({ requestQueue: { paths: [path] } })).toThrow(
      'requestQueue',
    )
  },
)

it.each([
  { paths: [] },
  { paths: ['a'], methods: ['GET'] },
  { paths: ['a'], maxEntries: 0 },
])('rejects unsafe queue settings %j', requestQueue => {
  expect(() => validateOptions({ requestQueue }, 'config')).toThrow(
    'requestQueue',
  )
})
