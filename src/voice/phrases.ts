import type { Maneuver, ManeuverModifier, ManeuverType } from '@/providers/types'
import type { AnnouncementTier } from '@/nav/types'

/**
 * Spoken phrasing.
 *
 * Valhalla already returns Vietnamese instructions when asked for `vi-VN`
 * ("Rẽ phải vào Lê Thánh Tôn."), so the provider's own text is preferred where
 * it exists. This module is the fallback: it covers providers that only speak
 * English, offline guidance, and driver alerts, and it owns distance wording,
 * which the routing services get wrong for speech.
 */

const TURN_VI: Record<ManeuverType, string> = {
  depart: 'Bắt đầu đi',
  arrive: 'Đã đến nơi',
  turn: 'Rẽ',
  merge: 'Nhập làn',
  fork: 'Đi theo nhánh',
  roundabout: 'Vào vòng xuyến',
  'exit-roundabout': 'Ra khỏi vòng xuyến',
  ramp: 'Đi vào đường nhánh',
  keep: 'Đi về phía',
  uturn: 'Quay đầu xe',
  continue: 'Đi thẳng',
  ferry: 'Đi phà',
}

const TURN_EN: Record<ManeuverType, string> = {
  depart: 'Start',
  arrive: 'You have arrived',
  turn: 'Turn',
  merge: 'Merge',
  fork: 'Take the fork',
  roundabout: 'Enter the roundabout',
  'exit-roundabout': 'Exit the roundabout',
  ramp: 'Take the ramp',
  keep: 'Keep',
  uturn: 'Make a U-turn',
  continue: 'Continue straight',
  ferry: 'Take the ferry',
}

const MODIFIER_VI: Record<NonNullable<ManeuverModifier>, string> = {
  left: 'trái',
  'slight-left': 'chếch trái',
  'sharp-left': 'gấp sang trái',
  right: 'phải',
  'slight-right': 'chếch phải',
  'sharp-right': 'gấp sang phải',
  straight: 'thẳng',
  uturn: 'quay đầu',
}

const MODIFIER_EN: Record<NonNullable<ManeuverModifier>, string> = {
  left: 'left',
  'slight-left': 'slightly left',
  'sharp-left': 'sharp left',
  right: 'right',
  'slight-right': 'slightly right',
  'sharp-right': 'sharp right',
  straight: 'straight',
  uturn: 'around',
}

const ORDINAL_VI = ['', 'thứ nhất', 'thứ hai', 'thứ ba', 'thứ tư', 'thứ năm', 'thứ sáu']

/**
 * Distance wording for speech.
 *
 * Two things matter here. Numbers are rounded to values a driver can act on —
 * "ba trăm mét", not "hai trăm tám mươi bảy mét". And kilometres are spelled
 * "ki-lô-mét" rather than "km", because Vietnamese TTS voices read the
 * abbreviation inconsistently, sometimes letter by letter in English.
 */
export function spokenDistance(meters: number, lang: 'vi' | 'en'): string {
  if (lang === 'en') {
    if (meters < 100) return `${Math.round(meters / 10) * 10} meters`
    if (meters < 1000) return `${Math.round(meters / 50) * 50} meters`
    return `${(meters / 1000).toFixed(1)} kilometers`
  }
  if (meters < 100) return `${Math.round(meters / 10) * 10} mét`
  if (meters < 1000) return `${Math.round(meters / 50) * 50} mét`
  // Vietnamese uses a comma as the decimal separator.
  return `${(meters / 1000).toFixed(1).replace('.', ',')} ki-lô-mét`
}

/**
 * Street names arrive from OSM already correctly diacriticised, but often carry
 * a generic prefix that is redundant when spoken after a turn verb.
 */
function speakableStreet(name: string | null): string | null {
  if (!name) return null
  // "Nguyễn Thị Minh Khai/Đường Nguyễn Thị Minh Khai" — take the first variant.
  const first = name.split('/')[0]?.trim()
  return first && first.length > 0 ? first : null
}

function core(maneuver: Maneuver, lang: 'vi' | 'en'): string {
  const turns = lang === 'vi' ? TURN_VI : TURN_EN
  const modifiers = lang === 'vi' ? MODIFIER_VI : MODIFIER_EN

  if (maneuver.type === 'roundabout' && maneuver.exitNumber) {
    return lang === 'vi'
      ? `Vào vòng xuyến, đi ra lối ${ORDINAL_VI[maneuver.exitNumber] ?? `thứ ${maneuver.exitNumber}`}`
      : `Enter the roundabout and take exit ${maneuver.exitNumber}`
  }

  const verb = turns[maneuver.type]
  const modifier = maneuver.modifier ? modifiers[maneuver.modifier] : null

  // "Đi thẳng" and "Quay đầu xe" already contain their direction.
  if (!modifier || maneuver.type === 'continue' || maneuver.type === 'uturn') return verb
  return `${verb} ${modifier}`
}

/** Full phrase for a maneuver at a given urgency. */
export function maneuverPhrase(
  maneuver: Maneuver,
  distanceMeters: number,
  tier: AnnouncementTier,
  lang: 'vi' | 'en',
): string {
  const action = core(maneuver, lang)
  const street = speakableStreet(maneuver.streetName)

  if (maneuver.type === 'arrive') {
    return lang === 'vi' ? 'Bạn đã đến nơi' : 'You have arrived'
  }

  // At the maneuver itself, brevity wins — there is no time for a street name.
  if (tier === 'now') return action

  const onto =
    street && maneuver.type !== 'continue'
      ? lang === 'vi'
        ? ` vào ${street}`
        : ` onto ${street}`
      : ''

  if (tier === 'near') return `${action}${onto}`

  const distance = spokenDistance(distanceMeters, lang)
  return lang === 'vi'
    ? `Sau ${distance}, ${action.charAt(0).toLowerCase()}${action.slice(1)}${onto}`
    : `In ${distance}, ${action.charAt(0).toLowerCase()}${action.slice(1)}${onto}`
}

/** Spoken warning for a driver alert. */
export function alertPhrase(
  kind: string,
  distanceMeters: number,
  speedLimitKph: number | null,
  lang: 'vi' | 'en',
): string {
  const d = spokenDistance(distanceMeters, lang)

  if (lang === 'en') {
    switch (kind) {
      case 'speed_camera':
        return `Speed camera in ${d}${speedLimitKph ? `, limit ${speedLimitKph}` : ''}`
      case 'red_light_camera':
        return `Red light camera in ${d}`
      case 'mobile_check':
        return `Police check area in ${d}`
      case 'railway_crossing':
        return `Railway crossing in ${d}`
      case 'tunnel':
        return `Tunnel in ${d}`
      case 'school_zone':
        return `School zone in ${d}`
      case 'residential_zone':
        return `Residential area ahead${speedLimitKph ? `, limit ${speedLimitKph}` : ''}`
      case 'no_overtaking':
        return 'No overtaking'
      case 'accident_blackspot':
        return `Accident blackspot in ${d}`
      case 'toll_gate':
        return `Toll gate in ${d}`
      default:
        return `Hazard in ${d}`
    }
  }

  switch (kind) {
    case 'speed_camera':
      return `Có camera bắn tốc độ phía trước ${d}${
        speedLimitKph ? `, tốc độ tối đa ${speedLimitKph}` : ''
      }`
    case 'red_light_camera':
      return `Có camera vượt đèn đỏ phía trước ${d}`
    case 'mobile_check':
      return `Khu vực hay kiểm tra tốc độ, phía trước ${d}`
    case 'railway_crossing':
      return `Đường sắt phía trước ${d}`
    case 'tunnel':
      return `Sắp vào hầm, còn ${d}`
    case 'school_zone':
      return `Khu vực trường học phía trước ${d}`
    case 'residential_zone':
      return `Sắp vào khu dân cư${speedLimitKph ? `, tốc độ tối đa ${speedLimitKph}` : ''}`
    case 'no_overtaking':
      return 'Cấm vượt'
    case 'accident_blackspot':
      return `Điểm đen tai nạn phía trước ${d}`
    case 'toll_gate':
      return `Trạm thu phí phía trước ${d}`
    default:
      return `Chú ý phía trước ${d}`
  }
}

/** Spoken when the driver has been over the limit for a sustained period. */
export function overSpeedPhrase(limitKph: number | null, lang: 'vi' | 'en'): string {
  if (lang === 'en') {
    return limitKph ? `You are over the ${limitKph} limit` : 'You are speeding'
  }
  return limitKph ? `Bạn đang chạy quá tốc độ ${limitKph}` : 'Bạn đang chạy quá tốc độ'
}

/**
 * Two turns in quick succession are spoken as one utterance. Without this the
 * second announcement arrives while the driver is still executing the first,
 * which is exactly when it is least useful.
 */
export function combinedPhrase(
  first: Maneuver,
  second: Maneuver,
  distanceMeters: number,
  lang: 'vi' | 'en',
): string {
  const a = core(first, lang)
  const b = core(second, lang)
  const street = speakableStreet(second.streetName)
  const onto = street ? (lang === 'vi' ? ` vào ${street}` : ` onto ${street}`) : ''
  const distance = spokenDistance(distanceMeters, lang)

  return lang === 'vi'
    ? `Sau ${distance}, ${a.toLowerCase()}, sau đó ${b.toLowerCase()}${onto}`
    : `In ${distance}, ${a.toLowerCase()}, then ${b.toLowerCase()}${onto}`
}
