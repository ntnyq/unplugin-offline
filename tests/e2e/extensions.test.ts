import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { build } from 'esbuild'
import sirv from 'sirv'
import type * as Client from 'unplugin-offline/client'
import {
  checkOffline,
  generateOffline,
  reportOffline,
} from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it as base, listen } from './fixtures'

declare const client: typeof Client

const it = base.extend('site', async ({ root, browser }, { onCleanup }) => {
  const writes: string[] = []
  const state = { status: 0 }
  const assets = sirv(root, { dev: true })
  const server = createServer((req, res) => {
    if (req.method !== 'POST') {
      assets(req, res)

      return
    }

    if (!state.status) {
      res.destroy()

      return
    }

    let body = ''

    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      body += chunk
    })
    req.on('end', () => {
      writes.push(`${String(req.headers['idempotency-key'])}:${body}`)
      res.writeHead(state.status).end()
    })
  })
  const cdn = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader(
      'Cache-Control',
      req.url === '/private' ? 'private' : 'public',
    )
    res.end('cdn')
  })
  const other = createServer((_, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.end('external')
  })
  const outside = await listen(other)
  const url = await listen(server)
  const origin = await listen(cdn)

  await build({
    entryPoints: ['dist/client.mjs'],
    bundle: true,
    format: 'iife',
    globalName: 'client',
    outfile: join(root, 'client.js'),
  })
  await writeFile(
    join(root, 'index.html'),
    '<body>Home<script src="/client.js"></script></body>',
  )
  await generateOffline(root, {
    requestQueue: { paths: ['api'], maxBodySize: 4, maxEntries: 2 },
    runtimeCaching: {
      allowedOrigins: [origin],
      destinations: [''],
      strategy: 'cache-first',
      maxEntries: 10,
    },
  })
  const page = await browser.newPage()

  onCleanup(async () => {
    server.close()
    cdn.close()
    other.close()
    await page.close()
  })
  await page.goto(url)
  await page.waitForFunction(
    () => navigator.serviceWorker.controller?.state === 'activated',
  )
  const submit = (
    key: string,
    body: string,
    path = '/api',
    credentials: RequestCredentials = 'omit',
  ) =>
    page.evaluate(
      async args => {
        try {
          const response = await fetch(args.path, {
            method: 'POST',
            credentials: args.credentials,
            headers: { 'Idempotency-Key': args.key },
            body: args.body,
          })

          return response.status
        } catch {
          return 0
        }
      },
      { key, body, path, credentials },
    )

  return {
    page,
    submit,
    writes,
    state,
    outside,
    origin,
  }
})

it('persists eligible writes, coalesces retries and stops at the first failed delivery', async ({
  site,
}) => {
  const { page, submit, state, writes } = site

  expect(await submit('a', 'one')).toBe(202)
  expect(await submit('a', 'one')).toBe(202)
  expect(await submit('a', 'two')).toBe(409)
  expect(await submit('b', 'two')).toBe(202)
  expect(await submit('c', 'new')).toBe(507)
  await page.reload()
  expect(await page.evaluate(() => client.getRequestQueue())).toMatchObject({
    pending: 2,
  })
  state.status = 503
  expect(await page.evaluate(() => client.flushRequestQueue())).toMatchObject({
    pending: 2,
    sent: 0,
    failedStatus: 503,
  })
  expect(writes).toStrictEqual(['a:one'])
  state.status = 204
  expect(await page.evaluate(() => client.flushRequestQueue())).toMatchObject({
    pending: 0,
    sent: 2,
  })
  expect(writes).toStrictEqual(['a:one', 'a:one', 'b:two'])
})

it('bypasses unapproved requests and HTTP failures and supports explicit discard', async ({
  site,
}) => {
  const { page, submit, state } = site

  expect(await submit('', 'one')).toBe(0)
  expect(await submit('a', 'one', '/api?x')).toBe(0)
  expect(await submit('a', 'one', '/api', 'include')).toBe(0)
  expect(await submit('a', 'large')).toBe(413)
  state.status = 500
  expect(await submit('a', 'one')).toBe(500)
  expect(await page.evaluate(() => client.getRequestQueue())).toMatchObject({
    pending: 0,
  })
  state.status = 0
  expect(await submit('a', 'one')).toBe(202)
  expect(await page.evaluate(() => client.clearRequestQueue())).toMatchObject({
    pending: 0,
  })
  expect(await page.evaluate(() => client.getRequestQueue())).toMatchObject({
    pending: 0,
  })
})

it('replays pending writes on reconnect', async ({ site }) => {
  const { page, submit, state, writes } = site

  await page.context().setOffline(true)
  expect(await submit('x', 'send')).toBe(202)
  state.status = 204
  await page.context().setOffline(false)
  await expect.poll(() => writes).toStrictEqual(['x:send'])
})

it('serves only allowed anonymous public CORS responses offline', async ({
  site,
}) => {
  const { page, origin, outside } = site
  const read = (
    path: string,
    init: Pick<RequestInit, 'mode' | 'credentials'> = {},
  ) =>
    page.evaluate(
      async args => {
        try {
          const res = await fetch(args.url, args.init)

          return res.status === 503 ? 'offline' : await res.text()
        } catch {
          return 'failed'
        }
      },
      { url: new URL(path, origin).href, init },
    )

  expect(await read('/a')).toBe('cdn')
  expect(await read(outside)).toBe('external')
  expect(await read('/private')).toBe('cdn')
  expect(await read('/opaque', { mode: 'no-cors' })).toBe('')
  await page.context().setOffline(true)
  expect(await read('/a')).toBe('cdn')
  expect(await read('/a', { credentials: 'include' })).toBe('failed')
  expect(await read(outside)).toBe('failed')
  expect(await read('/private')).toBe('offline')
  expect(await read('/opaque')).toBe('offline')
  const cache = await page.evaluate(() => client.getCacheInfo())

  expect(
    cache.files
      .filter(file => file.url.startsWith(origin))
      .map(file => file.url),
  ).toStrictEqual([`${origin}/a`])
})

it('keeps pending requests but refuses replay after an upgrade revokes the endpoint', async ({
  root,
  site,
}) => {
  const { page, submit, state, writes } = site

  expect(await submit('old', 'data')).toBe(202)
  await generateOffline(root, {
    requestQueue: { paths: ['new'] },
    update: { strategy: 'auto', reloadOnActivate: false },
  })
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    const changed = new Promise(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, {
        once: true,
      })
    })

    await registration.update()
    await changed
  })
  state.status = 204
  expect(await page.evaluate(() => client.flushRequestQueue())).toMatchObject({
    pending: 1,
    sent: 0,
    failedStatus: 0,
  })
  expect(writes).toStrictEqual([])
})

it('applies the same asynchronous manifest hooks during directory generation, reporting and verification', async ({
  root,
}) => {
  await writeFile(join(root, 'index.html'), 'Home')
  await writeFile(join(root, 'help.html'), 'Help')
  const versions: string[] = []
  const hooks = {
    transformManifest(selected: readonly string[]) {
      return Promise.resolve([...selected, 'help.html'])
    },
    afterBuild(report: { version: string }) {
      versions.push(report.version)
    },
  }
  const options = { hooks, precache: { include: ['index.html'] } }
  const report = await generateOffline(root, options)

  expect(report.entries.map(entry => entry.url)).toStrictEqual([
    '/help.html',
    '/index.html',
  ])
  expect((await reportOffline(root, options)).version).toBe(report.version)
  expect((await checkOffline(root, options)).errors).toStrictEqual([])
  expect(versions).toStrictEqual([
    report.version,
    report.version,
    report.version,
  ])
})
