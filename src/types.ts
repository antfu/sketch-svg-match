export interface StrokePoint {
  x: number
  y: number
}

export interface Stroke {
  points: readonly StrokePoint[]
  /** Optional relative stroke width (in canvas pixels). */
  width?: number
}

/**
 * A single stroke represented as `{ points }`, an array of `{ x, y }` points,
 * or a compact array of `[x, y]` coordinate tuples.
 */
export type StrokeInput = Stroke | readonly StrokePoint[] | readonly (readonly [number, number])[]

export interface IconSvgInput {
  id: string
  body: string
  width?: number
  height?: number
  left?: number
  top?: number
}

export interface SvgStringInput {
  id: string
  /** Standalone `<svg>...</svg>` string or inner SVG markup. */
  svg: string
}

export type SvgInput = SvgStringInput | IconSvgInput

export interface IconifyAliasLike {
  parent: string
  hFlip?: boolean
  vFlip?: boolean
  rotate?: number
}

export interface IconifyJSONLike {
  prefix: string
  width?: number
  height?: number
  left?: number
  top?: number
  icons: Record<string, {
    body: string
    width?: number
    height?: number
    left?: number
    top?: number
  }>
  aliases?: Record<string, IconifyAliasLike>
}

/**
 * Accepted inputs for `createIndex`:
 * - `Record<string, string>` mapping icon IDs to SVG strings
 * - An array of `{ id, svg }` or `{ id, body, width?, height? }` objects
 * - An Iconify JSON icon set object
 */
export type IndexSource
  = | IconifyJSONLike
    | readonly SvgInput[]
    | Readonly<Record<string, string>>

export interface RasterBitmap {
  width: number
  height: number
  /** Row-major ink intensity values in [0, 1]. */
  data: Float32Array
}

export type SketchAlgorithm = 'hybrid' | 'distance-grid' | 'hog' | 'dhash'

export interface SketchMatch {
  id: string
  /** Normalized similarity score, roughly in [0, 1] (higher is better). */
  score: number
}

export interface SketchIndex {
  readonly algorithm: SketchAlgorithm
  readonly dims: number
  readonly ids: readonly string[]
  /**
   * Contiguous descriptors for all icons in `ids`:
   * - For vector algorithms (`hybrid`, `distance-grid`, `hog`): Int8Array of length `ids.length * dims`.
   * - For `dhash`: Uint8Array bit-packed hashes of length `ids.length * dims` (where `dims` is bytes per hash).
   */
  readonly vectors: Int8Array | Uint8Array
  /** Precomputed L2 norms of quantized int8 vectors for exact cosine similarity. */
  readonly norms?: Float32Array
}

export interface CreateIndexOptions {
  /** Descriptor algorithm. Defaults to `'hybrid'`. */
  algorithm?: SketchAlgorithm
  /** Prefix icon IDs with `${set.prefix}:` when indexing Iconify JSON. Defaults to `false`. */
  includePrefix?: boolean
  /**
   * Convert filled icons into contour outlines so they match freehand stroked sketches.
   * Defaults to `true`.
   */
  extractContours?: boolean
  /** Optional progress callback invoked periodically during indexing. */
  onProgress?: (done: number, total: number) => void
}

export interface MatchOptions {
  /** Maximum number of matches to return. Defaults to `60` (`12` for `matchById`). */
  limit?: number
  /** Also test a horizontally mirrored version of the query. Defaults to `false`. */
  mirror?: boolean
  /** Also test 90°, 180°, 270° rotations of the query. Defaults to `false`. */
  rotate?: boolean
  /** Optional allowlist of icon IDs to score. */
  filterIds?: ReadonlySet<string>
  /** Optional denylist of icon IDs to exclude from results. */
  excludeIds?: ReadonlySet<string>
  /** Minimum score threshold. */
  minScore?: number
}

export interface PrepareQueryOptions {
  /** Descriptor algorithm. Defaults to `'hybrid'`. */
  algorithm?: SketchAlgorithm
  /** Also precompute a horizontally mirrored variant. Defaults to `false`. */
  mirror?: boolean
  /** Also precompute 90°, 180°, 270° rotated variants. Defaults to `false`. */
  rotate?: boolean
}

export interface SvgQueryInput {
  svg?: string
  body?: string
  width?: number
  height?: number
  left?: number
  top?: number
  /** Optional Iconify-style horizontal flip before matching. */
  hFlip?: boolean
  /** Optional Iconify-style vertical flip before matching. */
  vFlip?: boolean
  /** Optional Iconify-style clockwise 90-degree rotation steps (0..3) before matching. */
  rotate?: number
}

export interface IdQueryInput {
  index: SketchIndex | readonly SketchIndex[]
  id: string
}

/**
 * Precomputed query descriptors for a chosen algorithm, reusable across
 * multiple indexes or progressive chunks without re-rasterizing the query.
 */
export interface PreparedQuery {
  readonly algorithm: SketchAlgorithm
  readonly dims: number
  readonly variantCount: number
  /** Contiguous quantized query vectors (Int8Array for vector algorithms, Uint8Array for dhash). */
  readonly vectors: Int8Array | Uint8Array
  /** L2 norms per variant for vector algorithms. */
  readonly norms?: Float32Array
}

export type PrepareQueryInput = readonly StrokeInput[] | string | SvgQueryInput | IdQueryInput

export type MatchQuery = readonly StrokeInput[] | string | SvgQueryInput | PreparedQuery

export type BinaryInput = ArrayBuffer | ArrayBufferView

export interface SketchWorkerRequest {
  requestId: number
  source: IndexSource
  options?: Omit<CreateIndexOptions, 'onProgress'>
}

export interface SketchWorkerResponse {
  requestId: number
  buffer?: ArrayBuffer
  error?: string
}

export interface SketchWorkerMessageEvent<T> {
  data: T
}

export interface SketchWorkerErrorEvent {
  message?: string
}

export interface SketchWorkerScopeLike {
  addEventListener: (type: 'message', listener: (event: SketchWorkerMessageEvent<SketchWorkerRequest>) => void) => void
  postMessage: (message: SketchWorkerResponse, transfer?: ArrayBuffer[]) => void
}

export interface SketchWorkerLike {
  addEventListener: {
    (type: 'message', listener: (event: SketchWorkerMessageEvent<SketchWorkerResponse>) => void): void
    (type: 'error', listener: (event: SketchWorkerErrorEvent) => void): void
  }
  postMessage: (message: SketchWorkerRequest) => void
  terminate: () => void
}

export interface WorkerIndexer {
  build: (source: IndexSource, options?: Omit<CreateIndexOptions, 'onProgress'>) => Promise<ArrayBuffer>
  dispose: () => void
}
