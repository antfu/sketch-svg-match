import type { IconifyJSONLike, SketchAlgorithm } from '../src'
import { describe, expect, it, vi } from 'vitest'
import {
  createIndex,
  deserializeIndex,
  filterIndex,
  match,
  matchById,
  mergeIndexes,
  mergeMatches,
  prepareQuery,
  serializeIndex,
} from '../src'
import { circleStroke, poly, SAMPLE_ICONS } from './helpers'

describe('matcher', () => {
  it.each<SketchAlgorithm>([
    'hybrid',
    'hog',
    'distance-grid',
    'dhash',
  ])(
    'matches basic sketches and binary round-trip (%s)',
    (algorithm) => {
      const index = createIndex(SAMPLE_ICONS, { algorithm })
      const restored = deserializeIndex(serializeIndex(index))

      // Shorthand [x, y] tuple strokes
      const plusMatches = match(restored, [
        [
          [50, 10],
          [50, 90],
        ],
        [
          [10, 50],
          [90, 50],
        ],
      ])
      expect(plusMatches[0].id).toBe('plus')

      // { points } Stroke objects
      const circleMatches = match(restored, [
        circleStroke(50, 50, 35),
      ])
      expect(circleMatches[0].id).toBe('circle')

      // Point-array strokes
      const squareMatches = match(restored, [
        [
          { x: 15, y: 15 },
          { x: 85, y: 15 },
          { x: 85, y: 85 },
          { x: 15, y: 85 },
          { x: 15, y: 15 },
        ],
      ])
      expect(squareMatches[0].id).toBe('square-filled')
    },
  )

  it('creates indexes from Record<string, string>, SvgStringInput[], IconSvgInput[], and IconifyJSONLike', () => {
    const plusSvg = '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M12 5v14M5 12h14"/></svg>'
    const circleSvg = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg>'

    const fromMap = createIndex({ plus: plusSvg, circle: circleSvg })
    expect(fromMap.ids).toEqual(['plus', 'circle'])
    expect(match(fromMap, plusSvg)[0].id).toBe('plus')

    const fromSvgArray = createIndex([
      { id: 'plus', svg: plusSvg },
      { id: 'circle', svg: circleSvg },
    ])
    expect(fromSvgArray.ids).toEqual(['plus', 'circle'])
    expect(match(fromSvgArray, { svg: circleSvg })[0].id).toBe('circle')

    const iconifySet: IconifyJSONLike = {
      prefix: 'demo',
      width: 24,
      height: 24,
      icons: {
        'chevron-right': { body: '<path fill="none" stroke="currentColor" stroke-width="2" d="m9 6 6 6-6 6"/>' },
        'chevron-left': { body: '<path fill="none" stroke="currentColor" stroke-width="2" d="m15 6-6 6 6 6"/>' },
      },
    }
    const prefixed = createIndex(iconifySet, { includePrefix: true })
    expect(prefixed.ids).toEqual(['demo:chevron-right', 'demo:chevron-left'])

    // SvgQueryInput with hFlip flips chevron-right to match chevron-left
    const flipped = match(prefixed, {
      body: iconifySet.icons['chevron-right'].body,
      width: 24,
      height: 24,
      hFlip: true,
    })
    expect(flipped[0].id).toBe('demo:chevron-left')
  })

  it.each<SketchAlgorithm>(['hybrid', 'dhash'])(
    'supports mirror and 90-degree rotation invariance (%s)',
    (algorithm) => {
      const index = createIndex(SAMPLE_ICONS, { algorithm })

      const leftChevron = [
        poly([
          [66, 16],
          [32, 50],
          [66, 84],
        ]),
      ]
      const mirrored = match(index, leftChevron, { mirror: true })
      expect(mirrored[0].id).toBe('chevron-right')

      const downArrow = [
        poly([
          [50, 14],
          [50, 84],
        ]),
        poly([
          [24, 58],
          [50, 84],
          [76, 58],
        ]),
      ]
      const rotated = match(index, downArrow, { rotate: true })
      expect(rotated[0].id).toBe('arrow-right')

      // Combined mirror + rotate generates 8 variants
      const query8 = prepareQuery(downArrow, { algorithm, mirror: true, rotate: true })!
      expect(query8.variantCount).toBe(8)
      expect(match(index, query8)[0].id).toBe('arrow-right')
    },
  )

  it('supports SVG string queries, filterIds, excludeIds, minScore, and edge cases', () => {
    const index = createIndex(SAMPLE_ICONS, { algorithm: 'hybrid' })

    const plusSvg = '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M12 5v14M5 12h14"/></svg>'
    expect(match(index, plusSvg, { limit: 3 })[0].id).toBe('plus')

    const filtered = match(index, SAMPLE_ICONS[0], {
      filterIds: new Set(['plus', 'circle']),
    })
    expect(filtered.map(m => m.id)).toEqual(['plus', 'circle'])

    const excluded = match(index, SAMPLE_ICONS[0], {
      excludeIds: new Set(['plus']),
    })
    expect(excluded.some(m => m.id === 'plus')).toBe(false)

    const highMin = match(index, SAMPLE_ICONS[0], { minScore: 0.999999 })
    expect(highMin.length).toBeLessThanOrEqual(1)

    expect(match(index, SAMPLE_ICONS[0], { limit: 0 })).toEqual([])
    expect(match(index, [])).toEqual([])
    expect(match([], [
      [
        [0, 0],
        [10, 10],
      ],
    ])).toEqual([])
    expect(match([], plusSvg)).toEqual([])
    expect(matchById(index, 'non-existent')).toEqual([])
    expect(prepareQuery([])).toBeNull()
    expect(prepareQuery({ index, id: 'non-existent' })).toBeNull()
  })

  it('supports multi-index matching, prepared queries, filterIndex, mergeIndexes, and mergeMatches', () => {
    const a = createIndex(SAMPLE_ICONS.slice(0, 2), { algorithm: 'hybrid' })
    const b = createIndex(SAMPLE_ICONS.slice(2), { algorithm: 'hybrid' })
    const merged = mergeIndexes([a, b])

    expect(merged.ids).toEqual(SAMPLE_ICONS.map(i => i.id))

    const strokes = [
      poly([
        [50, 10],
        [50, 90],
      ]),
      poly([
        [10, 50],
        [90, 50],
      ]),
    ]
    const fromMerged = match(merged, strokes, { limit: 5 })
    const fromChunks = match([a, b], strokes, { limit: 5 })
    expect(fromChunks).toEqual(fromMerged)

    const prepared = prepareQuery(strokes)!
    const incA = match(a, prepared, { limit: 5 })
    const incB = match(b, prepared, { limit: 5 })
    expect(mergeMatches(incA, incB, 5)).toEqual(fromMerged)

    const idQuery = prepareQuery({
      index: [a, b],
      id: 'plus',
    })!
    const byIdMerged = matchById(merged, 'plus', { limit: 4 })
    const byIdChunks = matchById([a, b], 'plus', { limit: 4 })
    expect(byIdChunks).toEqual(byIdMerged)
    expect(match([a, b], idQuery, {
      limit: 4,
      excludeIds: new Set(['plus']),
    })).toEqual(byIdMerged)

    // filterIndex returns same reference when all items pass
    expect(filterIndex(merged, () => true)).toBe(merged)
    const filtered = filterIndex(merged, id => id === 'plus' || id === 'circle')
    expect(filtered.ids).toEqual(['plus', 'circle'])
    expect(filtered.norms?.length).toBe(2)

    const dhashA = createIndex(SAMPLE_ICONS.slice(0, 2), { algorithm: 'dhash' })
    const dhashB = createIndex(SAMPLE_ICONS.slice(2), { algorithm: 'dhash' })
    const dhashMerged = mergeIndexes([dhashA, dhashB])
    expect(dhashMerged.ids.length).toBe(SAMPLE_ICONS.length)
    expect(matchById(dhashMerged, 'plus', { limit: 3 }).some(m => m.id === 'plus')).toBe(false)

    const dhashFiltered = filterIndex(dhashMerged, id => id === 'circle')
    expect(dhashFiltered.ids).toEqual(['circle'])
    expect(dhashFiltered.vectors.length).toBe(dhashMerged.dims)

    const deduped = mergeMatches(
      [
        { id: 'a', score: 0.9 },
        { id: 'b', score: 0.7 },
      ],
      [
        { id: 'b', score: 0.85 },
        { id: 'c', score: 0.6 },
      ],
      3,
    )
    expect(deduped).toEqual([
      { id: 'a', score: 0.9 },
      { id: 'b', score: 0.85 },
      { id: 'c', score: 0.6 },
    ])
    expect(mergeMatches([], [
      { id: 'x', score: 0.5 },
    ], 2)).toEqual([
      { id: 'x', score: 0.5 },
    ])
    expect(mergeMatches([
      { id: 'x', score: 0.5 },
    ], [], 2)).toEqual([
      { id: 'x', score: 0.5 },
    ])
  })

  it('validates algorithm mismatches and invokes onProgress during indexing', () => {
    const hybridIdx = createIndex(SAMPLE_ICONS, { algorithm: 'hybrid' })
    const hogIdx = createIndex(SAMPLE_ICONS, { algorithm: 'hog' })

    expect(() => mergeIndexes([])).toThrow(/empty/i)
    expect(() => mergeIndexes([hybridIdx, hogIdx])).toThrow(/same algorithm/i)

    const hogQuery = prepareQuery(SAMPLE_ICONS[0], { algorithm: 'hog' })!
    expect(() => match(hybridIdx, hogQuery)).toThrow(/does not match/i)

    const onProgress = vi.fn()
    createIndex(SAMPLE_ICONS, { algorithm: 'hybrid', onProgress })
    expect(onProgress).toHaveBeenCalledWith(SAMPLE_ICONS.length, SAMPLE_ICONS.length)
  })
})
