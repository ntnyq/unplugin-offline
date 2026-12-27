import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { build } from 'esbuild'
import sirv from 'sirv'
import type * as Client from 'unplugin-offline/client'
import { generateOffline } from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it as base, listen } from './fixtures'

declare const client: typeof Client

const it = base.extend('site', async ({ root, browser }, { onCleanup }) => {
  const dir = join(root, 'demo')

  await mkdir(dir)
  await build({
    entryPoints: ['dist/client.mjs'],
    bundle: true,
    format: 'iife',
    globalName: 'client',
    outfile: join(dir, 'client.js'),
  })
  await Promise.all(
    Object.entries({
      'index.html': '<body>Home<script src="./client.js"></script></body>',
      'admin.html': '<body>Admin</body>',
      'users.html': '<body>Users</body>',
      'items.json': 'saved',
    }).map(([name, body]) => writeFile(join(dir, name), body)),
  )
  const assets = sirv(root, { dev: true })
  const server = createServer((req, res) => {
    if (req.url === '/shared.txt?lang=en') {
      res.setHeader('Cache-Control', 'public')
      res.end('Shared')

      return
    }

    if (req.url?.startsWith('/demo/api') === true) {
      res.end(req.url)

      return
    }

    assets(req, res)
  })
  const origin = await listen(server)

  await generateOffline(dir, {
    base: './',
    precache: { additional: ['/shared.txt?lang=en'] },
    ignoreSearchParams: ['utm_*', 'gclid'],
    navigateFallbacks: { admin: 'admin.html', 'admin/用户': 'users.html' },
    navigateExclude: ['admin/private'],
    runtimeCaching: {
      destinations: [''],
      strategy: 'cache-first',
      maxEntries: 10,
    },
    diagnostics: { requests: true },
  })
  const url = `${origin}/demo/`
  const page = await browser.newPage()

  onCleanup(async () => {
    await page.close()
    server.close()
  })
  await page.goto(url)
  await page.waitForFunction(
    () => navigator.serviceWorker.controller?.state === 'activated',
  )

  return {
    url,
    page,
  }
})

it('keeps network queries intact and reuses only matching runtime keys offline', async ({
  site,
}) => {
  const { url, page } = site
  const read = (path: string) =>
    page.evaluate(async target => (await fetch(target)).text(), path)
  const first = 'api?utm_source=x&lang=a%20b&lang=c&gclid=1&gclid=2'
  const second = 'api?lang=a%20b&%75tm_medium=y&lang=c'

  expect(await read(first)).toBe(`/demo/${first}`)
  const inspect = () =>
    page.evaluate(path => client.explainRequest(path), second)

  await expect.poll(inspect).toMatchObject({
    cache: 'runtime',
    cacheKey: `${url}api?lang=a%20b&lang=c`,
    hit: true,
  })
  await page.context().setOffline(true)
  expect(await read(second)).toBe(`/demo/${first}`)
  expect(await read('api?lang=fr')).toBe('Offline')
  expect(await read('api?lang=a%20b&lang=c&gclid_extra=x')).toBe('Offline')
  expect(await read('/shared.txt?utm_source=x&lang=en')).toBe('Shared')
  expect(await read('items.json?utm_source=tracker')).toBe('saved')
  expect(await read('items.json?lang=fr&utm_source=x')).toBe('Offline')
  expect(
    await page.evaluate(() => client.explainRequest('items.json?gclid=x')),
  ).toMatchObject({
    cache: 'precache',
    cacheKey: `${url}items.json`,
    hit: true,
  })
})

it('selects the longest segment prefix under a relative base and respects exclusions', async ({
  site,
}) => {
  const { url, page } = site

  await page.context().setOffline(true)
  const read = async (path: string) => {
    await page.goto(url + path)

    return page.locator('body').innerText()
  }

  expect(await read('admin/用户/42?foo=1')).toBe('Users')
  expect(await read('admin/other')).toBe('Admin')
  expect(await read('admin')).toBe('Admin')
  expect(await read('administrator')).toBe('Home')
  await expect(page.goto(`${url}admin/private/account`)).rejects.toThrow(
    /ERR_INTERNET_DISCONNECTED/,
  )
})
