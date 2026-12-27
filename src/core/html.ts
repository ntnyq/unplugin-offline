import { parse } from 'parse5'
import type { DefaultTreeAdapterMap } from 'parse5'
import type { Options } from '../types'
import type { ResolvedOptions } from './options'
// oxlint-disable-next-line import/default
import updates from './updates.ts?raw'

/**
 * @param source - Original HTML, preserving the spelling of elements and
 *   attributes.
 * @param visit - Visits elements in document order, skipping inert template
 *   content.
 * @param locations - Record tag offsets for edits to the original HTML.
 */
export function visitElements(
  source: string,
  visit: (element: DefaultTreeAdapterMap['element']) => void,
  locations = false,
) {
  const document = parse(source, { sourceCodeLocationInfo: locations })
  const stack: DefaultTreeAdapterMap['node'][] = [document]

  while (stack.length) {
    const node = stack.pop()

    if (node && 'childNodes' in node) {
      if ('tagName' in node) {
        visit(node)
      }

      for (const child of node.childNodes.toReversed()) {
        stack.push(child)
      }
    }
  }
}

/**
 * @param source - HTML emitted by the bundler.
 * @param config - Resolved registration settings.
 * @param name - HTML output path used to compute the relative registration URL.
 * @param mode - Registration mode. Disabling it removes previously injected
 *   scripts with the marker.
 * @returns HTML with the marked script updated, avoiding duplicate injection on
 *   repeated runs.
 */
export function syncRegistration(
  source: string,
  config: ResolvedOptions,
  name: string,
  mode: NonNullable<Options['injectRegister']>,
) {
  if (mode === false && !/data-unplugin-offline/i.test(source)) {
    return source
  }

  const scripts: { startOffset: number; endOffset: number }[] = []
  let offset = source.length

  visitElements(
    source,
    node => {
      const location = node.sourceCodeLocation

      if (node.tagName === 'body' && location?.endTag) {
        offset = location.endTag.startOffset
      }

      if (
        node.tagName === 'script' &&
        location?.endTag &&
        node.attrs.some(attr => attr.name === 'data-unplugin-offline')
      ) {
        scripts.push(location)
      }
    },
    true,
  )

  const script = mode !== false ? registration(config, name, mode) : ''

  if (!scripts.length) {
    return source.slice(0, offset) + script + source.slice(offset)
  }

  // Replace only the first marked script and remove duplicates in reverse
  // source order to keep offsets valid.
  return scripts
    .toSorted((a, b) => a.startOffset - b.startOffset)
    .reduceRight(
      (html, { startOffset, endOffset }, index) =>
        html.slice(0, startOffset) +
        (index === 0 ? script : '') +
        html.slice(endOffset),
      source,
    )
}

/**
 * @param config - Update policy and idle prefetch settings.
 * @param name - HTML file name used to compute the relative registration URL.
 * @param mode - Inline script, external classic script, or external module.
 * @returns The registration tag for this page.
 */
function registration(
  config: ResolvedOptions,
  name: string,
  mode: Options['injectRegister'],
) {
  const depth = name.split('/').length - 1
  const base = config.base === './' && depth ? '../'.repeat(depth) : config.base

  if (mode === 'script' || mode === 'module') {
    const type = mode === 'module' ? ' type="module"' : ''

    return `<script data-unplugin-offline${type} src="${base.replaceAll('&', '&amp;')}${REGISTER_FILE}"></script>`
  }

  return `<script data-unplugin-offline>${registrationCode(config, JSON.stringify(base + config.file))}</script>`
}

/**
 * All pages share one registration script, counted separately in the precache
 * and build budget.
 */
export const REGISTER_FILE = 'offline-register.js'

/**
 * @param config - Generated worker path and client update settings.
 * @param mode - Classic scripts read their URL from the script element and
 *   modules use `import.meta.url`.
 * @returns Code that resolves the worker URL relative to the registration
 *   script.
 */
export function externalRegistration(
  config: ResolvedOptions,
  mode: 'script' | 'module',
) {
  const script =
    mode === 'module' ? 'import.meta.url' : 'document.currentScript.src'

  return registrationCode(
    config,
    `new URL(${JSON.stringify(config.file)},${script})`,
  )
}

/**
 * @param config - Update policy and idle prefetch settings.
 * @param url - JavaScript expression for the worker URL used at registration.
 * @returns Script source that shares the registration promise and reload
 *   settings with the client.
 */
function registrationCode(config: ResolvedOptions, url: string) {
  // A custom event name may contain an HTML closing tag.
  const settings = JSON.stringify(config.update).replaceAll('<', '\\u003c')
  const check = Object.values(config.update).some(Boolean)
    ? `if(!s.controller.signal.aborted){const settings=s.settings=${settings},signal=s.controller.signal;${updates}}`
    : ''
  const replay = config.requestQueue
    ? 'const flush=()=>current.active?.postMessage("unplugin-offline:flush");window.addEventListener("online",flush,{signal:s.controller.signal});if(navigator.onLine)flush();'
    : ''
  const idle = config.idleRoutes.length
    ? '.then(()=>navigator.serviceWorker.ready).then(r=>(window.requestIdleCallback||window.setTimeout)(()=>r.active?.postMessage("unplugin-offline:idle")))'
    : ''

  return `if("serviceWorker" in navigator){const s=window.unpluginOffline={controller:new AbortController};s.pending=navigator.serviceWorker.register(${url}).then(current=>{s.registration=current;${check}${replay}return current});s.pending${idle}.catch(()=>{});dispatchEvent(new Event("unplugin-offline:register"))}`
}
