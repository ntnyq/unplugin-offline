import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { expect, it, afterEach, beforeEach, vi } from 'vitest'
import {
  registerOffline,
  checkForUpdate,
  activateUpdate,
} from '../../src/client'
import {
  buildOffline,
  generateOffline,
  reportOffline,
  checkOffline,
} from '../../src/core'
import type { Asset, Options } from '../../src/types'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'unplugin-offline-'))
  await writeFile(join(dir, 'index.html'), '<body>Home</body>')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('filters before reading, orders URLs, and hashes the final content and policy', async () => {
  const read = vi.fn<() => Promise<Uint8Array>>(() =>
    Promise.resolve(new Uint8Array()),
  )
  const assets = new Map<string, Asset>([
    ['x.map', read],
    ['静 态/#.js', 'é'],
    ['index.html', '<body/>'],
  ])
  const { report, files } = await buildOffline(assets, { base: '/docs' })

  expect(read).not.toHaveBeenCalled()
  expect(report.entries.map(e => e.url)).toStrictEqual([
    '/docs/index.html',
    '/docs/%E9%9D%99%20%E6%80%81/%23.js',
  ])
  expect(report.entries[1]?.size).toBe(2)
  expect(report.excluded).toStrictEqual([{ file: 'x.map', reason: 'exclude' }])
  expect(files.get('index.html')).toContain('register("/docs/sw.js")')
  const reordered = new Map([...assets].toReversed())

  reordered.set('x.map', 'changed')
  expect(
    (await buildOffline(reordered, { base: '/docs/' })).report.version,
  ).toBe(report.version)
  reordered.set('静 态/#.js', 'ab')
  expect(
    (await buildOffline(reordered, { base: '/docs/' })).report.version,
  ).not.toBe(report.version)
  expect(
    (await buildOffline(assets, { base: '/docs/', update: 'auto' })).report
      .version,
  ).not.toBe(report.version)
})

it('reports missing and oversized assets together and does not write invalid outputs', async () => {
  const options: Options = {
    precache: {
      required: ['file.txt'],
      maxFileSize: '1B',
      maxTotalSize: 2,
      maxEntries: 0,
    },
  }
  const report = await reportOffline(dir, options)

  expect(report.missing).toStrictEqual(['file.txt'])
  expect(report.errors).toHaveLength(4)
  await expect(generateOffline(dir, options)).rejects.toThrow('maxTotalSize')
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe(
    '<body>Home</body>',
  )
  await expect(readFile(join(dir, 'sw.js'))).rejects.toThrow('ENOENT')
})

it('handles repeated generation and detects stale outputs', async () => {
  const options: Options = {
    report: 'json',
    update: { strategy: 'prompt', checkInterval: '30m' },
    serviceWorkerFileName: 'offline.js',
  }
  const first = await generateOffline(dir, options)

  expect(await generateOffline(dir, options)).toStrictEqual(first)
  const html = await readFile(join(dir, 'index.html'), 'utf8')

  expect(html.match(/data-unplugin-offline/g)).toHaveLength(1)
  expect(html).toContain('1800000')
  expect((await checkOffline(dir, options)).errors).toHaveLength(0)
  await writeFile(join(dir, 'index.html'), 'changed')
  expect((await checkOffline(dir, options)).errors.join()).toContain(
    'offline.js',
  )
})

it('rejects invalid scope, output names and missing fallbacks', async () => {
  await expect(
    generateOffline(dir, { base: '//cdn.example.com/' }),
  ).rejects.toThrow('base')
  await expect(
    generateOffline(dir, { serviceWorkerFileName: '../sw.js' }),
  ).rejects.toThrow('serviceWorkerFileName')
  await expect(
    generateOffline(dir, { navigateFallback: '404.html' }),
  ).rejects.toThrow('404.html')
  await writeFile(join(dir, 'sw.js'), 'custom')
  await expect(generateOffline(dir)).rejects.toThrow('overwrite')
})

it('supports importing the browser client during SSR', async () => {
  expect(await registerOffline()).toBeUndefined()
  expect(await checkForUpdate()).toBe(false)
  expect(activateUpdate()).toBe(false)
})

const run = (...args: string[]) =>
  spawnSync(process.execPath, ['dist/cli.mjs', ...args, '--json'], {
    encoding: 'utf8',
  })

it('runs the distributed CLI in read-only and generation modes', async () => {
  const report = run('report', dir)

  expect(report.status).toBe(0)
  expect(JSON.parse(report.stdout)).toMatchObject({ errors: [] })
  expect(run('check', dir).status).toBe(1)
  expect(run('generate', dir, '--base', '/app/').status).toBe(0)
  expect(run('check', dir, '--base', '/app/').status).toBe(0)
  await writeFile(join(dir, 'large.txt'), 'test')
  expect(run('check', dir, '--base', '/app/').status).toBe(1)
  expect(run('generate', dir, '--max-total-size', '1B').status).toBe(1)
  expect(run('unknown', dir).status).toBe(1)
})

it('rejects unknown verification browsers before starting the checks', () => {
  const result = run(
    'verify',
    dir,
    '--browser',
    'chromium',
    '--browser',
    'unknown',
  )

  expect(result.status).toBe(1)
  expect(result.stderr).toContain('Unknown browser: unknown')
  expect(result.stdout).toBe('')
})

it('rejects local upgrade fixtures for remote verification targets', () => {
  const result = run('verify', 'https://example.org/', '--upgrade-from', dir)

  expect(result.status).toBe(1)
  expect(result.stderr).toContain(
    '--upgrade-from requires a local target directory',
  )
})

it('identifies malformed JSON by file name without overwriting the deployment', async () => {
  const path = join(dir, 'offline.json')

  await writeFile(path, '{"base":')
  const result = run('generate', dir, '--config', path)

  expect(result.status).toBe(1)
  expect(result.stderr).toContain(path)
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe(
    '<body>Home</body>',
  )
  await expect(readFile(join(dir, 'sw.js'))).rejects.toThrow('ENOENT')
})

it('can turn automatic registration off on an existing deployment', async () => {
  await generateOffline(dir)
  await generateOffline(dir, { injectRegister: false })
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe(
    '<body>Home</body>',
  )
})

it('reads CLI configuration and applies explicit command line overrides', async () => {
  await writeFile(
    join(dir, '.config.json'),
    JSON.stringify({
      base: '/app/',
      serviceWorkerFileName: 'client.js',
      precache: { maxTotalSize: '10KB' },
    }),
  )
  const args = [dir, '--config', join(dir, '.config.json'), '--base', '/docs/']

  expect(run('generate', ...args).status).toBe(0)
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toContain(
    '/docs/client.js',
  )
  expect(run('check', ...args).status).toBe(0)
})

it('collects cyclic and dynamic module imports while respecting explicit excludes', async () => {
  const skipped = vi.fn<() => Promise<Uint8Array>>(() =>
    Promise.resolve(new Uint8Array()),
  )
  const assets = new Map<string, Asset>([
    ['index.html', 'home'],
    [
      'news.js',
      "import './shared.js'; import('./lazy.js'); import('./private.js'); import('https://example.org/a.js')",
    ],
    ['shared.js', "import './news.js'"],
    ['lazy.js', 'export default 1'],
    ['private.js', skipped],
  ])
  const options: Options = {
    base: '/app/',
    precache: {
      include: ['index.html'],
      exclude: ['private.js'],
      routes: { news: ['news.js'] },
      maxEntries: 1,
    },
  }
  const { report } = await buildOffline(assets, options)

  expect(report.entries).toHaveLength(1)
  expect(report.routes['/app/news']?.map(entry => entry.url)).toStrictEqual([
    '/app/lazy.js',
    '/app/news.js',
    '/app/shared.js',
  ])
  expect(skipped).not.toHaveBeenCalled()
  expect(report.excluded).toStrictEqual([
    { file: 'private.js', reason: 'exclude' },
  ])
  assets.set('lazy.js', 'export default 2')
  expect((await buildOffline(assets, options)).report.version).not.toBe(
    report.version,
  )
  await expect(
    buildOffline(assets, { precache: { routes: { other: ['other.js'] } } }),
  ).rejects.toThrow('route')
})

it('compares two reports without changing the worker version', async () => {
  const assets = new Map([
    ['same.txt', 'same'],
    ['different.txt', 'a'],
    ['old.txt', 'b'],
  ])
  const previousReport = (await buildOffline(assets)).report

  assets.delete('old.txt')
  assets.set('different.txt', 'é')
  assets.set('new.txt', 'new')
  const { report } = await buildOffline(assets, { previousReport })

  expect(report.version).toBe((await buildOffline(assets)).report.version)
  expect(report.diff).toStrictEqual({
    previousVersion: previousReport.version,
    added: ['/new.txt'],
    removed: ['/old.txt'],
    changed: ['/different.txt'],
    downloadSize: 5,
    reusedSize: 4,
  })
  const full = await buildOffline(assets, {
    previousReport,
    precache: { incremental: false },
  })

  expect(full.report.diff?.downloadSize).toBe(9)
})

it('compares CLI reports and rejects malformed baselines', async () => {
  const path = join(dir, '.baseline.json')

  await writeFile(path, run('report', dir, '--json').stdout)
  await writeFile(join(dir, 'added.txt'), 'test')
  const result = run('report', dir, '--previous', path, '--json')

  expect(result.status).toBe(0)
  expect(result.stdout).toContain('"downloadSize": 4')
  await writeFile(path, '{"version":"v1","entries":[{}]}')
  expect(run('report', dir, '--previous', path).status).toBe(1)
})

it('validates runtime policies and extensions before writing artifacts', async () => {
  await expect(
    generateOffline(dir, { runtimeCaching: { maxAge: 0 } }),
  ).rejects.toThrow('runtimeCaching')
  await expect(
    generateOffline(dir, { runtimeCaching: { maxEntries: 1.5 } }),
  ).rejects.toThrow('runtimeCaching')
  await expect(
    generateOffline(dir, { importScripts: ['missing.js'] }),
  ).rejects.toThrow('missing.js')
  const report = await generateOffline(dir, {
    runtimeCaching: { maxAge: '7d' },
  })

  expect(report.version).toBe(
    (await reportOffline(dir, { runtimeCaching: { maxAge: 604800000 } }))
      .version,
  )
})

it('preserves script literals, comments and templates across injection and removal', async () => {
  const source = `<body><!-- </body> --><script>window.endTag = '</body>'</script><template><script data-unplugin-offline>example</script></template><p>ok</p></BODY >`
  const path = join(dir, 'index.html')

  await writeFile(path, source)
  await generateOffline(dir)
  const generated = await readFile(path, 'utf8')

  expect(generated).toContain(
    `${source.slice(
      0,
      source.indexOf('</BODY >'),
    )}<script data-unplugin-offline>`,
  )
  await generateOffline(dir)
  expect(await readFile(path, 'utf8')).toBe(generated)
  await generateOffline(dir, { injectRegister: false })
  expect(await readFile(path, 'utf8')).toBe(source)
})

it.each([true, false])(
  'detects and removes registration in newly excluded HTML when injectRegister=%s',
  async injectRegister => {
    const path = join(dir, 'a.html')
    const options = { injectRegister, precache: { exclude: ['a.html'] } }

    await writeFile(path, '<body>A</body>')
    await generateOffline(dir)
    expect((await checkOffline(dir, options)).errors).toContain(
      'Missing or stale output: a.html',
    )
    await generateOffline(dir, options)
    expect(await readFile(path, 'utf8')).toBe('<body>A</body>')
    expect((await checkOffline(dir, options)).errors).toStrictEqual([])
  },
)

it('keeps unrelated reports and only updates marked JSON outputs', async () => {
  const path = join(dir, 'offline-report.json')
  const options = { report: 'json' } as const

  await writeFile(path, '{"app":1}')
  await expect(generateOffline(dir, options)).rejects.toThrow(
    'overwrite existing offline-report.json',
  )
  expect(await readFile(path, 'utf8')).toBe('{"app":1}')
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toBe(
    '<body>Home</body>',
  )
  await rm(path)
  await generateOffline(dir, options)
  await writeFile(join(dir, 'app.js'), 'updated')
  const next = await generateOffline(dir, options)

  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
    generator: 'unplugin-offline',
    version: next.version,
  })
})
