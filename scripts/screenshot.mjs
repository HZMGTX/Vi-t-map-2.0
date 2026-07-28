#!/usr/bin/env node
/**
 * Drives the built app in Chromium and captures screenshots of the real UI.
 *
 * Why the request bridge: in sandboxed/CI containers whose egress is a
 * CONNECT-only forward proxy, Chromium's own proxy stack is frequently unable
 * to reach the outside world even though Node can. Rather than stub the map and
 * search services — which would make the screenshots meaningless — every
 * non-local request is replayed through Node's fetch and fulfilled back into the
 * page. The app therefore renders genuine OpenStreetMap tiles and genuine Photon
 * search results.
 *
 * Set SCREENSHOT_NO_BRIDGE=1 to disable the bridge on a normal network.
 *
 *   node scripts/screenshot.mjs [baseUrl] [outDir]
 */

import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.argv[2] ?? 'http://localhost:4173/'
const OUT = process.argv[3] ?? 'screenshots'
const CHROME = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium'
const USE_BRIDGE = process.env.SCREENSHOT_NO_BRIDGE !== '1'

mkdirSync(OUT, { recursive: true })

/** Replay a page request through Node, which can reach the network. */
async function bridge(route, request) {
  const url = request.url()
  if (url.startsWith('http://localhost') || url.startsWith('http://127.0.0.1')) {
    return route.continue()
  }
  try {
    const outgoing = { ...request.headers() }
    // These are connection-scoped and must not be replayed.
    for (const h of ['host', 'connection', 'content-length', 'accept-encoding']) {
      delete outgoing[h]
    }
    // OSM's tile policy requires an identifying User-Agent and rejects requests
    // that look like anonymous scrapers.
    outgoing['user-agent'] = 'VietMap2.0-dev-screenshot/0.1 (+local development)'

    const res = await fetch(url, {
      method: request.method(),
      headers: outgoing,
      body: ['GET', 'HEAD'].includes(request.method()) ? undefined : request.postDataBuffer(),
    })
    const body = Buffer.from(await res.arrayBuffer())
    const headers = Object.fromEntries(res.headers.entries())
    // Body is already decoded; leaving these on would corrupt the response.
    delete headers['content-encoding']
    delete headers['content-length']
    headers['access-control-allow-origin'] = '*'

    if (!res.ok) console.log(`   bridge ${res.status} ${url.slice(0, 90)}`)
    await route.fulfill({ status: res.status, headers, body })
  } catch (err) {
    console.log(`   bridge ERR ${url.slice(0, 90)} :: ${String(err).slice(0, 80)}`)
    await route.abort()
  }
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })

async function shoot(name, { width, height, theme, steps }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    locale: 'vi-VN',
    geolocation: { latitude: 10.7769, longitude: 106.7009 },
    permissions: ['geolocation'],
    deviceScaleFactor: 2,
  })
  const page = await ctx.newPage()
  if (USE_BRIDGE) await page.route('**/*', bridge)

  const problems = []
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`))

  await page.goto(BASE, { waitUntil: 'load' })
  // Let tiles settle; MapLibre paints progressively.
  await page.waitForTimeout(6000)

  if (theme === 'night') {
    // auto -> day -> night
    await page.locator('[data-testid=theme-button]').click()
    await page.locator('[data-testid=theme-button]').click()
    await page.waitForTimeout(4000)
  }

  if (steps) await steps(page)

  const file = join(OUT, `${name}.png`)
  await page.screenshot({ path: file })
  console.log(`✓ ${file}${problems.length ? `  (${problems.length} page errors)` : ''}`)
  problems.slice(0, 3).forEach((p) => console.log('   !', p))

  await ctx.close()
  return page
}

await shoot('01-map-day', { width: 1280, height: 800, theme: 'day' })

await shoot('02-search', {
  width: 1280,
  height: 800,
  theme: 'day',
  steps: async (page) => {
    await page.locator('[data-testid=search-input]').fill('Ben Thanh')
    await page.waitForTimeout(3500)
    const rows = await page.locator('[data-testid=search-results] li').allTextContents()
    console.log('   search results:', rows.slice(0, 3).map((r) => r.trim()).join(' | ') || '(none)')
  },
})

await shoot('03-place-card', {
  width: 1280,
  height: 800,
  theme: 'day',
  steps: async (page) => {
    await page.locator('[data-testid=search-input]').fill('Ben Thanh')
    await page.waitForTimeout(3500)
    const first = page.locator('[data-testid=search-results] li button').first()
    if (await first.count()) {
      await first.click()
      await page.waitForTimeout(4000)
    }
  },
})

await shoot('04-map-night', { width: 1280, height: 800, theme: 'night' })

// Car head-unit resolutions — proof the layout survives a real dashboard screen.
await shoot('05-headunit-1024x600', { width: 1024, height: 600, theme: 'day' })
await shoot('06-phone-390x844', { width: 390, height: 844, theme: 'day' })

await browser.close()
console.log('\nDone.')
