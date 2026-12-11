import type { SketchAlgorithm } from '../src'
import { describe, expect, it } from 'vitest'
import {
  ALGORITHM_DIMS,
  computeDescriptor,
  computeDHashDescriptor,
  computeDistanceGridDescriptor,
  computeHogDescriptor,
  computeHybridDescriptor,
  quantizeVector,
} from '../src/descriptors'
import { extractContours, normalizeBitmap } from '../src/preprocess'
import { rasterizeIconSvg } from '../src/svg-rasterizer'
import { SAMPLE_ICONS } from './helpers'

function l2Norm(vec: Float32Array): number {
  let sum = 0
  for (let i = 0; i < vec.length; i++)
    sum += vec[i] * vec[i]
  return Math.sqrt(sum)
}

describe('descriptors', () => {
  const bmp = extractContours(normalizeBitmap(rasterizeIconSvg(SAMPLE_ICONS[4], 32), 32))

  it.each<SketchAlgorithm>([
    'hybrid',
    'distance-grid',
    'hog',
    'dhash',
  ])(
    'computes descriptor with expected length for %s',
    (algorithm) => {
      const desc = computeDescriptor(bmp, algorithm)
      expect(desc.length).toBe(ALGORITHM_DIMS[algorithm])
      if (algorithm === 'dhash') {
        expect(desc).toBeInstanceOf(Uint8Array)
      }
      else {
        expect(desc).toBeInstanceOf(Float32Array)
        expect(l2Norm(desc as Float32Array)).toBeCloseTo(1, 4)
      }
    },
  )

  it('produces zero-mean unit vectors for distance-grid and supports out buffer reuse', () => {
    const outGrid = new Float32Array(ALGORITHM_DIMS['distance-grid'])
    const grid = computeDistanceGridDescriptor(bmp, 12, 2.6, outGrid)
    expect(grid).toBe(outGrid)
    const mean = grid.reduce((a, b) => a + b, 0) / grid.length
    expect(mean).toBeCloseTo(0, 5)
    expect(l2Norm(grid)).toBeCloseTo(1, 4)

    const outHog = new Float32Array(ALGORITHM_DIMS.hog)
    const hog = computeHogDescriptor(bmp, 4, 8, outHog)
    expect(hog).toEqual(computeHogDescriptor(bmp))
    const hogMean = hog.reduce((a, b) => a + b, 0) / hog.length
    expect(hogMean).toBeCloseTo(0, 5)
    expect(l2Norm(hog)).toBeCloseTo(1, 4)

    const outHybrid = new Float32Array(ALGORITHM_DIMS.hybrid)
    expect(computeHybridDescriptor(bmp, 0.78, 0.22, outHybrid)).toEqual(computeHybridDescriptor(bmp))

    const outHash = new Uint8Array(ALGORITHM_DIMS.dhash)
    expect(computeDHashDescriptor(bmp, outHash)).toEqual(computeDHashDescriptor(bmp))
  })

  it('quantizes float vectors to [-127, 127] and computes exact quantized L2 norm', () => {
    const vec = new Float32Array([0.5, -0.25, 0, 0.125])
    const out = new Int8Array(8)
    const norm = quantizeVector(vec, out, 2)

    expect(out[2]).toBe(127)
    expect(out[3]).toBe(-63)
    expect(out[4]).toBe(0)
    expect(out[5]).toBe(32)

    const expectedNorm = Math.sqrt(127 ** 2 + 63 ** 2 + 32 ** 2)
    expect(norm).toBeCloseTo(expectedNorm, 4)

    // Zero vector quantizes cleanly to 0 with norm 0
    const zeroOut = new Int8Array(4).fill(9)
    expect(quantizeVector(new Float32Array(4), zeroOut, 0)).toBe(0)
    expect(Array.from(zeroOut)).toEqual([0, 0, 0, 0])
  })
})
