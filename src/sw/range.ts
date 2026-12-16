/**
 * @param request - Original GET request.
 * @returns Whether the request has a single byte range. The server handles
 *   multiple ranges and `If-Range`.
 */
export function singleRange(request: Request) {
  const value = request.headers.get('range')

  return (
    value !== null &&
    !request.headers.has('if-range') &&
    /^bytes=(?:\d+-\d*|-\d+)$/i.test(value)
  )
}

/**
 * @param value - A single byte range with validated syntax.
 * @param response - Complete cached response.
 * @returns A slice of the decoded body, or status 416 with the total size for
 *   an unsatisfiable range.
 */
export async function partialResponse(value: string, response: Response) {
  const [first = '', last = ''] = value.slice('bytes='.length).split('-')
  const blob = await response.blob()
  const size = blob.size
  const start = first ? Number(first) : Math.max(size - Number(last), 0)
  const end = last && first ? Math.min(Number(last), size - 1) : size - 1
  const headers = new Headers(response.headers)

  // The Cache API returns decoded bodies, so the original encoding and length
  // no longer apply to the slice.
  headers.delete('content-encoding')
  headers.set('accept-ranges', 'bytes')

  if (start > end) {
    headers.set('content-range', `bytes */${size}`)
    headers.set('content-length', '0')

    return new Response(null, { status: 416, headers })
  }

  headers.set('content-range', `bytes ${start}-${end}/${size}`)
  headers.set('content-length', String(end - start + 1))

  return new Response(blob.slice(start, end + 1), { status: 206, headers })
}
