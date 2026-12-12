// Renders the film frame by frame: seek the GSAP timeline, screenshot, then ffmpeg.
//   node render.mjs                 -> out/frames/*.jpg  (full film)
//   node render.mjs --stills 1,5,20 -> out/stills/*.png  (film seconds, for review)
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { chromium } from 'playwright'
import { FPS, DURATION } from './film/cues.js'

const ROOT = resolve(import.meta.dirname)
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' }
const server = createServer((req, res) => {
  const path = join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (!path.startsWith(ROOT) || !existsSync(path)) { res.writeHead(404).end(); return }
  res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' }).end(readFileSync(path))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/film/index.html`

const args = process.argv.slice(2)
const stillsAt = args[0] === '--stills' ? args[1].split(',').map(Number) : null
const WORKERS = Number(process.env.WORKERS ?? 4)

const browser = await chromium.launch({ channel: 'chrome', args: ['--hide-scrollbars', '--font-render-hinting=none'] })
const open = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => console.error('PAGE ERROR', e.message))
  page.on('console', (m) => m.type() === 'error' && console.error('CONSOLE', m.text()))
  await page.goto(url)
  await page.evaluate(() => window.__ready)
  return page
}

if (stillsAt) {
  const dir = join(ROOT, 'out/stills'); mkdirSync(dir, { recursive: true })
  const page = await open()
  for (const t of stillsAt) {
    await page.evaluate((s) => window.__seek(s), t)
    await page.screenshot({ path: join(dir, `t${String(t).replace('.', '_').padStart(5, '0')}.png`) })
  }
} else {
  const dir = join(ROOT, 'out/frames')
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
  const total = Math.round(DURATION * FPS)
  let next = 0, done = 0
  const t0 = Date.now()
  const worker = async () => {
    const page = await open()
    for (;;) {
      const i = next++
      if (i >= total) break
      await page.evaluate((s) => window.__seek(s), i / FPS)
      await page.screenshot({ path: join(dir, `f${String(i).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 94 })
      if (++done % 100 === 0) console.log(`${done}/${total} frames, ${((Date.now() - t0) / 1000).toFixed(0)}s`)
    }
  }
  await Promise.all(Array.from({ length: WORKERS }, worker))
  console.log(`rendered ${total} frames in ${((Date.now() - t0) / 1000).toFixed(0)}s`)
}
await browser.close()
server.close()
