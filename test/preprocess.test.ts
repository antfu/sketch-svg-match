import { describe, expect, it } from 'vitest'
import {
  cleanStrokes,
  extractContours,
  mirrorBitmapHorizontal,
  mirrorBitmapVertical,
  normalizeBitmap,
  rasterizeStrokes,
  rotateBitmap90CW,
} from '../src/preprocess'
import { rasterizeIconSvg } from '../src/svg-rasterizer'
import { poly } from './helpers'

describe('preprocess', () => {
  it('cleans noisy freehand strokes while preserving sparse polygon corners and endpoints', () => {
    expect(cleanStrokes([])).toEqual([])

    // Sparse square corners must remain intact (not rounded by smoothing)
    const square = [
      poly([
        [10, 10],
        [90, 10],
        [90, 90],
        [10, 90],
        [10, 10],
      ]),
    ]
    expect(cleanStrokes(square)).toEqual(square)

    // Dense noisy horizontal stroke with duplicate bursts gets deduplicated, smoothed, and simplified
    const noisyLine = [
      {
        points: Array.from({ length: 61 }, (_, i) => {
          const x = (i / 60) * 100
          let tremor = 0
          if (i > 0 && i < 60) {
            tremor = i % 2 === 0
              ? 1.5
              : -1.5
          }
          return { x, y: 50 + tremor }
        }),
      },
    ]
    const cleaned = cleanStrokes(noisyLine)
    expect(cleaned).toHaveLength(1)
    expect(cleaned[0].points.length).toBeLessThan(noisyLine[0].points.length)
    expect(cleaned[0].points[0]).toEqual({ x: 0, y: 50 })
    expect(cleaned[0].points[cleaned[0].points.length - 1]).toEqual({ x: 100, y: 50 })
    const maxDeviation = Math.max(...cleaned[0].points.map(p => Math.abs(p.y - 50)))
    expect(maxDeviation).toBeLessThan(1.2)
  })

  it('rasterizes empty, single-point, and multi-segment strokes', () => {
    const empty = rasterizeStrokes([], 32)
    expect(empty.data.every(v => v === 0)).toBe(true)

    const dot = rasterizeStrokes([
      {
        points: [
          { x: 10, y: 20 },
        ],
      },
    ], 32)
    expect(dot.data.some(v => v > 0.5)).toBe(true)

    const cross = rasterizeStrokes([
      poly([
        [0, 50],
        [100, 50],
      ]),
      poly([
        [50, 0],
        [50, 100],
      ]),
    ], 32)
    expect(cross.data[16 * 32 + 16]).toBe(1)
    expect(cross.data[0]).toBe(0)
  })

  it('normalizes off-center shapes into canonical centered coordinates', () => {
    const rawData = new Float32Array(32 * 32)
    // Put a small 4x4 block in the top-left corner
    for (let y = 1; y < 5; y++) {
      for (let x = 1; x < 5; x++)
        rawData[y * 32 + x] = 1
    }

    const reusable = new Float32Array(32 * 32)
    const normalized = normalizeBitmap({ width: 32, height: 32, data: rawData }, 32, reusable)
    expect(normalized.data).toBe(reusable)
    // Should now be centered around (16, 16)
    expect(normalized.data[16 * 32 + 16]).toBeGreaterThan(0.8)
    expect(normalized.data[0]).toBeLessThan(0.05)

    const empty = normalizeBitmap({
      width: 32,
      height: 32,
      data: new Float32Array(32 * 32),
    }, 32)
    expect(empty.data.every(v => v === 0)).toBe(true)
  })

  it('extracts contours from filled shapes and peak-normalizes dim duotone layers', () => {
    const filled = rasterizeIconSvg({
      id: 'sq',
      body: '<rect x="4" y="4" width="16" height="16" fill="currentColor"/>',
      width: 24,
      height: 24,
    }, 32)
    const contours = extractContours(normalizeBitmap(filled, 32))
    const edge = contours.data[4 * 32 + 16]
    const center = contours.data[16 * 32 + 16]
    expect(edge).toBeGreaterThan(center)
    expect(center).toBeLessThan(0.25)

    // Dim 0.2 opacity icon gets peak-normalized up to ~1.0
    const dim = rasterizeIconSvg({
      id: 'dim',
      body: '<rect x="4" y="4" width="16" height="16" fill="currentColor" opacity="0.2"/>',
      width: 24,
      height: 24,
    }, 32)
    const dimContours = extractContours(normalizeBitmap(dim, 32))
    const maxVal = Math.max(...dimContours.data)
    expect(maxVal).toBeCloseTo(1, 2)
  })

  it('mirrors and rotates bitmaps accurately', () => {
    const data = new Float32Array(4 * 4)
    data[0 * 4 + 1] = 1 // (x=1, y=0)
    const bmp = { width: 4, height: 4, data }

    const hFlip = mirrorBitmapHorizontal(bmp)
    expect(hFlip.data[0 * 4 + 2]).toBe(1)
    expect(mirrorBitmapHorizontal(hFlip).data).toEqual(data)

    const vFlip = mirrorBitmapVertical(bmp)
    expect(vFlip.data[3 * 4 + 1]).toBe(1)
    expect(mirrorBitmapVertical(vFlip).data).toEqual(data)

    const r90 = rotateBitmap90CW(bmp)
    // (x=1, y=0) rotated 90 CW in 4x4 -> (x=3, y=1)
    expect(r90.data[1 * 4 + 3]).toBe(1)
    const r360 = rotateBitmap90CW(rotateBitmap90CW(rotateBitmap90CW(r90)))
    expect(r360.data).toEqual(data)
  })
})
