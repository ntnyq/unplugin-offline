import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { ServerResponse } from 'node:http'
import { join } from 'node:path'
import { build } from 'esbuild'
import type { Page } from 'playwright'
import sirv from 'sirv'
import type * as Client from 'unplugin-offline/client'
import { generateOffline } from 'unplugin-offline/core'
import type { Options } from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it as base, listen } from './fixtures'

declare const client: typeof Client

const options: Options = {
  precache: {
    include: ['*.html', '*.js', 'fallback.txt'],
    concurrency: 1,
    retry: { attempts: 3, delay: 15, maxDelay: '2s' },
    idleRoutes: ['idle'],
    routes: {
      idle: ['idle.txt'],
      recover: ['recover.txt'],
      busy: ['busy.txt'],
      moved: ['moved.txt'],
      missing: ['missing.txt'],
      broken: ['broken.txt'],
      wait: ['wait.txt'],
      limited: ['limited.txt'],
      extra: ['extra/*.txt'],
      shared: ['extra/one.txt', 'shared.txt'],
    },
  },
  runtimeCaching: { maxEntries: 2, maxTotalSize: '26B' },
  rules: [
    {
      pattern: 'runtime-a*',
      strategy: 'cache-first',
      cache: { maxEntries: 1 },
    },
    {
      pattern: 'runtime-b*',
      strategy: 'cache-first',
      cache: { maxTotalSize: 30, maxEntries: 3 },
    },
    { pattern: 'runtime-skip*', strategy: 'cache-first', cache: false },
    { pattern: 'only.txt', strategy: 'cache-only' },
    { pattern: 'online.js', strategy: 'network-only' },
    { pattern: 'slow.js', strategy: 'network-first', networkTimeout: 100 },
    { pattern: 'fresh.txt', strategy: 'stale-while-revalidate' },
    { extensions: ['txt'], destinations: [''], strategy: 'cache-first' },
  ],
  fallbacks: { '': 'fallback.txt' },
  importScripts: ['extension.js'],
  update: 'auto',
}

async function buildSite(dir: string) {
  await mkdir(join(dir, 'extra'), { recursive: true })
  await build({
    entryPoints: ['dist/client.mjs'],
    bundle: true,
    format: 'iife',
    globalName: 'client',
    outfile: join(dir, 'client.js'),
  })
  await writeFile(
    join(dir, 'index.html'),
    '<body>old<script src="/client.js"></script><script>client.subscribeOffline(()=>{})</script></body>',
  )
  await writeFile(
    join(dir, 'extension.js'),
    `
    const original=Cache.prototype.put
    let quota=true
    Cache.prototype.put=function(request,response){
      if(quota && request.url?.endsWith('/quota.txt')) {
        quota=false
        return Promise.reject(new DOMException('test quota','QuotaExceededError'))
      }
      return original.call(this,request,response)
    }
  `,
  )
  await writeFile(join(dir, 'legacy.js'), 'export default 42')
  await writeFile(join(dir, 'slow.js'), 'cached')
  await writeFile(join(dir, 'online.js'), 'original')
  await writeFile(join(dir, 'fallback.txt'), 'fallback')
  await writeFile(join(dir, 'extra/one.txt'), 'one')
  await writeFile(join(dir, 'extra/two.txt'), 'two')
  await writeFile(join(dir, 'shared.txt'), 'shared')
  await writeFile(join(dir, 'idle.txt'), 'idle')
  await Promise.all(
    ['recover', 'busy', 'moved', 'missing', 'broken', 'wait', 'limited'].map(
      name => writeFile(join(dir, `${name}.txt`), name),
    ),
  )

  return generateOffline(dir, options)
}

function retryResponse(url: string, hits: string[], response: ServerResponse) {
  const count = hits.filter(item => item === url).length

  if (url === '/recover.txt' && count <= 2) {
    if (count === 1) {
      response.destroy()
    } else {
      response.writeHead(429, { 'Retry-After': '0' }).end()
    }
  } else if (url === '/moved.txt') {
    response.writeHead(302, { Location: '/redirect-target.txt' }).end()
  } else if (url === '/busy.txt') {
    response.writeHead(503).end()
  } else if (url === '/missing.txt') {
    response.writeHead(404).end()
  } else if (url === '/broken.txt') {
    response.end('BROKEN')
  } else if (['/wait.txt', '/limited.txt'].includes(url)) {
    response
      .writeHead(429, { 'Retry-After': url === '/wait.txt' ? '2' : '60' })
      .end()
  } else {
    return false
  }

  return true
}

function serve(dir: string) {
  const hits: string[] = []
  const assets = sirv(dir, { dev: true })
  const server = createServer((request, response) => {
    const url = request.url ?? ''

    hits.push(url)
    response.setHeader('Cache-Control', 'no-cache')

    if (retryResponse(url, hits, response)) {
      return
    }

    if (url === '/interrupt.js') {
      response.writeHead(200, { 'Content-Length': 100 })
      response.write('partial')
      response.destroy()

      return
    }

    if (url === '/slow.js' && hits.indexOf(url) !== hits.lastIndexOf(url)) {
      setTimeout(() => response.end('too late'), 500)
    } else if (url === '/extra/pending.txt') {
      response.writeHead(200)
      response.flushHeaders()
    } else if (url === '/extra/two.txt') {
      setTimeout(() => assets(request, response), 450)
    } else if (url === '/fresh.txt') {
      response.end(String(hits.filter(item => item === url).length))
    } else if (/^\/(?:runtime|quota\.txt$)/.test(url)) {
      response.end(url)
    } else {
      assets(request, response)
    }
  })

  return {
    server,
    hits,
  }
}

const it = base
  .extend('site', async ({ root }, { onCleanup }) => {
    const dir = join(root, 'site')
    const initial = await buildSite(dir)
    const { server, hits } = serve(dir)

    onCleanup(() => {
      server.close()
    })
    const url = await listen(server)

    return {
      dir,
      hits,
      url,
      version: initial.version,
    }
  })
  .extend('page', async ({ browser, site }, { onCleanup }) => {
    const page = await browser.newPage()

    onCleanup(() => page.close())
    page.setDefaultTimeout(8000)
    await page.goto(site.url)
    await page.waitForFunction(() => client.getOfflineState().isOfflineReady)
    await page.waitForFunction(async () =>
      (await client.getCacheEntries()).some(file =>
        file.url.endsWith('/idle.txt'),
      ),
    )

    return page
  })

it('pauses, resumes and cancels downloads without removing shared files', async ({
  page,
  site: { hits },
}) => {
  await page.evaluate(() => {
    const stop = client.onDownloadProgress(progress => {
      if (progress.route === '/extra' && progress.completed === 1) {
        stop()
        document.title = 'one complete'
      }
    })
  })
  const downloading = page.evaluate(() => client.downloadRoute('extra'))

  await page.waitForFunction(() => document.title === 'one complete')
  await page.evaluate(() => client.pauseDownload())
  expect((await downloading).progress?.status).toBe('paused')
  const resumed = await page.evaluate(() => client.resumeDownload())

  expect(resumed.progress?.status).toBe('completed')
  expect(resumed.progress?.bytes).toBe(6)
  expect(hits.filter(item => item === '/extra/one.txt')).toHaveLength(1)
  await page.evaluate(() => client.downloadRoute('shared'))
  const removed = await page.evaluate(() => client.removeRoute('extra'))

  expect(removed.files.some(file => file.url.endsWith('/one.txt'))).toBe(true)
  expect(removed.files.some(file => file.url.endsWith('/two.txt'))).toBe(false)
  const again = page.evaluate(() => client.downloadRoute('extra'))

  await page.waitForFunction(
    async () => (await client.getDownloadProgress())?.status === 'downloading',
  )
  await page.evaluate(() => client.cancelDownload())
  expect((await again).progress?.status).toBe('cancelled')
  expect(
    (await page.evaluate(() => client.getStorageEstimate()))?.quota ?? 0,
  ).toBeGreaterThan(0)
})

it('applies runtime strategies, evicts entries and recovers from quota errors', async ({
  page,
  site: { dir, hits },
}) => {
  const read = (url: string) =>
    page.evaluate(path => fetch(path).then(r => r.text()), url)

  expect(await read('/only.txt')).toBe('fallback')
  expect(hits).not.toContain('/only.txt')
  expect(await read('/slow.js')).toBe('cached')
  await writeFile(join(dir, 'online.js'), 'changed')
  expect(await read('/online.js')).toBe('changed')
  await read('/runtime1.txt')
  await read('/runtime2.txt')
  await read('/runtime1.txt')
  await read('/runtime3.txt')
  await page.waitForFunction(async () =>
    (await client.getCacheEntries()).some(item =>
      item.url.endsWith('/runtime3.txt'),
    ),
  )
  const list = await page.evaluate(() => client.getCacheEntries())

  expect(list.some(file => file.url.endsWith('/runtime1.txt'))).toBe(true)
  expect(list.some(file => file.url.endsWith('/runtime2.txt'))).toBe(false)
  await page.evaluate(() => {
    client.onQuotaExceeded(() => {
      document.title = 'quota'
    })
  })
  expect(await read('/quota.txt')).toBe('/quota.txt')
  await page.waitForFunction(
    async () =>
      document.title === 'quota' &&
      (await client.getCacheEntries()).some(item =>
        item.url.endsWith('/quota.txt'),
      ),
  )
  expect(await read('/fresh.txt')).toBe('1')
  await page.waitForFunction(async () =>
    (await client.getCacheEntries()).some(item =>
      item.url.endsWith('/fresh.txt'),
    ),
  )
  expect(await read('/fresh.txt')).toBe('1')
  await page.waitForFunction(
    async () => (await (await caches.match('/fresh.txt'))?.text()) === '2',
  )
  await page.context().setOffline(true)
  expect(await read('/fresh.txt')).toBe('2')
  await page.context().setOffline(false)
})

it('rolls back failed updates and serves old modules until reload', async ({
  page,
  site: { dir, version: previous },
}) => {
  await interruptInstallation(page, dir)
  await rm(join(dir, 'legacy.js'))
  await writeFile(join(dir, 'next.js'), 'correct')
  await writeFile(
    join(dir, 'index.html'),
    '<body>new<script src="/client.js?v=2"></script></body>',
  )
  const next = await generateOffline(dir, options)

  await writeFile(join(dir, 'next.js'), 'corrupt')
  await page.evaluate(() => client.checkForUpdate())
  await page.waitForFunction(() => client.getOfflineState().error !== null)
  expect((await page.evaluate(() => client.getCacheInfo())).version).toBe(
    previous,
  )
  const keys = await page.evaluate(() => caches.keys())

  expect(keys.some(key => key.endsWith(next.version))).toBe(false)
  await page.context().setOffline(true)
  expect(
    await page.evaluate(() => fetch('/legacy.js').then(r => r.text())),
  ).toBe('export default 42')
  await page.context().setOffline(false)
  await writeFile(join(dir, 'next.js'), 'correct')
  await page.evaluate(() => client.checkForUpdate())
  await page.waitForFunction(
    version => client.getOfflineState().version === version,
    next.version,
  )
  await page.context().setOffline(true)
  expect(
    await page.evaluate<number>(
      "import('/legacy.js').then(module => module.default)",
    ),
  ).toBe(42)
  await page.reload()
  expect(await page.locator('body').innerText()).toBe('new')
  expect(await page.evaluate(() => fetch('/next.js').then(r => r.text()))).toBe(
    'correct',
  )
  expect(await page.evaluate(() => client.resetOffline())).toBe(true)
  expect(await page.evaluate(() => caches.keys())).toStrictEqual([])
})

async function interruptInstallation(page: Page, dir: string) {
  await writeFile(join(dir, 'interrupt.js'), 'test interruption')
  const interrupted = await generateOffline(dir, options)

  await page.evaluate(() => client.checkForUpdate())
  await page.waitForFunction(() => client.getOfflineState().error !== null)
  expect(
    (await page.evaluate(() => caches.keys())).some(key =>
      key.endsWith(interrupted.version),
    ),
  ).toBe(false)
  await rm(join(dir, 'interrupt.js'))
}

it('reports cache hits and misses with the requested URL and counts only hits', async ({
  page,
  site: { url },
}) => {
  const result = await page.evaluate(async () => {
    const before = await client.getCacheInfo()
    const hit = new Promise<string>(resolve => {
      client.onCacheHit(resolve)
    })
    const miss = new Promise<string>(resolve => {
      client.onCacheMiss(resolve)
    })

    await fetch('/legacy.js')
    await fetch('/only.txt')
    const after = await client.getCacheInfo()

    return {
      hit: await hit,
      miss: await miss,
      hits: after.hits - before.hits,
    }
  })

  expect(result).toStrictEqual({
    hit: `${url}/legacy.js`,
    miss: `${url}/only.txt`,
    hits: 1,
  })
})

it('reports a failed route download and reuses verified files when resuming', async ({
  page,
  site: { dir, hits },
}) => {
  const file = join(dir, 'shared.txt')

  await writeFile(file, 'broken')
  const failure = await page.evaluate(async () => {
    const message = new Promise<string>(resolve => {
      client.onCacheError(resolve)
    })
    const reason = await client.downloadRoute('/shared/').catch(String)

    return {
      reason,
      message: await message,
      progress: await client.getDownloadProgress(),
      info: await client.getCacheInfo(),
    }
  })

  expect(failure.message).toContain(
    'Precache integrity check failed: /shared.txt',
  )
  expect(failure.reason).toContain(failure.message)
  expect(failure.progress).toMatchObject({
    status: 'failed',
    route: '/shared',
    completed: 1,
    total: 2,
    bytes: 3,
    totalBytes: 9,
  })
  expect(failure.info.ready).toBe(true)
  expect(
    failure.info.files.some(item => item.url.endsWith('/shared.txt')),
  ).toBe(false)

  await writeFile(file, 'shared')
  const restored = await page.evaluate(() => client.resumeDownload())

  expect(restored.progress).toMatchObject({
    status: 'completed',
    route: '/shared',
    completed: 2,
    bytes: 9,
  })
  expect(hits.filter(path => path === '/extra/one.txt')).toHaveLength(1)
  expect(hits.filter(path => path === '/shared.txt')).toHaveLength(2)
})

it('evicts enough runtime entries by decoded size and skips oversized responses', async ({
  page,
}) => {
  const read = (url: string) =>
    page.evaluate(path => fetch(path).then(r => r.text()), url)
  const paths = () =>
    page.evaluate(async () =>
      (await client.getCacheEntries())
        .map(file => new URL(file.url).pathname)
        .filter(path => path.startsWith('/runtime'))
        .toSorted(),
    )

  await read('/runtime1.txt')
  await read('/runtime2.txt')
  await expect.poll(paths).toStrictEqual(['/runtime1.txt', '/runtime2.txt'])
  const large = '/runtime-too-large-for-cache.txt'

  expect(await read(large)).toBe(large)
  expect(await paths()).toStrictEqual(['/runtime1.txt', '/runtime2.txt'])
  await read('/runtime-longer.txt')
  await expect.poll(paths).toStrictEqual(['/runtime-longer.txt'])
})

it('preserves complete routes with updated dependencies and skips incomplete groups', async ({
  page,
  site: { dir, hits },
}) => {
  await page.evaluate(() => client.downloadRoute('extra'))
  await writeFile(join(dir, 'extra/two.txt'), 'updated')
  await writeFile(join(dir, 'extra/three.txt'), 'new')
  const next = await generateOffline(dir, {
    ...options,
    update: { strategy: 'auto', preserveRoutes: true },
  })

  await page.evaluate(() => client.checkForUpdate())
  await page.waitForFunction(
    version => client.getOfflineState().version === version,
    next.version,
  )
  expect(hits.filter(url => url === '/extra/one.txt')).toHaveLength(1)
  expect(hits.filter(url => url === '/extra/two.txt')).toHaveLength(2)
  expect(hits).not.toContain('/shared.txt')
  await page.context().setOffline(true)
  await page.reload()
  expect(
    await page.evaluate(() =>
      Promise.all(
        ['one', 'two', 'three'].map(async name =>
          (await fetch(`/extra/${name}.txt`)).text(),
        ),
      ),
    ),
  ).toStrictEqual(['one', 'updated', 'new'])
})

it('keeps the active route offline when a replacement fails verification', async ({
  page,
  site: { dir, version },
}) => {
  await page.evaluate(() => client.downloadRoute('extra'))
  const file = join(dir, 'extra/one.txt')

  await writeFile(file, 'updated')
  const next = await generateOffline(dir, {
    ...options,
    precache: { ...options.precache, incremental: false },
    update: { strategy: 'auto', preserveRoutes: true },
  })

  await writeFile(file, 'corrupt')
  await page.evaluate(() => client.checkForUpdate())
  await page.waitForFunction(() => client.getOfflineState().error !== null)
  expect((await page.evaluate(() => client.getCacheInfo())).version).toBe(
    version,
  )
  expect(
    (await page.evaluate(() => caches.keys())).some(key =>
      key.endsWith(next.version),
    ),
  ).toBe(false)
  await page.context().setOffline(true)
  expect(
    await page.evaluate(() => fetch('/extra/one.txt').then(r => r.text())),
  ).toBe('one')
})

it('removes unindexed runtime responses before enforcing the byte limit', async ({
  page,
}) => {
  await page.evaluate(() => fetch('/runtime-old.txt').then(r => r.text()))
  await page.waitForFunction(async () =>
    (await client.getCacheEntries()).some(file =>
      file.url.endsWith('/runtime-old.txt'),
    ),
  )
  await page.evaluate(async () => {
    const name = (await caches.keys()).find(key => key.startsWith('runtime:'))

    if (name === undefined) {
      throw new Error('Missing runtime cache')
    }

    const cache = await caches.open(name)

    await cache.delete('/sw.js')
    await fetch('/runtime-new.txt')
  })
  await page.waitForFunction(async () =>
    (await client.getCacheEntries()).some(file =>
      file.url.endsWith('/runtime-new.txt'),
    ),
  )
  expect(
    await page.evaluate(async () =>
      Boolean(await caches.match('/runtime-old.txt')),
    ),
  ).toBe(false)
})

it('rejects an interrupted route migration before activation', async ({
  page,
  site: { dir, version, hits },
}) => {
  await page.evaluate(() => client.downloadRoute('extra'))
  await writeFile(join(dir, 'extra/pending.txt'), 'updated')
  const next = await generateOffline(dir, {
    ...options,
    update: { strategy: 'auto', preserveRoutes: true },
  })

  await page.evaluate(() => client.checkForUpdate())
  await expect.poll(() => hits).toContain('/extra/pending.txt')
  await page.evaluate(async () => {
    const worker = (await navigator.serviceWorker.ready).installing

    if (!worker) {
      throw new Error('Missing installing worker')
    }

    worker.postMessage({ type: 'unplugin-offline:cache', action: 'cancel' }, [
      new MessageChannel().port2,
    ])
  })
  await page.waitForFunction(() => client.getOfflineState().error !== null)
  expect((await page.evaluate(() => client.getCacheInfo())).version).toBe(
    version,
  )
  expect(
    (await page.evaluate(() => caches.keys())).some(key =>
      key.endsWith(next.version),
    ),
  ).toBe(false)
})

it('estimates shared bytes without downloading and reflects removals and clears', async ({
  page,
  site: { hits },
}) => {
  const estimate = () => page.evaluate(() => client.estimateDownload('shared'))
  const initial = await estimate()

  expect(initial).toMatchObject({
    totalFiles: 2,
    missingFiles: 2,
    totalSize: 9,
    downloadSize: 9,
    reusedSize: 0,
  })
  expect(initial.availableStorage).toBeGreaterThan(0)
  expect(hits).not.toContain('/shared.txt')
  expect(hits).not.toContain('/extra/one.txt')
  await page.evaluate(() => client.downloadRoute('extra'))
  expect(await estimate()).toMatchObject({
    missingFiles: 1,
    downloadSize: 6,
    reusedSize: 3,
  })
  await page.evaluate(() => client.downloadRoute('shared'))
  expect(await estimate()).toMatchObject({
    missingFiles: 0,
    downloadSize: 0,
    reusedSize: 9,
  })
  await page.evaluate(() => client.removeRoute('shared'))
  expect(await estimate()).toMatchObject({ missingFiles: 1, downloadSize: 6 })
  await expect(
    page.evaluate(() => client.estimateDownload('unknown')),
  ).rejects.toThrow('Unknown offline route')
  expect(await page.evaluate(() => client.estimateDownload())).toMatchObject({
    missingFiles: 0,
    downloadSize: 0,
  })
  await page.evaluate(() => client.clearCache())
  const empty = await page.evaluate(() => client.estimateDownload())

  expect(empty.missingFiles).toBe(empty.totalFiles)
  expect(empty.downloadSize).toBe(empty.totalSize)
  expect(await page.evaluate(() => caches.keys())).toStrictEqual([])
})

it('retries network errors and throttling without counting a file twice', async ({
  page,
  site: { hits },
}) => {
  const result = await page.evaluate(() => client.downloadRoute('recover'))

  expect(result.progress).toMatchObject({
    status: 'completed',
    completed: 1,
    bytes: 7,
  })
  expect(hits.filter(url => url === '/recover.txt')).toHaveLength(3)
})

it('limits transient failures and skips permanent failures or excessive retry delays', async ({
  page,
  site: { hits },
}) => {
  await Promise.all(
    ['busy', 'moved', 'missing', 'broken', 'limited'].map(async route => {
      await expect(
        page.evaluate(name => client.downloadRoute(name), route),
      ).rejects.toThrow('Precache integrity check failed')
      expect(hits.filter(url => url === `/${route}.txt`)).toHaveLength(
        route === 'busy' ? 3 : 1,
      )
    }),
  )
  expect(hits).not.toContain('/redirect-target.txt')
})

it('cancels a download during Retry-After without making another attempt', async ({
  page,
  site: { hits },
}) => {
  const task = page.evaluate(() => client.downloadRoute('wait'))

  await expect.poll(() => hits).toContain('/wait.txt')
  await page.evaluate(() => client.cancelDownload())
  expect((await task).progress?.status).toBe('cancelled')
  expect(hits.filter(url => url === '/wait.txt')).toHaveLength(1)
})

it('isolates per-rule LRU limits and clears every runtime cache', async ({
  page,
}) => {
  const read = (name: string) =>
    page.evaluate(
      path => fetch(path).then(r => r.text()),
      `/runtime-${name}.txt`,
    )
  const paths = () =>
    page.evaluate(async () =>
      (await client.getCacheEntries())
        .map(item => new URL(item.url).pathname)
        .filter(path => path.startsWith('/runtime-'))
        .toSorted(),
    )

  await read('a1')
  await read('b1')
  await read('b2')
  await read('c1')
  await read('skip')
  await expect
    .poll(paths)
    .toStrictEqual([
      '/runtime-a1.txt',
      '/runtime-b1.txt',
      '/runtime-b2.txt',
      '/runtime-c1.txt',
    ])
  await read('a2')
  await read('b3')
  await expect
    .poll(paths)
    .toStrictEqual([
      '/runtime-a2.txt',
      '/runtime-b2.txt',
      '/runtime-b3.txt',
      '/runtime-c1.txt',
    ])
  await page.context().setOffline(true)
  expect(await read('a2')).toBe('/runtime-a2.txt')
  expect(await read('a1')).toBe('fallback')
  await page.evaluate(() => client.clearCache())
  expect(await page.evaluate(() => caches.keys())).toStrictEqual([])
})

it('enables only the explicit rule cache when global runtime caching is off', async ({
  page,
  site: { dir },
}) => {
  const next = await generateOffline(dir, { ...options, runtimeCaching: false })

  await page.evaluate(() => client.checkForUpdate())
  await page.waitForFunction(
    version => client.getOfflineState().version === version,
    next.version,
  )
  await page.reload()
  await page.evaluate(async () => {
    await fetch('/runtime-a1.txt')
    await fetch('/runtime-c1.txt')
  })
  await page.waitForFunction(async () =>
    (await client.getCacheEntries()).some(item =>
      item.url.endsWith('/runtime-a1.txt'),
    ),
  )
  await page.context().setOffline(true)
  expect(
    await page.evaluate(() => fetch('/runtime-a1.txt').then(r => r.text())),
  ).toBe('/runtime-a1.txt')
  expect(
    await page.evaluate(() => fetch('/runtime-c1.txt').then(r => r.text())),
  ).toBe('fallback')
})
