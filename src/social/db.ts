import { openDB, type IDBPDatabase } from 'idb'
import type { IncidentReport, SavedPlace, Trip } from './types'

/**
 * Local storage for reports, saved places and trips.
 *
 * IndexedDB rather than localStorage: trip breadcrumbs and a growing report
 * list are far past what a synchronous string store can hold, and blocking the
 * main thread while navigating is not acceptable.
 */

const DB_NAME = 'vietmap'
const DB_VERSION = 1

interface Schema {
  reports: IncidentReport
  places: SavedPlace
  trips: Trip
}

let dbPromise: Promise<IDBPDatabase> | null = null

function db(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains('reports')) {
          const reports = database.createObjectStore('reports', { keyPath: 'id' })
          reports.createIndex('expiresAt', 'expiresAt')
          reports.createIndex('kind', 'kind')
        }
        if (!database.objectStoreNames.contains('places')) {
          database.createObjectStore('places', { keyPath: 'id' })
        }
        if (!database.objectStoreNames.contains('trips')) {
          const trips = database.createObjectStore('trips', { keyPath: 'id' })
          trips.createIndex('startedAt', 'startedAt')
        }
      },
    })
  }
  return dbPromise
}

async function all<K extends keyof Schema>(store: K): Promise<Schema[K][]> {
  try {
    return (await (await db()).getAll(store)) as Schema[K][]
  } catch {
    // Private browsing can refuse IndexedDB entirely. Degrading to an empty
    // list keeps the app usable rather than crashing it.
    return []
  }
}

async function put<K extends keyof Schema>(store: K, value: Schema[K]): Promise<void> {
  try {
    await (await db()).put(store, value)
  } catch {
    // Same reasoning: a failed write must not take the map down.
  }
}

async function remove(store: keyof Schema, id: string): Promise<void> {
  try {
    await (await db()).delete(store, id)
  } catch {
    /* ignore */
  }
}

export const reportsStore = {
  all: () => all('reports'),
  put: (r: IncidentReport) => put('reports', r),
  remove: (id: string) => remove('reports', id),
  /** Drop everything already expired. Called on startup. */
  async prune(now = Date.now()): Promise<number> {
    const existing = await all('reports')
    let removed = 0
    for (const r of existing) {
      if (Number.isFinite(r.expiresAt) && r.expiresAt < now) {
        await remove('reports', r.id)
        removed += 1
      }
    }
    return removed
  },
}

export const placesStore = {
  all: () => all('places'),
  put: (p: SavedPlace) => put('places', p),
  remove: (id: string) => remove('places', id),
}

export const tripsStore = {
  all: () => all('trips'),
  put: (t: Trip) => put('trips', t),
  remove: (id: string) => remove('trips', id),
}

/**
 * Stable anonymous identifier for this install.
 *
 * Used to rate-limit reports and to stop someone upvoting their own. It is a
 * random value with no link to the person or device — there is no account
 * system here and no reason to build one.
 */
const DEVICE_KEY = 'vietmap.deviceId'

export function deviceId(): string {
  if (typeof localStorage === 'undefined') return 'anonymous'
  let id = localStorage.getItem(DEVICE_KEY)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(DEVICE_KEY, id)
  }
  return id
}
