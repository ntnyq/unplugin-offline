import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import type { Page } from 'playwright'
import type * as Client from 'unplugin-offline/client'
import { buildOffline } from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it, listen } from './fixtures'

declare const client: typeof Client

async function bundleClient() {
  const { outputFiles } = await build({
    entryPoints: ['dist/client.mjs'],
    bundle: true,
    format: 'iife',
    globalName: 'client',
    write: false,
  })
  const script = outputFiles[0]?.text

  expect.assert(script !== undefined)

  return script
}

async function fixture() {
  const script = await bundleClient()
  const media = '0123456789'
  let files = new Map<string, string>()

  async function publish(version: string, expected = media) {
    const assets = new Map([
      ['nested/index.html', `<body>${version}</body>`],
      ['client.js', script],
    ])
    const result = await buildOffline(assets, {
      base: './',
      injectRegister: 'script',
      rangeRequests: true,
      update: { reloadOnActivate: true },
      runtimeCaching: { mode: 'same-origin', maxFileSize: 4 },
      precache: {
        additional: [
          {
            url: 'media',
            size: media.length,
            integrity: `sha256-${createHash('sha256').update(expected).digest('base64')}`,
          },
        ],
      },
    })

    files = new Map([
      ...assets,
      ...result.files,
      ['media', media],
      ['large', '12345'],
      ['small', '1234'],
    ])

    return result.report.version
  }

  const server = createServer((request, response) => {
    const name = request.url?.slice('/app/'.length) ?? ''

    response.setHeader('Content-Security-Policy', "script-src 'self'")
    response.setHeader('Cache-Control', 'no-cache')
    response.setHeader(
      'Content-Type',
      name.endsWith('.js') ? 'text/javascript' : 'text/html',
    )
    response.writeHead(files.has(name) ? 200 : 404).end(files.get(name))
  })

  const baseURL = await listen(server)

  return {
    server,
    publish,
    url: `${baseURL}/app/nested/index.html`,
  }
}

async function checkRanges(page: Page) {
  await page.evaluate(async () => {
    await fetch('../large')
    await fetch('../small')
  })
  await page.waitForFunction(async () =>
    (await client.getCacheEntries()).some(file => file.url.endsWith('/small')),
  )
  const session = await page.context().newCDPSession(page)

  await session.send('Network.clearBrowserCache')
  await page.context().setOffline(true)
  const values = await page.evaluate(async () => {
    const root = new URL('../', location.href)

    async function read(name: string, range: string) {
      const response = await fetch(new URL(name, root), { headers: { range } })

      return [
        response.status,
        response.headers.get('content-range'),
        await response.text(),
      ]
    }

    return Promise.all([
      read('media', 'bytes=2-5'),
      read('media', 'bytes=-2'),
      read('media', 'bytes=10-'),
      read('small', 'bytes=1-'),
      read('large', 'bytes=1-'),
    ])
  })

  expect(values).toStrictEqual([
    [206, 'bytes 2-5/10', '2345'],
    [206, 'bytes 8-9/10', '89'],
    [416, 'bytes */10', ''],
    [206, 'bytes 1-3/4', '234'],
    [503, null, 'Offline'],
  ])
  await page.reload()
  await page.waitForFunction(() =>
    Boolean(Reflect.get(window, 'unpluginOffline')),
  )
  await page.addScriptTag({ url: '../client.js' })
  await page.waitForFunction(() => client.getOfflineState().isOfflineReady)
  await page.context().setOffline(false)
}

it('serves byte ranges offline and honors reload options after an integrity failure', async ({
  browser,
}) => {
  const site = await fixture()
  const context = await browser.newContext()
  const page = await context.newPage()

  page.setDefaultTimeout(8000)

  try {
    const first = await site.publish('first')

    await page.goto(site.url)
    await page.waitForFunction(
      () => navigator.serviceWorker.controller?.state === 'activated',
    )
    await page.addScriptTag({ url: '../client.js' })
    await page.waitForFunction(
      version => client.getOfflineState().version === version,
      first,
    )
    await checkRanges(page)
    await site.publish('broken', 'xxxxxxxxxx')
    await page.evaluate(() => client.checkForUpdate())
    await page.waitForFunction(() => client.getOfflineState().error !== null)
    expect(await page.evaluate(() => client.getOfflineState().version)).toBe(
      first,
    )
    const second = await site.publish('second')

    await page.evaluate(() => client.checkForUpdate())
    await page.waitForFunction(() => client.getOfflineState().isUpdateAvailable)
    expect(
      await page.evaluate(() => client.activateUpdate({ reload: false })),
    ).toBe(true)
    await page.waitForFunction(
      version => client.getOfflineState().version === version,
      second,
    )
    expect(await page.locator('body').innerText()).toBe('first')
    await page.evaluate(() =>
      client
        .registerOffline('/app/sw.js', { reloadOnActivate: false })
        .then(() => true),
    )
    await site.publish('third')
    await page.evaluate(() => client.checkForUpdate())
    await page.waitForFunction(() => client.getOfflineState().isUpdateAvailable)
    await page.evaluate(() => client.activateUpdate({ reload: true }))
    await expect.poll(() => page.locator('body').innerText()).toBe('third')
  } finally {
    await context.close()
    site.server.close()
  }
})
