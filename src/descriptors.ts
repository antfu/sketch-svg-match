import type { RasterBitmap, SketchAlgorithm } from './types'

export const ALGORITHM_DIMS: Record<SketchAlgorithm, number> = {
  // 4x4x8 unsigned edge-orientation HOG (128) + 6x6 soft distance-field spatial layout (36) = 164
  'hybrid': 164,
  // 12x12 soft distance-field spatial layout = 144
  'distance-grid': 144,
  // 4x4 spatial cells x 8 unsigned orientation bins = 128
  'hog': 128,
  // 512 bits (16x16 horizontal + 16x16 vertical difference hash) = 64 bytes
  'dhash': 64,
}

let scratchBlur = new Float32Array(1024)
let scratchDistInt = new Int32Array(1024)
let scratchField = new Float32Array(1024)

const EXP_LUT_SCALE = 50 // 0.02px resolution; orthogonal = 50, diagonal = 71 (1.42)
const EXP_LUT_MAX = 2500 // covers distances up to 50 pixels
const CHAMFER_ORTH = 50
const CHAMFER_DIAG = 71
const CHAMFER_INF = 1000000
const expLutCache = new Map<number, Float32Array>()

interface HogColumns {
  cx0: Int32Array
  wx0: Float32Array
  wx1: Float32Array
}

function getExpLut(sigma: number): Float32Array {
  let lut = expLutCache.get(sigma)
  if (!lut) {
    lut = new Float32Array(EXP_LUT_MAX + 1)
    const inv = -1 / (sigma * EXP_LUT_SCALE)
    for (let i = 0; i <= EXP_LUT_MAX; i++)
      lut[i] = Math.exp(i * inv)
    expLutCache.set(sigma, lut)
  }
  return lut
}

function ensureScratchFloat(buf: Float32Array<ArrayBuffer>, size: number): Float32Array<ArrayBuffer> {
  return buf.length >= size
    ? buf
    : new Float32Array(size)
}

function ensureScratchInt(buf: Int32Array<ArrayBuffer>, size: number): Int32Array<ArrayBuffer> {
  return buf.length >= size
    ? buf
    : new Int32Array(size)
}

function chamferForwardRow(dist: Int32Array, row: number, prev: number, w1: number): void {
  if (dist[row] !== 0) {
    let d = Math.min(dist[row], dist[prev] + CHAMFER_ORTH)
    if (w1 > 0)
      d = Math.min(d, dist[prev + 1] + CHAMFER_DIAG)
    dist[row] = d
  }

  for (let x = 1; x < w1; x++) {
    const d = dist[row + x]
    if (d === 0)
      continue
    dist[row + x] = Math.min(
      d,
      dist[row + x - 1] + CHAMFER_ORTH,
      dist[prev + x] + CHAMFER_ORTH,
      dist[prev + x - 1] + CHAMFER_DIAG,
      dist[prev + x + 1] + CHAMFER_DIAG,
    )
  }

  if (w1 > 0 && dist[row + w1] !== 0) {
    dist[row + w1] = Math.min(
      dist[row + w1],
      dist[row + w1 - 1] + CHAMFER_ORTH,
      dist[prev + w1] + CHAMFER_ORTH,
      dist[prev + w1 - 1] + CHAMFER_DIAG,
    )
  }
}

function chamferBackwardRow(dist: Int32Array, row: number, next: number, w1: number): void {
  if (w1 > 0 && dist[row + w1] !== 0) {
    dist[row + w1] = Math.min(
      dist[row + w1],
      dist[next + w1] + CHAMFER_ORTH,
      dist[next + w1 - 1] + CHAMFER_DIAG,
    )
  }

  for (let x = w1 - 1; x >= 1; x--) {
    const d = dist[row + x]
    if (d === 0)
      continue
    dist[row + x] = Math.min(
      d,
      dist[row + x + 1] + CHAMFER_ORTH,
      dist[next + x] + CHAMFER_ORTH,
      dist[next + x - 1] + CHAMFER_DIAG,
      dist[next + x + 1] + CHAMFER_DIAG,
    )
  }

  if (dist[row] !== 0) {
    let d = Math.min(dist[row], dist[next] + CHAMFER_ORTH)
    if (w1 > 0)
      d = Math.min(d, dist[row + 1] + CHAMFER_ORTH, dist[next + 1] + CHAMFER_DIAG)
    dist[row] = d
  }
}

/**
 * Fast two-pass integer Chamfer distance transform (50-71 approximation to Euclidean distance)
 * converted via LUT into a smooth soft proximity field `exp(-dist / sigma)`.
 * Makes matching tolerant to hand-drawn stroke offsets and wobble.
 * Note: returns a shared scratch buffer, so callers must consume it synchronously.
 */
function computeDistanceField(bitmap: RasterBitmap, sigma = 2.6): Float32Array {
  const { width, height, data } = bitmap
  const n = width * height
  scratchDistInt = ensureScratchInt(scratchDistInt, n)
  scratchField = ensureScratchFloat(scratchField, n)
  const dist = scratchDistInt
  const out = scratchField
  const threshold = 0.22

  for (let i = 0; i < n; i++) {
    dist[i] = data[i] >= threshold
      ? 0
      : CHAMFER_INF
  }

  const w1 = width - 1
  const h1 = height - 1

  for (let x = 1; x < width; x++) {
    if (dist[x] !== 0)
      dist[x] = Math.min(dist[x], dist[x - 1] + CHAMFER_ORTH)
  }
  for (let y = 1; y < height; y++)
    chamferForwardRow(dist, y * width, (y - 1) * width, w1)

  const lastRow = h1 * width
  for (let x = w1 - 1; x >= 0; x--) {
    if (dist[lastRow + x] !== 0)
      dist[lastRow + x] = Math.min(dist[lastRow + x], dist[lastRow + x + 1] + CHAMFER_ORTH)
  }
  for (let y = h1 - 1; y >= 0; y--)
    chamferBackwardRow(dist, y * width, (y + 1) * width, w1)

  const lut = getExpLut(sigma)
  for (let i = 0; i < n; i++) {
    const d = dist[i]
    out[i] = d <= EXP_LUT_MAX
      ? lut[d]
      : 0
  }
  return out
}

function meanRect(field: Float32Array, srcW: number, x0: number, x1: number, y0: number, y1: number): number {
  let sum = 0
  let count = 0
  for (let y = y0; y < y1; y++) {
    const row = y * srcW
    for (let x = x0; x < x1; x++) {
      sum += field[row + x]
      count++
    }
  }
  return count > 0
    ? sum / count
    : 0
}

function downsampleGrid(
  field: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
  outBuf?: Float32Array,
  outOffset = 0,
): Float32Array {
  const out = outBuf ?? new Float32Array(dstW * dstH)
  const cellW = srcW / dstW
  const cellH = srcH / dstH

  for (let gy = 0; gy < dstH; gy++) {
    const y0 = Math.floor(gy * cellH)
    const y1 = Math.min(srcH, Math.ceil((gy + 1) * cellH))
    const outRow = outOffset + gy * dstW
    for (let gx = 0; gx < dstW; gx++) {
      const x0 = Math.floor(gx * cellW)
      const x1 = Math.min(srcW, Math.ceil((gx + 1) * cellW))
      out[outRow + gx] = meanRect(field, srcW, x0, x1, y0, y1)
    }
  }
  return out
}

function zeroMeanNormalizeRange(vec: Float32Array, offset: number, length: number): Float32Array {
  let mean = 0
  const end = offset + length
  for (let i = offset; i < end; i++)
    mean += vec[i]
  mean /= length

  let normSq = 0
  for (let i = offset; i < end; i++) {
    const v = vec[i] - mean
    vec[i] = v
    normSq += v * v
  }
  const inv = normSq > 1e-10
    ? 1 / Math.sqrt(normSq)
    : 0
  for (let i = offset; i < end; i++)
    vec[i] *= inv
  return vec
}

function l2NormalizeRange(vec: Float32Array, offset: number, length: number): Float32Array {
  let normSq = 0
  const end = offset + length
  for (let i = offset; i < end; i++) {
    const v = vec[i]
    normSq += v * v
  }
  const inv = normSq > 1e-10
    ? 1 / Math.sqrt(normSq)
    : 0
  for (let i = offset; i < end; i++)
    vec[i] *= inv
  return vec
}

function blurBorderPixels(data: Float32Array, out: Float32Array, width: number, height: number): void {
  const w1 = width - 1
  const h1 = height - 1
  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1) * width
    const r = y * width
    const yp = Math.min(h1, y + 1) * width
    const stepX = (y === 0 || y === h1)
      ? 1
      : (w1 || 1)
    for (let x = 0; x < width; x += stepX) {
      const xm = Math.max(0, x - 1)
      const xp = Math.min(w1, x + 1)
      out[r + x] = (
        data[ym + xm] + 2 * data[ym + x] + data[ym + xp]
        + 2 * data[r + xm] + 4 * data[r + x] + 2 * data[r + xp]
        + data[yp + xm] + 2 * data[yp + x] + data[yp + xp]
      ) * 0.0625
    }
  }
}

/**
 * Soft 3x3 Gaussian blur used before gradient computation to stabilize HOG orientations.
 * Note: returns a shared scratch buffer, so callers must consume it synchronously.
 */
function blur3x3(data: Float32Array, width: number, height: number): Float32Array {
  const n = width * height
  scratchBlur = ensureScratchFloat(scratchBlur, n)
  const out = scratchBlur
  const w1 = width - 1
  const h1 = height - 1

  for (let y = 1; y < h1; y++) {
    const rm = (y - 1) * width
    const r = y * width
    const rp = (y + 1) * width
    for (let x = 1; x < w1; x++) {
      out[r + x] = (
        data[rm + x - 1] + 2 * data[rm + x] + data[rm + x + 1]
        + 2 * data[r + x - 1] + 4 * data[r + x] + 2 * data[r + x + 1]
        + data[rp + x - 1] + 2 * data[rp + x] + data[rp + x + 1]
      ) * 0.0625
    }
  }

  blurBorderPixels(data, out, width, height)
  return out
}

const hogColumnCache = new Map<string, HogColumns>()

function getHogColumns(width: number, cells: number): HogColumns {
  const key = `${width}:${cells}`
  let cached = hogColumnCache.get(key)
  if (!cached) {
    const cx0 = new Int32Array(width)
    const wx0 = new Float32Array(width)
    const wx1 = new Float32Array(width)
    const invCellW = cells / width
    for (let x = 0; x < width; x++) {
      const cx = (x + 0.5) * invCellW - 0.5
      const c0 = Math.floor(cx)
      const fx = cx - c0
      cx0[x] = c0
      wx0[x] = c0 >= 0 && c0 < cells
        ? 1 - fx
        : 0
      wx1[x] = c0 + 1 >= 0 && c0 + 1 < cells
        ? fx
        : 0
    }
    cached = { cx0, wx0, wx1 }
    hogColumnCache.set(key, cached)
  }
  return cached
}

function voteHogCellRow(
  out: Float32Array,
  rowBase: number,
  cx0: number,
  wx0: number,
  wx1: number,
  bins: number,
  b0: number,
  b1: number,
  w0: number,
  fb: number,
  magY: number,
): void {
  if (wx0 > 0) {
    const w = magY * wx0
    const base = rowBase + cx0 * bins
    out[base + b0] += w * w0
    out[base + b1] += w * fb
  }
  if (wx1 > 0) {
    const w = magY * wx1
    const base = rowBase + (cx0 + 1) * bins
    out[base + b0] += w * w0
    out[base + b1] += w * fb
  }
}

function unsignedAngle(gx: number, gy: number): number {
  let angle = Math.atan2(gy, gx)
  if (angle < 0)
    angle += Math.PI
  return angle >= Math.PI
    ? angle - Math.PI
    : angle
}

function accumulateHogRow(
  smooth: Float32Array,
  width: number,
  y: number,
  cells: number,
  bins: number,
  angleScale: number,
  invCellH: number,
  cols: HogColumns,
  out: Float32Array,
  offset: number,
): void {
  const cy = (y + 0.5) * invCellH - 0.5
  const cy0 = Math.floor(cy)
  const fy = cy - cy0
  const wy0 = 1 - fy
  const hasY0 = cy0 >= 0 && cy0 < cells
  const hasY1 = cy0 + 1 >= 0 && cy0 + 1 < cells
  const rowBase0 = offset + cy0 * cells * bins
  const rowBase1 = offset + (cy0 + 1) * cells * bins
  const rowPrev = (y - 1) * width
  const rowCurr = y * width
  const rowNext = (y + 1) * width
  const w1 = width - 1

  for (let x = 1; x < w1; x++) {
    const tl = smooth[rowPrev + x - 1]
    const tc = smooth[rowPrev + x]
    const tr = smooth[rowPrev + x + 1]
    const ml = smooth[rowCurr + x - 1]
    const mr = smooth[rowCurr + x + 1]
    const bl = smooth[rowNext + x - 1]
    const bc = smooth[rowNext + x]
    const br = smooth[rowNext + x + 1]

    const gx = -tl - 2 * ml - bl + tr + 2 * mr + br
    const gy = -tl - 2 * tc - tr + bl + 2 * bc + br
    const magSq = gx * gx + gy * gy
    if (magSq < 1e-8)
      continue
    const mag = Math.sqrt(magSq)

    const binF = unsignedAngle(gx, gy) * angleScale
    const bFloor = binF | 0
    const b0 = bFloor >= bins
      ? 0
      : bFloor
    const b1 = b0 + 1 >= bins
      ? 0
      : b0 + 1
    const fb = binF - bFloor
    const w0 = 1 - fb

    const cx0 = cols.cx0[x]
    const wx0 = cols.wx0[x]
    const wx1 = cols.wx1[x]
    if (hasY0)
      voteHogCellRow(out, rowBase0, cx0, wx0, wx1, bins, b0, b1, w0, fb, mag * wy0)
    if (hasY1)
      voteHogCellRow(out, rowBase1, cx0, wx0, wx1, bins, b0, b1, w0, fb, mag * fy)
  }
}

function computeHogInto(
  bitmap: RasterBitmap,
  cells: number,
  bins: number,
  out: Float32Array,
  offset: number,
): Float32Array {
  const { width, height, data } = bitmap
  const smooth = blur3x3(data, width, height)
  const histLen = cells * cells * bins
  out.fill(0, offset, offset + histLen)
  const invCellH = cells / height
  const angleScale = bins / Math.PI
  const h1 = height - 1
  const cols = getHogColumns(width, cells)

  for (let y = 1; y < h1; y++)
    accumulateHogRow(smooth, width, y, cells, bins, angleScale, invCellH, cols, out, offset)

  // Hellinger (RootHOG) compression prevents dominant straight edges from drowning out
  // fine interior strokes, and zero-mean normalization removes positive-orthant bias while
  // using the full signed Int8 [-127, 127] quantization range.
  const end = offset + histLen
  for (let i = offset; i < end; i++)
    out[i] = Math.sqrt(out[i])

  return zeroMeanNormalizeRange(out, offset, histLen)
}

/**
 * Compute spatial Histogram of Oriented Gradients (4x4 cells x 8 unsigned orientation bins = 128 dims)
 * with trilinear soft voting across spatial cells and orientation bins.
 */
export function computeHogDescriptor(bitmap: RasterBitmap, cells = 4, bins = 8, out?: Float32Array): Float32Array {
  const len = cells * cells * bins
  const buf = out && out.length === len
    ? out
    : new Float32Array(len)
  return computeHogInto(bitmap, cells, bins, buf, 0)
}

/**
 * Compute zero-mean L2-normalized soft distance-field grid descriptor.
 */
export function computeDistanceGridDescriptor(
  bitmap: RasterBitmap,
  gridSize = 12,
  sigma = 2.6,
  out?: Float32Array,
): Float32Array {
  const len = gridSize * gridSize
  const buf = out && out.length === len
    ? out
    : new Float32Array(len)
  const field = computeDistanceField(bitmap, sigma)
  downsampleGrid(field, bitmap.width, bitmap.height, gridSize, gridSize, buf, 0)
  return zeroMeanNormalizeRange(buf, 0, len)
}

/**
 * Compute 512-bit (64-byte) horizontal + vertical perceptual difference hash (dHash).
 */
export function computeDHashDescriptor(bitmap: RasterBitmap, out?: Uint8Array): Uint8Array {
  const field = computeDistanceField(bitmap, 1.4)
  const gridH = downsampleGrid(field, bitmap.width, bitmap.height, 17, 16)
  const gridV = downsampleGrid(field, bitmap.width, bitmap.height, 16, 17)
  const bytes = out && out.length === 64
    ? out.fill(0)
    : new Uint8Array(64)

  let bit = 0
  // 16 x 16 horizontal differences (256 bits)
  for (let y = 0; y < 16; y++) {
    const row = y * 17
    for (let x = 0; x < 16; x++) {
      if (gridH[row + x] > gridH[row + x + 1])
        bytes[bit >> 3] |= 1 << (bit & 7)
      bit++
    }
  }
  // 16 x 16 vertical differences (256 bits)
  for (let y = 0; y < 16; y++) {
    const row = y * 16
    const nextRow = (y + 1) * 16
    for (let x = 0; x < 16; x++) {
      if (gridV[row + x] > gridV[nextRow + x])
        bytes[bit >> 3] |= 1 << (bit & 7)
      bit++
    }
  }

  return bytes
}

/**
 * Compute hybrid descriptor combining spatial edge-orientation HOG (4x4x8 = 128 dims)
 * and coarse spatial distance-field layout (6x6 = 36 dims), L2-normalized to unit length.
 */
export function computeHybridDescriptor(
  bitmap: RasterBitmap,
  hogWeight = 0.78,
  gridWeight = 0.22,
  out?: Float32Array,
): Float32Array {
  const hogLen = 128
  const gridLen = 36
  const totalLen = hogLen + gridLen
  const buf = out && out.length === totalLen
    ? out
    : new Float32Array(totalLen)

  computeHogInto(bitmap, 4, 8, buf, 0)
  const field = computeDistanceField(bitmap, 2.8)
  downsampleGrid(field, bitmap.width, bitmap.height, 6, 6, buf, hogLen)
  zeroMeanNormalizeRange(buf, hogLen, gridLen)

  const hw = Math.sqrt(hogWeight)
  const gw = Math.sqrt(gridWeight)

  for (let i = 0; i < hogLen; i++)
    buf[i] *= hw
  for (let i = hogLen; i < totalLen; i++)
    buf[i] *= gw

  return l2NormalizeRange(buf, 0, totalLen)
}

/**
 * Quantize a unit Float32 vector into Int8 [-127, 127] scaled to the vector's max abs value
 * to maximize quantization precision, and return its quantized L2 norm.
 */
export function quantizeVector(vec: Float32Array, out: Int8Array, offset: number): number {
  let maxAbs = 0
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i]
    const a = v < 0
      ? -v
      : v
    if (a > maxAbs)
      maxAbs = a
  }
  if (maxAbs < 1e-8) {
    out.fill(0, offset, offset + vec.length)
    return 0
  }
  const scale = 127 / maxAbs
  let normSq = 0
  for (let i = 0; i < vec.length; i++) {
    let q = Math.round(vec[i] * scale)
    if (q > 127)
      q = 127
    else if (q < -127)
      q = -127
    out[offset + i] = q
    normSq += q * q
  }
  return Math.sqrt(normSq)
}

/**
 * Compute descriptor for a canonical bitmap using the chosen algorithm.
 */
export function computeDescriptor(
  bitmap: RasterBitmap,
  algorithm: SketchAlgorithm,
  out?: Float32Array | Uint8Array,
): Float32Array | Uint8Array {
  switch (algorithm) {
    case 'dhash':
      return computeDHashDescriptor(bitmap, out instanceof Uint8Array
        ? out
        : undefined)
    case 'distance-grid':
      return computeDistanceGridDescriptor(bitmap, 12, 2.6, out instanceof Float32Array
        ? out
        : undefined)
    case 'hog':
      return computeHogDescriptor(bitmap, 4, 8, out instanceof Float32Array
        ? out
        : undefined)
    case 'hybrid':
    default:
      return computeHybridDescriptor(bitmap, 0.78, 0.22, out instanceof Float32Array
        ? out
        : undefined)
  }
}
