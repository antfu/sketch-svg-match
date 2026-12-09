import type { SketchAlgorithm, SketchIndex, Stroke } from '../src'
import { icons as lucide } from '@iconify-json/lucide'
import { icons as mdi } from '@iconify-json/mdi'
import { icons as tabler } from '@iconify-json/tabler'
import { describe, it } from 'vitest'
import {
  buildIndexFromIconifyJSON,
  deserializeIndex,
  matchById,
  matchPrepared,
  matchStrokes,
  mergeIndexes,
  prepareStrokeQuery,
  serializeIndex,
} from '../src'

const ALGORITHMS: readonly SketchAlgorithm[] = [
  'hybrid',
  'hog',
  'distance-grid',
  'dhash',
]

const CLOCK_STROKES: Stroke[] = [
  {
    points: Array.from({ length: 21 }, (_, i) => {
      const a = (i / 20) * Math.PI * 2
      return { x: 50 + Math.cos(a) * 36, y: 50 + Math.sin(a) * 36 }
    }),
  },
  {
    points: [
      { x: 50, y: 26 },
      { x: 50, y: 50 },
      { x: 68, y: 60 },
    ],
  },
]

const lucideIndexes = {} as Record<SketchAlgorithm, SketchIndex>
const combinedIndexes = {} as Record<SketchAlgorithm, SketchIndex>
const mdiBuffers = {} as Record<SketchAlgorithm, ArrayBuffer>

for (const algo of ALGORITHMS) {
  const lIdx = buildIndexFromIconifyJSON(lucide, { algorithm: algo, includePrefix: true })
  const mIdx = buildIndexFromIconifyJSON(mdi, { algorithm: algo, includePrefix: true })
  const tIdx = buildIndexFromIconifyJSON(tabler, { algorithm: algo, includePrefix: true })
  lucideIndexes[algo] = lIdx
  combinedIndexes[algo] = mergeIndexes([lIdx, mIdx, tIdx])
  mdiBuffers[algo] = serializeIndex(mIdx)
}

const lucideCount = lucideIndexes.hybrid.ids.length
const mdiCount = Object.keys(mdi.icons).length
const combinedCount = combinedIndexes.hybrid.ids.length

const BENCH_OPTIONS = { time: 500, warmupTime: 100 }
const BUILD_BENCH_OPTIONS = { time: 500, warmupTime: 100, iterations: 5 }

describe('sketch-svg-match benchmarks', () => {
  it(`index build (lucide, ${lucideCount} icons)`, { timeout: 60_000 }, async (ctx) => {
    await ctx.bench.compare(
      ...ALGORITHMS.map(algo =>
        ctx.bench(`buildIndexFromIconifyJSON [${algo}]`, () => {
          buildIndexFromIconifyJSON(lucide, { algorithm: algo })
        }),
      ),
      BUILD_BENCH_OPTIONS,
    )
  })

  it(`prepared query across algorithms (${combinedCount} icons)`, { timeout: 60_000 }, async (ctx) => {
    await ctx.bench.compare(
      ...ALGORITHMS.map((algo) => {
        const idx = combinedIndexes[algo]
        const prepared = prepareStrokeQuery(CLOCK_STROKES, algo)!
        return ctx.bench(`matchPrepared [${algo}]`, () => {
          matchPrepared(idx, prepared, { limit: 60 })
        })
      }),
      BENCH_OPTIONS,
    )
  })

  it(`end-to-end query modes (hybrid, ${combinedCount} icons)`, { timeout: 60_000 }, async (ctx) => {
    const hybridIdx = combinedIndexes.hybrid
    await ctx.bench.compare(
      ctx.bench('matchStrokes (default)', () => {
        matchStrokes(hybridIdx, CLOCK_STROKES, { limit: 60 })
      }),
      ctx.bench('matchStrokes (mirror)', () => {
        matchStrokes(hybridIdx, CLOCK_STROKES, { limit: 60, mirror: true })
      }),
      ctx.bench('matchStrokes (mirror + rotate)', () => {
        matchStrokes(hybridIdx, CLOCK_STROKES, { limit: 60, mirror: true, rotate: true })
      }),
      ctx.bench('matchById (top 12)', () => {
        matchById(hybridIdx, 'lucide:clock', { limit: 12 })
      }),
      BENCH_OPTIONS,
    )
  })

  it(`binary serialization & deserialization (mdi, ${mdiCount} icons)`, { timeout: 60_000 }, async (ctx) => {
    const mdiHybrid = buildIndexFromIconifyJSON(mdi, { algorithm: 'hybrid' })
    await ctx.bench.compare(
      ctx.bench('serializeIndex [hybrid]', () => {
        serializeIndex(mdiHybrid)
      }),
      ...ALGORITHMS.map(algo =>
        ctx.bench(`deserializeIndex [${algo}]`, () => {
          deserializeIndex(mdiBuffers[algo])
        }),
      ),
      BENCH_OPTIONS,
    )
  })
})
