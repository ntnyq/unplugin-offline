import { parse as parseCss, walk } from 'css-tree'
import { init, parse as parseScript } from 'es-module-lexer'
import type { DefaultTreeAdapterMap } from 'parse5'
import { visitElements } from './html'
import { encodePath } from './options'
import { manifestPath } from './path'

/**
 * @param source - Stylesheet text.
 * @param context - Use a declaration list for an element's `style` attribute.
 * @returns CSS imports and asset references such as fonts and images, skipping
 *   comments and plain strings.
 */
function cssUrls(source: string, context = 'stylesheet') {
  const paths: string[] = []

  walk(
    parseCss(source, { context, parseCustomProperty: true }),
    function visit(node) {
      if (
        node.type === 'Url' ||
        (node.type === 'String' && this.atrule?.name === 'import')
      ) {
        paths.push(node.value)
      }
    },
  )

  return paths
}

/**
 * @param source - External or inline module source.
 * @param computed - Collector for unresolved import expressions.
 * @param file - Output path to include in parse errors.
 * @returns URL references from static imports and dynamic imports with literal
 *   specifiers.
 */
function imports(source: string, file: string, computed: string[]) {
  return parseScript(source, file)[0].flatMap(item => {
    const { specifier } = item

    if (item.type === 'dynamic' && (specifier === undefined || item.glob)) {
      computed.push(source.slice(item.importStart, item.importEnd))

      return []
    }

    return specifier != null && /^(?:\.{1,2}\/|\/|https?:)/i.test(specifier)
      ? [specifier]
      : []
  })
}

/**
 * @param source - Image candidate list.
 * @returns Candidate URLs with commas in file names and data URLs preserved.
 */
function srcsetUrls(source: string) {
  const paths: string[] = []
  // Whitespace after a URL starts its descriptor. A trailing comma ends a
  // candidate with no descriptor.
  const token = /[^,\t\n\f\r ][^\t\n\f\r ]*/g
  let match = token.exec(source)

  while (match) {
    const url = match[0]

    paths.push(url.replace(/,+$/, ''))

    if (!url.endsWith(',')) {
      const comma = source.indexOf(',', token.lastIndex)

      if (comma < 0) {
        break
      }

      token.lastIndex = comma + 1
    }

    match = token.exec(source)
  }

  return paths
}

/**
 * @param file - Relative path of the output file.
 * @param source - Build output content.
 * @param base - Deployment base path.
 * @returns Local files, external resources and computed imports.
 */
export async function parseDependencies(
  file: string,
  source: string,
  base: string,
) {
  const computed: string[] = []
  const external: string[] = []
  const root = new URL(base, 'https://offline.invalid')
  const parent = new URL(base + encodePath(file), root)
  const paths: string[] = []

  if (/\.css$/i.test(file)) {
    paths.push(...cssUrls(source))
  } else if (/\.html?$/i.test(file)) {
    await init()
    let href: string | undefined

    visitElements(source, node => {
      if (node.tagName === 'base') {
        href ??= node.attrs.find(attr => attr.name === 'href')?.value
      }

      paths.push(...elementPaths(node, file, computed))
    })

    if (href !== undefined && URL.canParse(href, parent)) {
      parent.href = new URL(href, parent).href
    }
  } else {
    await init()
    paths.push(...imports(source, file, computed))
  }

  return {
    files: paths.flatMap(path => localFile(path, parent, root, external)),
    computed,
    external,
  }
}

/**
 * @param path - URL from HTML, a module, or a stylesheet.
 * @param parent - Document base URL or external file URL.
 * @param external - Collector for HTTP references outside the base.
 * @param root - Deployment root of the site.
 * @returns The local file name, skipping external URLs and encoded path
 *   separators.
 */
function localFile(path: string, parent: URL, root: URL, external: string[]) {
  if (!path || path.startsWith('#') || !URL.canParse(path, parent)) {
    return []
  }

  const url = new URL(path, parent)

  if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) {
    if (url.protocol === 'https:' || url.protocol === 'http:') {
      external.push(
        url.origin === root.origin ? url.pathname + url.search : url.href,
      )
    }

    return []
  }

  const file = manifestPath(url.pathname, root.pathname).slice(
    root.pathname.length,
  )

  // An encoded slash belongs to one path segment and must stay within it.
  return /%2f/i.test(file) ? [] : [decodeURIComponent(file)]
}

/**
 * @param computed - Collector for unresolved inline imports.
 * @param node - HTML element.
 * @param file - HTML file containing the inline module.
 * @returns URLs that may resolve to local build outputs.
 */
function elementPaths(
  node: DefaultTreeAdapterMap['element'],
  file: string,
  computed: string[],
) {
  const paths: string[] = []
  const attrs = Object.fromEntries(
    node.attrs.map(attr => [attr.name, attr.value]),
  )

  // Previous registration markup may be removed or replaced during this build.
  if (node.tagName === 'script' && 'data-unplugin-offline' in attrs) {
    return []
  }

  if (
    node.tagName === 'link' &&
    attrs['href'] !== undefined &&
    /(?:^|\s)(?:stylesheet|preload|modulepreload|icon|manifest)(?:\s|$)/i.test(
      attrs['rel'] ?? '',
    )
  ) {
    paths.push(attrs['href'])
  }

  if (
    attrs['src'] !== undefined &&
    ['script', 'img', 'source', 'audio', 'video', 'track'].includes(
      node.tagName,
    )
  ) {
    paths.push(attrs['src'])
  }

  return paths.concat(
    mediaPaths(node.tagName, attrs),
    inlinePaths(node, attrs, file, computed),
  )
}

/**
 * @param tag - HTML tag name.
 * @param attrs - Element attributes.
 * @returns References from responsive images, video posters, and inline styles.
 */
function mediaPaths(tag: string, attrs: Record<string, string>) {
  const paths: string[] = []

  if (tag === 'img' || tag === 'source') {
    paths.push(...srcsetUrls(attrs['srcset'] ?? ''))
  }

  if (tag === 'link') {
    paths.push(...srcsetUrls(attrs['imagesrcset'] ?? ''))
  }

  if (tag === 'video' && attrs['poster'] !== undefined) {
    paths.push(attrs['poster'])
  }

  if (attrs['style'] !== undefined) {
    paths.push(...cssUrls(attrs['style'], 'declarationList'))
  }

  return paths
}

/**
 * @param computed - Collector for unresolved inline imports.
 * @param node - HTML element that may contain styles or a module.
 * @param attrs - Element attributes.
 * @param file - Source file containing the inline module.
 * @returns Asset references from an inline stylesheet or module.
 */
function inlinePaths(
  node: DefaultTreeAdapterMap['element'],
  attrs: Record<string, string>,
  file: string,
  computed: string[],
) {
  const module =
    node.tagName === 'script' &&
    attrs['src'] === undefined &&
    attrs['type']?.trim().toLowerCase() === 'module'

  if (!module && node.tagName !== 'style') {
    return []
  }

  const text = node.childNodes
    .map(child => ('value' in child ? child.value : ''))
    .join('')

  return module ? imports(text, file, computed) : cssUrls(text)
}
