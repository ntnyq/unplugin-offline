import { createServer } from 'node:http'
import { buildOffline } from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it, listen } from './fixtures'

async function serve() {
  const files = new Map([
    ['/shared/live.js', 'document.title = "shared"'],
    ['/shared/offline.html?lang=en', '<body>Fallback</body>'],
    ['/api/data', 'data'],
  ])
  const assets = new Map([['index.html', '<body>Home</body>']])
  const [app, minimal] = await Promise.all([
    buildOffline(assets, {
      base: '/app/',
      runtimeCaching: { includeOutsideScope: true },
      navigateFallback: '/shared/offline.html?lang=en',
    }),
    buildOffline(assets, { base: '/minimal/', preset: 'minimal' }),
  ])

  for (const [name, body] of app.files) {
    files.set(`/app/${name}`, body)
  }

  for (const [name, body] of minimal.files) {
    files.set(`/minimal/${name}`, body)
  }

  const server = createServer((request, response) => {
    const path = request.url ?? '/'

    response.setHeader('Cache-Control', 'no-cache')
    response.setHeader(
      'Content-Type',
      path.endsWith('.js') ? 'text/javascript' : 'text/html',
    )
    response.writeHead(files.has(path) ? 200 : 404).end(files.get(path))
  })

  const baseURL = await listen(server)

  return {
    server,
    baseURL,
  }
}

it('caches shared scripts only when enabled and serves the offline fallback', async ({
  browser,
}) => {
  const { server, baseURL } = await serve()
  const context = await browser.newContext({ baseURL })

  try {
    const page = await context.newPage()
    const session = await context.newCDPSession(page)

    await session.send('Network.setCacheDisabled', { cacheDisabled: true })
    await page.goto('/minimal/index.html')
    await page.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    )
    await page.addScriptTag({ url: '/shared/live.js' })
    expect(
      await page.evaluate(async () =>
        Boolean(await caches.match('/shared/live.js')),
      ),
    ).toBe(false)
    await context.setOffline(true)
    await page.reload()
    expect(await page.locator('body').innerText()).toBe('Home')

    await context.setOffline(false)
    await page.goto('/app/index.html')
    await page.waitForFunction(() =>
      navigator.serviceWorker.controller?.scriptURL.endsWith('/app/sw.js'),
    )
    await page.evaluate(() => fetch('/api/data'))
    await page.addScriptTag({ url: '/shared/live.js' })
    await page.waitForFunction(async () =>
      Boolean(await caches.match('/shared/live.js')),
    )
    expect(
      await page.evaluate(async () => Boolean(await caches.match('/api/data'))),
    ).toBe(false)
    await session.send('Network.clearBrowserCache')
    await context.setOffline(true)
    await page.goto('/app/')
    expect(await page.locator('body').innerText()).toBe('Home')
    await page.addScriptTag({ url: '/shared/live.js' })
    expect(await page.title()).toBe('shared')
    await page.goto('/app/missing')
    expect(await page.locator('body').innerText()).toBe('Fallback')
  } finally {
    await context.close()
    server.close()
  }
})
