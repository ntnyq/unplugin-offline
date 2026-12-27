import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Results of reopening and reloading one route offline in a single browser.
 */
export type VerificationCase = {
  /**
   * Playwright browser engine name.
   */
  browser: string
  /**
   * Absolute route URL, or the target site URL if setup failed.
   */
  url: string
  /**
   * Assertion and resource request errors. An empty list indicates success.
   */
  errors: string[]
}

/**
 * @param value - Page URL or browser error message.
 * @returns Text escaped for HTML and XML with terminal control characters
 *   removed.
 */
export function escapeText(value: string) {
  return value
    .replace(/\p{Cc}/gu, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/**
 * @param cases - Route results across all engines.
 * @param paths - Optional JUnit and HTML output paths.
 */
export async function writeReports(
  cases: VerificationCase[],
  paths: { junit?: string; html?: string },
) {
  const failed = cases.filter(item => item.errors.length).length
  const results = cases.map(item => ({
    browser: item.browser,
    url: escapeText(item.url),
    detail: escapeText(item.errors.join('\n')),
  }))

  if (paths.junit !== undefined) {
    const xml = results
      .map(
        ({ browser, url, detail }) =>
          `<testcase classname="${browser}" name="${url}">${detail ? `<failure message="Offline verification failed">${detail}</failure>` : ''}</testcase>`,
      )
      .join('\n')

    await mkdir(dirname(paths.junit), { recursive: true })
    await writeFile(
      paths.junit,
      `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="offline" tests="${cases.length}" failures="${failed}">\n${xml}\n</testsuite>\n`,
    )
  }

  if (paths.html !== undefined) {
    const rows = results
      .map(
        ({ browser, url, detail }) =>
          `<tr><td>${browser}</td><td>${url}</td><td>${detail || '通过'}</td></tr>`,
      )
      .join('')

    await mkdir(dirname(paths.html), { recursive: true })
    await writeFile(
      paths.html,
      `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>离线验收</title><style>body{font:16px system-ui;margin:3rem}td,th{padding:.6rem;text-align:left;border-bottom:1px solid #ccc;overflow-wrap:anywhere}</style><h1>离线验收</h1><p>共 ${cases.length} 项，失败 ${failed} 项</p><table><tr><th>浏览器</th><th>路由</th><th>结果</th></tr>${rows}</table></html>`,
    )
  }
}
