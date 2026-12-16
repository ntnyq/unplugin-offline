/**
 * @param path - Browser-resolved path without the query string.
 * @param base - Resolved deployment prefix.
 * @returns The manifest path encoded segment by segment, preserving the base
 *   and directory boundaries.
 */
export function manifestPath(path: string, base: string) {
  if (!path.startsWith(base)) {
    return path
  }

  return (
    base +
    path
      .slice(base.length)
      .split('/')
      .map(part => {
        // A literal percent sign can share a segment with escaped Chinese
        // characters or spaces.
        try {
          return encodeURIComponent(
            decodeURIComponent(part.replace(/%(?![\da-f]{2})/gi, '%25')),
          )
        } catch {
          // Treat invalid UTF-8 escapes as literal file name characters.
          return encodeURIComponent(part)
        }
      })
      .join('/')
  )
}
