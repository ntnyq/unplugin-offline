import type { DevToolsPluginOptions } from '@vitejs/devtools-kit'
import type { ViteDevServer, PreviewServer } from 'vite'

/**
 * The same-origin iframe queries the active worker directly, so the dev server
 * never reads the cache.
 */
const PANEL_HTML = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><title>Offline</title>
<style>
:root{color-scheme:light dark;font:14px system-ui}body{margin:24px;max-width:960px}
header,li{display:flex;align-items:center;justify-content:space-between;gap:16px}
button{padding:6px 16px}ul{padding:0}li{padding:10px 0;border-bottom:1px solid #8885}
code{overflow-wrap:anywhere}small{white-space:nowrap;font-variant-numeric:tabular-nums}
</style>
<header><h2>离线缓存</h2><button>刷新</button></header>
<p></p><ul></ul>
<script type="module">
const status=document.querySelector('p')
const list=document.querySelector('ul')
async function load(){
  list.replaceChildren()
  const registration=await navigator.serviceWorker.getRegistration()
  if(!registration?.active){
    status.textContent='当前作用域尚未安装 Service Worker。请在构建预览页面安装后查看。'
    return
  }
  const {port1,port2}=new MessageChannel()
  const timer=setTimeout(()=>{port1.close();status.textContent='查询超时'},5000)
  port1.onmessage=({data})=>{
    clearTimeout(timer)
    port1.close()
    status.textContent=data.error ?? ['版本 '+data.version,data.cacheSize+' B',data.hits+' 次命中',registration.waiting?'有更新待激活':'无待激活更新'].join(' · ')
    for(const file of data.files ?? []){
      const item=document.createElement('li')
      const name=document.createElement('code')
      const size=document.createElement('small')
      name.textContent=file.url
      size.textContent=file.size+' B'
      item.append(name,size)
      list.append(item)
    }
  }
  registration.active.postMessage({type:'unplugin-offline:cache',action:'inspect'},[port2])
}
document.querySelector('button').onclick=load
await load()
</script></html>`

/**
 * @param base - Reads the base path from the resolved Vite config.
 * @returns Hooks that register the Vite DevTools panel and serve it at the
 *   preview URL.
 */
export function devtoolsHooks(base: () => string) {
  const url = () => `${base()}__offline/`

  function serve(server: ViteDevServer | PreviewServer) {
    server.middlewares.use(url(), (_request, response) => {
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end(PANEL_HTML)
    })
  }

  const devtools: DevToolsPluginOptions = {
    setup(ctx) {
      ctx.docks.register({
        id: 'unplugin-offline',
        title: 'Offline',
        icon: 'ph:cloud-check',
        type: 'iframe',
        url: url(),
      })
    },
  }

  return {
    configureServer: serve,
    configurePreviewServer: serve,
    devtools,
  }
}
