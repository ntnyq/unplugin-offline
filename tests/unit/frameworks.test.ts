import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import Astro from 'unplugin-offline/astro'
import {
  activateUpdate,
  checkForUpdate,
  getCacheEstimate,
  getStorageEstimate,
  isStoragePersisted,
  requestPersistentStorage,
  offlineActions,
} from 'unplugin-offline/client'
import { checkOffline } from 'unplugin-offline/core'
import { useOffline as useReact } from 'unplugin-offline/react'
import { useOffline as useVue } from 'unplugin-offline/vue'
import { expect, it } from 'vitest'
import { effectScope, isRef } from 'vue'

const actions = {
  activateUpdate,
  checkForUpdate,
  getStorageEstimate,
  isStoragePersisted,
  requestPersistentStorage,
  update: activateUpdate,
  checkUpdate: checkForUpdate,
  getCacheEstimate: getStorageEstimate,
}

it('keeps the original client actions as aliases of the new names', () => {
  expect(getCacheEstimate).toBe(getStorageEstimate)
  expect(offlineActions).toMatchObject(actions)
})

it('exposes scoped Vue refs and operations without a browser', () => {
  const scope = effectScope()
  const state = scope.run(useVue)

  expect(isRef(state?.isOnline)).toBe(true)
  expect(state?.version.value).toBe('')
  expect(state).toMatchObject(actions)
  expect(state?.update()).toBe(false)
  scope.stop()
})

function Status() {
  const state = useReact()

  expect(state).toMatchObject(actions)

  return createElement(
    'span',
    null,
    state.isOfflineReady ? state.version : 'pending',
  )
}

it('renders React offline state on the server', () => {
  expect(renderToString(createElement(Status))).toBe('<span>pending</span>')
})

it('generates offline assets after an Astro static build', async () => {
  const { build } = await import('astro')
  const root = await mkdtemp(resolve('.offline-astro-'))

  try {
    await mkdir(join(root, 'src/pages'), { recursive: true })
    await writeFile(
      join(root, 'src/pages/index.astro'),
      '<html><body>Site</body></html>',
    )
    await build({
      root,
      base: '/astro/',
      integrations: [Astro()],
      logLevel: 'silent',
    })
    expect(
      (await checkOffline(join(root, 'dist'), { base: '/astro/' })).errors,
    ).toStrictEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}, 20000)
