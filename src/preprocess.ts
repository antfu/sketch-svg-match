import type { RasterBitmap, Stroke, StrokePoint } from './types'
import { drawSegment } from './svg-rasterizer'

const CANONICAL_SIZE = 32
const CANONICAL_PADDING = 3
const STROKE_MIN_STEP_RATIO = 0.025
const STROKE_SMOOTH_MAX_SEG_RATIO = 0.14
const STROKE_SMOOTH_PASSES = 2
const STROKE_DOMINANT_ANGLE = (12 * Math.PI) / 180

interface Bounds2D {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function expandBounds(bounds: Bounds2D, x: number, y: number): void {
  if (x < bounds.minX)
    bounds.minX = x
  if (x > bounds.maxX)
    bounds.maxX = x
  if (y < bounds.minY)
    bounds.minY = y
  if (y > bounds.maxY)
    bounds.maxY = y
}

function computeStrokesBounds(strokes: readonly Stroke[]): Bounds2D | null {
  const bounds: Bounds2D = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  }
  let pointCount = 0

  for (const stroke of strokes) {
    for (const pt of stroke.points) {
      expandBounds(bounds, pt.x, pt.y)
      pointCount++
    }
  }

  return pointCount > 0 && Number.isFinite(bounds.minX)
    ? bounds
    : null
}

function drawStrokeSegments(
  data: Float32Array,
  size: number,
  stroke: Stroke,
  scale: number,
  offsetX: number,
  offsetY: number,
  radius: number,
): void {
  const pts = stroke.points
  if (pts.length === 1) {
    const x = pts[0].x * scale + offsetX
    const y = pts[0].y * scale + offsetY
    drawSegment(data, size, x, y, x, y, radius)
    return
  }
  for (let i = 0; i < pts.length - 1; i++) {
    drawSegment(
      data,
      size,
      pts[i].x * scale + offsetX,
      pts[i].y * scale + offsetY,
      pts[i + 1].x * scale + offsetX,
      pts[i + 1].y * scale + offsetY,
      radius,
    )
  }
}

function deduplicateStrokePoints(pts: readonly StrokePoint[], minStepSq: number): StrokePoint[] {
  const out: StrokePoint[] = [pts[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = out[out.length - 1]
    const dx = pts[i].x - prev.x
    const dy = pts[i].y - prev.y
    if (dx * dx + dy * dy >= minStepSq)
      out.push(pts[i])
  }
  const last = pts[pts.length - 1]
  const prev = out[out.length - 1]
  if ((last.x - prev.x) ** 2 + (last.y - prev.y) ** 2 >= 1e-8)
    out.push(last)
  return out
}

function smoothStrokePoints(pts: readonly StrokePoint[], maxSegSq: number, passes: number): StrokePoint[] {
  let cur: readonly StrokePoint[] = pts
  for (let pass = 0; pass < passes && cur.length >= 3; pass++) {
    const next: StrokePoint[] = [cur[0]]
    for (let i = 1; i < cur.length - 1; i++) {
      const a = cur[i - 1]
      const b = cur[i]
      const c = cur[i + 1]
      const d1Sq = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
      const d2Sq = (c.x - b.x) ** 2 + (c.y - b.y) ** 2
      if (d1Sq <= maxSegSq && d2Sq <= maxSegSq) {
        next.push({
          x: (a.x + b.x + c.x) / 3,
          y: (a.y + b.y + c.y) / 3,
        })
      }
      else {
        next.push(b)
      }
    }
    next.push(cur[cur.length - 1])
    cur = next
  }
  return cur as StrokePoint[]
}

function turnAngle(a: StrokePoint, b: StrokePoint, c: StrokePoint): number {
  const vx = b.x - a.x
  const vy = b.y - a.y
  const wx = c.x - b.x
  const wy = c.y - b.y
  const denom = Math.hypot(vx, vy) * Math.hypot(wx, wy)
  if (denom <= 1e-8)
    return 0
  const cos = Math.max(-1, Math.min(1, (vx * wx + vy * wy) / denom))
  return Math.acos(cos)
}

function simplifyDominantPoints(pts: readonly StrokePoint[], minAngleRad: number): StrokePoint[] {
  if (pts.length < 3)
    return [...pts]
  const out: StrokePoint[] = [pts[0]]
  let prev = pts[0]
  let mid = pts[1]
  for (let i = 2; i < pts.length; i++) {
    const next = pts[i]
    if (turnAngle(prev, mid, next) >= minAngleRad) {
      out.push(mid)
      prev = mid
    }
    mid = next
  }
  out.push(mid)
  return out
}

/**
 * Denoise freehand pointer strokes while preserving whole-sketch spatial layout
 * and sharp corners on sparse polylines.
 * Applies minimum-distance deduplication, adaptive 3-point moving-average smoothing
 * (only on dense freehand segments), and dominant-angle simplification.
 */
export function cleanStrokes(strokes: readonly Stroke[]): Stroke[] {
  const bounds = computeStrokesBounds(strokes)
  if (!bounds)
    return []

  const span = Math.max(1e-3, bounds.maxX - bounds.minX, bounds.maxY - bounds.minY)
  const minStepSq = (span * STROKE_MIN_STEP_RATIO) ** 2
  const maxSmoothSegSq = (span * STROKE_SMOOTH_MAX_SEG_RATIO) ** 2

  return strokes.map((stroke) => {
    if (stroke.points.length < 3)
      return stroke
    const dedup = deduplicateStrokePoints(stroke.points, minStepSq)
    const smoothed = smoothStrokePoints(dedup, maxSmoothSegSq, STROKE_SMOOTH_PASSES)
    const simplified = simplifyDominantPoints(smoothed, STROKE_DOMINANT_ANGLE)
    return {
      ...stroke,
      points: simplified,
    }
  })
}

/**
 * Rasterize user freehand strokes directly onto a canonical centered square bitmap
 * with outer ink edges aligned to `CANONICAL_PADDING`.
 */
export function rasterizeStrokes(strokes: readonly Stroke[], size = CANONICAL_SIZE): RasterBitmap {
  const data = new Float32Array(size * size)
  const cleaned = cleanStrokes(strokes)
  const bounds = computeStrokesBounds(cleaned)
  if (!bounds)
    return { width: size, height: size, data }

  const spanX = Math.max(1e-3, bounds.maxX - bounds.minX)
  const spanY = Math.max(1e-3, bounds.maxY - bounds.minY)
  const radius = Math.max(0.85, size / 30)
  const padding = CANONICAL_PADDING + radius
  const usable = Math.max(1, size - padding * 2)
  const scale = usable / Math.max(spanX, spanY)
  const offsetX = (size - spanX * scale) / 2 - bounds.minX * scale
  const offsetY = (size - spanY * scale) / 2 - bounds.minY * scale

  for (const stroke of cleaned)
    drawStrokeSegments(data, size, stroke, scale, offsetX, offsetY, radius)

  return { width: size, height: size, data }
}

function findInkBounds(data: Float32Array, width: number, height: number, threshold: number): Bounds2D | null {
  const bounds: Bounds2D = {
    minX: width,
    minY: height,
    maxX: -1,
    maxY: -1,
  }

  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (data[row + x] > threshold)
        expandBounds(bounds, x, y)
    }
  }

  return bounds.maxX >= bounds.minX && bounds.maxY >= bounds.minY
    ? bounds
    : null
}

function clampCoord(val: number, max: number): number {
  if (val < 0)
    return 0
  return val > max
    ? max
    : val
}

function clampUnit(val: number): number {
  if (val < 0)
    return 0
  return val > 1
    ? 1
    : val
}

function resampleRow(
  data: Float32Array,
  width: number,
  row0: number,
  row1: number,
  fy: number,
  out: Float32Array,
  rowOut: number,
  size: number,
  dstOffX: number,
  invScale: number,
  minX: number,
): void {
  const maxWidth = width - 1
  for (let px = 0; px < size; px++) {
    const sx = (px + 0.5 - dstOffX) * invScale + minX - 0.5
    if (sx < -0.5 || sx > width - 0.5)
      continue
    const x0 = clampCoord(Math.floor(sx), maxWidth)
    const x1 = x0 < maxWidth
      ? x0 + 1
      : maxWidth
    const fx = clampUnit(sx - x0)

    const top = data[row0 + x0] + (data[row0 + x1] - data[row0 + x0]) * fx
    const bot = data[row1 + x0] + (data[row1 + x1] - data[row1 + x0]) * fx
    out[rowOut + px] = top + (bot - top) * fy
  }
}

/**
 * Crop a bitmap to its tight non-empty ink bounding box, then uniformly center
 * and scale it into a canonical `size x size` grid with consistent padding.
 */
export function normalizeBitmap(bitmap: RasterBitmap, size = CANONICAL_SIZE, outBuf?: Float32Array): RasterBitmap {
  const { width, height, data } = bitmap
  const out = outBuf && outBuf.length === size * size
    ? outBuf.fill(0)
    : new Float32Array(size * size)
  const bounds = findInkBounds(data, width, height, 0.08)
  if (!bounds)
    return { width: size, height: size, data: out }

  const cropW = bounds.maxX - bounds.minX + 1
  const cropH = bounds.maxY - bounds.minY + 1
  const usable = size - CANONICAL_PADDING * 2
  const scale = usable / Math.max(cropW, cropH)
  const invScale = 1 / scale
  const dstOffX = (size - cropW * scale) * 0.5
  const dstOffY = (size - cropH * scale) * 0.5
  const maxHeight = height - 1

  for (let py = 0; py < size; py++) {
    const sy = (py + 0.5 - dstOffY) * invScale + bounds.minY - 0.5
    if (sy < -0.5 || sy > height - 0.5)
      continue
    const y0 = clampCoord(Math.floor(sy), maxHeight)
    const y1 = y0 < maxHeight
      ? y0 + 1
      : maxHeight
    const fy = clampUnit(sy - y0)
    resampleRow(data, width, y0 * width, y1 * width, fy, out, py * size, size, dstOffX, invScale, bounds.minX)
  }

  return { width: size, height: size, data: out }
}

function minNeighborInterior(
  data: Float32Array,
  rowPrev: number,
  row: number,
  rowNext: number,
  x: number,
  v: number,
): number {
  return Math.min(
    v,
    data[rowPrev + x - 1],
    data[rowPrev + x],
    data[rowPrev + x + 1],
    data[row + x - 1],
    data[row + x + 1],
    data[rowNext + x - 1],
    data[rowNext + x],
    data[rowNext + x + 1],
  )
}

function minNeighborClamped(
  data: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
  v: number,
): number {
  const yMin = Math.max(0, y - 1)
  const yMax = Math.min(height - 1, y + 1)
  const xMin = Math.max(0, x - 1)
  const xMax = Math.min(width - 1, x + 1)
  let minN = v
  for (let ny = yMin; ny <= yMax; ny++) {
    const nRow = ny * width
    for (let nx = xMin; nx <= xMax; nx++) {
      const nv = data[nRow + nx]
      if (nv < minN)
        minN = nv
    }
  }
  return minN
}

function computeContourValue(v: number, minN: number, edgeGain: number, interiorWeight: number): number {
  const clampedEdge = Math.min(1, (v - minN) * edgeGain)
  return Math.min(1, clampedEdge + minN * interiorWeight)
}

function extractInteriorContours(
  data: Float32Array,
  out: Float32Array,
  width: number,
  height: number,
  edgeGain: number,
  interiorWeight: number,
): number {
  const h1 = height - 1
  const w1 = width - 1
  let maxVal = 0

  for (let y = 1; y < h1; y++) {
    const rowPrev = (y - 1) * width
    const row = y * width
    const rowNext = (y + 1) * width
    for (let x = 1; x < w1; x++) {
      const v = data[row + x]
      if (v <= 0.01)
        continue
      const minN = minNeighborInterior(data, rowPrev, row, rowNext, x, v)
      const finalVal = computeContourValue(v, minN, edgeGain, interiorWeight)
      out[row + x] = finalVal
      if (finalVal > maxVal)
        maxVal = finalVal
    }
  }
  return maxVal
}

function extractBorderContours(
  data: Float32Array,
  out: Float32Array,
  width: number,
  height: number,
  edgeGain: number,
  interiorWeight: number,
  initialMax: number,
): number {
  const h1 = height - 1
  const w1 = width - 1
  let maxVal = initialMax

  for (let y = 0; y < height; y++) {
    const row = y * width
    const stepX = (y === 0 || y === h1)
      ? 1
      : (w1 || 1)
    for (let x = 0; x < width; x += stepX) {
      const v = data[row + x]
      if (v <= 0.01)
        continue
      const minN = minNeighborClamped(data, width, height, x, y, v)
      const finalVal = computeContourValue(v, minN, edgeGain, interiorWeight)
      out[row + x] = finalVal
      if (finalVal > maxVal)
        maxVal = finalVal
    }
  }
  return maxVal
}

/**
 * Convert solid filled regions and multi-tone duotone layers into clean contour outlines
 * while leaving thin strokes intact.
 * Uses morphological internal gradient `(ink - erode3x3(ink)) * edgeGain` blended with a faint
 * interior hint and peak-normalized to `[0, 1]`, so filled icons, duotone icons, stroked icons,
 * and freehand sketches live in the same visual domain without subpixel edge attenuation.
 */
export function extractContours(
  bitmap: RasterBitmap,
  interiorWeight = 0.08,
  outBuf?: Float32Array,
  edgeGain = 1.8,
): RasterBitmap {
  const { width, height, data } = bitmap
  const n = width * height
  const out = outBuf && outBuf.length === n
    ? outBuf.fill(0)
    : new Float32Array(n)

  const interiorMax = extractInteriorContours(data, out, width, height, edgeGain, interiorWeight)
  const maxVal = extractBorderContours(data, out, width, height, edgeGain, interiorWeight, interiorMax)

  // Peak-normalize dim duotone/translucent icons so their contours match full-contrast icons
  if (maxVal > 0.05 && maxVal < 0.99) {
    const inv = 1 / maxVal
    for (let i = 0; i < n; i++)
      out[i] *= inv
  }

  return { width, height, data: out }
}

/**
 * Flip a bitmap horizontally (for optional mirror-invariant matching).
 */
export function mirrorBitmapHorizontal(bitmap: RasterBitmap): RasterBitmap {
  const { width, height, data } = bitmap
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++)
      out[row + (width - 1 - x)] = data[row + x]
  }
  return { width, height, data: out }
}

/**
 * Flip a bitmap vertically (used for Iconify `vFlip` alias transforms).
 */
export function mirrorBitmapVertical(bitmap: RasterBitmap): RasterBitmap {
  const { width, height, data } = bitmap
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const srcRow = y * width
    const dstRow = (height - 1 - y) * width
    for (let x = 0; x < width; x++)
      out[dstRow + x] = data[srcRow + x]
  }
  return { width, height, data: out }
}

/**
 * Rotate a square bitmap 90 degrees clockwise.
 */
export function rotateBitmap90CW(bitmap: RasterBitmap): RasterBitmap {
  const { width, height, data } = bitmap
  const out = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++)
      out[x * height + (height - 1 - y)] = data[y * width + x]
  }
  return { width: height, height: width, data: out }
}
