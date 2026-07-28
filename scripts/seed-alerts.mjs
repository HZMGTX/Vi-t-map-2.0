#!/usr/bin/env node
/**
 * Seeds the driver-alert database from OpenStreetMap via Overpass.
 *
 * Run offline, not at app runtime. Output goes to public/data/alerts.vn.json.
 *
 *   node scripts/seed-alerts.mjs [outFile]
 *
 * Two practical notes about Overpass, both learned the hard way:
 *  - It returns 406 Not Acceptable without a User-Agent header.
 *  - overpass-api.de is frequently unreachable from CI/container networks;
 *    overpass.kumi.systems is used first and the main instance is the fallback.
 *
 * On coverage, stated plainly: OSM holds roughly 46 speed cameras for the whole
 * of Vietnam, against the ~3,000 a commercial product like VietMap Live
 * advertises. This seed is a floor, not parity. The alert system is built to
 * merge four sources — this OSM seed, in-app community reports, CSV/GeoJSON
 * import, and a commercial provider — and every alert carries its provenance so
 * the UI can be honest about where a warning came from.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { spawnSync } from 'node:child_process'

// Node's fetch ignores HTTPS_PROXY unless this is set before the global
// dispatcher is built, which is too late to do from inside the process.
if (process.env.HTTPS_PROXY && process.env.NODE_USE_ENV_PROXY !== '1') {
  const r = spawnSync(process.execPath, [...process.argv.slice(1)], {
    stdio: 'inherit',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' },
  })
  process.exit(r.status ?? 1)
}

const OUT = process.argv[2] ?? 'public/data/alerts.vn.json'

const ENDPOINTS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]

const UA = 'VietMap2.0/0.1 (OSM alert seed; https://github.com/HZMGTX/Vi-t-map-2.0)'

const PER_REQUEST_TIMEOUT_MS = Number(process.env.SEED_TIMEOUT_MS ?? 90_000)

async function overpass(query, label) {
  let lastError = null

  for (const endpoint of ENDPOINTS) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'User-Agent': UA,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ data: query }),
          // Country-wide queries can hang for minutes on a loaded instance.
          // Bounding each attempt keeps one slow layer from stalling the seed;
          // a failed layer is skipped and reported, not fatal.
          signal: AbortSignal.timeout(PER_REQUEST_TIMEOUT_MS),
        })

        if (!res.ok) {
          lastError = `${endpoint} HTTP ${res.status}`
          await sleep(2000 * (attempt + 1))
          continue
        }

        const text = await res.text()
        // Overpass reports runtime errors (usually "server too busy") inside a
        // 200 HTML response rather than a non-2xx status.
        if (text.trimStart().startsWith('<')) {
          lastError = `${endpoint} returned an Overpass runtime error`
          await sleep(4000 * (attempt + 1))
          continue
        }

        const json = JSON.parse(text)
        console.log(`  ${label}: ${json.elements?.length ?? 0} elements from ${host(endpoint)}`)
        return json.elements ?? []
      } catch (err) {
        lastError = `${endpoint} ${String(err).slice(0, 80)}`
        await sleep(2000 * (attempt + 1))
      }
    }
  }

  console.warn(`  ${label}: FAILED (${lastError})`)
  return []
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const host = (u) => new URL(u).host

const AREA = 'area["ISO3166-1"="VN"][admin_level=2]->.vn;'

const QUERIES = {
  speed_camera: `[out:json][timeout:180];${AREA}node["highway"="speed_camera"](area.vn);out body;`,

  // Enforcement relations carry the enforced limit and direction, which is
  // richer than a bare camera node.
  enforcement: `[out:json][timeout:180];${AREA}relation["type"="enforcement"](area.vn);out body geom;`,

  // Only true level crossings: generic railway=crossing is a footpath crossing
  // and is not a driving hazard.
  railway_crossing: `[out:json][timeout:80];${AREA}node["railway"="level_crossing"](area.vn);out body;`,

  // Restricted to significant roads: every tunnel in the country would be far
  // more data than a phone should carry, and small ones are not hazards.
  // `out center` rather than `geom` keeps the payload to one point per way.
  tunnel: `[out:json][timeout:80];${AREA}way["tunnel"="yes"]["highway"~"^(motorway|trunk|primary)$"](area.vn);out center;`,

  // Speed limits on the highest road classes only. Including primary roads
  // pushed this into tens of thousands of ways and timed the query out.
  speed_limit: `[out:json][timeout:80];${AREA}way["maxspeed"]["highway"~"^(motorway|trunk)$"](area.vn);out center;`,
}

function centroid(geometry) {
  if (!Array.isArray(geometry) || geometry.length === 0) return null
  let lat = 0
  let lon = 0
  for (const p of geometry) {
    lat += p.lat
    lon += p.lon
  }
  return { lat: lat / geometry.length, lng: lon / geometry.length }
}

function parseMaxspeed(value) {
  if (!value) return null
  const n = Number.parseInt(String(value), 10)
  return Number.isFinite(n) && n > 0 && n <= 130 ? n : null
}

/** Cluster near-identical points so one physical camera yields one alert. */
function dedupe(alerts, radiusMeters = 35) {
  const kept = []
  const seen = new Map()

  for (const a of alerts) {
    // ~35 m at Vietnam's latitudes; a coarse grid is enough for clustering.
    const key = `${a.kind}:${a.position.lat.toFixed(3)}:${a.position.lng.toFixed(3)}`
    const bucket = seen.get(key)
    if (bucket) {
      const near = bucket.find(
        (b) =>
          Math.abs(b.position.lat - a.position.lat) < radiusMeters / 111_000 &&
          Math.abs(b.position.lng - a.position.lng) < radiusMeters / 109_000,
      )
      if (near) continue
      bucket.push(a)
    } else {
      seen.set(key, [a])
    }
    kept.push(a)
  }

  return kept
}

/**
 * Load whatever the previous run produced, so a layer whose query fails today
 * can fall back to yesterday's data.
 *
 * Overpass is a shared free service and any single query can time out. Without
 * this, one flaky request silently ships a database with, say, three speed
 * cameras instead of fifty — a quiet regression in exactly the data drivers
 * rely on. Losing a layer must be loud and non-destructive.
 */
function loadPrevious(path) {
  if (!existsSync(path)) return new Map()
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'))
    const byKind = new Map()

    const push = (alert) => {
      if (!byKind.has(alert.kind)) byKind.set(alert.kind, [])
      byKind.get(alert.kind).push(alert)
    }

    if (Array.isArray(data.rows)) {
      for (const r of data.rows) {
        push({
          id: r[0],
          kind: data.kinds[r[1]],
          position: { lat: r[2], lng: r[3] },
          bearing: r[4],
          speedLimitKph: r[5],
          source: data.sources[r[6]],
          confidence: r[7],
          name: r[8] ?? null,
          updatedAt: Date.parse(data.generatedAt ?? '') || Date.now(),
        })
      }
    } else if (Array.isArray(data.alerts)) {
      for (const a of data.alerts) push(a)
    }

    return byKind
  } catch {
    return new Map()
  }
}

async function main() {
  console.log('Seeding Vietnam driver alerts from OpenStreetMap...\n')
  const previous = loadPrevious(OUT)
  const alerts = []
  const degraded = []

  // --- speed cameras ------------------------------------------------------
  for (const el of await overpass(QUERIES.speed_camera, 'speed cameras')) {
    if (typeof el.lat !== 'number') continue
    alerts.push({
      id: `osm:node:${el.id}`,
      kind: 'speed_camera',
      position: { lat: el.lat, lng: el.lon },
      bearing: parseFloat(el.tags?.direction) || null,
      speedLimitKph: parseMaxspeed(el.tags?.maxspeed),
      name: el.tags?.name ?? null,
      source: 'osm',
      // OSM data is community-verified but unevenly maintained.
      confidence: 0.75,
      updatedAt: Date.now(),
    })
  }

  // --- enforcement zones --------------------------------------------------
  for (const el of await overpass(QUERIES.enforcement, 'enforcement zones')) {
    const members = el.members ?? []
    const device = members.find((m) => m.role === 'device')
    const position =
      device && typeof device.lat === 'number'
        ? { lat: device.lat, lng: device.lon }
        : centroid(members.flatMap((m) => m.geometry ?? []))
    if (!position) continue

    alerts.push({
      id: `osm:rel:${el.id}`,
      kind: el.tags?.enforcement === 'traffic_signals' ? 'red_light_camera' : 'speed_camera',
      position,
      bearing: null,
      speedLimitKph: parseMaxspeed(el.tags?.maxspeed),
      name: el.tags?.name ?? null,
      source: 'osm',
      // An enforcement relation states intent explicitly, so it's stronger
      // evidence than a lone camera node.
      confidence: 0.85,
      updatedAt: Date.now(),
    })
  }

  // --- railway crossings ---------------------------------------------------
  for (const el of await overpass(QUERIES.railway_crossing, 'railway crossings')) {
    if (typeof el.lat !== 'number') continue
    alerts.push({
      id: `osm:node:${el.id}`,
      kind: 'railway_crossing',
      position: { lat: el.lat, lng: el.lon },
      bearing: null,
      speedLimitKph: null,
      name: el.tags?.name ?? null,
      source: 'osm',
      confidence: 0.9,
      updatedAt: Date.now(),
    })
  }

  // --- tunnels -------------------------------------------------------------
  for (const el of await overpass(QUERIES.tunnel, 'tunnels')) {
    // `out center` gives one representative point per way.
    const start = el.center ?? el.geometry?.[0]
    if (!start) continue
    alerts.push({
      id: `osm:way:${el.id}`,
      kind: 'tunnel',
      position: { lat: start.lat, lng: start.lon },
      bearing: null,
      speedLimitKph: parseMaxspeed(el.tags?.maxspeed),
      name: el.tags?.name ?? null,
      source: 'osm',
      confidence: 0.9,
      updatedAt: Date.now(),
    })
  }

  // --- speed limits --------------------------------------------------------
  for (const el of await overpass(QUERIES.speed_limit, 'speed limits')) {
    const limit = parseMaxspeed(el.tags?.maxspeed)
    const start = el.center ?? el.geometry?.[0]
    if (!limit || !start) continue
    alerts.push({
      id: `osm:way:${el.id}:limit`,
      kind: 'speed_limit',
      position: { lat: start.lat, lng: start.lon },
      bearing: null,
      speedLimitKph: limit,
      name: el.tags?.name ?? el.tags?.ref ?? null,
      source: 'osm',
      confidence: 0.8,
      updatedAt: Date.now(),
    })
  }

  // Any layer that came back empty this run keeps its previous contents rather
  // than vanishing from the shipped database.
  const producedKinds = new Set(alerts.map((a) => a.kind))
  for (const [kind, prior] of previous) {
    if (producedKinds.has(kind) || prior.length === 0) continue
    alerts.push(...prior)
    degraded.push(`${kind} (kept ${prior.length} from the previous run)`)
  }

  const deduped = dedupe(alerts)

  const byKind = {}
  for (const a of deduped) byKind[a.kind] = (byKind[a.kind] ?? 0) + 1

  /*
   * Compact, columnar encoding.
   *
   * The obvious JSON-object-per-alert form came to 3.1 MB for 14k alerts, which
   * is a lot to push at a phone on mobile data before it can warn anyone about
   * anything. Interning the repeated `kind` and `source` strings, rounding
   * coordinates to five decimals (~1 m, far finer than GPS), and emitting
   * tuples instead of objects cuts that by roughly two thirds with no loss that
   * matters. src/alerts/index.ts decodes it.
   */
  const kinds = [...new Set(deduped.map((a) => a.kind))]
  const sources = [...new Set(deduped.map((a) => a.source))]
  const kindIndex = new Map(kinds.map((k, i) => [k, i]))
  const sourceIndex = new Map(sources.map((s, i) => [s, i]))

  const round5 = (n) => Math.round(n * 1e5) / 1e5

  const rows = deduped.map((a) => [
    a.id,
    kindIndex.get(a.kind),
    round5(a.position.lat),
    round5(a.position.lng),
    a.bearing === null ? null : Math.round(a.bearing),
    a.speedLimitKph,
    sourceIndex.get(a.source),
    Math.round(a.confidence * 100) / 100,
    a.name,
  ])

  const payload = {
    version: 2,
    generatedAt: new Date().toISOString(),
    region: 'VN',
    source: 'OpenStreetMap via Overpass, ODbL',
    counts: byKind,
    kinds,
    sources,
    // [id, kindIdx, lat, lng, bearing, speedLimitKph, sourceIdx, confidence, name]
    rows,
  }

  mkdirSync(dirname(OUT), { recursive: true })
  writeFileSync(OUT, JSON.stringify(payload))

  console.log(`\nWrote ${deduped.length} alerts to ${OUT}`)
  for (const [kind, n] of Object.entries(byKind).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${kind.padEnd(18)} ${n}`)
  }
  if (degraded.length > 0) {
    console.warn('\nWARNING — some layers failed and fell back to earlier data:')
    for (const d of degraded) console.warn(`  ${d}`)
    console.warn('Re-run the seed to refresh them.')
  }

  console.log(
    '\nNote: OSM camera coverage in Vietnam is a small fraction of a commercial\n' +
      'database. Community contributions and imports are expected to carry the rest.',
  )

  // A database with almost no cameras is the failure this guard exists for:
  // it looks like a successful run but is useless for the headline feature.
  if ((byKind.speed_camera ?? 0) < 10) {
    console.error(
      `\nERROR: only ${byKind.speed_camera ?? 0} speed cameras were written. ` +
        'OSM holds roughly 46 for Vietnam, so this run lost the camera layer. ' +
        'Not treating this as success.',
    )
    process.exitCode = 1
  }
}

await main()
