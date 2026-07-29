import RBush from 'rbush'
import type { LngLat } from '@/providers/types'
import type { Alert } from './types'
import { bearingDelta, haversineMeters } from '@/lib/geo'

/**
 * Spatial index over the alert database.
 *
 * The proximity check runs on every GPS tick, so a linear scan over tens of
 * thousands of alerts is not an option. RBush gives an R-tree over bounding
 * boxes; queries are a small rectangle around the vehicle, which is both cheap
 * and simple to reason about.
 */

interface Entry {
  minX: number
  minY: number
  maxX: number
  maxY: number
  alert: Alert
}

/** Degrees of latitude per metre — close enough anywhere in Vietnam. */
const DEG_PER_M_LAT = 1 / 111_132

function degPerMeterLng(lat: number): number {
  return 1 / (111_320 * Math.cos((lat * Math.PI) / 180))
}

export class AlertIndex {
  private tree = new RBush<Entry>()
  private byId = new Map<string, Alert>()

  constructor(alerts: Alert[] = []) {
    if (alerts.length > 0) this.load(alerts)
  }

  /** Bulk-load. Much faster than inserting one at a time. */
  load(alerts: Alert[]): void {
    const entries = alerts.map((alert) => ({
      minX: alert.position.lng,
      minY: alert.position.lat,
      maxX: alert.position.lng,
      maxY: alert.position.lat,
      alert,
    }))
    this.tree.load(entries)
    for (const a of alerts) this.byId.set(a.id, a)
  }

  /** Add or replace a single alert — used by community reports. */
  insert(alert: Alert): void {
    this.remove(alert.id)
    this.tree.insert({
      minX: alert.position.lng,
      minY: alert.position.lat,
      maxX: alert.position.lng,
      maxY: alert.position.lat,
      alert,
    })
    this.byId.set(alert.id, alert)
  }

  remove(id: string): void {
    const existing = this.byId.get(id)
    if (!existing) return
    this.tree.remove(
      {
        minX: existing.position.lng,
        minY: existing.position.lat,
        maxX: existing.position.lng,
        maxY: existing.position.lat,
        alert: existing,
      },
      (a, b) => a.alert.id === b.alert.id,
    )
    this.byId.delete(id)
  }

  get size(): number {
    return this.byId.size
  }

  all(): Alert[] {
    return [...this.byId.values()]
  }

  /**
   * Alerts within `radiusMeters` of a point, nearest first.
   *
   * When `heading` is supplied, alerts that declare a direction of travel more
   * than `bearingToleranceDeg` away are dropped — this is what prevents warning
   * about cameras facing the other way.
   */
  query(
    position: LngLat,
    radiusMeters: number,
    heading: number | null = null,
    bearingToleranceDeg = 55,
  ): { alert: Alert; distanceMeters: number }[] {
    const dLat = radiusMeters * DEG_PER_M_LAT
    const dLng = radiusMeters * degPerMeterLng(position.lat)

    const candidates = this.tree.search({
      minX: position.lng - dLng,
      minY: position.lat - dLat,
      maxX: position.lng + dLng,
      maxY: position.lat + dLat,
    })

    const out: { alert: Alert; distanceMeters: number }[] = []

    for (const c of candidates) {
      // The R-tree query is a rectangle; convert to a true radius.
      const distanceMeters = haversineMeters(position, c.alert.position)
      if (distanceMeters > radiusMeters) continue

      if (heading !== null && c.alert.bearing !== null) {
        if (Math.abs(bearingDelta(c.alert.bearing, heading)) > bearingToleranceDeg) continue
      }

      out.push({ alert: c.alert, distanceMeters })
    }

    out.sort((a, b) => a.distanceMeters - b.distanceMeters)
    return out
  }
}

/** One row of the compact seed encoding. */
type AlertRow = [
  id: string,
  kindIndex: number,
  lat: number,
  lng: number,
  bearing: number | null,
  speedLimitKph: number | null,
  sourceIndex: number,
  confidence: number,
  name: string | null,
]

interface AlertFile {
  version?: number
  generatedAt?: string
  kinds?: string[]
  sources?: string[]
  rows?: AlertRow[]
  /** Version 1 wrote whole objects; still accepted so old files keep working. */
  alerts?: unknown[]
}

/**
 * Parse the seed file produced by scripts/seed-alerts.mjs.
 *
 * Version 2 is a columnar encoding — repeated `kind`/`source` strings are
 * interned and each alert is a tuple — which is about a third the size of the
 * object-per-alert form for the same data.
 */
export function parseAlertFile(json: unknown): Alert[] {
  const data = json as AlertFile

  if (Array.isArray(data.rows)) {
    const kinds = data.kinds ?? []
    const sources = data.sources ?? []
    const generatedAt = data.generatedAt ? Date.parse(data.generatedAt) : Date.now()

    const out: Alert[] = []
    for (const row of data.rows) {
      const kind = kinds[row[1]]
      const source = sources[row[6]]
      if (!kind || !source) continue
      if (typeof row[2] !== 'number' || typeof row[3] !== 'number') continue

      out.push({
        id: row[0],
        kind: kind as Alert['kind'],
        position: { lat: row[2], lng: row[3] },
        bearing: row[4],
        speedLimitKph: row[5],
        name: row[8] ?? null,
        source: source as Alert['source'],
        confidence: row[7],
        updatedAt: generatedAt,
      })
    }
    return out
  }

  if (Array.isArray(data.alerts)) {
    return data.alerts.filter((a): a is Alert => {
      const alert = a as Partial<Alert>
      return (
        typeof alert.id === 'string' &&
        typeof alert.kind === 'string' &&
        typeof alert.position?.lat === 'number' &&
        typeof alert.position?.lng === 'number'
      )
    })
  }

  return []
}
