import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_SELECTION,
  getEffectiveSources,
  getProviders,
  getSelection,
  isSourceAvailable,
  setSelection,
} from './index'
import { setKey } from './keys'

/**
 * The point of this suite is the degradation path.
 *
 * Preferring Google for the map and Vietmap for addresses is only safe if a
 * missing key produces a working open-stack map rather than a blank screen, and
 * if the settings UI can still tell that the *preference* was Google. Those two
 * things pull in opposite directions, so they are pinned here.
 */

beforeEach(() => {
  localStorage.clear()
  setKey('google', null)
  setKey('vietmap', null)
})

describe('default selection', () => {
  it('ships Google for the map and Vietmap for addresses and routing', () => {
    expect(DEFAULT_SELECTION.tiles).toBe('google')
    expect(DEFAULT_SELECTION.streetView).toBe('google')
    expect(DEFAULT_SELECTION.search).toBe('vietmap')
    expect(DEFAULT_SELECTION.routing).toBe('vietmap')
  })
})

describe('key availability', () => {
  it('treats the open stack as always usable', () => {
    expect(isSourceAvailable('open')).toBe(true)
  })

  it('gates the key-requiring sources on a key being present', () => {
    expect(isSourceAvailable('google')).toBe(false)
    setKey('google', 'test-key')
    expect(isSourceAvailable('google')).toBe(true)
  })
})

describe('effective sources', () => {
  it('falls back to the open stack when a preferred key is missing', () => {
    const effective = getEffectiveSources()
    expect(effective.tiles).toBe('open')
    expect(effective.search).toBe('open')
    expect(effective.routing).toBe('open')
    expect(effective.streetView).toBe('none')
  })

  it('keeps the preference intact while falling back, so settings still reads Google', () => {
    // The user chose Google; they just haven't supplied a key yet. Overwriting
    // the stored choice here would make the settings screen look like it had
    // silently rejected their selection.
    expect(getSelection().tiles).toBe('google')
    expect(getEffectiveSources().tiles).toBe('open')
  })

  it('honours each preference independently once its key is present', () => {
    setKey('google', 'g')
    expect(getEffectiveSources()).toMatchObject({
      tiles: 'google',
      streetView: 'google',
      // Vietmap still has no key, so search and routing stay on the open stack
      // even though the map has switched.
      search: 'open',
      routing: 'open',
    })

    setKey('vietmap', 'v')
    expect(getEffectiveSources()).toMatchObject({
      tiles: 'google',
      search: 'vietmap',
      routing: 'vietmap',
    })
  })
})

describe('provider bundle', () => {
  it('mixes providers across capabilities rather than picking one stack', () => {
    setKey('google', 'g')
    setKey('vietmap', 'v')
    const providers = getProviders()
    expect(providers.tiles.id).toBe('google-tiles')
    expect(providers.search.id).toBe('vietmap-search')
    expect(providers.routing.id).toBe('vietmap-routing')
    expect(providers.streetView?.id).toBe('google-streetview')
  })

  it('rebuilds when a key changes rather than serving the stale fallback', () => {
    const before = getProviders().tiles.id
    setKey('google', 'g')
    const after = getProviders().tiles.id
    expect(before).toBe('openfreemap-vector')
    expect(after).toBe('google-tiles')
  })

  it('exposes no street view provider when it is switched off', () => {
    setKey('google', 'g')
    setSelection({ streetView: 'none' })
    expect(getProviders().streetView).toBeNull()
  })
})

describe('persistence', () => {
  it('round-trips a selection through storage', () => {
    setSelection({ tiles: 'open', variant: 'satellite' })
    expect(getSelection().tiles).toBe('open')
    expect(getSelection().variant).toBe('satellite')
  })

  it('fills in fields absent from a selection saved by an older build', () => {
    // An older build stored no `variant`; reading it back must not yield
    // undefined, which would reach MapLibre as an invalid style request.
    localStorage.setItem('vietmap.sources', JSON.stringify({ tiles: 'open' }))
    const selection = getSelection()
    expect(selection.tiles).toBe('open')
    expect(selection.variant).toBe(DEFAULT_SELECTION.variant)
    expect(selection.routing).toBe(DEFAULT_SELECTION.routing)
  })

  it('survives a corrupt stored value', () => {
    localStorage.setItem('vietmap.sources', '{not json')
    expect(getSelection()).toEqual(DEFAULT_SELECTION)
  })

  it('carries across the standalone basemap setting from before selection existed', () => {
    localStorage.setItem('vietmap.basemap', 'raster')
    expect(getSelection().basemap).toBe('raster')
  })
})
