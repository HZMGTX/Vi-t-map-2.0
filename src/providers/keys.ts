/**
 * API keys, held at runtime rather than baked into the build.
 *
 * Google and Vietmap are both key-gated, and the person running this app is not
 * necessarily the person who built it. Requiring a rebuild-and-redeploy to try a
 * key would make the Google and Vietmap stacks unreachable for anyone using the
 * hosted version, so keys are read from localStorage first and fall back to the
 * build-time environment.
 *
 * On secrecy: a key used by a browser is public no matter where it is stored —
 * it travels in the request. localStorage is therefore no weaker than a bundled
 * env var, and it is far more useful. Both Google and Vietmap expect this and
 * provide the real defence: restrict the key by HTTP referrer and enable only
 * the APIs you use. The settings UI says so at the point of entry.
 */

export type KeyName = 'google' | 'vietmap'

const STORAGE_PREFIX = 'vietmap.key.'

/** Listeners fired when a key changes, so the provider cache can be dropped. */
const listeners = new Set<() => void>()

function envKey(name: KeyName): string | null {
  const value =
    name === 'google'
      ? import.meta.env.VITE_GOOGLE_MAPS_API_KEY
      : import.meta.env.VITE_VIETMAP_API_KEY
  return value && value.length > 0 ? value : null
}

export function getKey(name: KeyName): string | null {
  if (typeof localStorage !== 'undefined') {
    const stored = localStorage.getItem(STORAGE_PREFIX + name)
    if (stored && stored.length > 0) return stored
  }
  return envKey(name)
}

export function hasKey(name: KeyName): boolean {
  return getKey(name) !== null
}

/** True when the key came from the build environment and cannot be cleared here. */
export function isKeyFromEnv(name: KeyName): boolean {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_PREFIX + name)) {
    return false
  }
  return envKey(name) !== null
}

export function setKey(name: KeyName, value: string | null): void {
  if (typeof localStorage !== 'undefined') {
    const trimmed = value?.trim()
    if (trimmed) localStorage.setItem(STORAGE_PREFIX + name, trimmed)
    else localStorage.removeItem(STORAGE_PREFIX + name)
  }
  for (const listener of listeners) listener()
}

export function onKeysChanged(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Keys are required by code that runs deep inside a fetch, where a helpful
 * message matters more than a generic 403 from the upstream API.
 */
export function requireKey(name: KeyName): string {
  const key = getKey(name)
  if (!key) {
    throw new Error(
      `Missing ${name} API key. Add it in Menu → Data sources, or set ` +
        `${name === 'google' ? 'VITE_GOOGLE_MAPS_API_KEY' : 'VITE_VIETMAP_API_KEY'} at build time.`,
    )
  }
  return key
}
