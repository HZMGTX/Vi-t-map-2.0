import type { Fix } from '@/providers/types'
import type { GeolocationErrorKind, LocationSource } from './geolocation'

/**
 * Native platform adapters, used when running inside the Capacitor shell.
 *
 * Everything here is loaded with a dynamic import behind a runtime check, so a
 * plain web build never downloads or evaluates it. The web app must not pay for
 * native code it can't use.
 *
 * What wrapping actually buys, and nothing more:
 *  - **Background GPS.** Browsers suspend `watchPosition` when the page is
 *    hidden, which ends navigation the moment the screen turns off. This is the
 *    single biggest reason to ship a native shell.
 *  - **A guaranteed Vietnamese voice.** Many cheap Android head units have no
 *    `vi-VN` voice available to the Web Speech API at all.
 *  - **Plain-HTTP access**, which is what dashcam Wi-Fi APIs use and browsers
 *    block as mixed content.
 *
 * Deliberately not claimed: Android Auto and CarPlay projection need a separate
 * native app against the Car App Library plus Google's approval for the
 * navigation category, and OBD-II needs Bluetooth Classic/SPP, which Capacitor
 * does not provide out of the box either. Those remain out of scope rather than
 * half-implemented.
 */

interface CapacitorGlobal {
  isNativePlatform?: () => boolean
  getPlatform?: () => string
}

export function isNative(): boolean {
  if (typeof window === 'undefined') return false
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor
  return cap?.isNativePlatform?.() === true
}

export function nativePlatform(): string {
  if (typeof window === 'undefined') return 'web'
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor
  return cap?.getPlatform?.() ?? 'web'
}

/**
 * Geolocation via the native plugin, which keeps delivering fixes while the app
 * is backgrounded.
 */
export class NativeLocationSource implements LocationSource {
  readonly id = 'capacitor'
  private watchId: string | null = null

  start(onFix: (fix: Fix) => void, onError: (kind: GeolocationErrorKind) => void): void {
    void (async () => {
      try {
        const { Geolocation } = await import('@capacitor/geolocation')

        const permission = await Geolocation.requestPermissions()
        if (permission.location === 'denied') {
          onError('permission-denied')
          return
        }

        this.watchId = await Geolocation.watchPosition(
          { enableHighAccuracy: true, timeout: 15000, maximumAge: 2000 },
          (position, err) => {
            if (err || !position) {
              onError('unavailable')
              return
            }
            onFix({
              position: {
                lng: position.coords.longitude,
                lat: position.coords.latitude,
              },
              speed: position.coords.speed ?? null,
              heading: position.coords.heading ?? null,
              accuracy: position.coords.accuracy,
              timestamp: position.timestamp,
            })
          },
        )
      } catch {
        onError('unsupported')
      }
    })()
  }

  stop(): void {
    const id = this.watchId
    this.watchId = null
    if (!id) return
    void import('@capacitor/geolocation').then(({ Geolocation }) =>
      Geolocation.clearWatch({ id }).catch(() => undefined),
    )
  }
}

/**
 * Native text-to-speech.
 *
 * The system engine is used directly rather than the Web Speech API, which is
 * what makes Vietnamese guidance dependable on head units whose WebView exposes
 * no `vi-VN` voice.
 */
export const nativeSpeech = {
  async speak(text: string, lang: 'vi' | 'en'): Promise<boolean> {
    try {
      const { TextToSpeech } = await import('@capacitor-community/text-to-speech')
      await TextToSpeech.speak({
        text,
        lang: lang === 'vi' ? 'vi-VN' : 'en-US',
        rate: 1.05,
        pitch: 1,
        volume: 1,
        category: 'playback',
      })
      return true
    } catch {
      return false
    }
  },

  async stop(): Promise<void> {
    try {
      const { TextToSpeech } = await import('@capacitor-community/text-to-speech')
      await TextToSpeech.stop()
    } catch {
      /* nothing to stop */
    }
  },

  /** Whether the system has a Vietnamese voice installed. */
  async hasVietnamese(): Promise<boolean> {
    try {
      const { TextToSpeech } = await import('@capacitor-community/text-to-speech')
      const { languages } = await TextToSpeech.getSupportedLanguages()
      return languages.some((l) => l.toLowerCase().startsWith('vi'))
    } catch {
      return false
    }
  },
}
