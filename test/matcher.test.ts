import type { IconifyJSONLike, SketchAlgorithm } from '../src'
import { describe, expect, it, vi } from 'vitest'
import {
  applyBitmapTransforms,
  buildIndexFromIconifyJSON,
  buildIndexFromIcons,
  deserializeIndex,
  filterIndex,
  getIconIndex,
  matchBitmap,
  matchById,
  matchIcon,
  matchPrepared,
  matchStrokes,
  mergeIndexes,
  mergeMatches,
  parseSvgString,
  prepareIconQuery,
  prepareIdQuery,
  prepareStrokeQuery,
  rasterizeIconSvg,
  resolveIconifyIcon,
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
      const index = buildIndexFromIcons(SAMPLE_ICONS, { algorithm })
      const restored = deserializeIndex(serializeIndex(index))

      const plusMatches = matchStrokes(restored, [
        poly([
          [50, 10],
          [50, 90],
        ]),
        poly([
          [10, 50],
          [90, 50],
        ]),
      ])
      expect(plusMatches[0].id).toBe('plus')

      const circleMatches = matchStrokes(restored, [
        circleStroke(50, 50, 35),
      ])
      expect(circleMatches[0].id).toBe('circle')

      const squareMatches = matchStrokes(restored, [
        poly([
          [15, 15],
          [85, 15],
          [85, 85],
          [15, 85],
          [15, 15],
        ]),
      ])
      expect(squareMatches[0].id).toBe('square-filled')
    },
  )

  it.each<SketchAlgorithm>(['hybrid', 'dhash'])(
    'supports mirror and 90-degree rotation invariance (%s)',
    (algorithm) => {
      const index = buildIndexFromIcons(SAMPLE_ICONS, { algorithm })

      const leftChevron = [
        poly([
          [66, 16],
          [32, 50],
          [66, 84],
        ]),
      ]
      const mirrored = matchStrokes(index, leftChevron, { mirror: true })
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
      const rotated = matchStrokes(index, downArrow, { rotate: true })
      expect(rotated[0].id).toBe('arrow-right')

      // Combined mirror + rotate generates 8 variants
      const query8 = prepareStrokeQuery(downArrow, algorithm, { mirror: true, rotate: true })!
      expect(query8.variantCount).toBe(8)
      expect(matchPrepared(index, query8)[0].id).toBe('arrow-right')
    },
  )

  it('supports matchBitmap, matchIcon, filterIds, excludeIds, minScore, and limit edge cases', () => {
    const index = buildIndexFromIcons(SAMPLE_ICONS, { algorithm: 'hybrid' })

    const plusBmp = rasterizeIconSvg(SAMPLE_ICONS[0], 32)
    expect(matchBitmap(index, plusBmp, { limit: 2 })[0].id).toBe('plus')

    const parsed = parseSvgString('<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M12 5v14M5 12h14"/></svg>', 'my-plus')
    expect(matchIcon(index, parsed, { limit: 3 })[0].id).toBe('plus')

    const filtered = matchIcon(index, SAMPLE_ICONS[0], {
      filterIds: new Set(['plus', 'circle']),
    })
    expect(filtered.map(m => m.id)).toEqual(['plus', 'circle'])

    const excluded = matchIcon(index, SAMPLE_ICONS[0], {
      excludeIds: new Set(['plus']),
    })
    expect(excluded.some(m => m.id === 'plus')).toBe(false)

    const highMin = matchIcon(index, SAMPLE_ICONS[0], { minScore: 0.999999 })
    expect(highMin.length).toBeLessThanOrEqual(1)

    expect(matchIcon(index, SAMPLE_ICONS[0], { limit: 0 })).toEqual([])
    expect(matchStrokes(index, [])).toEqual([])
    expect(matchStrokes([], [
      poly([
        [0, 0],
        [10, 10],
      ]),
    ])).toEqual([])
    expect(matchBitmap([], plusBmp)).toEqual([])
    expect(matchIcon([], SAMPLE_ICONS[0])).toEqual([])
    expect(matchById(index, 'non-existent')).toEqual([])
  })

  it('supports multi-index matching, prepared queries, filterIndex, mergeIndexes, and mergeMatches', () => {
    const a = buildIndexFromIcons(SAMPLE_ICONS.slice(0, 2), { algorithm: 'hybrid' })
    const b = buildIndexFromIcons(SAMPLE_ICONS.slice(2), { algorithm: 'hybrid' })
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
    const fromMerged = matchStrokes(merged, strokes, { limit: 5 })
    const fromChunks = matchStrokes([a, b], strokes, { limit: 5 })
    expect(fromChunks).toEqual(fromMerged)

    const prepared = prepareStrokeQuery(strokes, 'hybrid')!
    const incA = matchPrepared(a, prepared, { limit: 5 })
    const incB = matchPrepared(b, prepared, { limit: 5 })
    expect(mergeMatches(incA, incB, 5)).toEqual(fromMerged)

    expect(getIconIndex(merged, 'arrow-right')).toBe(4)
    expect(getIconIndex(merged, 'missing')).toBe(-1)

    const idQuery = prepareIdQuery([a, b], 'plus')!
    const byIdMerged = matchById(merged, 'plus', { limit: 4 })
    const byIdChunks = matchById([a, b], 'plus', { limit: 4 })
    expect(byIdChunks).toEqual(byIdMerged)
    expect(matchPrepared([a, b], idQuery, { limit: 4, excludeSelfId: 'plus' })).toEqual(byIdMerged)

    // filterIndex returns same reference when all items pass
    expect(filterIndex(merged, () => true)).toBe(merged)
    const filtered = filterIndex(merged, id => id === 'plus' || id === 'circle')
    expect(filtered.ids).toEqual(['plus', 'circle'])
    expect(filtered.norms?.length).toBe(2)

    const dhashA = buildIndexFromIcons(SAMPLE_ICONS.slice(0, 2), { algorithm: 'dhash' })
    const dhashB = buildIndexFromIcons(SAMPLE_ICONS.slice(2), { algorithm: 'dhash' })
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
    const hybridIdx = buildIndexFromIcons(SAMPLE_ICONS, { algorithm: 'hybrid' })
    const hogIdx = buildIndexFromIcons(SAMPLE_ICONS, { algorithm: 'hog' })

    expect(() => mergeIndexes([])).toThrow(/empty/i)
    expect(() => mergeIndexes([hybridIdx, hogIdx])).toThrow(/same algorithm/i)

    const hogQuery = prepareIconQuery(SAMPLE_ICONS[0], 'hog')
    expect(() => matchPrepared(hybridIdx, hogQuery)).toThrow(/does not match/i)

    const onProgress = vi.fn()
    buildIndexFromIcons(SAMPLE_ICONS, { algorithm: 'hybrid', onProgress })
    expect(onProgress).toHaveBeenCalledWith(SAMPLE_ICONS.length, SAMPLE_ICONS.length)
  })

  it('resolves Iconify aliases including chained transforms and cycle protection', () => {
    const fakeSet: IconifyJSONLike = {
      prefix: 'demo',
      width: 24,
      height: 24,
      icons: {
        'chevron-right': {
          body: '<path fill="none" stroke="currentColor" stroke-width="2" d="m9 6 6 6-6 6"/>',
        },
        'chevron-left': {
          body: '<path fill="none" stroke="currentColor" stroke-width="2" d="m15 6-6 6 6 6"/>',
        },
      },
      aliases: {
        'next': { parent: 'chevron-right' },
        'prev': { parent: 'next', hFlip: true },
        'rot': { parent: 'chevron-right', rotate: 1, vFlip: true },
        'loop-a': { parent: 'loop-b' },
        'loop-b': { parent: 'loop-a' },
      },
    }

    const plain = resolveIconifyIcon(fakeSet, 'next')!
    expect(plain.canonicalName).toBe('chevron-right')
    expect(plain.hasTransform).toBe(false)
    expect(plain.icon.id).toBe('demo:next')

    const unprefixed = resolveIconifyIcon(fakeSet, 'next', { includePrefix: false })!
    expect(unprefixed.icon.id).toBe('next')

    const flipped = resolveIconifyIcon(fakeSet, 'prev')!
    expect(flipped.canonicalName).toBe('chevron-right')
    expect(flipped.hasTransform).toBe(true)
    expect(flipped.hFlip).toBe(true)

    const idx = buildIndexFromIconifyJSON(fakeSet, { algorithm: 'hybrid' })
    const q = prepareIconQuery(flipped.icon, 'hybrid', {
      hFlip: flipped.hFlip,
      vFlip: flipped.vFlip,
      iconRotate: flipped.rotate,
    })
    expect(matchPrepared(idx, q, { limit: 2 })[0].id).toBe('chevron-left')

    // Transform helper handles flips and negative/modulo rotations
    const raw = rasterizeIconSvg(SAMPLE_ICONS[2], 16)
    const transformed = applyBitmapTransforms(raw, { hFlip: true, vFlip: true, rotate: 4 })
    expect(transformed.width).toBe(16)
    expect(transformed.height).toBe(16)

    // Cyclic & missing aliases terminate cleanly
    expect(resolveIconifyIcon(fakeSet, 'loop-a')).toBeNull()
    expect(resolveIconifyIcon(fakeSet, 'does-not-exist')).toBeNull()
  })
})
