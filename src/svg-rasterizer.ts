import type { Polyline } from './svg-path'
import type { IconSvgInput, RasterBitmap } from './types'
import { makeEllipsePolyline, makeRectPolyline, parsePath, parsePointsAttr } from './svg-path'

type Matrix2D = [number, number, number, number, number, number]

interface DrawStyle {
  fill: string
  stroke: string
  strokeWidth: number
  fillRule: 'nonzero' | 'evenodd'
  opacity: number
  fillOpacity: number
  strokeOpacity: number
  maskId: string | null
  matrix: Matrix2D
}

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0]
const TRANSFORM_RE = /([a-z]+)\s*\(([^)]*)\)/gi
const ATTR_RE = /([a-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
const TAG_RE = /<(\/?)([a-z0-9:-]+)(?:\s([^>]*))?(\/?)>/gi
const SVG_ROOT_RE = /<svg\b([^>]*)>([\s\S]*?)<\/svg>/i
const MASK_BLOCK_RE = /<mask\b([^>]*)>([\s\S]*?)<\/mask>/gi
const URL_REF_RE = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/i
const RGB_RE = /rgba?\(\s*([\d.]+%?)(?:\s|\s*,)\s*([\d.]+%?)(?:\s|\s*,)\s*([\d.]+%?)/i
const SUB_OFFSETS = [0.25, 0.75] as const
const EMPTY_STYLE: Record<string, string> = {}
const SKIP_TAGS = new Set([
  'defs',
  'clippath',
  'mask',
  'title',
  'desc',
])

const NAMED_LUMINANCE: Record<string, number> = {
  'none': -1,
  'transparent': -1,
  'currentcolor': 1,
  'white': 1,
  '#fff': 1,
  '#ffffff': 1,
  'black': 0,
  '#000': 0,
  '#000000': 0,
  'gray': 0.5,
  'grey': 0.5,
  'silver': 0.75,
}

function parseOpacity(val: string | undefined, fallback: number): number {
  if (val === undefined)
    return fallback
  const n = Number.parseFloat(val)
  if (!Number.isFinite(n))
    return fallback
  return Math.max(0, Math.min(1, n))
}

function rgbLuminance(r: number, g: number, b: number): number {
  return Math.max(0, Math.min(1, 0.2126 * r + 0.7152 * g + 0.0722 * b))
}

function parseHexLuminance(c: string): number | null {
  if (c.length === 4 || c.length === 5) {
    const r = Number.parseInt(c[1], 16) / 15
    const g = Number.parseInt(c[2], 16) / 15
    const b = Number.parseInt(c[3], 16) / 15
    return Number.isNaN(r + g + b)
      ? null
      : rgbLuminance(r, g, b)
  }
  if (c.length === 7 || c.length === 9) {
    const r = Number.parseInt(c.slice(1, 3), 16) / 255
    const g = Number.parseInt(c.slice(3, 5), 16) / 255
    const b = Number.parseInt(c.slice(5, 7), 16) / 255
    return Number.isNaN(r + g + b)
      ? null
      : rgbLuminance(r, g, b)
  }
  return null
}

function parseRgbChannel(s: string): number {
  return s.endsWith('%')
    ? Number.parseFloat(s) / 100
    : Number.parseFloat(s) / 255
}

function parseColorLuminance(color: string): number {
  const c = color.trim().toLowerCase()
  if (!c)
    return -1
  if (c in NAMED_LUMINANCE)
    return NAMED_LUMINANCE[c]
  if (c.startsWith('#')) {
    const lum = parseHexLuminance(c)
    if (lum !== null)
      return lum
  }
  const rgb = RGB_RE.exec(c)
  if (rgb) {
    const r = parseRgbChannel(rgb[1])
    const g = parseRgbChannel(rgb[2])
    const b = parseRgbChannel(rgb[3])
    if (Number.isFinite(r + g + b))
      return rgbLuminance(r, g, b)
  }
  return 1
}

function extractMaskId(val: string | undefined): string | null {
  if (!val)
    return null
  const m = URL_REF_RE.exec(val)
  return m ? m[1] : null
}

function isIdentity(m: Matrix2D): boolean {
  return m === IDENTITY || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0)
}

function multiplyMatrix(a: Matrix2D, b: Matrix2D): Matrix2D {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

function parseTransformOp(fn: string, nums: number[]): Matrix2D {
  if (fn === 'translate' && nums.length >= 1)
    return [1, 0, 0, 1, nums[0] || 0, nums[1] || 0]
  if (fn === 'scale' && nums.length >= 1) {
    const sx = nums[0] ?? 1
    const sy = nums.length >= 2
      ? nums[1]
      : sx
    return [sx, 0, 0, sy, 0, 0]
  }
  if (fn === 'rotate' && nums.length >= 1) {
    const rad = (nums[0] * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    if (nums.length >= 3) {
      const cx = nums[1]
      const cy = nums[2]
      return multiplyMatrix(
        multiplyMatrix([1, 0, 0, 1, cx, cy], [cos, sin, -sin, cos, 0, 0]),
        [1, 0, 0, 1, -cx, -cy],
      )
    }
    return [cos, sin, -sin, cos, 0, 0]
  }
  if (fn === 'matrix' && nums.length >= 6) {
    return [
      nums[0],
      nums[1],
      nums[2],
      nums[3],
      nums[4],
      nums[5],
    ]
  }
  return IDENTITY
}

function parseTransform(attr: string | undefined): Matrix2D {
  if (!attr)
    return IDENTITY
  let m: Matrix2D = IDENTITY
  TRANSFORM_RE.lastIndex = 0
  let match: RegExpExecArray | null
  // eslint-disable-next-line no-cond-assign
  while ((match = TRANSFORM_RE.exec(attr)) !== null) {
    const fn = match[1].toLowerCase()
    const nums = match[2].trim().split(/[\s,]+/).filter(Boolean).map(Number)
    m = multiplyMatrix(m, parseTransformOp(fn, nums))
  }
  return m
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  if (!raw)
    return attrs
  ATTR_RE.lastIndex = 0
  let match: RegExpExecArray | null
  // eslint-disable-next-line no-cond-assign
  while ((match = ATTR_RE.exec(raw)) !== null)
    attrs[match[1]] = match[2] ?? match[3] ?? ''
  return attrs
}

function parseStyleAttr(styleStr: string | undefined): Record<string, string> {
  if (!styleStr)
    return EMPTY_STYLE
  const result: Record<string, string> = {}
  for (const part of styleStr.split(';')) {
    const idx = part.indexOf(':')
    if (idx > 0) {
      const k = part.slice(0, idx).trim()
      const v = part.slice(idx + 1).trim()
      if (k && v)
        result[k] = v
    }
  }
  return result
}

function clamp01(val: number): number {
  if (val < 0)
    return 0
  return val > 1
    ? 1
    : val
}

function drawSegmentRow(
  data: Float32Array,
  rowOffset: number,
  minX: number,
  maxX: number,
  x0: number,
  cy0: number,
  dx: number,
  dy: number,
  invLenSq: number,
  outer: number,
  outerSq: number,
  innerSq: number,
  invSpan: number,
): void {
  for (let px = minX; px <= maxX; px++) {
    const cx0 = px + 0.5 - x0
    const t = invLenSq > 0
      ? clamp01((cx0 * dx + cy0 * dy) * invLenSq)
      : 0
    const rx = cx0 - t * dx
    const ry = cy0 - t * dy
    const distSq = rx * rx + ry * ry
    if (distSq >= outerSq)
      continue
    const alpha = distSq <= innerSq
      ? 1
      : (outer - Math.sqrt(distSq)) * invSpan
    const idx = rowOffset + px
    if (alpha > data[idx])
      data[idx] = alpha
  }
}

/**
 * Draw an anti-aliased capsule segment onto a row-major Float32Array bitmap.
 */
export function drawSegment(
  data: Float32Array,
  size: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
): void {
  const pad = Math.ceil(radius + 1)
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - pad))
  const maxX = Math.min(size - 1, Math.ceil(Math.max(x0, x1) + pad))
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - pad))
  const maxY = Math.min(size - 1, Math.ceil(Math.max(y0, y1) + pad))

  const dx = x1 - x0
  const dy = y1 - y0
  const lenSq = dx * dx + dy * dy
  const invLenSq = lenSq > 1e-8
    ? 1 / lenSq
    : 0
  const outer = radius + 0.65
  const inner = Math.max(0, radius - 0.55)
  const outerSq = outer * outer
  const innerSq = inner * inner
  const invSpan = 1 / Math.max(1e-4, outer - inner)

  for (let py = minY; py <= maxY; py++)
    drawSegmentRow(data, py * size, minX, maxX, x0, py + 0.5 - y0, dx, dy, invLenSq, outer, outerSq, innerSq, invSpan)
}

const fillIntersections: number[] = []
const fillDirs: number[] = []
let scratchLayer = new Float32Array(1024)

function getScratchLayer(len: number): Float32Array<ArrayBuffer> {
  if (scratchLayer.length < len)
    scratchLayer = new Float32Array(len)
  const view = scratchLayer.length === len
    ? scratchLayer
    : scratchLayer.subarray(0, len)
  view.fill(0)
  return view
}

function recordEdgeIntersection(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  y: number,
  isNonZero: boolean,
): void {
  if (y0 <= y && y1 > y) {
    fillIntersections.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0))
    if (isNonZero)
      fillDirs.push(1)
  }
  else if (y1 <= y && y0 > y) {
    fillIntersections.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0))
    if (isNonZero)
      fillDirs.push(-1)
  }
}

function collectScanlineIntersections(
  polylines: Polyline[],
  polyMinY: number[],
  polyMaxY: number[],
  y: number,
  isNonZero: boolean,
): void {
  fillIntersections.length = 0
  if (isNonZero)
    fillDirs.length = 0

  for (let p = 0; p < polylines.length; p++) {
    if (y < polyMinY[p] || y > polyMaxY[p])
      continue
    const pts = polylines[p].points
    const n = pts.length
    if (n < 6)
      continue
    for (let i = 0; i < n - 2; i += 2)
      recordEdgeIntersection(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], y, isNonZero)
    // Close implicit open path for fill
    recordEdgeIntersection(pts[n - 2], pts[n - 1], pts[0], pts[1], y, isNonZero)
  }
}

function sortIntersectionsWithDirs(len: number): void {
  for (let a = 1; a < len; a++) {
    const vx = fillIntersections[a]
    const vd = fillDirs[a]
    let b = a - 1
    while (b >= 0 && fillIntersections[b] > vx) {
      fillIntersections[b + 1] = fillIntersections[b]
      fillDirs[b + 1] = fillDirs[b]
      b--
    }
    fillIntersections[b + 1] = vx
    fillDirs[b + 1] = vd
  }
}

function sortIntersectionsOnly(len: number): void {
  if (len <= 16) {
    for (let a = 1; a < len; a++) {
      const val = fillIntersections[a]
      let b = a - 1
      while (b >= 0 && fillIntersections[b] > val) {
        fillIntersections[b + 1] = fillIntersections[b]
        b--
      }
      fillIntersections[b + 1] = val
    }
    return
  }
  fillIntersections.sort((a, b) => a - b)
}

function paintSpan(data: Float32Array, rowOffset: number, size: number, rawLeft: number, rawRight: number): void {
  const xLeft = rawLeft > 0
    ? rawLeft
    : 0
  const xRight = rawRight < size
    ? rawRight
    : size
  if (xRight <= xLeft)
    return
  const pxStart = Math.floor(xLeft)
  const pxEnd = Math.min(size - 1, Math.floor(xRight))
  for (let px = pxStart; px <= pxEnd; px++) {
    const rightBound = Math.min(px + 1, xRight)
    const leftBound = Math.max(px, xLeft)
    const cov = rightBound - leftBound
    if (cov > 0) {
      const next = data[rowOffset + px] + cov * 0.5
      data[rowOffset + px] = next > 1
        ? 1
        : next
    }
  }
}

function polylineYRange(pts: number[], size: number): [number, number] {
  let pMin = size
  let pMax = 0
  for (let i = 1; i < pts.length; i += 2) {
    const y = pts[i]
    if (y < pMin)
      pMin = y
    if (y > pMax)
      pMax = y
  }
  return [pMin, pMax]
}

function computePolylineYBounds(polylines: Polyline[], size: number): {
  minY: number
  maxY: number
  polyMinY: number[]
  polyMaxY: number[]
} {
  const polyCount = polylines.length
  let minY = size
  let maxY = 0
  const polyMinY = Array.from<number>({ length: polyCount })
  const polyMaxY = Array.from<number>({ length: polyCount })

  for (let p = 0; p < polyCount; p++) {
    const pts = polylines[p].points
    if (pts.length < 6) {
      polyMinY[p] = size
      polyMaxY[p] = 0
      continue
    }
    const [pMin, pMax] = polylineYRange(pts, size)
    if (pMin < minY)
      minY = pMin
    if (pMax > maxY)
      maxY = pMax
    polyMinY[p] = pMin
    polyMaxY[p] = pMax
  }

  return { minY, maxY, polyMinY, polyMaxY }
}

function paintScanline(data: Float32Array, rowOffset: number, size: number, isNonZero: boolean): void {
  const len = fillIntersections.length
  if (len < 2)
    return

  if (isNonZero) {
    sortIntersectionsWithDirs(len)
    let winding = 0
    for (let k = 0; k < len - 1; k++) {
      winding += fillDirs[k]
      if (winding !== 0)
        paintSpan(data, rowOffset, size, fillIntersections[k], fillIntersections[k + 1])
    }
    return
  }

  sortIntersectionsOnly(len)
  for (let k = 0; k < len - 1; k += 2)
    paintSpan(data, rowOffset, size, fillIntersections[k], fillIntersections[k + 1])
}

/**
 * Scanline fill with 2x vertical supersampling supporting both SVG `nonzero` (default)
 * and `evenodd` fill rules for compound polylines.
 */
function fillPolylines(
  data: Float32Array,
  size: number,
  polylines: Polyline[],
  fillRule: 'nonzero' | 'evenodd' = 'nonzero',
): void {
  const { minY, maxY, polyMinY, polyMaxY } = computePolylineYBounds(polylines, size)
  const yStart = Math.max(0, Math.floor(minY))
  const yEnd = Math.min(size - 1, Math.ceil(maxY))
  if (yStart > yEnd)
    return

  const isNonZero = fillRule === 'nonzero'

  for (let py = yStart; py <= yEnd; py++) {
    const rowOffset = py * size
    for (let s = 0; s < 2; s++) {
      collectScanlineIntersections(polylines, polyMinY, polyMaxY, py + SUB_OFFSETS[s], isNonZero)
      paintScanline(data, rowOffset, size, isNonZero)
    }
  }
}

function compositeLayer(
  dst: Float32Array,
  layer: Float32Array,
  alpha: number,
  luminance: number,
  mask: Float32Array | null,
): void {
  const n = dst.length
  if (mask) {
    for (let i = 0; i < n; i++) {
      const cov = layer[i]
      if (cov <= 0)
        continue
      const a = cov * alpha * mask[i]
      if (a > 0)
        dst[i] = luminance * a + dst[i] * (1 - a)
    }
    return
  }
  for (let i = 0; i < n; i++) {
    const cov = layer[i]
    if (cov <= 0)
      continue
    const a = cov * alpha
    dst[i] = luminance * a + dst[i] * (1 - a)
  }
}

function parsePositiveFloat(val: string | undefined): number {
  if (!val)
    return 0
  const parsed = Number.parseFloat(val)
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : 0
}

/**
 * Parse a standalone `<svg ...>...</svg>` string into an `IconSvgInput`.
 * Also accepts bare SVG inner markup (falls back to 24x24 viewBox).
 */
export function parseSvgString(svg: string, id = 'svg'): IconSvgInput {
  const rootMatch = SVG_ROOT_RE.exec(svg)
  if (!rootMatch) {
    return {
      id,
      body: svg,
      width: 24,
      height: 24,
      left: 0,
      top: 0,
    }
  }

  const attrs = parseAttributes(rootMatch[1])
  let left = 0
  let top = 0
  let width = 0
  let height = 0

  if (attrs.viewBox) {
    const parts = attrs.viewBox.trim().split(/[\s,]+/).map(Number)
    if (parts.length === 4 && parts.every(Number.isFinite)) {
      left = parts[0]
      top = parts[1]
      width = parts[2]
      height = parts[3]
    }
  }

  if (width <= 0)
    width = parsePositiveFloat(attrs.width)
  if (height <= 0)
    height = parsePositiveFloat(attrs.height)

  return {
    id,
    body: rootMatch[2],
    left,
    top,
    width: width > 0
      ? width
      : 24,
    height: height > 0
      ? height
      : 24,
  }
}

function resolveDrawStyle(parent: DrawStyle, attrs: Record<string, string>): DrawStyle {
  const inlineStyle = attrs.style
    ? parseStyleAttr(attrs.style)
    : EMPTY_STYLE
  const swAttr = attrs['stroke-width'] ?? inlineStyle['stroke-width']
  const fillRuleAttr = attrs['fill-rule'] ?? inlineStyle['fill-rule']
  let fillRule = parent.fillRule
  if (fillRuleAttr === 'evenodd')
    fillRule = 'evenodd'
  else if (fillRuleAttr === 'nonzero')
    fillRule = 'nonzero'

  return {
    fill: attrs.fill ?? inlineStyle.fill ?? parent.fill,
    stroke: attrs.stroke ?? inlineStyle.stroke ?? parent.stroke,
    strokeWidth: swAttr != null
      ? (Number.parseFloat(swAttr) || parent.strokeWidth)
      : parent.strokeWidth,
    fillRule,
    opacity: parent.opacity * parseOpacity(attrs.opacity ?? inlineStyle.opacity, 1),
    fillOpacity: parseOpacity(attrs['fill-opacity'] ?? inlineStyle['fill-opacity'], parent.fillOpacity),
    strokeOpacity: parseOpacity(attrs['stroke-opacity'] ?? inlineStyle['stroke-opacity'], parent.strokeOpacity),
    maskId: extractMaskId(attrs.mask ?? inlineStyle.mask) ?? parent.maskId,
    matrix: attrs.transform
      ? multiplyMatrix(parent.matrix, parseTransform(attrs.transform))
      : parent.matrix,
  }
}

function elementToPolylines(tag: string, attrs: Record<string, string>): Polyline[] {
  switch (tag) {
    case 'path':
      return attrs.d
        ? parsePath(attrs.d)
        : []
    case 'circle': {
      const r = Number.parseFloat(attrs.r || '0')
      return r > 0
        ? [
            makeEllipsePolyline(Number.parseFloat(attrs.cx || '0'), Number.parseFloat(attrs.cy || '0'), r, r),
          ]
        : []
    }
    case 'ellipse': {
      const rx = Number.parseFloat(attrs.rx || '0')
      const ry = Number.parseFloat(attrs.ry || '0')
      return rx > 0 && ry > 0
        ? [
            makeEllipsePolyline(Number.parseFloat(attrs.cx || '0'), Number.parseFloat(attrs.cy || '0'), rx, ry),
          ]
        : []
    }
    case 'rect': {
      const w = Number.parseFloat(attrs.width || '0')
      const h = Number.parseFloat(attrs.height || '0')
      if (w <= 0 || h <= 0)
        return []
      const x = Number.parseFloat(attrs.x || '0')
      const y = Number.parseFloat(attrs.y || '0')
      const rx = Number.parseFloat(attrs.rx ?? attrs.ry ?? '0')
      const ry = Number.parseFloat(attrs.ry ?? attrs.rx ?? '0')
      return [
        makeRectPolyline(x, y, w, h, rx, ry),
      ]
    }
    case 'line': {
      return [
        {
          points: [
            Number.parseFloat(attrs.x1 || '0'),
            Number.parseFloat(attrs.y1 || '0'),
            Number.parseFloat(attrs.x2 || '0'),
            Number.parseFloat(attrs.y2 || '0'),
          ],
          closed: false,
        },
      ]
    }
    case 'polyline': {
      const poly = parsePointsAttr(attrs.points, false)
      return poly
        ? [poly]
        : []
    }
    case 'polygon': {
      const poly = parsePointsAttr(attrs.points, true)
      return poly
        ? [poly]
        : []
    }
    default:
      return []
  }
}

function transformPolylines(
  polylines: Polyline[],
  matrix: Matrix2D,
  scale: number,
  offsetX: number,
  offsetY: number,
): void {
  if (isIdentity(matrix)) {
    for (let p = 0; p < polylines.length; p++) {
      const pts = polylines[p].points
      for (let k = 0; k < pts.length; k += 2) {
        pts[k] = pts[k] * scale + offsetX
        pts[k + 1] = pts[k + 1] * scale + offsetY
      }
    }
    return
  }

  const [m0, m1, m2, m3, m4, m5] = matrix
  for (let p = 0; p < polylines.length; p++) {
    const pts = polylines[p].points
    for (let k = 0; k < pts.length; k += 2) {
      const x = pts[k]
      const y = pts[k + 1]
      pts[k] = (m0 * x + m2 * y + m4) * scale + offsetX
      pts[k + 1] = (m1 * x + m3 * y + m5) * scale + offsetY
    }
  }
}

function strokePolylines(data: Float32Array, size: number, polylines: Polyline[], radius: number): void {
  for (let p = 0; p < polylines.length; p++) {
    const pts = polylines[p].points
    if (pts.length === 2) {
      drawSegment(data, size, pts[0], pts[1], pts[0], pts[1], radius)
      continue
    }
    for (let k = 0; k < pts.length - 2; k += 2)
      drawSegment(data, size, pts[k], pts[k + 1], pts[k + 2], pts[k + 3], radius)
  }
}

function isVisiblePaint(color: string): boolean {
  return color !== 'none' && color !== 'transparent'
}

function paintFill(
  data: Float32Array,
  size: number,
  style: DrawStyle,
  polylines: Polyline[],
  fillAlpha: number,
  maskMode: boolean,
  resolvedMask: Float32Array | null,
): void {
  const lum = maskMode
    ? parseColorLuminance(style.fill)
    : 1
  if (lum < 0)
    return
  if (!maskMode && fillAlpha >= 0.999 && !resolvedMask) {
    fillPolylines(data, size, polylines, style.fillRule)
    return
  }
  const layer = getScratchLayer(size * size)
  fillPolylines(layer, size, polylines, style.fillRule)
  compositeLayer(data, layer, fillAlpha, lum, resolvedMask)
}

function paintStroke(
  data: Float32Array,
  size: number,
  scale: number,
  style: DrawStyle,
  polylines: Polyline[],
  effAlpha: number,
  maskMode: boolean,
  resolvedMask: Float32Array | null,
): void {
  const lum = maskMode
    ? parseColorLuminance(style.stroke)
    : 1
  if (lum < 0 || effAlpha <= 0)
    return
  // Normalize stroke radius so thin icons remain clearly visible at 32x32
  const radius = Math.max(0.75, Math.min(2.2, (style.strokeWidth * scale) * 0.5))
  const direct = !maskMode && effAlpha >= 0.999 && !resolvedMask
  const target = direct
    ? data
    : getScratchLayer(size * size)
  strokePolylines(target, size, polylines, radius)
  if (!direct)
    compositeLayer(data, target, effAlpha, lum, resolvedMask)
}

function paintPolylines(
  data: Float32Array,
  size: number,
  scale: number,
  tag: string,
  style: DrawStyle,
  polylines: Polyline[],
  maskMode: boolean,
  resolvedMask: Float32Array | null,
): void {
  const fillAlpha = style.opacity * style.fillOpacity
  const strokeAlpha = style.opacity * style.strokeOpacity
  const hasVisibleFill = isVisiblePaint(style.fill) && fillAlpha > 0
  const hasFill = hasVisibleFill && tag !== 'line' && tag !== 'polyline'
  const hasStroke = isVisiblePaint(style.stroke) && strokeAlpha > 0

  if (hasFill)
    paintFill(data, size, style, polylines, fillAlpha, maskMode, resolvedMask)

  if (hasStroke || (!hasFill && !maskMode && hasVisibleFill))
    paintStroke(data, size, scale, style, polylines, hasStroke ? strokeAlpha : fillAlpha, maskMode, resolvedMask)
}

function resolveMaskBuffer(
  maskId: string | null,
  maskMode: boolean,
  maskCache: Map<string, Float32Array> | null,
  maskBodies: Map<string, string> | null,
  size: number,
  scale: number,
  offsetX: number,
  offsetY: number,
): Float32Array | null {
  if (maskMode || !maskId || !maskBodies || !maskCache)
    return null
  const existing = maskCache.get(maskId)
  if (existing)
    return existing
  const maskMarkup = maskBodies.get(maskId)
  if (!maskMarkup)
    return null
  const savedLastIndex = TAG_RE.lastIndex
  const resolvedMask = new Float32Array(size * size)
  rasterizeBody(maskMarkup, resolvedMask, size, scale, offsetX, offsetY, true, null, null)
  maskCache.set(maskId, resolvedMask)
  TAG_RE.lastIndex = savedLastIndex
  return resolvedMask
}

function updateSkipDepth(skipDepth: number, isClose: boolean, isSelfClosing: boolean): number {
  if (isClose)
    return Math.max(0, skipDepth - 1)
  return isSelfClosing
    ? skipDepth
    : skipDepth + 1
}

function rasterizeElement(
  tag: string,
  rawAttrs: string,
  isSelfClosing: boolean,
  stack: DrawStyle[],
  data: Float32Array,
  size: number,
  scale: number,
  offsetX: number,
  offsetY: number,
  maskMode: boolean,
  maskCache: Map<string, Float32Array> | null,
  maskBodies: Map<string, string> | null,
): void {
  const attrs = parseAttributes(rawAttrs)
  const style = resolveDrawStyle(stack[stack.length - 1], attrs)
  if (tag === 'g') {
    if (!isSelfClosing)
      stack.push(style)
    return
  }
  if (style.opacity <= 0)
    return

  const polylines = elementToPolylines(tag, attrs)
  if (!polylines.length)
    return

  transformPolylines(polylines, style.matrix, scale, offsetX, offsetY)
  const resolvedMask = resolveMaskBuffer(style.maskId, maskMode, maskCache, maskBodies, size, scale, offsetX, offsetY)
  paintPolylines(data, size, scale, tag, style, polylines, maskMode, resolvedMask)
}

function rasterizeBody(
  body: string,
  data: Float32Array,
  size: number,
  scale: number,
  offsetX: number,
  offsetY: number,
  maskMode: boolean,
  maskCache: Map<string, Float32Array> | null,
  maskBodies: Map<string, string> | null,
): void {
  const stack: DrawStyle[] = [
    {
      fill: 'currentColor',
      stroke: 'none',
      strokeWidth: 1.5,
      fillRule: 'nonzero',
      opacity: 1,
      fillOpacity: 1,
      strokeOpacity: 1,
      maskId: null,
      matrix: IDENTITY,
    },
  ]

  let skipDepth = 0
  TAG_RE.lastIndex = 0
  let match: RegExpExecArray | null

  // eslint-disable-next-line no-cond-assign
  while ((match = TAG_RE.exec(body)) !== null) {
    const isClose = match[1] === '/'
    const tag = match[2].toLowerCase()
    const rawSegment = match[3] ?? ''
    const trimmed = rawSegment.trimEnd()
    const isSelfClosing = match[4] === '/' || trimmed.endsWith('/')
    const rawAttrs = trimmed.endsWith('/')
      ? trimmed.slice(0, -1)
      : rawSegment

    if (SKIP_TAGS.has(tag)) {
      skipDepth = updateSkipDepth(skipDepth, isClose, isSelfClosing)
      continue
    }
    if (skipDepth > 0)
      continue
    if (isClose) {
      if (tag === 'g' && stack.length > 1)
        stack.pop()
      continue
    }

    rasterizeElement(tag, rawAttrs, isSelfClosing, stack, data, size, scale, offsetX, offsetY, maskMode, maskCache, maskBodies)
  }
}

/**
 * Pure-TS, zero-dependency SVG rasterizer for Iconify icon bodies.
 * Renders an icon into a square `size x size` normalized Float32Array bitmap in [0, 1],
 * preserving duotone opacities, `nonzero`/`evenodd` fill rules, and SVG luminance `<mask>` layers.
 */
export function rasterizeIconSvg(icon: IconSvgInput, size = 32, out?: Float32Array): RasterBitmap {
  const data = out && out.length === size * size
    ? out.fill(0)
    : new Float32Array(size * size)
  const vbLeft = icon.left ?? 0
  const vbTop = icon.top ?? 0
  const vbWidth = icon.width && icon.width > 0
    ? icon.width
    : 24
  const vbHeight = icon.height && icon.height > 0
    ? icon.height
    : 24

  // Map viewBox uniformly into [0, size] x [0, size] with 1px safety inset
  const targetSpan = size - 2
  const scale = targetSpan / Math.max(vbWidth, vbHeight)
  const offsetX = (size - vbWidth * scale) / 2 - vbLeft * scale
  const offsetY = (size - vbHeight * scale) / 2 - vbTop * scale

  let maskBodies: Map<string, string> | null = null
  let maskCache: Map<string, Float32Array> | null = null
  if (icon.body.includes('<mask')) {
    maskBodies = new Map()
    maskCache = new Map()
    MASK_BLOCK_RE.lastIndex = 0
    let m: RegExpExecArray | null
    // eslint-disable-next-line no-cond-assign
    while ((m = MASK_BLOCK_RE.exec(icon.body)) !== null) {
      const mAttrs = parseAttributes(m[1])
      if (mAttrs.id)
        maskBodies.set(mAttrs.id, m[2])
    }
  }

  rasterizeBody(icon.body, data, size, scale, offsetX, offsetY, false, maskCache, maskBodies)

  return { width: size, height: size, data }
}

/**
 * Convenience wrapper to rasterize a full `<svg>...</svg>` string directly.
 */
export function rasterizeSvgString(svg: string, size = 32): RasterBitmap {
  return rasterizeIconSvg(parseSvgString(svg), size)
}
