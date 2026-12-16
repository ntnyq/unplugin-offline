import {
  activateUpdate,
  getCacheInfo,
  registerOffline,
  checkForUpdate,
  subscribeOffline,
} from 'unplugin-offline/client'

const base = import.meta.env.BASE_URL
const url = `${base}sw.js`

function element(id: string) {
  const node = document.getElementById(id)

  if (!node) {
    throw new Error(id)
  }

  return node
}

const result = element('result')
const network = element('network')
const ready = element('ready')
const check = element('check')
const activate = element('activate')

async function listFiles() {
  const { files, cacheSize } = await getCacheInfo()
  const rows = files.map(({ url: assetURL, size: bytes }) => {
    const row = document.createElement('li')
    const file = document.createElement('code')
    const size = document.createElement('span')

    file.textContent = new URL(assetURL).pathname.slice(base.length)
    size.textContent = `${bytes.toLocaleString()} B`
    row.append(file, size)

    return row
  })

  element('assets').replaceChildren(...rows)
  element('count').textContent =
    `${rows.length} 个文件 · ${(cacheSize / 1024).toFixed(1)} KB`
}

function failure(err: unknown) {
  result.textContent = String(err)
}

element('worker').textContent = url

async function loadModule() {
  result.textContent = (await import('./lazy')).message
}

async function checkVersion() {
  result.textContent = '正在检查更新…'
  result.textContent = (await checkForUpdate())
    ? '已完成检查'
    : '检查失败，请确认网络连接。'
}

element('lazy').addEventListener('click', () => {
  loadModule().catch(failure)
})
check.addEventListener('click', () => {
  checkVersion().catch(failure)
})
activate.addEventListener('click', () => {
  if (activateUpdate()) {
    navigator.serviceWorker.addEventListener(
      'controllerchange',
      () => location.reload(),
      { once: true },
    )
  }
})

subscribeOffline(state => {
  network.textContent = state.isOnline ? '在线' : '离线'
  network.classList.toggle('online', state.isOnline)
  ready.textContent = state.isOfflineReady
    ? '离线资源已就绪'
    : '正在准备离线资源'
  activate.hidden = !state.isUpdateAvailable
  check.toggleAttribute('disabled', !state.isOfflineReady || !state.isOnline)

  if (state.isOfflineReady && state.version) {
    listFiles().catch(failure)
  }

  if (state.error !== null) {
    failure(state.error)
  }
})

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  registerOffline(url).catch(failure)
} else {
  ready.textContent = '未启用离线缓存'
  result.textContent = '请运行 pnpm play 并使用本地预览地址。'
}
