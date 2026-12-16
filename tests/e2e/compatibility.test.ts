import { createServer } from 'node:http'
import { build } from 'esbuild'
import type { Page } from 'playwright'
import type * as Client from 'unplugin-offline/client'
import { buildOffline } from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it, listen } from './fixtures'

declare const offlineClient: typeof Client

async function publish(version: string, revision: string) {
  const result = await buildOffline(
    new Map([
      ['index.html', '<body>Home</body>'],
      [
        'nested/index.html',
        `<body>${version}<script src="../client.js"></script></body>`,
      ],
      ['route.js', 'export default 1'],
      ['@offline+.html', '<body>Fallback</body>'],
    ]),
    {
      base: './',
      navigateFallback: '/site/@offline+.html',
      navigateExclude: ['/account/'],
      injectRegister: 'module',
      runtimeCaching: 'same-origin',
      rules: [{ pattern: /^private/i, strategy: 'network-only' }],
      update: {
        checkOnStart: true,
        checkOnReconnect: true,
        reloadOnActivate: true,
        eventName: 'offline:update',
      },
      precache: {
        include: [/index\.html$/],
        routes: { nested: ['route.js', '@offline+.html'] },
        additional: ['data.json?lang=en', { url: '/shared.json', revision }],
      },
    },
  )

  return result.files
}

async function testRuntime(page: Page) {
  const session = await page.context().newCDPSession(page)

  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  const detail = await page.context().newPage()

  await detail.goto('/site/detail?id=1')
  await page.evaluate(async () => {
    await Promise.all(
      ['/api/public', '/site/Private', '/site/volatile'].map(url => fetch(url)),
    )
  })
  await page.waitForFunction(async () => {
    const cache = (await caches.keys()).find(name =>
      name.startsWith('runtime:'),
    )

    if (cache === undefined) {
      return false
    }

    const store = await caches.open(cache)

    return (
      Boolean(await store.match('/site/detail?id=1')) &&
      Boolean(await store.match('/api/public'))
    )
  })
  await session.send('Network.clearBrowserCache')
  await page.context().setOffline(true)
  await detail.reload()
  expect(await detail.locator('body').innerText()).toBe('Detail')
  await detail.goto('/site/detail?id=2')
  expect(await detail.locator('body').innerText()).toBe('Fallback')
  const responses = await page.evaluate(() =>
    Promise.all(
      [
        '/api/public',
        '/site/data.json?lang=en',
        '/shared.json',
        '/site/Private',
        '/site/volatile',
      ].map(async url => {
        const response = await fetch(url).catch(() => undefined)

        return response?.ok === true ? response.text() : null
      }),
    ),
  )

  expect(responses).toStrictEqual(['API', 'data', 'shared', null, null])
  await detail.close()
  await page.context().setOffline(false)
}

async function activate(page: Page, version: string) {
  await page.waitForFunction(() => sessionStorage.getItem('waiting') === 'yes')
  await page.waitForFunction(
    () => offlineClient.getOfflineState().isUpdateAvailable,
  )
  await page.evaluate(() => sessionStorage.removeItem('waiting'))
  expect(await page.evaluate(() => offlineClient.activateUpdate())).toBe(true)
  await expect.poll(() => page.locator('body').innerText()).toBe(version)
}

async function open(page: Page) {
  await page.addInitScript(() => {
    window.addEventListener('offline:statechange', event => {
      if (
        event instanceof CustomEvent &&
        event.detail === offlineClient.getOfflineState() &&
        offlineClient.getOfflineState().isOfflineReady
      ) {
        sessionStorage.setItem('ready', offlineClient.getOfflineState().version)
      }
    })
    window.addEventListener('offline:update', () =>
      sessionStorage.setItem('waiting', 'yes'),
    )
    const prototype = ServiceWorkerRegistration.prototype

    // oxlint-disable-next-line typescript/unbound-method
    const original = prototype.update

    prototype.update = function update() {
      sessionStorage.setItem(
        'checks',
        String(Number(sessionStorage.getItem('checks')) + 1),
      )

      return original.call(this)
    }
  })
  await page.goto('/site/nested/index.html')
  await page.waitForFunction(
    () => navigator.serviceWorker.controller?.state === 'activated',
  )
  await page.waitForFunction(() => {
    const state = offlineClient.getOfflineState()

    return (
      state.isOfflineReady &&
      state.cacheSize > 0 &&
      state.version === sessionStorage.getItem('ready')
    )
  })
  expect(await page.evaluate(() => sessionStorage.getItem('checks'))).toBe('1')
}

async function serve() {
  const { outputFiles } = await build({
    entryPoints: ['dist/client.mjs'],
    bundle: true,
    format: 'iife',
    globalName: 'offlineClient',
    write: false,
  })
  let files = await publish('one', 'a')
  const requests: string[] = []
  const resources = new Map([
    ['/site/client.js', outputFiles[0]?.text],
    ['/site/data.json?lang=en', 'data'],
    ['/shared.json', 'shared'],
    ['/api/public', 'API'],
    ['/site/Private', 'private'],
    ['/site/volatile', 'volatile'],
    ['/site/detail?id=1', '<body>Detail</body>'],
    ['/site/account', '<body>Account</body>'],
    ['/site/account/settings?tab=1', '<body>Settings</body>'],
    ['/site/accounts', '<body>Directory</body>'],
    ['/site/route.js', 'export default 1'],
  ])
  const server = createServer((request, response) => {
    const path = request.url ?? '/'

    requests.push(path)
    response.setHeader('Content-Security-Policy', "script-src 'self'")

    if (path === '/site/volatile') {
      response.setHeader('Cache-Control', 'no-store')
    }

    response.setHeader(
      'Content-Type',
      path.endsWith('.js') ? 'text/javascript' : 'text/html',
    )
    response.end(
      resources.get(path) ??
        files.get(decodeURIComponent(path.slice('/site/'.length))),
    )
  })

  const baseURL = await listen(server)

  return {
    server,
    requests,
    baseURL,
    async release(version: string, revision: string) {
      files = await publish(version, revision)
    },
  }
}

it('updates relative registrations on reconnect and respects runtime caching rules', async ({
  browser,
}) => {
  const site = await serve()
  const { server, requests, baseURL } = site
  const context = await browser.newContext({
    baseURL,
  })

  context.setDefaultTimeout(6000)

  try {
    const page = await context.newPage()

    await open(page)
    expect(
      requests.filter(path => path === '/site/%40offline%2B.html'),
    ).toHaveLength(1)
    expect(requests).not.toContain('/site/@offline+.html')
    await site.release('two', 'a')
    expect(await page.evaluate(() => offlineClient.checkForUpdate())).toBe(true)
    await activate(page, 'two')
    expect(requests.filter(path => path === '/shared.json')).toHaveLength(1)
    expect(
      requests.filter(path => path === '/site/data.json?lang=en'),
    ).toHaveLength(2)
    await page.waitForFunction(() => sessionStorage.getItem('checks') === '3')
    await site.release('three', 'b')
    await context.setOffline(true)
    await context.setOffline(false)
    await activate(page, 'three')
    expect(requests.filter(path => path === '/shared.json')).toHaveLength(2)
    await testRuntime(page)
    await testRegistration(page)
  } finally {
    await context.close()
    server.close()
  }
})

it('bypasses excluded navigations and descendants but caches a sibling with the same prefix', async ({
  browser,
}) => {
  const { server, baseURL } = await serve()
  const context = await browser.newContext({ baseURL })

  context.setDefaultTimeout(6000)

  try {
    const page = await context.newPage()

    await open(page)
    const detail = await context.newPage()
    const account = await detail.goto('/site/account')
    const settings = await detail.goto('/site/account/settings?tab=1')
    const directory = await detail.goto('/site/accounts')

    expect(account?.fromServiceWorker()).toBe(false)
    expect(settings?.fromServiceWorker()).toBe(false)
    expect(directory?.fromServiceWorker()).toBe(true)
    await page.waitForFunction(async () =>
      Boolean(await caches.match('/site/accounts')),
    )
    const paths = await page.evaluate(async () =>
      (await offlineClient.getCacheEntries()).map(
        file => new URL(file.url).pathname,
      ),
    )

    expect(paths).not.toContain('/site/account')
    expect(paths).not.toContain('/site/account/settings')
    await context.setOffline(true)
    await detail.reload()
    expect(await detail.locator('body').innerText()).toBe('Directory')
  } finally {
    await context.close()
    server.close()
  }
})

async function testRegistration(page: Page) {
  const info = await page.evaluate(() => offlineClient.getCacheInfo())

  expect(info.files.find(file => file.url.endsWith('/shared.json'))?.size).toBe(
    6,
  )
  expect(info.routes).toStrictEqual(['/site/nested'])
  const checks = await page.evaluate(async () => {
    const settings = { checkOnStart: true, checkOnReconnect: true }

    await offlineClient.registerOffline('/site/sw.js', settings)
    sessionStorage.removeItem('checks')
    await offlineClient.registerOffline('/site/sw.js', settings)
    window.dispatchEvent(new Event('online'))

    return sessionStorage.getItem('checks')
  })

  expect(checks).toBe('2')
}
