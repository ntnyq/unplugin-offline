import { createServer } from 'node:http'
import { build } from 'esbuild'
import type { Page } from 'playwright'
import type * as Client from 'unplugin-offline/client'
import { buildOffline } from 'unplugin-offline/core'
import { expect } from 'vitest'
import { it as base, listen } from './fixtures'

declare const client: typeof Client

const names = [
  '@demo.txt',
  'a+b.txt',
  'a b.txt',
  '中文.txt',
  '100%.txt',
  '中文 100%.txt',
]

async function publish(version: string, clientSource: string) {
  const files = new Map([
    [
      'index.html',
      `<body>${version}<script src="/client.js"></script><script>client.subscribeOffline(()=>{})</script><script src="/app.js"></script></body>`,
    ],
    ['app.js', `document.title = "${version}"`],
    ['client.js', clientSource],
    [
      'stats.js',
      `
      const keys = Cache.prototype.keys
      const blob = Response.prototype.blob
      let lists = 0
      let reads = 0
      Cache.prototype.keys = function(...args){lists++;return keys.apply(this,args)}
      Response.prototype.blob = function(...args){reads++;return blob.apply(this,args)}
      self.addEventListener('message',event=>{
        if(event.data==='stats')event.ports[0].postMessage({lists,reads})
      })
    `,
    ],
    [
      'pages/article.html',
      '<body><img srcset="../@photo.svg 1x"><script type="module">import "../+article.js"</script></body>',
    ],
    ['+article.js', 'document.title="article"'],
    [
      '@photo.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>',
    ],
    ['second.js', 'export default 42'],
  ])

  for (const name of names) {
    files.set(name, name)
  }

  if (version === 'first') {
    files.set('@previous.js', 'document.title="previous"')
  }

  const result = await buildOffline(files, {
    importScripts: ['stats.js'],
    precache: {
      include: [
        'index.html',
        'client.js',
        'app.js',
        'stats.js',
        '@previous.js',
        '*.txt',
      ],
      additional: ['data?lang=en'],
      routes: { '@article': ['pages/article.html'], second: ['second.js'] },
    },
    runtimeCaching: 'same-origin',
  })

  return new Map([...files, ...result.files])
}

async function fixture() {
  const { outputFiles } = await build({
    entryPoints: ['dist/client.mjs'],
    bundle: true,
    format: 'iife',
    globalName: 'client',
    write: false,
  })
  const source = outputFiles[0]?.text

  expect.assert(source !== undefined)
  const first = await publish('first', source)
  const second = await publish('second', source)
  let files = first
  let data = 'first'
  let hits = 0
  const server = createServer((request, response) => {
    const url = request.url ?? '/'
    const path =
      decodeURIComponent(url.slice(1).replace(/%(?![\da-f]{2})/gi, '%25')) ||
      'index.html'
    const types: Record<string, string> = {
      js: 'text/javascript',
      html: 'text/html',
      svg: 'image/svg+xml',
    }

    response.setHeader('Cache-Control', 'no-cache')
    response.setHeader(
      'Content-Type',
      types[path.split('.').at(-1) ?? ''] ?? 'text/plain',
    )

    if (path === 'data?lang=en') {
      hits++
      response.end(data)
    } else if (path === 'index.html?view=dynamic') {
      response.setHeader('Content-Type', 'text/html')
      response.end('<body>dynamic</body>')
    } else if (path === 'runtime') {
      response.end('中文')
    } else if (files.has(path)) {
      response.end(files.get(path))
    } else {
      response.writeHead(404).end()
    }
  })

  const baseURL = await listen(server)

  return {
    server,
    url: `${baseURL}/`,
    hits: () => hits,
    corrupt: () => first.set('app.js', ''),
    removeWorker: () => first.delete('sw.js'),
    release(value: string) {
      data = value
      files = value === 'second' ? second : first
    },
  }
}

async function waitForUpdate(page: Page) {
  expect(await page.evaluate(() => client.checkForUpdate())).toBe(true)
  await page.waitForFunction(() => client.getOfflineState().isUpdateAvailable)
}

async function activate(page: Page) {
  await page.evaluate(async () => {
    const changed = new Promise((resolve, reject) => {
      setTimeout(() => reject(new Error('Controller change timed out')), 8000)
      navigator.serviceWorker.addEventListener('controllerchange', resolve, {
        once: true,
      })
    })

    client.activateUpdate()
    await changed
  })
}

const it = base
  .extend('site', async ({}, { onCleanup }) => {
    const site = await fixture()

    onCleanup(() => {
      site.server.close()
    })

    return site
  })
  .extend('page', async ({ browser, site }, { onCleanup }) => {
    const context = await browser.newContext({ baseURL: site.url })

    onCleanup(() => context.close())
    context.setDefaultTimeout(8000)

    return context.newPage()
  })

it('keeps previous assets available across upgrades and rollbacks', async ({
  page,
  site,
}) => {
  await page.goto('/')
  await page.waitForFunction(() => client.getOfflineState().isOfflineReady)
  const old = await page.context().newPage()

  await old.goto(site.url)
  site.release('second')
  await waitForUpdate(page)
  await page.reload()
  expect(await page.title()).toBe('first')
  expect(await page.locator('body').innerText()).toBe('first')
  await page.waitForFunction(() => client.getOfflineState().isUpdateAvailable)
  await activate(page)
  await page.reload()
  expect(await page.title()).toBe('second')
  expect(await page.locator('body').innerText()).toBe('second')
  await old.addScriptTag({ url: '/@previous.js?v=1' })
  expect(await old.title()).toBe('previous')
  site.release('third')
  await waitForUpdate(page)
  await activate(page)
  await page.reload()
  expect(await page.title()).toBe('first')
  expect(
    await page.evaluate(() => fetch('/data?lang=en').then(r => r.text())),
  ).toBe('third')
  expect(site.hits()).toBe(3)
  await old.close()
})

it('reports failed installation when going offline with corrupt assets', async ({
  page,
  site,
}) => {
  site.corrupt()
  await page.goto('/')
  await page.waitForFunction(() => client.getOfflineState().error !== null)
  await page.context().setOffline(true)
  await page.waitForFunction(() => !client.getOfflineState().isOnline)
  expect(
    await page.evaluate(() => client.getOfflineState().isOfflineReady),
  ).toBe(false)
  expect(
    await page.evaluate(() => client.getOfflineState().error instanceof Error),
  ).toBe(true)
})

it('clears the updating flag when registration fails', async ({
  page,
  site,
}) => {
  site.removeWorker()
  await page.goto('/')
  await page.waitForFunction(
    () => client.getOfflineState().error instanceof Error,
  )
  expect(await page.evaluate(() => client.getOfflineState().isUpdating)).toBe(
    false,
  )
})

it('preserves encoded paths and distinguishes cached query strings offline', async ({
  page,
}) => {
  await page.goto('/')
  await page.waitForFunction(() => client.getOfflineState().isOfflineReady)
  const results = await page.evaluate(() =>
    Promise.all([
      client.downloadRoute('@article'),
      client.downloadRoute('second'),
    ]),
  )

  expect(
    results.map(info => [info.progress?.route, info.progress?.status]),
  ).toStrictEqual([
    ['/%40article', 'completed'],
    ['/second', 'completed'],
  ])
  expect((await page.evaluate(() => client.getDownloadProgress()))?.route).toBe(
    '/second',
  )
  await page.evaluate(async () => {
    await fetch('/runtime')
  })
  await page.waitForFunction(async () =>
    (await client.getCacheEntries()).some(
      file => file.url.endsWith('/runtime') && file.size === 6,
    ),
  )
  const detail = await page.context().newPage()

  await detail.goto('/index.html?view=dynamic')
  expect(await detail.locator('body').innerText()).toBe('dynamic')
  await page.waitForFunction(async () =>
    (await client.getCacheEntries()).some(file =>
      file.url.endsWith('?view=dynamic'),
    ),
  )
  await testInspection(page)
  const session = await page.context().newCDPSession(page)

  await session.send('Network.clearBrowserCache')
  await page.context().setOffline(true)
  await detail.reload()
  expect(await detail.locator('body').innerText()).toBe('dynamic')
  await detail.goto('/index.html?view=other')
  expect(await detail.locator('body').innerText()).toBe('first')
  await detail.close()
  const contents = await page.evaluate(
    paths => Promise.all(paths.map(async path => (await fetch(path)).text())),
    [...names, ...names.map(encodeURIComponent)],
  )

  expect(contents).toStrictEqual([...names, ...names])
  expect(
    await page.evaluate(() => fetch('/@demo.txt?q=other').then(r => r.ok)),
  ).toBe(false)
  await page.goto('/pages/article.html')
  await page.waitForFunction(
    () =>
      document.title === 'article' && document.images[0]?.naturalWidth === 20,
  )
})

async function testInspection(page: Page) {
  const measurements = await page.evaluate(async () => {
    const worker = navigator.serviceWorker.controller

    function stats() {
      return new Promise<{ lists: number; reads: number }>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('Cache statistics timed out')),
            5000,
          )
          const { port1, port2 } = new MessageChannel()

          port1.addEventListener(
            'message',
            (event: MessageEvent<{ lists: number; reads: number }>) => {
              clearTimeout(timer)
              port1.close()
              resolve(event.data)
            },
          )
          port1.start()
          worker?.postMessage('stats', [port2])
        },
      )
    }

    const before = await stats()

    await client.getDownloadProgress()
    const progress = await stats()

    await client.getCacheInfo()
    const after = await stats()

    return {
      before,
      progress,
      after,
    }
  })

  expect(measurements.before).toStrictEqual(measurements.progress)
  expect(measurements.after.reads).toBe(measurements.before.reads)
  expect(measurements.after.lists).toBeGreaterThan(measurements.before.lists)
}
