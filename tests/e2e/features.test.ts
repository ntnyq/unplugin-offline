import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { build } from 'esbuild'
import type { Page } from 'playwright'
import type * as Client from 'unplugin-offline/client'
import { generateOffline } from 'unplugin-offline/core'
import type { Options } from 'unplugin-offline/core'
import Offline from 'unplugin-offline/vite'
import { preview } from 'vite'
import { expect } from 'vitest'
import { it as base } from './fixtures'

declare const offlineClient: typeof Client

const options: Options = {
  base: '/app/',
  runtimeCaching: { maxAge: '2s', maxEntries: 1 },
  importScripts: ['extension.js'],
  diagnostics: { requests: true },
  navigateExclude: ['admin'],
  rules: [
    { pattern: 'secret/**', strategy: 'network-only' },
    { pattern: 'a.js', destinations: ['script'], strategy: 'cache-first' },
  ],
  precache: {
    include: ['index.html', 'extension.js', 'client.js'],
    routes: { '/news': ['news.js'] },
  },
}

async function fixtures(dir: string) {
  await mkdir(dir, { recursive: true })
  await build({
    entryPoints: ['dist/client.mjs'],
    bundle: true,
    format: 'iife',
    globalName: 'offlineClient',
    outfile: join(dir, 'client.js'),
  })
  await writeFile(
    join(dir, 'index.html'),
    '<body>Home<script src="/app/client.js"></script><script>offlineClient.subscribeOffline(()=>{})</script></body>',
  )
  await writeFile(
    join(dir, 'extension.js'),
    "self.addEventListener('fetch',e=>{if(e.request.url.endsWith('/extension'))e.respondWith(new Response('ok'))})",
  )
  await writeFile(
    join(dir, 'news.js'),
    "export const news=()=>import('./details.js')",
  )
  await writeFile(join(dir, 'details.js'), "export const title='details'")
  await writeFile(join(dir, 'a.js'), "document.title='A'")
  await writeFile(join(dir, 'b.js'), "document.title='B'")
  await generateOffline(dir, options)
}

async function open(page: Page, url: string) {
  await page.goto(url)
  await page.waitForFunction(
    () => offlineClient.getOfflineState().version !== '',
  )
}

const it = base
  .extend('url', async ({ root }, { onCleanup }) => {
    const dir = join(root, 'dist')

    await fixtures(dir)
    const server = await preview({
      configFile: false,
      root,
      base: '/app/',
      plugins: [Offline({ devtools: true })],
      preview: { host: '127.0.0.1', port: 0 },
    })

    onCleanup(() => server.close())
    const url = server.resolvedUrls?.local[0]

    expect.assert(url !== undefined)

    return url
  })
  .extend('page', async ({ browser, url }, { onCleanup }) => {
    const context = await browser.newContext({ baseURL: url })

    onCleanup(() => context.close())
    context.setDefaultTimeout(6000)
    const page = await context.newPage()

    await open(page, url)

    return page
  })

it('updates Vue and React state when the browser goes offline', async ({
  page,
}) => {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
      import {createApp,h} from 'vue'
      import {createElement} from 'react'
      import {createRoot} from 'react-dom/client'
      import {useOffline as useVue} from 'unplugin-offline/vue'
      import {useOffline as useReact} from 'unplugin-offline/react'
      const vue = document.createElement('div')
      const react = document.createElement('div')
      document.body.append(vue,react)
      createApp({setup(){
        const state = useVue()
        return () => h('div',{id:'vue'},String(state.isOnline.value && state.isOfflineReady.value))
      }}).mount(vue)
      function Status(){
        const state=useReact()
        return createElement('div',{id:'react'},String(state.isOnline && state.isOfflineReady))
      }
      createRoot(react).render(createElement(Status))
    `,
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    bundle: true,
    format: 'iife',
    write: false,
  })
  const script = outputFiles[0]

  expect.assert(script)
  await page.addScriptTag({ content: script.text })
  await expect.poll(() => page.locator('#vue').innerText()).toBe('true')
  await expect.poll(() => page.locator('#react').innerText()).toBe('true')
  await page.context().setOffline(true)
  await expect.poll(() => page.locator('#vue').innerText()).toBe('false')
  await expect.poll(() => page.locator('#react').innerText()).toBe('false')
  await page.context().setOffline(false)
})

it('downloads route dependencies and restores a cleared cache', async ({
  page,
}) => {
  const before = await page.evaluate(() => offlineClient.getCacheInfo())

  expect(before.files).toHaveLength(3)
  expect(before.routes).toStrictEqual(['/app/news'])
  expect(before.ready).toBe(true)
  const saved = await page.evaluate(() => offlineClient.downloadOffline('news'))

  expect(saved.files).toHaveLength(5)
  expect(saved.cacheSize).toBeGreaterThan(before.cacheSize)
  await expect(
    page.evaluate(() => offlineClient.downloadOffline('unknown')),
  ).rejects.toThrow(/Unknown offline route/)
  await page.context().setOffline(true)
  expect(
    await page.evaluate(() => fetch('/app/extension').then(r => r.text())),
  ).toBe('ok')
  expect(
    await page.evaluate(() => fetch('/app/details.js').then(r => r.text())),
  ).toBe("export const title='details'")
  await page.context().setOffline(false)
  const empty = await page.evaluate(() => offlineClient.clearCache())

  expect(empty.ready).toBe(false)
  expect(empty.cacheSize).toBe(0)
  expect(await page.evaluate(() => caches.keys())).toStrictEqual([])
  expect(
    (await page.evaluate(() => offlineClient.downloadOffline())).ready,
  ).toBe(true)
  await page.goto('/app/news')
  await page.waitForFunction(
    async () =>
      offlineClient.getOfflineState().isOfflineReady &&
      (await offlineClient.getCacheInfo()).files.length === 5,
  )
})

it('evicts old runtime entries and returns a 503 after expiry', async ({
  page,
}) => {
  const session = await page.context().newCDPSession(page)

  async function isCached(path: string) {
    const { files } = await page.evaluate(() => offlineClient.getCacheInfo())

    return files.some(file => file.url.endsWith(path))
  }

  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  await page.addScriptTag({ url: '/app/a.js' })
  await expect.poll(() => isCached('/a.js')).toBe(true)
  await page.addScriptTag({ url: '/app/b.js' })
  await expect.poll(() => isCached('/b.js')).toBe(true)
  expect(await isCached('/a.js')).toBe(false)
  await page.context().setOffline(true)
  await page.evaluate(() => {
    document.title = ''
  })
  await page.addScriptTag({ url: '/app/b.js' })
  expect(await page.title()).toBe('B')
  await expect.poll(() => isCached('/b.js')).toBe(false)
  await page.reload()
  const nextResponse = page.waitForResponse(response =>
    response.url().endsWith('/b.js'),
  )

  await page.addScriptTag({ url: '/app/b.js' }).catch(() => undefined)
  const resource = await nextResponse

  expect(resource.status()).toBe(503)
  expect(resource.fromServiceWorker()).toBe(true)
  await page.context().setOffline(false)
})

it('defers automatic updates while another tab blocks activation', async ({
  page,
  root,
}) => {
  const dir = join(root, 'dist')
  const second = await page.context().newPage()

  await open(second, '/app/')
  await second.evaluate(() => offlineClient.setUpdateBlocked(true))
  await writeFile(join(dir, 'details.js'), "export const title='new details'")
  const next = await generateOffline(dir, { ...options, update: 'auto' })

  await page.evaluate(() => offlineClient.checkForUpdate())
  await page.waitForFunction(
    () => offlineClient.getOfflineState().isUpdateAvailable,
  )
  await second.waitForFunction(
    () => offlineClient.getOfflineState().isUpdateAvailable,
  )
  await page.waitForFunction(
    () => offlineClient.getOfflineState().isUpdateBlocked,
  )
  expect(
    await page.evaluate(() => offlineClient.getOfflineState().version),
  ).not.toBe(next.version)
  await second.evaluate(() => offlineClient.setUpdateBlocked(false))
  await expect
    .poll(() => page.evaluate(() => offlineClient.getOfflineState().version))
    .toBe(next.version)
  await expect
    .poll(() => second.evaluate(() => offlineClient.getOfflineState().version))
    .toBe(next.version)
})

it('lists precached files in the debug panel', async ({ page }) => {
  await page.goto('/app/__offline/')
  await expect.poll(() => page.locator('body').innerText()).toMatch(/次命中/)
  expect(await page.locator('li').count()).toBe(3)
})

it('keeps cached files on unregister and releases the page edit lock', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const blocked: boolean[] = []
    const stop = offlineClient.onUpdateBlocked(state =>
      blocked.push(state.isUpdateBlocked),
    )
    const keys = await caches.keys()

    await offlineClient.setUpdateBlocked(true)
    await offlineClient.setUpdateBlocked(true)
    const removed = await offlineClient.unregisterOffline()

    stop()

    return {
      keys,
      removed,
      blocked,
      remaining: await caches.keys(),
      cached: Boolean(await caches.match('/app/index.html')),
      state: offlineClient.getOfflineState(),
      locks: (await navigator.locks.query()).held,
      registrations: (await navigator.serviceWorker.getRegistrations()).length,
    }
  })

  expect(result.removed).toBe(true)
  expect(result.blocked).toStrictEqual([true])
  expect(result.remaining).toStrictEqual(result.keys)
  expect(result.cached).toBe(true)
  expect(result.registrations).toBe(0)
  expect(result.locks).toStrictEqual([])
  expect(result.state).toMatchObject({
    isUpdateBlocked: false,
    isOfflineReady: false,
    cacheSize: 0,
    version: '',
  })
})

it('notifies ready subscribers immediately and again only after restoring the precache', async ({
  page,
}) => {
  const result = await page.evaluate(async () => {
    const versions: string[] = []
    const stop = offlineClient.onOfflineReady(state =>
      versions.push(state.version),
    )
    const { version } = await offlineClient.downloadRoute('/app/news/')

    await offlineClient.clearCache()
    await offlineClient.downloadOffline()
    stop()
    await offlineClient.clearCache()
    await offlineClient.downloadOffline()

    return {
      version,
      versions,
    }
  })

  expect(result.versions).toStrictEqual([result.version, result.version])
})

it('explains current GET policies without downloading resources or counting hits', async ({
  page,
}) => {
  const inspect = (url: string, destination: RequestDestination = 'script') =>
    page.evaluate(
      ([path, type]: [string, RequestDestination]) =>
        offlineClient.explainRequest(path, type),
      [url, destination] as [string, RequestDestination],
    )
  const before = await page.evaluate(() => offlineClient.getCacheInfo())

  expect(await inspect('client.js?v=1#test')).toMatchObject({
    cache: 'precache',
    hit: true,
    cacheKey: new URL('client.js', page.url()).href,
  })
  expect(await inspect('./', 'document')).toMatchObject({
    cache: 'precache',
    hit: true,
  })
  expect(await inspect('admin/settings', 'document')).toMatchObject({
    reason: 'navigation-excluded',
    strategy: null,
  })
  expect(await inspect('secret/test')).toMatchObject({
    reason: 'network-only',
    ruleIndex: 0,
    hit: false,
  })
  expect(await inspect('https://external.test/a')).toMatchObject({
    reason: 'outside-scope',
  })
  expect(await inspect('details.js')).toMatchObject({
    cache: 'precache',
    reason: 'cache-miss',
  })
  expect(await inspect('a.js')).toMatchObject({
    cache: 'runtime',
    ruleIndex: 1,
    strategy: 'cache-first',
    hit: false,
  })
  expect(await page.evaluate(() => offlineClient.getCacheInfo())).toStrictEqual(
    before,
  )
  await page.addScriptTag({ url: '/app/a.js' })
  await expect
    .poll(() => inspect('a.js'))
    .toMatchObject({ cache: 'runtime', reason: 'cache-hit' })
  await page.evaluate(() => offlineClient.downloadRoute('news'))
  expect(await inspect('details.js')).toMatchObject({
    cache: 'precache',
    hit: true,
  })
})
