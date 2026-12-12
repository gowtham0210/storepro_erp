import { createServer } from 'node:http'
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createLicenceApp } from './app.ts'

const root = resolve(import.meta.dirname, '..')
const env = process.env

const keyFile = env['LICENCE_PRIVATE_KEY_FILE'] ?? join(root, '.licence-private-key.pem')
const privateKeyPem =
  env['LICENCE_PRIVATE_KEY'] ?? (existsSync(keyFile) ? readFileSync(keyFile, 'utf8') : '')
if (!privateKeyPem) {
  console.error(
    'No signing key. Run `node scripts/generate-keys.ts`, or set LICENCE_PRIVATE_KEY or LICENCE_PRIVATE_KEY_FILE.'
  )
  process.exit(1)
}
if (!env['ADMIN_TOKEN']) {
  console.warn('ADMIN_TOKEN is not set: the /admin routes are switched off.')
}

const databasePath = env['DATABASE_PATH'] ?? join(root, 'data', 'licences.db')
if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true })

const app = createLicenceApp({
  databasePath,
  privateKeyPem,
  adminToken: env['ADMIN_TOKEN'] ?? '',
  downloadUrl: env['DOWNLOAD_URL'] ?? '',
  version: env['APP_VERSION'] ?? '',
  sizeMb: Number(env['DOWNLOAD_SIZE_MB'] ?? 0)
})

const downloadsDir = env['DOWNLOADS_DIR'] ?? join(root, 'downloads')

const pages: Record<string, string> = {
  '/': 'index.html',
  '/admin': 'admin.html'
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const path = url.pathname

  const page = req.method === 'GET' ? pages[path] : undefined
  if (page) {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff'
    })
    res.end(readFileSync(join(root, 'public', page)))
    return
  }

  // The installer itself: /download/StorePro-Setup-1.2.2-x64.exe, from the downloads folder.
  const wanted =
    req.method === 'GET' ? /^\/download\/([A-Za-z0-9._-]+\.exe)$/.exec(path)?.[1] : undefined
  if (wanted) {
    const file = join(downloadsDir, wanted)
    if (!existsSync(file)) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('Not found')
      return
    }
    res.writeHead(200, {
      'content-type': 'application/octet-stream',
      'content-length': statSync(file).size,
      'content-disposition': `attachment; filename="${wanted}"`,
      'x-content-type-options': 'nosniff'
    })
    createReadStream(file).pipe(res)
    return
  }

  const chunks: Buffer[] = []
  let size = 0
  req.on('data', (chunk: Buffer) => {
    size += chunk.length
    if (size > 10_000) req.destroy()
    else chunks.push(chunk)
  })
  req.on('end', () => {
    let body: unknown = {}
    try {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw) body = JSON.parse(raw)
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'The request was not valid JSON.' }))
      return
    }
    // Behind a proxy (Nginx, Caddy, a host's load balancer) the real address is in this header.
    const forwarded = String(req.headers['x-forwarded-for'] ?? '')
      .split(',')[0]
      ?.trim()
    const result = app.handle({
      method: req.method ?? 'GET',
      path,
      body,
      ip: forwarded || req.socket.remoteAddress || 'unknown',
      authorization: req.headers.authorization
    })
    // Only the public download details may be read from another website (the landing page).
    const publicConfig = req.method === 'GET' && path === '/api/config'
    res.writeHead(result.status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(publicConfig ? { 'access-control-allow-origin': '*' } : {})
    })
    res.end(JSON.stringify(result.body))
  })
})

const port = Number(env['PORT'] ?? 8080)
server.listen(port, () => console.log(`StorePro licence server listening on port ${port}`))
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => {
      app.close()
      process.exit(0)
    })
  })
}
