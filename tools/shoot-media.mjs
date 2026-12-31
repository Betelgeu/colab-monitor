#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import { extname, join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const MEDIA_DIR = join(ROOT, 'media')
const CHROME = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
].find((p) => existsSync(p))

if (!CHROME) {
  console.error('No Chrome/Chromium/Edge executable found.')
  process.exit(1)
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
}

mkdirSync(MEDIA_DIR, { recursive: true })
const profileDir = mkdtempSync(join(os.tmpdir(), 'colab-monitor-chrome-'))

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0]
  const safeRel = urlPath.replace(/^\/+/, '')
  const filePath = resolve(ROOT, safeRel)
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }
  try {
    const body = readFileSync(filePath)
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end('Not found')
  }
})

await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
const { port } = server.address()
const base = `http://127.0.0.1:${port}`

const chrome = spawn(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--force-prefers-reduced-motion',
  '--remote-debugging-port=0',
  `--user-data-dir=${profileDir}`,
  'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] })

let wsUrl = ''
const readyPromise = new Promise((resolveReady, rejectReady) => {
  const timer = setTimeout(() => rejectReady(new Error('Chrome CDP startup timeout')), 10000)
  chrome.stderr.on('data', (chunk) => {
    const m = chunk.toString().match(/DevTools listening on (ws:\/\/[^\s]+)/)
    if (m && !wsUrl) {
      wsUrl = m[1]
      clearTimeout(timer)
      resolveReady(wsUrl)
    }
  })
  chrome.on('exit', (code) => {
    if (!wsUrl) {
      clearTimeout(timer)
      rejectReady(new Error(`Chrome exited early: ${code}`))
    }
  })
})

class CdpClient {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.listeners = new Map()
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString())
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) rej(new Error(msg.error.message))
        else res(msg.result)
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params)
      }
    })
  }
  send(method, params = {}) {
    return new Promise((res, rej) => {
      const id = ++this.id
      this.pending.set(id, { res, rej })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  once(method) {
    return new Promise((res) => {
      const arr = this.listeners.get(method) || []
      const fn = (params) => {
        this.listeners.set(method, (this.listeners.get(method) || []).filter((x) => x !== fn))
        res(params)
      }
      arr.push(fn)
      this.listeners.set(method, arr)
    })
  }
}

try {
  await readyPromise
  const debugPort = new URL(wsUrl).port
  const targets = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
  const pageTarget = targets.find((t) => t.type === 'page')
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl)
  await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j) })
  const cdp = new CdpClient(ws)
  await cdp.send('Page.enable')

  async function shoot(page, outName, width, height, scale = 1, transparent = false) {
    const outFile = join(MEDIA_DIR, outName)
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: scale,
      mobile: false
    })
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
      color: transparent ? { r: 0, g: 0, b: 0, a: 0 } : { r: 255, g: 255, b: 255, a: 1 }
    })
    const loaded = cdp.once('Page.loadEventFired')
    await cdp.send('Page.navigate', { url: `${base}/tools/preview/${page}` })
    await loaded
    await new Promise((r) => setTimeout(r, 250))
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(outFile, Buffer.from(shot.data, 'base64'))
    const kb = Math.round(statSync(outFile).size / 1024)
    console.log(`✓ ${outName} (${width * scale}x${height * scale}, ${kb} KB)`)
  }

  await shoot('icon.html', 'icon.png', 512, 512, 1, true)
  await shoot('cover.html', 'cover.png', 1600, 1000, 1, false)
  await shoot('screenshot.html?theme=dark&scene=overview', 'screenshot-dark.png', 1280, 800, 2, false)
  await shoot('screenshot.html?theme=light&scene=overview', 'screenshot-light.png', 1280, 800, 2, false)
  await shoot('screenshot.html?theme=dark&scene=trends', 'screenshot-trends.png', 1280, 800, 2, false)

  // Live 380px sidebar shots for README (zh-CN & en)
  await shoot('panel-shot.html?lang=zh-CN&theme=light&state=idle', 'zh-state-idle.png', 380, 710, 2, false)
  await shoot('panel-shot.html?lang=zh-CN&theme=light&state=launching', 'zh-state-launching.png', 380, 748, 2, false)
  await shoot('panel-shot.html?lang=zh-CN&theme=light&state=connected', 'zh-main-light.png', 380, 732, 2, false)
  await shoot('panel-shot.html?lang=zh-CN&theme=dark&state=connected', 'zh-main-dark.png', 380, 732, 2, false)
  await shoot('panel-shot.html?lang=zh-CN&theme=light&state=connected&overlay=reorder', 'zh-reorder.png', 380, 732, 2, false)
  await shoot('panel-shot.html?lang=zh-CN&theme=light&state=connected&overlay=settings&logs=1', 'zh-settings.png', 380, 740, 2, false)

  await shoot('panel-shot.html?lang=en&theme=light&state=idle', 'en-state-idle.png', 380, 710, 2, false)
  await shoot('panel-shot.html?lang=en&theme=light&state=launching', 'en-state-launching.png', 380, 748, 2, false)
  await shoot('panel-shot.html?lang=en&theme=light&state=connected', 'en-main-light.png', 380, 732, 2, false)
  await shoot('panel-shot.html?lang=en&theme=dark&state=connected', 'en-main-dark.png', 380, 732, 2, false)
  await shoot('panel-shot.html?lang=en&theme=light&state=connected&overlay=reorder', 'en-reorder.png', 380, 732, 2, false)
  await shoot('panel-shot.html?lang=en&theme=light&state=connected&overlay=settings&logs=1', 'en-settings.png', 380, 740, 2, false)
  ws.close()
} finally {
  chrome.kill('SIGKILL')
  server.close()
  rmSync(profileDir, { recursive: true, force: true })
}
