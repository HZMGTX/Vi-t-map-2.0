import { Speaker, type SpeakOptions } from './tts'

/**
 * Serialises everything that wants to speak.
 *
 * Navigation maneuvers and driver alerts compete for the same output. A driver
 * must never hear "there is a jam ahead" over "turn right now", so items carry a
 * priority: a higher-priority item cancels whatever is speaking, while equal or
 * lower priority queues behind it — or is dropped if it has gone stale.
 */

export const PRIORITY = {
  hazardImminent: 0,
  maneuverNow: 1,
  camera: 2,
  maneuverNear: 3,
  speedLimit: 4,
  maneuverFar: 5,
  socialIncident: 6,
} as const

export interface VoiceItem {
  key: string
  text: string
  priority: number
  /** After this timestamp the item is no longer worth speaking. */
  expiresAt?: number
}

/** No more than one spoken item per this interval, whatever the queue holds. */
const MIN_GAP_MS = 2500

export class VoiceQueue {
  private items: VoiceItem[] = []
  private speaking: VoiceItem | null = null
  private lastSpokeAt = 0
  private muted = false
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly speaker: Speaker,
    private readonly options: SpeakOptions,
    private readonly now: () => number = () => Date.now(),
  ) {}

  setMuted(muted: boolean): void {
    this.muted = muted
    if (muted) {
      this.speaker.cancel()
      this.items = []
      this.speaking = null
    }
  }

  isMuted(): boolean {
    return this.muted
  }

  enqueue(item: VoiceItem): void {
    if (this.muted) return

    // Never queue the same announcement twice.
    if (this.speaking?.key === item.key) return
    if (this.items.some((i) => i.key === item.key)) return

    if (this.speaking && item.priority < this.speaking.priority) {
      // Something more urgent: cut the current utterance off mid-word.
      this.speaker.cancel()
      this.speaking = null
      this.items.unshift(item)
    } else {
      this.items.push(item)
      this.items.sort((a, b) => a.priority - b.priority)
    }

    this.pump()
  }

  clear(): void {
    this.items = []
  }

  private pump(): void {
    if (this.muted || this.speaking) return

    const now = this.now()

    // Drop anything whose moment has passed rather than speaking it late.
    this.items = this.items.filter((i) => i.expiresAt === undefined || i.expiresAt > now)

    const next = this.items[0]
    if (!next) return

    const wait = Math.max(0, MIN_GAP_MS - (now - this.lastSpokeAt))
    if (wait > 0) {
      if (!this.timer) {
        this.timer = setTimeout(() => {
          this.timer = null
          this.pump()
        }, wait)
      }
      return
    }

    this.items.shift()
    this.speaking = next
    this.lastSpokeAt = now
    this.speaker.speak(next.text, this.options)

    // The Web Speech API's onend is unreliable across engines, so release the
    // slot on a timer proportional to the utterance length instead.
    const estimatedMs = Math.min(8000, 900 + next.text.length * 65)
    setTimeout(() => {
      this.speaking = null
      this.pump()
    }, estimatedMs)
  }
}
