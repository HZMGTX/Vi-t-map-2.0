#!/usr/bin/env node
/**
 * Drives the data-source UI in a real browser.
 *
 * The interesting case is the degradation path: with a bogus Google key the
 * session request really does get refused, so this exercises resolveStyle's
 * fallback against Google's live API rather than a stub. Run it against a
 * `vite preview` of a production build:
 *
 *   node scripts/verify-sources.mjs http://127.0.0.1:4173/
 */
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

// Node's fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY is set, and it is
// read when the global dispatcher is first built — too late to set from inside
// the process. Re-exec once with it in place.
if (process.env.HTTPS_PROXY && process.env.NODE_USE_ENV_PROXY !== '1') {
  const r = spawnSync(process.execPath, [...process.argv.slice(1)], {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
  })
  process.exit(r.status ?? 1)
}

const BASE = process.argv[2] ?? 'http://localhost:4173/'
const OUT = process.argv[3] ?? 'screenshots'
mkdirSync(OUT, { recursive: true })

/**
 * Replay page requests through Node, which can reach the network in sandboxed
 * containers where Chromium's own proxy stack cannot.
 */
const cache = new Map()
async function bridge(route, request) {
  const url = request.url()
  if (url.startsWith('http://localhost') || url.startsWith('http://127.0.0.1')) {
    return route.continue()
  }
  const cached = cache.get(url)
  if (cached) return route.fulfill(cached)
  try {
    const outgoing = {
      accept: request.headers()['accept'] ?? '*/*',
      'user-agent': 'VietMap2.0-dev-verify/0.1 (+local development)',
    }
    for (const h of ['content-type', 'x-goog-api-key', 'x-goog-fieldmask']) {
      const v = request.headers()[h]
      if (v) outgoing[h] = v
    }
    let res
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await fetch(url, {
        method: request.method(),
        headers: outgoing,
        body: ['GET', 'HEAD'].includes(request.method()) ? undefined : request.postDataBuffer(),
      })
      if (res.status < 500) break
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt))
    }
    const body = Buffer.from(await res.arrayBuffer())
    const headers = Object.fromEntries(res.headers.entries())
    // Body is already decoded; leaving these on would corrupt the response.
    delete headers['content-encoding']
    delete headers['content-length']
    headers['access-control-allow-origin'] = '*'
    const fulfilled = { status: res.status, headers, body }
    if (res.ok) cache.set(url, fulfilled)
    await route.fulfill(fulfilled)
  } catch (err) {
    console.log(`   bridge ERR ${url.slice(0, 80)} :: ${String(err).slice(0, 60)}`)
    await route.abort()
  }
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium',
  args: ['--no-sandbox'],
})
const ctx = await browser.newContext({
  viewport: { width: 430, height: 900 },
  locale: 'vi-VN',
  geolocation: { latitude: 10.7769, longitude: 106.7009 },
  permissions: ['geolocation'],
  deviceScaleFactor: 2,
})
const page = await ctx.newPage()
await page.route('**/*', bridge)

const problems = []
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))

const googleCalls = []
page.on('request', (r) => {
  const u = r.url()
  if (u.includes('googleapis.com') || u.includes('google.com/maps')) {
    googleCalls.push(u.split('?')[0])
  }
})

await page.goto(BASE, { waitUntil: 'load' })
const close = page.locator('[data-testid=onboarding-close]')
if (await close.count()) await close.first().click()
await page.waitForTimeout(3500)

// --- 1. no key at all: the map must still render, via the open fallback -----
const painted = await page.evaluate(() => {
  const map = document.querySelector('[data-testid=map-canvas]')?._vmMap
  if (!map) return null
  return { loaded: map.isStyleLoaded(), sources: Object.keys(map.getStyle().sources) }
})
console.log('1. no key       → map:', JSON.stringify(painted))
console.log('   tile banner  :', await page.locator('[data-testid=tile-error-banner]').count())

// --- 2. the data-sources sheet ---------------------------------------------
await page.locator('[data-testid=menu-button]').click()
await page.waitForTimeout(300)
const menuRow = await page.locator('[data-testid=menu-sources]').textContent()
console.log('2. menu row     :', menuRow?.replace(/\s+/g, ' ').trim())
await page.locator('[data-testid=menu-sources]').click()
await page.waitForTimeout(400)
console.log('   sheet open   :', await page.locator('[data-testid=sources-sheet]').count())
const googleRow = await page.locator('[data-testid=sources-map-google]').textContent()
console.log('   google row   :', googleRow?.replace(/\s+/g, ' ').trim())
console.log('   google gated :', await page.locator('[data-testid=sources-map-google]').isDisabled())
await page.screenshot({ path: join(OUT, 'sources-sheet.png') })

// --- 3. a bogus Google key: exercises the real refusal + fallback -----------
await page.locator('[data-testid=key-input-google]').fill('AIzaSyBogusKeyForVerification_000000')
await page.locator('[data-testid=key-save-google]').click()
await page.waitForTimeout(4000)
console.log('3. bogus key    → google calls:', [...new Set(googleCalls)].join(' | ') || '(none)')
console.log('   tile banner  :', await page.locator('[data-testid=tile-error-banner]').count())
const bannerText = await page
  .locator('[data-testid=tile-error-banner]')
  .textContent()
  .catch(() => null)
console.log('   banner text  :', bannerText?.slice(0, 90))
const after = await page.evaluate(() => {
  const map = document.querySelector('[data-testid=map-canvas]')?._vmMap
  if (!map) return null
  return { loaded: map.isStyleLoaded(), sources: Object.keys(map.getStyle().sources) }
})
console.log('   map after    :', JSON.stringify(after))
console.log('4. satellite row enabled:', await page.locator('[data-testid=sources-variant-satellite]').isEnabled())
await page.screenshot({ path: join(OUT, 'sources-badkey.png') })

// --- 5. tap a building: the card, and Street View with a refused key --------
// The panel must collapse to "no photo here" rather than show a broken image.
await page.locator('[data-testid=sources-sheet] button[aria-label]').first().click()
await page.waitForTimeout(300)
await page.evaluate(() => {
  const map = document.querySelector('[data-testid=map-canvas]')?._vmMap
  map?.jumpTo({ center: [106.6906, 10.7891], zoom: 18, pitch: 55 })
})
await page.waitForTimeout(4000)

// Ask the map where a building actually is rather than guessing at a
// coordinate — otherwise a tap into a courtyard reads as "no card" and the
// check silently passes for the wrong reason.
const layerState = await page.evaluate(() => {
  const map = document.querySelector('[data-testid=map-canvas]')?._vmMap
  if (!map) return null
  return {
    hasLayer: !!map.getLayer('vm-buildings-3d'),
    styleLoaded: map.isStyleLoaded(),
    zoom: +map.getZoom().toFixed(1),
    // Whether the vector source has building data here at all, independent of
    // whether our extrusion layer survived the style swap.
    sourceFeatures: map.querySourceFeatures('openmaptiles', { sourceLayer: 'building' }).length,
  }
})
console.log('   layer state  :', JSON.stringify(layerState))

const hit = await page.evaluate(() => {
  const map = document.querySelector('[data-testid=map-canvas]')?._vmMap
  if (!map || !map.getLayer('vm-buildings-3d')) return null
  const features = map.queryRenderedFeatures({ layers: ['vm-buildings-3d'] })
  if (features.length === 0) return { x: null, y: null, total: 0 }
  const canvas = map.getCanvas()
  // Walk in from the edges of the viewport until a point lands on a building.
  for (let fx = 0.3; fx <= 0.7; fx += 0.05) {
    for (let fy = 0.3; fy <= 0.7; fy += 0.05) {
      const pt = { x: canvas.clientWidth * fx, y: canvas.clientHeight * fy }
      if (map.queryRenderedFeatures(pt, { layers: ['vm-buildings-3d'] }).length > 0) {
        return { x: pt.x, y: pt.y, total: features.length }
      }
    }
  }
  return { x: null, y: null, total: features.length }
})
console.log('   buildings rendered:', hit?.total ?? 0, 'hit point:', hit?.x, hit?.y)

const box = await page.locator('[data-testid=map-canvas]').boundingBox()
if (hit?.x != null) await page.mouse.click(box.x + hit.x, box.y + hit.y)
await page.waitForTimeout(3500)
console.log('5. building card:', await page.locator('[data-testid=building-card]').count())
console.log('   sv photo     :', await page.locator('[data-testid=street-view]').count())
console.log('   sv "none"    :', await page.locator('[data-testid=street-view-none]').count())
const cardText = await page
  .locator('[data-testid=building-card]')
  .textContent()
  .catch(() => '')
console.log('   card text    :', cardText?.replace(/\s+/g, ' ').trim().slice(0, 140))
await page.screenshot({ path: join(OUT, 'sources-building.png') })

console.log('\nproblems:', problems.length ? problems : 'none')
await browser.close()
