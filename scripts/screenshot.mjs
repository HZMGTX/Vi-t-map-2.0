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
import { spawnSync } from 'node:child_process'

/**
 * Node's fetch ignores HTTPS_PROXY unless NODE_USE_ENV_PROXY is set, and the
 * variable is read when the global dispatcher is first built — too late to set
 * from inside the process. Re-exec once with it in place so that, in proxied
 * environments, the bridge reaches hosts that are only routable via the proxy.
 */
if (process.env.HTTPS_PROXY && process.env.NODE_USE_ENV_PROXY !== '1') {
  const result = spawnSync(process.execPath, [...process.argv.slice(1)], {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
  })
  process.exit(result.status ?? 1)
}

const BASE = process.argv[2] ?? 'http://localhost:4173/'
const OUT = process.argv[3] ?? 'screenshots'
const CHROME = process.env.CHROMIUM_PATH ?? '/opt/pw-browsers/chromium'
const USE_BRIDGE = process.env.SCREENSHOT_NO_BRIDGE !== '1'

mkdirSync(OUT, { recursive: true })

/**
 * Response cache, shared across every shot.
 *
 * The script takes the same screenshots at several viewports, which would
 * otherwise re-request identical tiles and identical search queries and get
 * rate-limited. Caching by URL keeps the run to one fetch per resource.
 */
const cache = new Map()

/** Replay a page request through Node, which can reach the network. */
async function bridge(route, request) {
  const url = request.url()
  if (url.startsWith('http://localhost') || url.startsWith('http://127.0.0.1')) {
    return route.continue()
  }

  const cached = cache.get(url)
  if (cached) return route.fulfill(cached)

  try {
    // Send a minimal, clean header set rather than replaying the browser's.
    // Forwarding Origin/Referer/Sec-Fetch-* makes public API servers such as
    // Valhalla treat the call as cross-site browser traffic and return 503.
    const outgoing = {
      accept: request.headers()['accept'] ?? '*/*',
      // OSM's tile policy requires an identifying User-Agent.
      'user-agent': 'VietMap2.0-dev-screenshot/0.1 (+local development)',
    }
    const contentType = request.headers()['content-type']
    if (contentType) outgoing['content-type'] = contentType

    // Container egress can intermittently return "upstream connect error" 5xx
    // for requests that succeed on a retry, so don't let one blip blank the map.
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

    if (!res.ok) console.log(`   bridge ${res.status} ${url.slice(0, 90)}`)

    const fulfilled = { status: res.status, headers, body }
    // Only cache successes; a transient 5xx must not be pinned for the run.
    if (res.ok) cache.set(url, fulfilled)
    await route.fulfill(fulfilled)
  } catch (err) {
    console.log(`   bridge ERR ${url.slice(0, 90)} :: ${String(err).slice(0, 80)}`)
    await route.abort()
  }
}

const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })

async function shoot(name, { width, height, theme, steps, keepOnboarding = false }) {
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

  // The first-run guide covers the map, so dismiss it unless this shot is
  // specifically of the guide.
  if (!keepOnboarding) {
    const close = page.locator('[data-testid=onboarding-close]')
    if (await close.count()) {
      await close.click()
      await page.waitForTimeout(400)
    }
  }

  // Let tiles settle; MapLibre paints progressively.
  await page.waitForTimeout(6000)

  // The theme control cycles auto -> day -> night -> auto. Leaving it on auto
  // would make these shots depend on the time of day in Vietnam, so pin it.
  // It now lives in the menu rather than on the map.
  if (!keepOnboarding) {
    const clicks = theme === 'night' ? 2 : 1
    await page.locator('[data-testid=menu-button]').click()
    await page.waitForTimeout(400)
    for (let i = 0; i < clicks; i++) {
      await page.locator('[data-testid=menu-theme]').click()
      await page.waitForTimeout(250)
    }
    await page.locator('[data-testid=menu-sheet] button[aria-label]').first().click()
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

// Full routing flow: search → directions → route preview → start guidance.
async function searchAndPick(page, query) {
  await page.locator('[data-testid=search-input]').fill(query)
  await page.waitForTimeout(3500)
  const first = page.locator('[data-testid=search-results] li button').first()
  if (await first.count()) {
    await first.click()
    await page.waitForTimeout(3000)
  }
}

await shoot('04-route-preview', {
  width: 1280,
  height: 800,
  theme: 'day',
  steps: async (page) => {
    await searchAndPick(page, 'Ben Thanh')
    await page.locator('[data-testid=directions-button]').click()
    await page.waitForTimeout(6000)

    const options = await page.locator('[data-testid=route-preview] li').allTextContents()
    console.log('   route options:', options.map((o) => o.replace(/\s+/g, ' ').trim()).join(' || ') || '(none)')
  },
})

await shoot('05-navigating', {
  width: 1280,
  height: 800,
  theme: 'day',
  steps: async (page) => {
    await searchAndPick(page, 'Ben Thanh')
    await page.locator('[data-testid=directions-button]').click()
    await page.waitForTimeout(6000)

    // Motorbike is the profile that matters most in Vietnam — exercise it.
    const motorbike = page.locator('[data-testid=profile-motorbike]')
    if (await motorbike.count()) {
      await motorbike.click()
      await page.waitForTimeout(5000)
    }

    const start = page.locator('[data-testid=start-navigation]')
    if (await start.count()) {
      await start.click()
      await page.waitForTimeout(4000)
    }
    const banner = page.locator('[data-testid=guidance-banner]')
    if (await banner.count()) {
      console.log('   guidance banner:', (await banner.textContent())?.replace(/\s+/g, ' ').trim())
    }
  },
})

await shoot('06-map-night', { width: 1280, height: 800, theme: 'night' })

// Car Mode at the two common Vietnamese head-unit resolutions.
async function intoCarMode(page) {
  await searchAndPick(page, 'Ben Thanh')
  await page.locator('[data-testid=directions-button]').click()
  await page.waitForTimeout(6000)
  const start = page.locator('[data-testid=start-navigation]')
  if (await start.count()) {
    await start.click()
    await page.waitForTimeout(4000)
  }
}

await shoot('07-car-mode-1024x600', {
  width: 1024,
  height: 600,
  theme: 'day',
  steps: async (page) => {
    await intoCarMode(page)
    const car = page.locator('[data-testid=car-mode]')
    console.log('   car mode present:', await car.count())
  },
})

await shoot('08-car-mode-night-1280x720', {
  width: 1280,
  height: 720,
  theme: 'night',
  steps: intoCarMode,
})

await shoot('09-hud-mirror', {
  width: 1024,
  height: 600,
  theme: 'night',
  steps: async (page) => {
    await intoCarMode(page)
    const hud = page.locator('[data-testid=car-hud]')
    if (await hud.count()) {
      await hud.click()
      await page.waitForTimeout(1500)
    }
    console.log('   hud present:', await page.locator('[data-testid=hud-mirror]').count())
  },
})

await shoot('10-offline-manager', {
  width: 1280,
  height: 800,
  theme: 'day',
  steps: async (page) => {
    // Offline maps now live behind the menu rather than a bare icon.
    await page.locator('[data-testid=menu-button]').click()
    await page.waitForTimeout(500)
    await page.locator('[data-testid=menu-offline]').click()
    await page.waitForTimeout(2000)
    const sheet = page.locator('[data-testid=offline-sheet]')
    console.log(
      '   offline regions:',
      (await sheet.textContent())?.replace(/\s+/g, ' ').slice(0, 160),
    )
  },
})

// 3D buildings: zoom right down onto District 1 and tilt.
async function zoomToBuildings(page, pitchClicks) {
  await page.evaluate(() => {
    // Drive the map directly to a dense block so the shot is deterministic.
    const el = document.querySelector('[data-testid=map-canvas]')
    const map = el && el._vmMap
    if (map) map.jumpTo({ center: [106.7009, 10.7769], zoom: 17 })
  })
  // Tilt moved into the menu too; open once and click the row repeatedly.
  await page.locator('[data-testid=menu-button]').click()
  await page.waitForTimeout(500)
  for (let i = 0; i < pitchClicks; i++) {
    await page.locator('[data-testid=menu-tilt]').click()
    await page.waitForTimeout(400)
  }
  await page.locator('[data-testid=menu-sheet] button[aria-label]').first().click()
  await page.waitForTimeout(7000)
}

await shoot('11-3d-buildings-day', {
  width: 1280,
  height: 800,
  theme: 'day',
  steps: (page) => zoomToBuildings(page, 2),
})

await shoot('12-3d-buildings-night', {
  width: 1280,
  height: 800,
  theme: 'night',
  steps: (page) => zoomToBuildings(page, 2),
})

await shoot('13-phone-390x844', { width: 390, height: 844, theme: 'day' })

// First-run guide and the menu that replaced the icon column.
await shoot('14-onboarding', {
  width: 390,
  height: 844,
  theme: 'day',
  keepOnboarding: true,
  steps: async (page) => {
    const guide = page.locator('[data-testid=onboarding]')
    console.log('   onboarding shown:', await guide.count())
  },
})

// Tap a building and inspect it.
await shoot('16-building-view', {
  width: 1280,
  height: 800,
  theme: 'day',
  steps: async (page) => {
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid=map-canvas]')
      const map = el && el._vmMap
      if (map) map.jumpTo({ center: [106.7009, 10.7769], zoom: 17.5, pitch: 55 })
    })
    await page.waitForTimeout(7000)
    // Click around the centre until a building is hit.
    const box = await page.locator('[data-testid=map-canvas]').boundingBox()
    for (const [dx, dy] of [
      [0, 0],
      [-80, 40],
      [90, -60],
      [40, 120],
    ]) {
      await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy)
      await page.waitForTimeout(2500)
      if (await page.locator('[data-testid=building-card]').count()) break
    }
    const card = page.locator('[data-testid=building-card]')
    console.log(
      '   building card:',
      (await card.count()) ? (await card.textContent())?.replace(/\s+/g, ' ').slice(0, 160) : '(no building hit)',
    )
    await page.waitForTimeout(3000)
  },
})

await shoot('15-menu', {
  width: 390,
  height: 844,
  theme: 'day',
  steps: async (page) => {
    await page.locator('[data-testid=menu-button]').click()
    await page.waitForTimeout(1200)
    const menu = page.locator('[data-testid=menu-sheet]')
    console.log('   menu:', (await menu.textContent())?.replace(/\s+/g, ' ').slice(0, 220))
  },
})

await browser.close()
console.log('\nDone.')
