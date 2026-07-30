import { describe, expect, it } from 'vitest'
import { polygonAt } from './BuildingsLayer'

/** A unit square with its lower-left corner at (x, y). */
function square(x: number, y: number): GeoJSON.Position[][] {
  return [
    [
      [x, y],
      [x + 1, y],
      [x + 1, y + 1],
      [x, y + 1],
      [x, y],
    ],
  ]
}

describe('polygonAt', () => {
  const multi: GeoJSON.Geometry = {
    type: 'MultiPolygon',
    coordinates: [square(0, 0), square(10, 10), square(20, 20)],
  }

  it('picks only the polygon containing the tap', () => {
    // This is the bug it exists for: vector tiles hand back a MultiPolygon
    // covering every building merged into one feature, and highlighting the
    // raw geometry lit up half a block.
    const picked = polygonAt(multi, [10.5, 10.5])
    expect(picked.type).toBe('Polygon')
    expect((picked as GeoJSON.Polygon).coordinates).toEqual(square(10, 10))
  })

  it('picks the first polygon for each of the other parts', () => {
    expect((polygonAt(multi, [0.5, 0.5]) as GeoJSON.Polygon).coordinates).toEqual(square(0, 0))
    expect((polygonAt(multi, [20.5, 20.5]) as GeoJSON.Polygon).coordinates).toEqual(square(20, 20))
  })

  it('falls back to the first part when the tap lands outside every polygon', () => {
    // Tapping a roof edge can miss by a fraction; returning the whole merged
    // feature would be worse than picking one building.
    const picked = polygonAt(multi, [100, 100])
    expect(picked.type).toBe('Polygon')
    expect((picked as GeoJSON.Polygon).coordinates).toEqual(square(0, 0))
  })

  it('leaves a plain Polygon untouched', () => {
    const single: GeoJSON.Geometry = { type: 'Polygon', coordinates: square(0, 0) }
    expect(polygonAt(single, [0.5, 0.5])).toBe(single)
  })

  it('does not treat a point on the far side of a gap as inside', () => {
    // The gap between the squares must not be claimed by either.
    const picked = polygonAt(multi, [5, 5])
    expect((picked as GeoJSON.Polygon).coordinates).toEqual(square(0, 0))
  })
})
