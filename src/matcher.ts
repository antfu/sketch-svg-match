import type {
  CreateIndexOptions,
  IconifyJSONLike,
  IconSvgInput,
  IdQueryInput,
  IndexSource,
  MatchOptions,
  MatchQuery,
  PreparedQuery,
  PrepareQueryInput,
  PrepareQueryOptions,
  RasterBitmap,
  SketchAlgorithm,
  SketchIndex,
  SketchMatch,
  Stroke,
  StrokeInput,
  StrokePoint,
  SvgInput,
  SvgQueryInput,
} from './types'
import { ALGORITHM_DIMS, computeDescriptor, quantizeVector } from './descriptors'
import {
  extractContours,
  mirrorBitmapHorizontal,
  mirrorBitmapVertical,
  normalizeBitmap,
  rasterizeStrokes,
  rotateBitmap90CW,
} from './preprocess'
import { parseSvgString, rasterizeIconSvg } from './svg-rasterizer'

const POPCOUNT_BYTE = new Uint8Array(256)
for (let i = 0; i < 256; i++)
  POPCOUNT_BYTE[i] = POPCOUNT_BYTE[i >> 1] + (i & 1)

const idLookupCache = new WeakMap<SketchIndex, Map<string, number>>()

interface ScoreFilter {
  filterIds?: ReadonlySet<string>
  excludeIds?: ReadonlySet<string>
  excludeSelfId?: string
}

function getIconIndex(index: SketchIndex, id: string): number {
  let map = idLookupCache.get(index)
  if (!map) {
    map = new Map<string, number>()
    const ids = index.ids
    for (let i = 0; i < ids.length; i++)
      map.set(ids[i], i)
    idLookupCache.set(index, map)
  }
  return map.get(id) ?? -1
}

function prepareBitmap(
  raw: RasterBitmap,
  useContours: boolean,
  normBuf?: Float32Array,
  contourBuf?: Float32Array,
): RasterBitmap {
  const normalized = normalizeBitmap(raw, 32, normBuf)
  return useContours
    ? extractContours(normalized, 0.08, contourBuf)
    : normalized
}

function applyBitmapTransforms(
  bitmap: RasterBitmap,
  transforms: { hFlip?: boolean, vFlip?: boolean, rotate?: number },
): RasterBitmap {
  let out = bitmap
  if (transforms.hFlip)
    out = mirrorBitmapHorizontal(out)
  if (transforms.vFlip)
    out = mirrorBitmapVertical(out)
  const rot = ((transforms.rotate ?? 0) % 4 + 4) % 4
  for (let i = 0; i < rot; i++)
    out = rotateBitmap90CW(out)
  return out
}

function isIconifyJSON(source: IndexSource): source is IconifyJSONLike {
  return !Array.isArray(source)
    && 'prefix' in source
    && typeof source.prefix === 'string'
    && 'icons' in source
    && typeof source.icons === 'object'
    && source.icons !== null
}

function normalizeSvgEntry(entry: SvgInput): IconSvgInput {
  if ('svg' in entry)
    return parseSvgString(entry.svg, entry.id)
  return entry
}

function normalizeIndexSource(source: IndexSource, includePrefix: boolean): IconSvgInput[] {
  if (Array.isArray(source))
    return (source as readonly SvgInput[]).map(normalizeSvgEntry)

  if (isIconifyJSON(source)) {
    const defaultHeight = source.height ?? source.width ?? 16
    const defaultWidth = source.width ?? defaultHeight
    const defaultLeft = source.left ?? 0
    const defaultTop = source.top ?? 0
    return Object.entries(source.icons).map(([name, icon]) => ({
      id: includePrefix
        ? `${source.prefix}:${name}`
        : name,
      body: icon.body,
      width: icon.width ?? defaultWidth,
      height: icon.height ?? defaultHeight,
      left: icon.left ?? defaultLeft,
      top: icon.top ?? defaultTop,
    }))
  }

  return Object.entries(source as Readonly<Record<string, string>>)
    .map(([id, svg]) => parseSvgString(svg, id))
}

function normalizeStroke(input: StrokeInput): Stroke {
  if (!Array.isArray(input))
    return input as Stroke
  const points: StrokePoint[] = (input as readonly (StrokePoint | readonly [number, number])[]).map(pt =>
    Array.isArray(pt)
      ? { x: pt[0], y: pt[1] }
      : pt as StrokePoint,
  )
  return { points }
}

function normalizeStrokes(strokes: readonly StrokeInput[]): Stroke[] {
  return strokes.map(normalizeStroke)
}

function isPreparedQuery(query: MatchQuery | PrepareQueryInput): query is PreparedQuery {
  return typeof query === 'object'
    && query !== null
    && !Array.isArray(query)
    && 'vectors' in query
    && 'variantCount' in query
    && 'algorithm' in query
}

function isIdQueryInput(query: PrepareQueryInput): query is IdQueryInput {
  return typeof query === 'object'
    && query !== null
    && !Array.isArray(query)
    && 'index' in query
    && 'id' in query
}

/**
 * Build a searchable `SketchIndex` from:
 * - a `Record<string, string>` mapping icon IDs to `<svg>` strings
 * - an array of `{ id, svg }` or `{ id, body, width?, height? }` entries
 * - an Iconify JSON icon set object
 */
export function createIndex(
  source: IndexSource,
  options: CreateIndexOptions = {},
): SketchIndex {
  const icons = normalizeIndexSource(source, options.includePrefix ?? false)
  const algorithm: SketchAlgorithm = options.algorithm ?? 'hybrid'
  const useContours = options.extractContours ?? true
  const dims = ALGORITHM_DIMS[algorithm]
  const count = icons.length
  const ids: string[] = Array.from({ length: count })

  const rawBuf = new Float32Array(32 * 32)
  const normBuf = new Float32Array(32 * 32)
  const contourBuf = useContours
    ? new Float32Array(32 * 32)
    : undefined

  if (algorithm === 'dhash') {
    const vectors = new Uint8Array(count * dims)
    const hashBuf = new Uint8Array(dims)
    for (let i = 0; i < count; i++) {
      const icon = icons[i]
      ids[i] = icon.id
      const bmp = prepareBitmap(rasterizeIconSvg(icon, 32, rawBuf), useContours, normBuf, contourBuf)
      const hash = computeDescriptor(bmp, 'dhash', hashBuf) as Uint8Array
      vectors.set(hash, i * dims)
      if (options.onProgress && (i & 255) === 255)
        options.onProgress(i + 1, count)
    }
    options.onProgress?.(count, count)
    return { algorithm, dims, ids, vectors }
  }

  const vectors = new Int8Array(count * dims)
  const norms = new Float32Array(count)
  const descBuf = new Float32Array(dims)
  for (let i = 0; i < count; i++) {
    const icon = icons[i]
    ids[i] = icon.id
    const bmp = prepareBitmap(rasterizeIconSvg(icon, 32, rawBuf), useContours, normBuf, contourBuf)
    const vec = computeDescriptor(bmp, algorithm, descBuf) as Float32Array
    norms[i] = quantizeVector(vec, vectors, i * dims)
    if (options.onProgress && (i & 255) === 255)
      options.onProgress(i + 1, count)
  }
  options.onProgress?.(count, count)
  return { algorithm, dims, ids, vectors, norms }
}

function buildQueryVariants(base: RasterBitmap, mirror: boolean, rotate: boolean): RasterBitmap[] {
  const variants: RasterBitmap[] = [base]
  if (rotate) {
    const r90 = rotateBitmap90CW(base)
    const r180 = rotateBitmap90CW(r90)
    const r270 = rotateBitmap90CW(r180)
    variants.push(r90, r180, r270)
  }
  if (mirror) {
    const len = variants.length
    for (let i = 0; i < len; i++)
      variants.push(mirrorBitmapHorizontal(variants[i]))
  }
  return variants
}

function prepareBitmapQuery(
  bitmap: RasterBitmap,
  algorithm: SketchAlgorithm,
  mirror: boolean,
  rotate: boolean,
  needsCanonicalPrepare = true,
): PreparedQuery {
  const dims = ALGORITHM_DIMS[algorithm]
  const prepared = needsCanonicalPrepare
    ? prepareBitmap(bitmap, true)
    : bitmap
  const variants = buildQueryVariants(prepared, mirror, rotate)
  const variantCount = variants.length

  if (algorithm === 'dhash') {
    const vectors = new Uint8Array(variantCount * dims)
    for (let v = 0; v < variantCount; v++) {
      const hash = computeDescriptor(variants[v], 'dhash') as Uint8Array
      vectors.set(hash, v * dims)
    }
    return {
      algorithm,
      dims,
      variantCount,
      vectors,
    }
  }

  const vectors = new Int8Array(variantCount * dims)
  const norms = new Float32Array(variantCount)
  for (let v = 0; v < variantCount; v++) {
    const desc = computeDescriptor(variants[v], algorithm) as Float32Array
    norms[v] = quantizeVector(desc, vectors, v * dims)
  }
  return {
    algorithm,
    dims,
    variantCount,
    vectors,
    norms,
  }
}

function extractIdQuery(
  indexOrIndexes: SketchIndex | readonly SketchIndex[],
  id: string,
): PreparedQuery | null {
  const indexes = Array.isArray(indexOrIndexes)
    ? indexOrIndexes as readonly SketchIndex[]
    : [indexOrIndexes as SketchIndex]

  for (let c = 0; c < indexes.length; c++) {
    const idx = indexes[c]
    const pos = getIconIndex(idx, id)
    if (pos < 0)
      continue
    const dims = idx.dims
    const base = pos * dims
    if (idx.algorithm === 'dhash') {
      const vectors = new Uint8Array(dims)
      vectors.set((idx.vectors as Uint8Array).subarray(base, base + dims))
      return {
        algorithm: idx.algorithm,
        dims,
        variantCount: 1,
        vectors,
      }
    }
    const vectors = new Int8Array(dims)
    vectors.set((idx.vectors as Int8Array).subarray(base, base + dims))
    const norms = new Float32Array(1)
    norms[0] = idx.norms ? idx.norms[pos] : 0
    return {
      algorithm: idx.algorithm,
      dims,
      variantCount: 1,
      vectors,
      norms,
    }
  }
  return null
}

function rasterizeSvgQuery(query: string | SvgQueryInput): RasterBitmap {
  if (typeof query === 'string')
    return rasterizeIconSvg(parseSvgString(query), 32)

  const parsed = query.svg !== undefined
    ? parseSvgString(query.svg)
    : {
        id: 'query',
        body: query.body ?? '',
        width: query.width,
        height: query.height,
        left: query.left,
        top: query.top,
      }
  let bmp = rasterizeIconSvg(parsed, 32)
  if (query.hFlip || query.vFlip || query.rotate) {
    bmp = applyBitmapTransforms(bmp, {
      hFlip: query.hFlip,
      vFlip: query.vFlip,
      rotate: query.rotate,
    })
  }
  return bmp
}

/**
 * Precompute quantized query descriptor(s) once so the same query can be scored
 * across multiple indexes or progressive chunks without re-rasterizing.
 *
 * Accepts freehand strokes, an SVG string, an `SvgQueryInput`, or `{ index, id }`.
 */
export function prepareQuery(
  query: PrepareQueryInput,
  options: PrepareQueryOptions = {},
): PreparedQuery | null {
  if (isIdQueryInput(query))
    return extractIdQuery(query.index, query.id)

  const algorithm: SketchAlgorithm = options.algorithm ?? 'hybrid'
  const mirror = options.mirror ?? false
  const rotate = options.rotate ?? false

  if (Array.isArray(query)) {
    const strokes = normalizeStrokes(query as readonly StrokeInput[])
    if (!strokes.length || !strokes.some(s => s.points.length > 0))
      return null
    return prepareBitmapQuery(rasterizeStrokes(strokes, 32), algorithm, mirror, rotate, false)
  }

  return prepareBitmapQuery(rasterizeSvgQuery(query as string | SvgQueryInput), algorithm, mirror, rotate)
}

function insertTopK(
  top: SketchMatch[],
  limit: number,
  id: string,
  score: number,
): number {
  const len = top.length
  if (len < limit) {
    top.push({ id, score })
    if (len + 1 === limit) {
      top.sort((a, b) => b.score - a.score)
      return top[limit - 1].score
    }
    return -Infinity
  }

  let pos = limit - 1
  while (pos > 0 && top[pos - 1].score < score) {
    top[pos] = top[pos - 1]
    pos--
  }
  top[pos] = { id, score }
  return top[limit - 1].score
}

function shouldSkipId(id: string, filter: ScoreFilter): boolean {
  if (id === filter.excludeSelfId)
    return true
  if (filter.excludeIds?.has(id))
    return true
  if (filter.filterIds && !filter.filterIds.has(id))
    return true
  return false
}

function hammingDistance(a: Uint8Array, aBase: number, b: Uint8Array, bBase: number, dims: number): number {
  let diff = 0
  for (let j = 0; j < dims; j++)
    diff += POPCOUNT_BYTE[a[aBase + j] ^ b[bBase + j]]
  return diff
}

function bestDHashDiff(
  qVecs: Uint8Array,
  variantCount: number,
  vecs: Uint8Array,
  base: number,
  dims: number,
): number {
  if (variantCount === 1)
    return hammingDistance(qVecs, 0, vecs, base, dims)

  let best = dims * 8 + 1
  for (let v = 0; v < variantCount; v++) {
    const diff = hammingDistance(qVecs, v * dims, vecs, base, dims)
    if (diff < best)
      best = diff
  }
  return best
}

function scoreIndexDHash(
  index: SketchIndex,
  query: PreparedQuery,
  top: SketchMatch[],
  limit: number,
  minTopScoreRef: { value: number },
  filter: ScoreFilter,
): void {
  const ids = index.ids
  const count = ids.length
  const dims = index.dims
  const vecs = index.vectors as Uint8Array
  const qVecs = query.vectors as Uint8Array
  const variantCount = query.variantCount
  const invBits = 1 / (dims * 8)
  const hasFilters = Boolean(filter.filterIds || filter.excludeIds || filter.excludeSelfId)

  for (let i = 0; i < count; i++) {
    const id = ids[i]
    if (hasFilters && shouldSkipId(id, filter))
      continue
    const diff = bestDHashDiff(qVecs, variantCount, vecs, i * dims, dims)
    const sim = 1 - diff * invBits
    if (sim > minTopScoreRef.value) {
      const nextMin = insertTopK(top, limit, id, sim)
      if (nextMin > minTopScoreRef.value)
        minTopScoreRef.value = nextMin
    }
  }
}

function dotInt8Single(qVecs: Int8Array, vecs: Int8Array, base: number, dims: number, dims8: number): number {
  let dot = 0
  let j = 0
  for (; j < dims8; j += 8) {
    dot += qVecs[j] * vecs[base + j]
      + qVecs[j + 1] * vecs[base + j + 1]
      + qVecs[j + 2] * vecs[base + j + 2]
      + qVecs[j + 3] * vecs[base + j + 3]
      + qVecs[j + 4] * vecs[base + j + 4]
      + qVecs[j + 5] * vecs[base + j + 5]
      + qVecs[j + 6] * vecs[base + j + 6]
      + qVecs[j + 7] * vecs[base + j + 7]
  }
  for (; j < dims; j++)
    dot += qVecs[j] * vecs[base + j]
  return dot
}

function dotInt8Offset(
  qVecs: Int8Array,
  qBase: number,
  vecs: Int8Array,
  base: number,
  dims: number,
  dims4: number,
): number {
  let dot = 0
  let j = 0
  for (; j < dims4; j += 4) {
    dot += qVecs[qBase + j] * vecs[base + j]
      + qVecs[qBase + j + 1] * vecs[base + j + 1]
      + qVecs[qBase + j + 2] * vecs[base + j + 2]
      + qVecs[qBase + j + 3] * vecs[base + j + 3]
  }
  for (; j < dims; j++)
    dot += qVecs[qBase + j] * vecs[base + j]
  return dot
}

function scoreIndexVectorsSingle(
  index: SketchIndex,
  query: PreparedQuery,
  top: SketchMatch[],
  limit: number,
  minTopScoreRef: { value: number },
  filter: ScoreFilter,
): void {
  const ids = index.ids
  const count = ids.length
  const dims = index.dims
  const dims8 = dims & ~7
  const vecs = index.vectors as Int8Array
  const norms = index.norms!
  const qVecs = query.vectors as Int8Array
  const qNorm = query.norms![0]
  if (qNorm < 1e-8)
    return

  const invQNorm = 1 / qNorm
  let minCos = minTopScoreRef.value > -Infinity
    ? minTopScoreRef.value * 2 - 1
    : -Infinity
  const hasFilters = Boolean(filter.filterIds || filter.excludeIds || filter.excludeSelfId)

  for (let i = 0; i < count; i++) {
    if (hasFilters && shouldSkipId(ids[i], filter))
      continue
    const norm = norms[i]
    if (norm < 1e-8)
      continue
    const dot = dotInt8Single(qVecs, vecs, i * dims, dims, dims8)
    const cos = (dot * invQNorm) / norm
    if (cos > minCos) {
      const sim = (cos + 1) * 0.5
      const nextMin = insertTopK(top, limit, ids[i], sim)
      if (nextMin > minTopScoreRef.value) {
        minTopScoreRef.value = nextMin
        minCos = nextMin * 2 - 1
      }
    }
  }
}

function bestCosineAcrossVariants(
  qVecs: Int8Array,
  invQNorms: Float32Array,
  variantCount: number,
  vecs: Int8Array,
  base: number,
  invNorm: number,
  dims: number,
  dims4: number,
): number {
  let bestCos = -Infinity
  for (let v = 0; v < variantCount; v++) {
    const invQ = invQNorms[v]
    if (invQ === 0)
      continue
    const dot = dotInt8Offset(qVecs, v * dims, vecs, base, dims, dims4)
    const cos = dot * invQ * invNorm
    if (cos > bestCos)
      bestCos = cos
  }
  return bestCos
}

function scoreIndexVectorsMulti(
  index: SketchIndex,
  query: PreparedQuery,
  top: SketchMatch[],
  limit: number,
  minTopScoreRef: { value: number },
  filter: ScoreFilter,
): void {
  const ids = index.ids
  const count = ids.length
  const dims = index.dims
  const dims4 = dims & ~3
  const vecs = index.vectors as Int8Array
  const norms = index.norms!
  const qVecs = query.vectors as Int8Array
  const qNorms = query.norms!
  const variantCount = query.variantCount

  const invQNorms = new Float32Array(variantCount)
  for (let v = 0; v < variantCount; v++) {
    invQNorms[v] = qNorms[v] > 1e-8
      ? 1 / qNorms[v]
      : 0
  }

  let minCos = minTopScoreRef.value > -Infinity
    ? minTopScoreRef.value * 2 - 1
    : -Infinity
  const hasFilters = Boolean(filter.filterIds || filter.excludeIds || filter.excludeSelfId)

  for (let i = 0; i < count; i++) {
    const id = ids[i]
    if (hasFilters && shouldSkipId(id, filter))
      continue
    const norm = norms[i]
    if (norm < 1e-8)
      continue
    const bestCos = bestCosineAcrossVariants(qVecs, invQNorms, variantCount, vecs, i * dims, 1 / norm, dims, dims4)
    if (bestCos > minCos) {
      const sim = (bestCos + 1) * 0.5
      const nextMin = insertTopK(top, limit, id, sim)
      if (nextMin > minTopScoreRef.value) {
        minTopScoreRef.value = nextMin
        minCos = nextMin * 2 - 1
      }
    }
  }
}

function scorePrepared(
  indexOrIndexes: SketchIndex | readonly SketchIndex[],
  query: PreparedQuery,
  options: Pick<MatchOptions, 'limit' | 'minScore' | 'filterIds' | 'excludeIds'> & { excludeSelfId?: string } = {},
): SketchMatch[] {
  const indexes = Array.isArray(indexOrIndexes)
    ? indexOrIndexes as readonly SketchIndex[]
    : [indexOrIndexes as SketchIndex]

  let totalCount = 0
  for (let c = 0; c < indexes.length; c++)
    totalCount += indexes[c].ids.length
  if (totalCount === 0)
    return []

  const limit = Math.min(options.limit ?? 60, totalCount)
  if (limit <= 0)
    return []

  const top: SketchMatch[] = []
  const minTopScoreRef = { value: options.minScore ?? -Infinity }
  const filter: ScoreFilter = {
    filterIds: options.filterIds,
    excludeIds: options.excludeIds,
    excludeSelfId: options.excludeSelfId,
  }

  for (let c = 0; c < indexes.length; c++) {
    const idx = indexes[c]
    if (idx.ids.length === 0)
      continue
    if (idx.algorithm !== query.algorithm || idx.dims !== query.dims)
      throw new Error(`Query algorithm (${query.algorithm}) does not match index (${idx.algorithm})`)
    if (idx.algorithm === 'dhash')
      scoreIndexDHash(idx, query, top, limit, minTopScoreRef, filter)
    else if (query.variantCount === 1)
      scoreIndexVectorsSingle(idx, query, top, limit, minTopScoreRef, filter)
    else
      scoreIndexVectorsMulti(idx, query, top, limit, minTopScoreRef, filter)
  }

  if (top.length < limit)
    top.sort((a, b) => b.score - a.score)

  return top
}

function getAlgorithmFromTarget(indexOrIndexes: SketchIndex | readonly SketchIndex[]): SketchAlgorithm | null {
  if (Array.isArray(indexOrIndexes)) {
    return indexOrIndexes.length > 0
      ? indexOrIndexes[0].algorithm
      : null
  }
  return (indexOrIndexes as SketchIndex).algorithm
}

/**
 * Match freehand strokes, an SVG string, an `SvgQueryInput`, or a `PreparedQuery`
 * against one `SketchIndex` or an array of `SketchIndex`es.
 */
export function match(
  index: SketchIndex | readonly SketchIndex[],
  query: MatchQuery,
  options: MatchOptions = {},
): SketchMatch[] {
  if (isPreparedQuery(query))
    return scorePrepared(index, query, options)

  const algorithm = getAlgorithmFromTarget(index)
  if (!algorithm)
    return []
  const prepared = prepareQuery(query, {
    algorithm,
    mirror: options.mirror,
    rotate: options.rotate,
  })
  if (!prepared)
    return []
  return scorePrepared(index, prepared, options)
}

/**
 * Find the closest icons to an icon already present in `index` by comparing its
 * precomputed descriptor vector directly (zero re-rasterization, excludes self).
 */
export function matchById(
  index: SketchIndex | readonly SketchIndex[],
  id: string,
  options: Pick<MatchOptions, 'limit' | 'minScore' | 'filterIds' | 'excludeIds'> = {},
): SketchMatch[] {
  const query = extractIdQuery(index, id)
  if (!query)
    return []
  return scorePrepared(index, query, {
    limit: options.limit ?? 12,
    minScore: options.minScore,
    filterIds: options.filterIds,
    excludeIds: options.excludeIds,
    excludeSelfId: id,
  })
}

/**
 * Merge two sorted match lists into a single top-`limit` list, deduplicating by ID
 * and keeping the highest score per ID.
 */
export function mergeMatches(
  a: readonly SketchMatch[],
  b: readonly SketchMatch[],
  limit: number,
): SketchMatch[] {
  if (!a.length)
    return b.slice(0, limit)
  if (!b.length)
    return a.slice(0, limit)

  const out: SketchMatch[] = []
  const seen = new Set<string>()
  let ia = 0
  let ib = 0

  while (out.length < limit && (ia < a.length || ib < b.length)) {
    const pickA = ib >= b.length || (ia < a.length && a[ia].score >= b[ib].score)
    const item = pickA
      ? a[ia++]
      : b[ib++]
    if (seen.has(item.id))
      continue
    seen.add(item.id)
    out.push(item)
  }

  return out
}

/**
 * Create a new SketchIndex keeping only icons where `predicate(id, i)` returns true.
 */
export function filterIndex(
  index: SketchIndex,
  predicate: (id: string, idx: number) => boolean,
): SketchIndex {
  const keptIndices: number[] = []
  for (let i = 0; i < index.ids.length; i++) {
    if (predicate(index.ids[i], i))
      keptIndices.push(i)
  }

  if (keptIndices.length === index.ids.length)
    return index

  const { dims, algorithm } = index
  const ids = keptIndices.map(i => index.ids[i])

  if (index.vectors instanceof Uint8Array) {
    const vectors = new Uint8Array(keptIndices.length * dims)
    for (let k = 0; k < keptIndices.length; k++) {
      const src = keptIndices[k] * dims
      vectors.set(index.vectors.subarray(src, src + dims), k * dims)
    }
    return { algorithm, dims, ids, vectors }
  }

  const vectors = new Int8Array(keptIndices.length * dims)
  const norms = index.norms
    ? new Float32Array(keptIndices.length)
    : undefined
  for (let k = 0; k < keptIndices.length; k++) {
    const srcIdx = keptIndices[k]
    const src = srcIdx * dims
    vectors.set(index.vectors.subarray(src, src + dims), k * dims)
    if (norms && index.norms)
      norms[k] = index.norms[srcIdx]
  }
  return { algorithm, dims, ids, vectors, norms }
}

/**
 * Merge multiple SketchIndexes of the same algorithm into one unified index.
 */
export function mergeIndexes(indexes: readonly SketchIndex[]): SketchIndex {
  if (!indexes.length)
    throw new Error('Cannot merge empty index list')

  const algorithm = indexes[0].algorithm
  const dims = indexes[0].dims
  let totalCount = 0
  for (const idx of indexes) {
    if (idx.algorithm !== algorithm || idx.dims !== dims)
      throw new Error('All indexes must share the same algorithm and dimensions')
    totalCount += idx.ids.length
  }

  const ids: string[] = Array.from({ length: totalCount })
  if (algorithm === 'dhash') {
    const vectors = new Uint8Array(totalCount * dims)
    let idOffset = 0
    for (const idx of indexes) {
      for (let i = 0; i < idx.ids.length; i++)
        ids[idOffset + i] = idx.ids[i]
      vectors.set(idx.vectors as Uint8Array, idOffset * dims)
      idOffset += idx.ids.length
    }
    return { algorithm, dims, ids, vectors }
  }

  const vectors = new Int8Array(totalCount * dims)
  const norms = new Float32Array(totalCount)
  let iconOffset = 0
  for (const idx of indexes) {
    for (let i = 0; i < idx.ids.length; i++)
      ids[iconOffset + i] = idx.ids[i]
    vectors.set(idx.vectors as Int8Array, iconOffset * dims)
    if (idx.norms)
      norms.set(idx.norms, iconOffset)
    iconOffset += idx.ids.length
  }
  return { algorithm, dims, ids, vectors, norms }
}
