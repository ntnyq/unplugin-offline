import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { expect, it } from 'vitest'
import { buildOffline, checkOffline } from '../../src/core'
import { resolveOptions } from '../../src/core/options'
import { Offline } from '../../src/index'
import type { Options } from '../../src/types'

const files = new Map([
  ['index.html', '<body>Home</body>'],
  ['nested/index.html', '<body>Nested</body>'],
  ['nested/one.js', 'one'],
  ['nested/two.js', 'two'],
])

it('adds same-origin URLs once, counts them and versions their contents separately', async () => {
  const generate = (revision: string, maxEntries = 6) =>
    buildOffline(files, {
      base: '/docs/',
      precache: {
        additional: [
          'extra.json?q=1',
          './extra.json?q=1',
          'index.html',
          { url: '/shared/data.json', revision },
        ],
        maxEntries,
      },
    })
  const { report } = await generate('1')

  expect(report.entries).toHaveLength(6)
  expect(report.entries).toContainEqual({
    url: '/docs/extra.json?q=1',
    revision: '',
    size: 0,
    additional: true,
  })
  expect(report.entries).toContainEqual({
    url: '/shared/data.json',
    revision: '1',
    size: 0,
    additional: true,
  })
  expect(report.totalSize).toBe(
    (await buildOffline(files, { base: '/docs/' })).report.totalSize,
  )
  expect((await generate('2')).report.version).not.toBe(report.version)
  await expect(generate('1', 5)).rejects.toThrow('maxEntries')
})

it.each([
  'https://example.com/data',
  '//example.com/data',
  '/\\example.com/data',
  'foo#fragment',
  'sw.js',
  '',
])('rejects invalid additional URL %j', async url => {
  await expect(
    buildOffline(files, { precache: { additional: [url] } }),
  ).rejects.toThrow('additional')
})

it('preserves glob behavior and resets stateful regular expressions', async () => {
  const pattern = /\.js$/gi

  pattern.lastIndex = 3
  const { report } = await buildOffline(files, {
    precache: {
      include: ['index.html', pattern],
      exclude: [/two\.js$/],
      routes: { docs: [/nested\/index/] },
    },
  })

  expect(pattern.lastIndex).toBe(3)
  expect(report.entries.map(item => item.url)).toStrictEqual([
    '/index.html',
    '/nested/one.js',
  ])
  expect(report.routes['/docs']?.map(item => item.url)).toStrictEqual([
    '/nested/index.html',
  ])
})

it('only enables dynamic GET and navigation caching on request', () => {
  expect(resolveOptions({}).runtimeCaching).toBe(false)
  expect(
    resolveOptions({ runtimeCaching: 'assets' }).runtimeCaching,
  ).toMatchObject({
    destinations: [
      'script',
      'style',
      'image',
      'font',
      'audio',
      'video',
      'manifest',
      'worker',
      'sharedworker',
    ],
    navigations: false,
  })
  expect(
    resolveOptions({
      runtimeCaching: { destinations: ['worker'], navigations: true },
    }).runtimeCaching,
  ).toMatchObject({
    destinations: ['worker'],
    navigations: true,
  })
})

it('resolves nested relative scripts and escapes event names in HTML', async () => {
  const { files: outputs } = await buildOffline(files, {
    base: '',
    update: { eventName: '</script><em>' },
  })

  expect(outputs.get('nested/index.html')).toContain('register("../sw.js")')
  expect(outputs.get('index.html')).toContain('register("./sw.js")')
  expect(outputs.get('index.html')).not.toContain('</script><em>')
})

async function workerSize(options: Options) {
  const { files: output } = await buildOffline(files, options)

  return output.get('sw.js')?.split('\n').slice(2).join('\n').length ?? 0
}

it('omits disabled features from the emitted worker', async () => {
  const normal = await workerSize({})
  const minimal = await workerSize({ precache: { incremental: false } })
  const runtime = await workerSize({ runtimeCaching: 'assets' })
  const routes = await workerSize({
    precache: { routes: { news: ['nested/one.js'] } },
  })

  expect(minimal).toBeGreaterThan(0)
  expect(minimal).toBeLessThan(normal)
  expect(runtime).toBeGreaterThan(normal)
  expect(routes).toBeGreaterThan(normal)
})

it.each(['./', ''])(
  'uses Vite relative base %j in the published output',
  async base => {
    const root = await mkdtemp(join(tmpdir(), 'offline-relative-'))

    try {
      await writeFile(join(root, 'index.html'), '<body>Hello</body>')
      await build({
        root,
        base,
        configFile: false,
        logLevel: 'silent',
        plugins: [Offline.vite()],
      })
      const dir = join(root, 'dist')

      expect(await readFile(join(dir, 'index.html'), 'utf8')).toContain(
        'register("./sw.js")',
      )
      expect((await checkOffline(dir, { base })).errors).toStrictEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)

it('keeps local file digests for equivalent encoded paths without collapsing additional queries', async () => {
  const { report } = await buildOffline(new Map([['@photo+1.png', 'image']]), {
    base: '/docs/',
    precache: {
      additional: ['@photo+1.png', '%40photo%2B1.png', '@photo+1.png?w=2'],
    },
  })

  expect(report.entries).toHaveLength(2)
  expect(report.entries).toContainEqual(
    expect.objectContaining({ url: '/docs/%40photo%2B1.png', size: 5 }),
  )
  expect(report.entries).toContainEqual(
    expect.objectContaining({
      url: '/docs/@photo+1.png?w=2',
      additional: true,
    }),
  )
})
