import type { ManeuverModifier, ManeuverType } from '@/providers/types'

/**
 * Turn arrows.
 *
 * Drawn rather than loaded as an icon font so they stay crisp at the very large
 * sizes Car Mode uses, and so they inherit colour from the surrounding banner.
 */
export function ManeuverIcon({
  type,
  modifier,
  size = 40,
  className,
}: {
  type: ManeuverType
  modifier: ManeuverModifier
  size?: number
  className?: string
}) {
  const path = pathFor(type, modifier)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      className={className}
      role="img"
      aria-hidden="true"
    >
      <path
        d={path}
        stroke="currentColor"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}

function pathFor(type: ManeuverType, modifier: ManeuverModifier): string {
  if (type === 'arrive') {
    // Destination pin.
    return 'M24 42s12-11 12-19a12 12 0 1 0-24 0c0 8 12 19 12 19Z M24 21v.01'
  }
  if (type === 'depart') return 'M24 42V12 M24 12l-8 8 M24 12l8 8'
  if (type === 'uturn') {
    return 'M18 42V22a8 8 0 0 1 16 0v8 M34 30l-5-5 M34 30l5-5'
  }
  if (type === 'roundabout' || type === 'exit-roundabout') {
    return 'M24 42V30 M24 30a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z M31 20l8-8 M39 12h-8 M39 12v8'
  }
  if (type === 'merge') {
    return 'M24 42V26c0-6 4-9 10-12 M34 14l-6 1 M34 14l1 6'
  }
  if (type === 'ferry') {
    return 'M10 34h28l-4 8H14l-4-8Z M24 34V16 M16 24h16'
  }

  switch (modifier) {
    case 'left':
      return 'M24 42V22a6 6 0 0 0-6-6h-8 M18 8l-8 8 M18 24l-8-8'
    case 'right':
      return 'M24 42V22a6 6 0 0 1 6-6h8 M30 8l8 8 M30 24l8-8'
    case 'slight-left':
      return 'M26 42V28c0-6-2-9-8-14 M18 14h-6 M12 14v6'
    case 'slight-right':
      return 'M22 42V28c0-6 2-9 8-14 M30 14h6 M36 14v6'
    case 'sharp-left':
      return 'M26 42V26a8 8 0 0 0-8-8h-4 M20 12l-6 6 M20 24l-6-6'
    case 'sharp-right':
      return 'M22 42V26a8 8 0 0 1 8-8h4 M28 12l6 6 M28 24l6-6'
    default:
      // Straight ahead.
      return 'M24 42V12 M24 12l-8 8 M24 12l8 8'
  }
}
