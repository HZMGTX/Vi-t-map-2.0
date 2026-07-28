/**
 * Speech output.
 *
 * Several hard-won details are encoded here:
 *  - `getVoices()` returns an empty array on the first call in Chrome; the
 *    `voiceschanged` event has to be awaited before a voice can be picked.
 *  - Speech needs a user gesture to unlock on iOS/Safari, so the app primes it
 *    on the same tap that starts navigation.
 *  - Chrome silently stops speaking after roughly 15 seconds without a
 *    `resume()` heartbeat.
 *  - Cheap Android car head units frequently ship no Vietnamese voice at all,
 *    which is why `quality()` is exposed and surfaced in the UI rather than
 *    silently degrading.
 */

export type VoiceQuality = 'native-vi' | 'generic-vi' | 'fallback-lang' | 'none'

let voicesReady: Promise<SpeechSynthesisVoice[]> | null = null

function synth(): SpeechSynthesis | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window
    ? window.speechSynthesis
    : null
}

export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (voicesReady) return voicesReady

  voicesReady = new Promise((resolve) => {
    const s = synth()
    if (!s) return resolve([])

    const immediate = s.getVoices()
    if (immediate.length > 0) return resolve(immediate)

    const onChange = () => {
      s.removeEventListener('voiceschanged', onChange)
      resolve(s.getVoices())
    }
    s.addEventListener('voiceschanged', onChange)

    // Don't hang forever on platforms that never fire the event.
    setTimeout(() => {
      s.removeEventListener('voiceschanged', onChange)
      resolve(s.getVoices())
    }, 2000)
  })

  return voicesReady
}

export function pickVoice(voices: SpeechSynthesisVoice[], lang: 'vi' | 'en'): SpeechSynthesisVoice | null {
  if (lang === 'en') {
    return voices.find((v) => v.lang === 'en-US') ?? voices.find((v) => v.lang.startsWith('en')) ?? null
  }
  return (
    voices.find((v) => v.lang === 'vi-VN') ??
    voices.find((v) => v.lang.startsWith('vi')) ??
    voices.find((v) => /viet|vi[-_]VN/i.test(v.name)) ??
    null
  )
}

export function qualityFor(voice: SpeechSynthesisVoice | null, lang: 'vi' | 'en'): VoiceQuality {
  if (!voice) return 'none'
  if (lang === 'vi') {
    if (voice.lang === 'vi-VN') return 'native-vi'
    if (voice.lang.startsWith('vi')) return 'generic-vi'
    return 'fallback-lang'
  }
  return voice.lang.startsWith('en') ? 'native-vi' : 'fallback-lang'
}

export interface SpeakOptions {
  lang: 'vi' | 'en'
  /** Slightly above 1 reads as more urgent and fits the announcement window. */
  rate?: number
  volume?: number
}

export class Speaker {
  private voice: SpeechSynthesisVoice | null = null
  private quality: VoiceQuality = 'none'
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private primed = false
  /** True when running natively with a system Vietnamese voice available. */
  private useNative = false

  async init(lang: 'vi' | 'en'): Promise<VoiceQuality> {
    // Inside the native shell the system speech engine is preferred: many cheap
    // Android head units expose no vi-VN voice to the WebView at all, which is
    // precisely the case that leaves a driver with silent guidance.
    try {
      const { isNative, nativeSpeech } = await import('@/platform/native')
      if (isNative() && (lang === 'en' || (await nativeSpeech.hasVietnamese()))) {
        this.useNative = true
        this.quality = 'native-vi'
        return this.quality
      }
    } catch {
      // Not running natively; fall through to the Web Speech API.
    }

    const voices = await loadVoices()
    this.voice = pickVoice(voices, lang)
    this.quality = qualityFor(this.voice, lang)
    return this.quality
  }

  getQuality(): VoiceQuality {
    return this.quality
  }

  /**
   * Call from inside a user gesture (the "start navigation" tap). Safari will
   * not speak later otherwise.
   */
  prime(): void {
    const s = synth()
    if (!s || this.primed) return
    const u = new SpeechSynthesisUtterance('')
    u.volume = 0
    s.speak(u)
    this.primed = true
  }

  speak(text: string, options: SpeakOptions): void {
    if (text.length === 0) return

    if (this.useNative) {
      void import('@/platform/native').then(({ nativeSpeech }) =>
        nativeSpeech.speak(text, options.lang),
      )
      return
    }

    const s = synth()
    if (!s) return

    const u = new SpeechSynthesisUtterance(text)
    if (this.voice) u.voice = this.voice
    u.lang = options.lang === 'vi' ? 'vi-VN' : 'en-US'
    u.rate = options.rate ?? 1.05
    u.volume = options.volume ?? 1
    u.pitch = 1

    u.onstart = () => this.startHeartbeat()
    u.onend = () => this.stopHeartbeat()
    u.onerror = () => this.stopHeartbeat()

    s.speak(u)
  }

  /** Stop immediately — used when a higher-priority announcement arrives. */
  cancel(): void {
    if (this.useNative) {
      void import('@/platform/native').then(({ nativeSpeech }) => nativeSpeech.stop())
      return
    }
    synth()?.cancel()
    this.stopHeartbeat()
  }

  private startHeartbeat(): void {
    if (this.heartbeat) return
    // Works around Chrome cutting off long utterances after ~15s.
    this.heartbeat = setInterval(() => {
      const s = synth()
      if (s?.speaking) s.resume()
    }, 10_000)
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat)
    this.heartbeat = null
  }
}
