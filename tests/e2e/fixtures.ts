import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import type { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { expect, it as base } from 'vitest'

export const it = base
  .extend('root', async ({}, { onCleanup }) => {
    const root = await mkdtemp(join(tmpdir(), 'offline-test-'))

    onCleanup(() => rm(root, { recursive: true, force: true }))

    return root
  })
  .extend('browser', { scope: 'file' }, async ({}, { onCleanup }) => {
    const browser = await chromium.launch()

    onCleanup(() => browser.close())

    return browser
  })

export async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()

  expect.assert(address !== null && typeof address === 'object')

  return `http://127.0.0.1:${address.port}`
}
