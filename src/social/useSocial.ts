import { useCallback, useEffect, useState } from 'react'
import type { LngLat, Place } from '@/providers/types'
import { haversineMeters } from '@/lib/geo'
import { deviceId, placesStore, reportsStore, tripsStore } from './db'
import { applyVote, confidenceFor, expiresAtFor, isLive, merge, shouldMerge } from './expiry'
import type { IncidentKind, IncidentReport, SavedPlace, Trip } from './types'

/** Max reports per device per hour — basic abuse limiting with no accounts. */
const RATE_LIMIT_PER_HOUR = 12

export interface SocialApi {
  reports: IncidentReport[]
  places: SavedPlace[]
  trips: Trip[]
  ready: boolean
  report: (kind: IncidentKind, position: LngLat, bearing: number | null, note?: string) => Promise<IncidentReport | null>
  vote: (id: string, value: 1 | -1) => Promise<void>
  savePlace: (place: Place, tag?: SavedPlace['tag']) => Promise<void>
  removePlace: (id: string) => Promise<void>
  saveTrip: (trip: Trip) => Promise<void>
  removeTrip: (id: string) => Promise<void>
  confidenceOf: (report: IncidentReport) => number
}

export function useSocial(): SocialApi {
  const [reports, setReports] = useState<IncidentReport[]>([])
  const [places, setPlaces] = useState<SavedPlace[]>([])
  const [trips, setTrips] = useState<Trip[]>([])
  const [ready, setReady] = useState(false)

  const refresh = useCallback(async () => {
    const [r, p, t] = await Promise.all([reportsStore.all(), placesStore.all(), tripsStore.all()])
    setReports(r.filter((x) => isLive(x)))
    setPlaces(p.sort((a, b) => b.savedAt - a.savedAt))
    setTrips(t.sort((a, b) => b.startedAt - a.startedAt))
  }, [])

  useEffect(() => {
    void (async () => {
      // Clear anything that expired while the app was closed, so a stale jam
      // from yesterday never shows up on today's drive.
      await reportsStore.prune()
      await refresh()
      setReady(true)
    })()
  }, [refresh])

  // Re-filter periodically so reports disappear as they expire, without the
  // user having to reload.
  useEffect(() => {
    const timer = setInterval(() => {
      setReports((current) => current.filter((r) => isLive(r)))
    }, 60_000)
    return () => clearInterval(timer)
  }, [])

  const report = useCallback(
    async (kind: IncidentKind, position: LngLat, bearing: number | null, note?: string) => {
      const now = Date.now()
      const me = deviceId()

      const mine = (await reportsStore.all()).filter(
        (r) => r.deviceId === me && now - r.reportedAt < 60 * 60 * 1000,
      )
      if (mine.length >= RATE_LIMIT_PER_HOUR) return null

      const candidate: IncidentReport = {
        id: crypto.randomUUID(),
        kind,
        position,
        bearing,
        note: note ?? null,
        roadName: null,
        reportedAt: now,
        expiresAt: expiresAtFor(kind, now),
        upvotes: 0,
        downvotes: 0,
        reportCount: 1,
        deviceId: me,
        syncState: 'local',
      }

      // An independent sighting of the same thing confirms it rather than
      // adding a second pin next to the first.
      const existing = (await reportsStore.all()).find(
        (r) =>
          isLive(r, now) &&
          shouldMerge(r, candidate, haversineMeters(r.position, candidate.position)),
      )

      const saved = existing ? merge(existing, candidate) : candidate
      await reportsStore.put(saved)
      await refresh()
      return saved
    },
    [refresh],
  )

  const vote = useCallback(
    async (id: string, value: 1 | -1) => {
      const existing = (await reportsStore.all()).find((r) => r.id === id)
      if (!existing) return
      // Voting on your own report would let one person manufacture confidence.
      if (existing.deviceId === deviceId()) return
      await reportsStore.put(applyVote(existing, value))
      await refresh()
    },
    [refresh],
  )

  const savePlace = useCallback(
    async (place: Place, tag: SavedPlace['tag'] = 'favourite') => {
      await placesStore.put({
        id: place.id,
        name: place.name,
        address: place.address,
        position: place.position,
        tag,
        savedAt: Date.now(),
      })
      await refresh()
    },
    [refresh],
  )

  const removePlace = useCallback(
    async (id: string) => {
      await placesStore.remove(id)
      await refresh()
    },
    [refresh],
  )

  const saveTrip = useCallback(
    async (trip: Trip) => {
      await tripsStore.put(trip)
      await refresh()
    },
    [refresh],
  )

  const removeTrip = useCallback(
    async (id: string) => {
      await tripsStore.remove(id)
      await refresh()
    },
    [refresh],
  )

  return {
    reports,
    places,
    trips,
    ready,
    report,
    vote,
    savePlace,
    removePlace,
    saveTrip,
    removeTrip,
    confidenceOf: confidenceFor,
  }
}
