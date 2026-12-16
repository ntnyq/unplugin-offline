import { writeFile, mkdir, cp } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { generateOffline } from 'unplugin-offline/core'
import { preview } from 'vite'
import type { Plugin } from 'vite'
import { expect } from 'vitest'
import { it } from './fixtures'

it('loads a nested route, dynamic module, styles and images offline after an update', async ({
  browser,
  root,
}) => {
  const outDir = join(root, 'dist')

  await cp('playground/dist', outDir, { recursive: true })
  const server = await preview({
    root,
    configFile: false,
    base: '/demo/',
    preview: { host: '127.0.0.1', port: 0 },
  })
  const context = await browser.newContext()
  const url = server.resolvedUrls?.local[0]

  try {
    expect.assert(url !== undefined)
    const first = await context.newPage()

    await first.goto(url)
    await first.waitForFunction(
      () => navigator.serviceWorker.controller !== null,
    )
    await expect
      .poll(() => first.locator('#assets li').count())
      .toBeGreaterThan(0)
    await writeFile(join(outDir, 'next.txt'), 'v2')
    await generateOffline(outDir, { base: '/demo/', injectRegister: false })
    await first.locator('#check').click()
    await first.locator('#activate').click()
    await expect
      .poll(() => first.locator('#assets').innerText())
      .toContain('next.txt')
    await first.close()
    await context.setOffline(true)
    const page = await context.newPage()

    await page.goto(`${url}nested/route`)
    await expect
      .poll(() => page.locator('#ready').innerText())
      .toBe('离线资源已就绪')
    await page.reload()
    await expect.poll(() => page.locator('#network').innerText()).toBe('离线')
    await page.locator('#lazy').click()
    await expect
      .poll(() => page.locator('#result').innerText())
      .toBe('动态模块已加载')
    expect(
      await page
        .locator('header')
        .evaluate(node => getComputedStyle(node).display),
    ).toBe('flex')
    expect(
      await page
        .locator('img')
        .evaluate(
          node => node instanceof HTMLImageElement && node.naturalWidth > 0,
        ),
    ).toBe(true)
  } finally {
    await context.close()
    await server.close()
  }
})

async function publish(dir: string, content: string) {
  const path = join(dir, 'a')

  await writeFile(join(path, 'index.html'), `<body>${content}</body>`)
  await generateOffline(path, { base: '/a/', runtimeCaching: 'assets' })
}

async function controlled(page: Page, url: string) {
  await page.goto(url)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
}

function observeRequests(hits: string[]): Plugin {
  return {
    name: 'offline-fixtures',
    configurePreviewServer(server) {
      server.middlewares.use((request, response, next) => {
        hits.push(request.url ?? '')

        if (request.url === '/a/live.js') {
          response.setHeader('Vary', '*')
          response.setHeader('Content-Type', 'text/javascript')
          response.end('document.title = "fresh"')

          return
        }

        next()
      })
    },
  }
}

async function activateNext(page: Page) {
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready

    await registration.update()
  })
  await page.waitForFunction(async () =>
    Boolean((await navigator.serviceWorker.ready).waiting),
  )
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    const changed = new Promise(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, {
        once: true,
      })
    })

    registration.waiting?.postMessage('unplugin-offline:activate', [])
    await changed
  })
}

async function verifyOffline(a: Page, b: Page, version: string) {
  await a.context().setOffline(true)
  await a.reload()
  await b.reload()
  expect(await a.locator('body').innerText()).toBe(version)
  expect(await b.locator('body').innerText()).toBe('B')
}

async function createScopes(dir: string) {
  await mkdir(join(dir, 'a'), { recursive: true })
  await writeFile(join(dir, 'a/stable.js'), 'document.title = "stable"')
  await mkdir(join(dir, 'b'))
  await writeFile(join(dir, 'index.html'), '<body>Home</body>')
  await writeFile(join(dir, 'b/index.html'), '<body>B</body>')
  await generateOffline(join(dir, 'b'), { base: '/b/' })
  await publish(dir, 'A1')
}

it('isolates caches across scopes and reuses unchanged assets on update', async ({
  browser,
  root: rootDir,
}) => {
  const dir = join(rootDir, 'dist')

  await createScopes(dir)

  const hits: string[] = []

  const server = await preview({
    configFile: false,
    root: rootDir,
    plugins: [observeRequests(hits)],
    build: { outDir: dir },
    preview: { host: '127.0.0.1', port: 0 },
  })
  const context = await browser.newContext()
  const root = server.resolvedUrls?.local[0]

  try {
    expect.assert(root !== undefined)
    const a = await context.newPage()

    await a.goto(root)
    await a.evaluate(async () => {
      const foreign = await caches.open('foreign')

      await foreign.put('/a/index.html', new Response('wrong'))
    })
    await controlled(a, `${root}a/`)
    await a.addScriptTag({ url: `${root}a/live.js` })
    expect(await a.title()).toBe('fresh')
    expect(hits.filter(item => item === '/a/stable.js')).toHaveLength(1)
    const b = await context.newPage()

    await controlled(b, `${root}b/`)
    await verifyOffline(a, b, 'A1')
    await context.setOffline(false)
    await publish(dir, 'A2')
    await activateNext(a)
    expect(hits.filter(item => item === '/a/stable.js')).toHaveLength(1)
    await verifyOffline(a, b, 'A2')
    expect(
      await a.evaluate(async () =>
        (await caches.keys()).toSorted().map(key => key.split(':')[0]),
      ),
    ).toStrictEqual([
      'foreign',
      'unplugin-offline',
      'unplugin-offline',
      'unplugin-offline',
    ])
  } finally {
    await context.close()
    await server.close()
  }
})
