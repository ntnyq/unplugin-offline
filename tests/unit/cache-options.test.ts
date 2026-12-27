import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { afterEach, expect, it, vi } from 'vitest'
import { isStoragePersisted, requestPersistentStorage } from '../../src/client'
import { buildOffline } from '../../src/core'
import { resolveOptions } from '../../src/core/options'
import { formatSummary } from '../../src/core/report'
import { validateOptions } from '../../src/core/schema'

afterEach(() => vi.unstubAllGlobals())

it('requests persistence only on demand and returns the browser decision', async () => {
  const persist = vi.fn<() => Promise<boolean>>().mockResolvedValue(false)
  const persisted = vi.fn<() => Promise<boolean>>().mockResolvedValue(true)

  vi.stubGlobal('navigator', { storage: { persist, persisted } })
  await expect(isStoragePersisted()).resolves.toBe(true)
  expect(persist).not.toHaveBeenCalled()
  await expect(requestPersistentStorage()).resolves.toBe(false)
  expect(persist).toHaveBeenCalledOnce()
  const denied = new Error('denied')

  persist.mockRejectedValue(denied)
  await expect(requestPersistentStorage()).rejects.toBe(denied)
})

it.each([undefined, {}, { storage: {} }])(
  'returns undefined when storage methods are unavailable for %j',
  async navigator => {
    vi.stubGlobal('navigator', navigator)
    await expect(isStoragePersisted()).resolves.toBeUndefined()
    await expect(requestPersistentStorage()).resolves.toBeUndefined()
  },
)

it('validates JSON settings and normalizes prefixes and query rules', () => {
  const options = {
    navigateFallbacks: { '/docs/': 'index.html', 'docs/用户': 'users.html' },
    ignoreSearchParams: ['utm_*', 'gclid', 'gclid'],
    compression: true,
  }

  validateOptions(options, 'config')
  expect(resolveOptions(options)).toMatchObject({
    navigateFallbacks: [
      ['docs/%E7%94%A8%E6%88%B7', 'users.html'],
      ['docs', 'index.html'],
    ],
    ignoreSearchParams: ['gclid', 'utm_*'],
  })
  expect(() => validateOptions({ compression: 'yes' }, 'config')).toThrow(
    'compression',
  )
})

it.each(['*', 'a*b', 'foo=1', '?id', ''])(
  'rejects ambiguous query name %s',
  name => {
    expect(() => resolveOptions({ ignoreSearchParams: [name] })).toThrow(
      'ignoreSearchParams',
    )
  },
)

it('rejects conflicting and invalid navigation prefixes and requires precached targets', async () => {
  expect(() =>
    resolveOptions({ navigateFallbacks: { '/docs/': 'one', docs: 'two' } }),
  ).toThrow('Duplicate')
  expect(() =>
    resolveOptions({ navigateFallbacks: { '../docs': 'index.html' } }),
  ).toThrow('Invalid asset path')
  await expect(
    buildOffline(new Map([['admin.html', 'admin']]), {
      navigateFallbacks: { admin: 'admin.html' },
      precache: { include: [] },
    }),
  ).rejects.toThrow('Missing required asset: admin.html')
})

function sizes(body: string) {
  return {
    gzip: gzipSync(body).length,
    brotli: brotliCompressSync(body, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
    }).length,
  }
}

it('measures published bytes once per URL and leaves worker bytes and budgets unchanged', async () => {
  const home = '<body>Home</body>'
  const other = 'hello'.repeat(1024)
  const assets = new Map([
    ['index.html', home],
    ['shared.txt', other],
  ])
  const precache = {
    include: ['index.html'],
    routes: { a: ['shared.txt'], b: ['shared.txt'] },
    additional: [{ url: 'extra', size: 42 }],
  }
  const original = await buildOffline(assets, { precache })
  const { files, report } = await buildOffline(assets, {
    precache,
    compression: true,
    report: 'json',
  })
  const initial = sizes(String(files.get('index.html')))
  const shared = sizes(other)

  expect(original.report.compression).toBeUndefined()
  expect(files.get('sw.js')).toBe(original.files.get('sw.js'))
  expect(report.totalSize).toBe(original.report.totalSize)
  expect(report.compression).toStrictEqual({
    initial,
    files: { '/index.html': initial, '/shared.txt': shared },
    routes: { '/a': shared, '/b': shared },
    total: {
      gzip: initial.gzip + shared.gzip,
      brotli: initial.brotli + shared.brotli,
    },
  })
  expect(JSON.parse(String(files.get('offline-report.json')))).toMatchObject({
    compression: report.compression,
  })
  expect(formatSummary(report)).toContain(`gzip ${initial.gzip} bytes`)
  const html = await buildOffline(assets, {
    precache,
    compression: true,
    report: 'html',
  })

  expect(html.files.get('offline-report.html')).toContain('Brotli B')
  expect(html.files.get('offline-report.html')).toContain(
    `<td>${shared.gzip}</td><td>${shared.brotli}</td>`,
  )
})
