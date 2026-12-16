import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { buildOffline, checkOffline, generateOffline } from '../../src/core'
import { resolveOptions } from '../../src/core/options'
import { validateOptions } from '../../src/core/schema'
import { partialResponse, singleRange } from '../../src/sw/range'

const pages = new Map([
  ['index.html', '<body>A</body>'],
  ['nested/index.html', '<body>B</body>'],
])

it.each(['script', 'module'] as const)(
  'shares a %s registration between nested pages and precaches it once',
  async injectRegister => {
    const options = {
      injectRegister,
      base: './',
      serviceWorkerFileName: 'site.js',
      precache: { include: ['**/*.html'] },
    }
    const { files, report } = await buildOffline(pages, options)
    const script = files.get('offline-register.js')

    expect(files.get('index.html')).toContain('src="./offline-register.js"')
    expect(files.get('nested/index.html')).toContain(
      'src="../offline-register.js"',
    )
    expect(files.get('index.html')).not.toContain('serviceWorker.register')
    expect(files.get('index.html')?.includes('type="module"')).toBe(
      injectRegister === 'module',
    )
    expect(script).toContain('new URL("site.js",')
    expect(report.entries.map(entry => entry.url)).toStrictEqual([
      './index.html',
      './nested/index.html',
      './offline-register.js',
    ])
    expect(
      (await buildOffline(new Map([...pages, ...files]), options)).report,
    ).toStrictEqual(report)
    await expect(
      buildOffline(
        new Map([...pages, ['offline-register.js', 'custom']]),
        options,
      ),
    ).rejects.toThrow('overwrite')
    await expect(
      buildOffline(pages, {
        ...options,
        serviceWorkerFileName: 'offline-register.js',
      }),
    ).rejects.toThrow('Conflicting')
  },
)

it('detects missing registration files and removes external references when switching modes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'offline-external-'))
  const path = join(dir, 'index.html')
  const options = { injectRegister: 'script' } as const

  try {
    await writeFile(path, 'page')
    const report = await generateOffline(dir, options)

    expect(await generateOffline(dir, options)).toStrictEqual(report)
    await rm(join(dir, 'offline-register.js'))
    expect((await checkOffline(dir, options)).errors).toContain(
      'Missing or stale output: offline-register.js',
    )
    await generateOffline(dir, { injectRegister: 'module' })
    const disabled = await generateOffline(dir, { injectRegister: false })

    expect(disabled.entries.map(entry => entry.url)).toStrictEqual([
      '/index.html',
    ])
    expect(await readFile(path, 'utf8')).toBe('page')
    expect((await generateOffline(dir, { injectRegister: true })).version).toBe(
      (await generateOffline(dir, { injectRegister: 'inline' })).version,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('applies explicit cache and update options over the offline-first preset', () => {
  const preset = resolveOptions({ preset: 'offline-first' })

  expect(preset.runtimeCaching).toMatchObject({
    mode: 'assets',
    strategy: 'network-first',
    navigations: true,
  })
  expect(preset.update).toMatchObject({
    checkOnStart: true,
    checkOnReconnect: true,
    reloadOnActivate: true,
    eventName: 'offline-first:update',
  })
  const custom = resolveOptions({
    preset: 'offline-first',
    runtimeCaching: { navigations: false, maxFileSize: '2KB' },
    update: { checkOnStart: false, eventName: 'custom' },
  })

  expect(custom.runtimeCaching).toMatchObject({
    navigations: false,
    maxFileSize: 2048,
    strategy: 'network-first',
  })
  expect(custom.update).toMatchObject({
    checkOnStart: false,
    checkOnReconnect: true,
    eventName: 'custom',
  })
  expect(
    resolveOptions({ preset: 'offline-first', runtimeCaching: false })
      .runtimeCaching,
  ).toBe(false)
})

const integrity = `sha256-${createHash('sha256').update('data').digest('base64')}`

it('accounts for additional bytes, verifies metadata and infers a reusable revision from integrity', async () => {
  const item = { url: '/extra', size: 4, integrity }
  const assets = new Map([['a', 'a']])
  const precache = { additional: [item, item, { url: 'unknown', size: 3 }] }
  const { report } = await buildOffline(assets, { precache })

  expect(report.totalSize).toBe(8)
  expect(report.largest).toMatchObject({ ...item, revision: integrity })
  const next = await buildOffline(assets, { precache, previousReport: report })

  expect(next.report.diff).toMatchObject({ reusedSize: 5, downloadSize: 3 })
  await expect(
    buildOffline(assets, { precache: { ...precache, maxFileSize: 3 } }),
  ).rejects.toThrow('maxFileSize')
  await expect(
    buildOffline(assets, { precache: { ...precache, maxTotalSize: 7 } }),
  ).rejects.toThrow('maxTotalSize')
  await expect(
    buildOffline(assets, {
      precache: { additional: [item, { ...item, size: 5 }] },
    }),
  ).rejects.toThrow('Conflicting')
  expect(() =>
    validateOptions(
      {
        preset: 'offline-first',
        injectRegister: 'module',
        rangeRequests: true,
        precache,
        runtimeCaching: { maxFileSize: 5 },
      },
      'config',
    ),
  ).not.toThrow()
})

it.each([
  { size: -1 },
  { size: 1.5 },
  { integrity: 'sha256-abc' },
  { integrity: 'sha384-abc' },
])('rejects malformed metadata %j', async extra => {
  await expect(
    buildOffline(pages, {
      precache: { additional: [{ url: 'extra', ...extra }] },
    }),
  ).rejects.toThrow('additional')
})

it('omits range handling and download management from a minimal worker', async () => {
  const normal = String((await buildOffline(pages)).files.get('sw.js'))
  const minimal = String(
    (await buildOffline(pages, { preset: 'minimal' })).files.get('sw.js'),
  )
  const media = (await buildOffline(pages, { rangeRequests: true })).files.get(
    'sw.js',
  )

  const custom = await buildOffline(pages, {
    precache: { additional: ['extra'] },
  })

  expect(normal).not.toContain('sha256-')
  expect(custom.files.get('sw.js')).toContain('sha256-')
  expect(normal).not.toContain('content-range')
  expect(media).toContain('content-range')
  expect(normal).toContain('downloadProgress')
  expect(minimal).not.toContain('downloadProgress')
  expect(minimal).not.toContain('paused')
  expect(minimal.length).toBeLessThan(normal.length)
})

it.each([
  ['bytes=0-0', 'a', 'bytes 0-0/6', 206],
  ['bytes=2-', 'cdef', 'bytes 2-5/6', 206],
  ['bytes=-3', 'def', 'bytes 3-5/6', 206],
  ['bytes=4-999', 'ef', 'bytes 4-5/6', 206],
  ['bytes=6-', '', 'bytes */6', 416],
  ['bytes=3-2', '', 'bytes */6', 416],
  ['bytes=-0', '', 'bytes */6', 416],
] as const)(
  'returns the selected bytes and headers for %s',
  async (range, body, contentRange, status) => {
    const response = await partialResponse(
      range,
      new Response('abcdef', { headers: { 'Content-Encoding': 'gzip' } }),
    )

    expect(response.status).toBe(status)
    expect(response.headers.get('content-range')).toBe(contentRange)
    expect(response.headers.get('accept-ranges')).toBe('bytes')
    expect(response.headers.get('content-length')).toBe(String(body.length))
    expect(response.headers.has('content-encoding')).toBe(false)
    expect(await response.text()).toBe(body)
  },
)

it.each(['bytes=-', 'bytes=1-2,4-5', 'items=1-2'])(
  'passes unsupported range %s to the network',
  range => {
    expect(
      singleRange(new Request('https://example.org/', { headers: { range } })),
    ).toBe(false)
  },
)
