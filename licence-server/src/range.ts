import { createReadStream, statSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * The part of a file a browser or the updater asks for with a `Range` header. The updater uses it to
 * download only the changed parts of a new installer. Only one range is supported; anything else is
 * answered with the whole file, which is always allowed.
 */
export function parseRange(
  header: string | undefined,
  size: number
): { start: number; end: number } | 'invalid' | undefined {
  if (!header) return undefined
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return undefined
  const [, first = '', last = ''] = match
  if (first === '' && last === '') return undefined
  let start: number
  let end: number
  if (first === '') {
    // The last N bytes.
    const count = Number(last)
    if (count === 0) return 'invalid'
    start = Math.max(0, size - count)
    end = size - 1
  } else {
    start = Number(first)
    end = last === '' ? size - 1 : Math.min(Number(last), size - 1)
  }
  if (start >= size || start > end) return 'invalid'
  return { start, end }
}

/** Sends a file, whole or in part (206), or only the headers for HEAD. */
export function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  file: string,
  headers: Record<string, string>
): void {
  const size = statSync(file).size
  const range = parseRange(req.headers.range, size)
  const base = { 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', ...headers }
  if (range === 'invalid') {
    res.writeHead(416, { ...base, 'content-range': `bytes */${size}` })
    res.end()
    return
  }
  const part = range ?? { start: 0, end: size - 1 }
  res.writeHead(range ? 206 : 200, {
    ...base,
    'content-length': size === 0 ? 0 : part.end - part.start + 1,
    ...(range ? { 'content-range': `bytes ${part.start}-${part.end}/${size}` } : {})
  })
  if (req.method === 'HEAD' || size === 0) {
    res.end()
    return
  }
  createReadStream(file, part).pipe(res)
}
