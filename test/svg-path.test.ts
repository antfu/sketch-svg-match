import { describe, expect, it } from 'vitest'
import {
  makeEllipsePolyline,
  makeRectPolyline,
  parsePath,
  parsePointsAttr,
} from '../src/svg-path'

describe('parsePath', () => {
  it('parses absolute moveto and lineto commands', () => {
    expect(parsePath('M0 0L10 0L10 10')).toEqual([
      {
        points: [0, 0, 10, 0, 10, 10],
        closed: false,
      },
    ])
  })

  it('treats extra coordinate pairs after moveto as implicit lineto', () => {
    expect(parsePath('M0 0 10 0 10 10')).toEqual([
      {
        points: [0, 0, 10, 0, 10, 10],
        closed: false,
      },
    ])
  })

  it('repeats the last command for implicit coordinate pairs', () => {
    expect(parsePath('M0 0L1 0 2 0 3 0')[0].points).toEqual([0, 0, 1, 0, 2, 0, 3, 0])
  })

  it('resolves relative commands against the current point', () => {
    expect(parsePath('m10 10 5 0 -5 5')).toEqual([
      {
        points: [10, 10, 15, 10, 10, 15],
        closed: false,
      },
    ])
    expect(parsePath('M10 10l5 0')).toEqual([
      {
        points: [10, 10, 15, 10],
        closed: false,
      },
    ])
  })

  it('handles horizontal and vertical commands, absolute and relative', () => {
    expect(parsePath('M0 0H10V20h5v-5')[0].points).toEqual([0, 0, 10, 0, 10, 20, 15, 20, 15, 15])
  })

  it('closes subpaths and appends the start point', () => {
    const [line] = parsePath('M0 0L10 0L10 10Z')
    expect(line.closed).toBe(true)
    expect(line.points).toEqual([0, 0, 10, 0, 10, 10, 0, 0])
  })

  it('does not duplicate the start point when already closed by a lineto', () => {
    const [line] = parsePath('M0 0L10 0L0 0Z')
    expect(line.closed).toBe(true)
    expect(line.points).toEqual([0, 0, 10, 0, 0, 0])
  })

  it('splits multiple moveto subpaths', () => {
    expect(parsePath('M0 0L1 1M5 5L6 6')).toEqual([
      {
        points: [0, 0, 1, 1],
        closed: false,
      },
      {
        points: [5, 5, 6, 6],
        closed: false,
      },
    ])
  })

  it('reads packed numbers with signs, decimals, and exponents', () => {
    expect(parsePath('M10-20L.5.5')[0].points).toEqual([10, -20, 0.5, 0.5])
    expect(parsePath('M0 0L1.5e1 0')[0].points).toEqual([0, 0, 15, 0])
  })

  it('flattens cubic curves into six steps ending at the endpoint', () => {
    const [curve] = parsePath('M0 0C0 10 10 10 30 0')
    // start point plus six flattened points, interleaved
    expect(curve.points).toHaveLength(14)
    expect(curve.points[6]).toBeCloseTo(7.5)
    expect(curve.points[7]).toBeCloseTo(7.5)
    expect(curve.points[12]).toBeCloseTo(30)
    expect(curve.points[13]).toBeCloseTo(0)
  })

  it('flattens relative cubic curves against the current point', () => {
    const [curve] = parsePath('M10 10c0 5 5 5 10 0')
    expect(curve.points[12]).toBeCloseTo(20)
    expect(curve.points[13]).toBeCloseTo(10)
  })

  it('supports smooth cubic commands', () => {
    const [curve] = parsePath('M0 0C0 10 10 10 30 0S40 -10 50 0')
    expect(curve.points).toHaveLength(26)
    expect(curve.points[24]).toBeCloseTo(50)
    expect(curve.points[25]).toBeCloseTo(0)
  })

  it('flattens quadratic curves into six steps ending at the endpoint', () => {
    const [curve] = parsePath('M0 0Q10 20 20 0')
    expect(curve.points).toHaveLength(14)
    expect(curve.points[6]).toBeCloseTo(10)
    expect(curve.points[7]).toBeCloseTo(10)
    expect(curve.points[12]).toBeCloseTo(20)
    expect(curve.points[13]).toBeCloseTo(0)
  })

  it('supports smooth quadratic commands', () => {
    const [curve] = parsePath('M0 0Q10 20 20 0T40 0')
    expect(curve.points).toHaveLength(26)
    expect(curve.points[24]).toBeCloseTo(40)
    expect(curve.points[25]).toBeCloseTo(0)
  })

  it('flattens arcs and reads packed arc flags', () => {
    const [arc] = parsePath('M0 0A10 10 0 0 1 20 0')
    expect(arc.points[0]).toBe(0)
    expect(arc.points[1]).toBe(0)
    const n = arc.points.length
    expect(arc.points[n - 2]).toBeCloseTo(20)
    expect(arc.points[n - 1]).toBeCloseTo(0)

    const [packed] = parsePath('M0 0A10 10 0 0110 10')
    const m = packed.points.length
    expect(packed.points[m - 2]).toBeCloseTo(10)
    expect(packed.points[m - 1]).toBeCloseTo(10)
  })

  it('reduces a degenerate arc to a straight point', () => {
    expect(parsePath('M0 0A0 10 0 0 1 20 5')[0].points).toEqual([0, 0, 20, 5])
  })

  it('returns no polylines for empty or command-only input', () => {
    expect(parsePath('')).toEqual([])
    expect(parsePath('  ')).toEqual([])
    expect(parsePath('M')).toEqual([])
  })
})

describe('parsePointsAttr', () => {
  it('returns null without at least two points', () => {
    expect(parsePointsAttr(undefined, false)).toBeNull()
    expect(parsePointsAttr('', false)).toBeNull()
    expect(parsePointsAttr('1,2 3', false)).toBeNull()
  })

  it('parses comma and whitespace separated points', () => {
    expect(parsePointsAttr('0,0 10,0 10,10', false)).toEqual({
      points: [0, 0, 10, 0, 10, 10],
      closed: false,
    })
  })

  it('appends the first point when closed', () => {
    expect(parsePointsAttr('0 0 10 0 10 10', true)).toEqual({
      points: [0, 0, 10, 0, 10, 10, 0, 0],
      closed: true,
    })
  })

  it('drops a trailing unpaired number', () => {
    expect(parsePointsAttr('0 0 10 0 10', false)).toEqual({
      points: [0, 0, 10, 0],
      closed: false,
    })
  })
})

describe('makeEllipsePolyline', () => {
  it('builds a closed polyline starting and ending at the rightmost point', () => {
    const ellipse = makeEllipsePolyline(10, 20, 5, 3, 4)
    expect(ellipse.closed).toBe(true)
    expect(ellipse.points).toHaveLength(10)
    expect(ellipse.points[0]).toBeCloseTo(15)
    expect(ellipse.points[1]).toBeCloseTo(20)
    expect(ellipse.points[2]).toBeCloseTo(10)
    expect(ellipse.points[3]).toBeCloseTo(23)
    expect(ellipse.points[8]).toBeCloseTo(15)
    expect(ellipse.points[9]).toBeCloseTo(20)
  })

  it('uses 24 steps by default', () => {
    expect(makeEllipsePolyline(0, 0, 1, 1).points).toHaveLength(50)
  })
})

describe('makeRectPolyline', () => {
  it('builds sharp corners without rounding', () => {
    expect(makeRectPolyline(1, 2, 20, 10, 0, 0)).toEqual({
      points: [1, 2, 21, 2, 21, 12, 1, 12, 1, 2],
      closed: true,
    })
  })

  it('rounds corners and closes back at the first point', () => {
    const rect = makeRectPolyline(0, 0, 20, 10, 5, 5)
    expect(rect.closed).toBe(true)
    expect(rect.points).toHaveLength(42)
    expect(rect.points[0]).toBeCloseTo(15)
    expect(rect.points[1]).toBeCloseTo(0)
    expect(rect.points[40]).toBeCloseTo(rect.points[0])
    expect(rect.points[41]).toBeCloseTo(rect.points[1])
  })

  it('clamps radii to half the width and height', () => {
    const rect = makeRectPolyline(0, 0, 20, 10, 100, 0)
    expect(rect.points[0]).toBeCloseTo(10)
    expect(rect.points[1]).toBeCloseTo(0)
  })
})
