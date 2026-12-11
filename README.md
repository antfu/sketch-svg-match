# sketch-svg-match

[![npm version][npm-version-src]][npm-version-href]
[![npm downloads][npm-downloads-src]][npm-downloads-href]
[![bundle][bundle-src]][bundle-href]
[![JSDocs][jsdocs-src]][jsdocs-href]
[![License][license-src]][license-href]

Zero-dependency freehand sketch and visual similarity matching engine for SVG icons. Extracted from [Icônes](https://icones.js.org/).

![sketch-svg-match](./assets/og.png)

## Features

- **Zero dependencies & pure ESM** - works identically in browsers, Web Workers, and Node.js with no Canvas, DOM, or native bindings required.
- **Built-in pure-TS SVG rasterizer** - parses `<path>` (including curves and arcs), basic shapes, `<g>` transforms, `nonzero`/`evenodd` fill rules, duotone opacities, and luminance `<mask>` layers directly into a canonical 32x32 bitmap.
- **Cross-style contour matching** - morphological contour extraction with peak normalization brings stroked icons, solid filled icons, duotone icons, and freehand drawings into the same visual domain.
- **4 pluggable descriptors** - `hybrid` (HOG + distance field, default), `hog`, `distance-grid`, and bit-packed `dhash`.
- **Compact `SKM1` binary index format** - ~170 bytes per icon (Int8 quantized vectors) or 64 bytes per icon (`dhash`), with ~1 ms deserialization for thousands of icons.
- **Fast querying** - ~2 ms to search 16,000+ icons, with optional horizontal mirror and 90-degree rotation invariance, allow/deny filtering, progressive multi-index scoring, and zero-copy Web Worker indexing.

## Install

```bash
pnpm add sketch-svg-match
```

## Quick Start

### 1. Match freehand strokes against SVG icons

```ts
import { createIndex, match } from 'sketch-svg-match'

// Build an index from a Record<id, svg>, an array of { id, svg }, or Iconify JSON
const index = createIndex({
  'plus': '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M12 5v14M5 12h14"/></svg>',
  'circle': '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  'arrow-right': '<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M5 12h14m-6-6 6 6-6 6"/></svg>',
})

// User-drawn strokes in any canvas coordinate space (accepts [x, y][], { x, y }[], or { points })
const matches = match(index, [
  [
    [50, 12],
    [51, 88]
  ],
  [
    [14, 51],
    [87, 49]
  ],
], { limit: 10 })

console.log(matches[0])
// { id: 'plus', score: 0.96... }
```

### 2. Index an Iconify JSON icon set

```ts
import { icons as lucide } from '@iconify-json/lucide'
import { createIndex, match } from 'sketch-svg-match'

const index = createIndex(lucide, {
  algorithm: 'hybrid',
  includePrefix: true, // IDs become "lucide:house", etc.
})

const matches = match(index, [
  [
    [14, 48],
    [50, 16],
    [86, 48]
  ],
  [
    [24, 46],
    [24, 86],
    [76, 86],
    [76, 46]
  ],
], { limit: 5 })
console.log(matches[0])
```

### 3. Find visually similar icons

Use `matchById` to find similar icons already inside an index with zero re-rasterization, or pass an SVG string directly to `match`:

```ts
import { match, matchById } from 'sketch-svg-match'

// Fast lookup using precomputed vectors (automatically excludes 'lucide:heart')
const similar = matchById(index, 'lucide:heart', { limit: 12 })

// Query with any standalone SVG string
const externalMatches = match(index, svgMarkup, {
  limit: 20,
  mirror: true, // also match horizontally mirrored icons
  rotate: true, // also match 90 / 180 / 270 degree rotations
})
console.log(similar[0], externalMatches[0])
```

### 4. Serialize and load binary `SKM1` indexes

Prebuild indexes at build time (e.g. into `public/sketch-index.bin`) and load them instantly from an `ArrayBuffer`, `Uint8Array`, or Node `Buffer`:

```ts
import {
  deserializeIndex,
  isSketchIndexBuffer,
  serializeIndex,
} from 'sketch-svg-match'

// Build-time or cache write
const buffer: ArrayBuffer = serializeIndex(index)

// Runtime load (accepts ArrayBuffer, Uint8Array, or Node Buffer)
if (isSketchIndexBuffer(buffer)) {
  const restored = deserializeIndex(buffer)
  console.log(restored.ids.length)
}
```

### 5. Progressive / multi-index search

When loading icon collections progressively, compute the query descriptor once with `prepareQuery` and score each chunk as it arrives:

```ts
import { match, mergeMatches, prepareQuery } from 'sketch-svg-match'

const query = prepareQuery(strokes, { mirror: true })
if (query) {
  // Score multiple indexes at once without merging buffers
  const combined = match([lucideIndex, tablerIndex], query, { limit: 60 })
  console.log(combined.length)

  // Or merge results incrementally as chunks stream in
  let top = match(lucideIndex, query, { limit: 60 })
  top = mergeMatches(top, match(tablerIndex, query, { limit: 60 }), 60)
  console.log(top[0])
}
```

### 6. Offload indexing to a Web Worker

Use the `sketch-svg-match/worker` subpath to keep the browser main thread responsive when indexing large collections on demand:

```ts
// sketch-worker.ts
import { registerSketchWorker } from 'sketch-svg-match/worker'

registerSketchWorker()
```

```ts
// main.ts
import { deserializeIndex } from 'sketch-svg-match'
import { createWorkerIndexer } from 'sketch-svg-match/worker'
import SketchWorker from './sketch-worker?worker'

// Falls back to synchronous main-thread indexing if Web Workers are unavailable
const indexer = createWorkerIndexer(() => new SketchWorker())

const buffer = await indexer.build(iconifyJson, { includePrefix: true })
const index = deserializeIndex(buffer)
console.log(index.ids.length)

// When done
indexer.dispose()
```

## Algorithms

| Algorithm | Dims | Storage / Icon | Scoring | Best For |
| --- | ---: | ---: | --- | --- |
| `hybrid` (default) | 164 | 164 B (Int8) | Cosine similarity | Best overall balance of stroke orientation (4x4x8 HOG) and spatial layout (6x6 soft distance field) |
| `hog` | 128 | 128 B (Int8) | Cosine similarity | Edge orientation and fine geometric structure |
| `distance-grid` | 144 | 144 B (Int8) | Cosine similarity | Tolerant to hand-drawn wobble and stroke offset (12x12 Chamfer distance field) |
| `dhash` | 64 | 64 B (512-bit) | Hamming distance | Smallest binary footprint and fastest scan speed |

## How It Works

![How sketch-svg-match works](./assets/how-it-works.png)

1. **Rasterize** - renders SVG markup (pure TS) or freehand strokes into a 32x32 `Float32Array` ink bitmap.
2. **Normalize** - crops to the tight ink bounding box and uniformly centers and scales with consistent padding.
3. **Extract contours** - applies a 3x3 morphological internal gradient with peak normalization so filled, duotone, and stroked icons share a consistent outline representation.
4. **Describe & quantize** - extracts the chosen feature vector and packs unit vectors into `Int8Array` (`[-127, 127]`) with precomputed L2 norms (or 512-bit hashes for `dhash`).
5. **Match** - runs tight unrolled dot-product or byte-LUT popcount loops with top-K insertion and optional mirror/rotation query variants.

## API Reference

### `sketch-svg-match`

| Export | Description |
| --- | --- |
| `createIndex(source, options?)` | Build a `SketchIndex` from `Record<string, string>`, `SvgInput[]`, or Iconify JSON |
| `match(index, query, options?)` | Match strokes, an SVG string, `SvgQueryInput`, or `PreparedQuery` against one or more indexes |
| `matchById(index, id, options?)` | Find visually similar icons to an already-indexed ID (zero re-rasterization, excludes self) |
| `prepareQuery(query, options?)` | Precompute a reusable `PreparedQuery` from strokes, SVG, or `{ index, id }` |
| `mergeMatches(a, b, limit)` | Merge and deduplicate two sorted match lists |
| `mergeIndexes(indexes)` | Combine multiple indexes of the same algorithm |
| `filterIndex(index, predicate)` | Create a filtered `SketchIndex` |
| `serializeIndex(index)` | Serialize a `SketchIndex` to a compact `SKM1` `ArrayBuffer` |
| `deserializeIndex(buffer)` | Deserialize an `SKM1` `ArrayBuffer` / `Uint8Array` / `Buffer` with precomputed norms |
| `isSketchIndexBuffer(buffer)` | Validate an `SKM1` header before deserializing |

### `sketch-svg-match/worker`

| Export | Description |
| --- | --- |
| `registerSketchWorker(scope?)` | Attach the index-builder message handler inside a Web Worker |
| `createWorkerIndexer(createWorker)` | Lazy Web Worker RPC client with synchronous main-thread fallback |

## Benchmarks

Run the benchmarks locally:

```bash
# Performance micro-benchmarks (Vitest bench)
pnpm run bench

# Accuracy, build throughput, and SKM1 footprint report across real Iconify sets
pnpm run bench:accuracy
```

Measured on Apple Silicon (Node.js) across `lucide` (2,275 icons), `mdi` (7,638 icons), `tabler` (6,947 icons), and `icon-park-twotone` (1,947 icons) - 18,807 icons total:

| Algorithm | Dims | Build `lucide` | Throughput | `SKM1` Size (18,807 icons) | Query (18,807 icons) | Lucide Top-5 | Lucide Jitter Top-5 | MDI Top-5 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `hybrid` | 164 | 262 ms | 8,684 icons/s | 3.21 MB | 3.67 ms | 11/12 | 11/12 | 6/6 |
| `hog` | 128 | 179 ms | 12,703 icons/s | 2.56 MB | 3.50 ms | 11/12 | 11/12 | 6/6 |
| `distance-grid` | 144 | 160 ms | 14,251 icons/s | 2.85 MB | 2.45 ms | 10/12 | 9/12 | 6/6 |
| `dhash` | 64 | 154 ms | 14,731 icons/s | 1.41 MB | 1.94 ms | 11/12 | 10/12 | 6/6 |

End-to-end query modes (`hybrid`, 16,860 icons via `pnpm run bench`):

| Mode | Mean Latency | Throughput |
| --- | ---: | ---: |
| `matchById` (top 12) | 2.08 ms | 481 ops/s |
| `match` (default) | 2.11 ms | 474 ops/s |
| `match` (`mirror: true`) | 5.97 ms | 168 ops/s |
| `match` (`mirror: true, rotate: true`) | 23.69 ms | 42 ops/s |
| `serializeIndex` (`mdi`, 7,638 icons) | 0.32 ms | 3,470 ops/s |
| `deserializeIndex` (`mdi`, 7,638 icons) | 1.03 ms | 977 ops/s |

## Development

```bash
pnpm install
pnpm run ci          # lint + typecheck + knip + build + test
pnpm run bench       # Vitest benchmark suite
pnpm run bench:accuracy
```

## Credits

Idea inspired by [SF Symbols](https://developer.apple.com/sf-symbols/), [Kitze](https://x.com/thekitze/status/2130255111138181521), and [Andreas Storm](https://x.com/avstorm/status/2129893870263517576).

Stroke preprocessing and benchmark design inspired by [Detexify](https://github.com/kirel/detexify) ([detexify-hs-backend](https://github.com/kirel/detexify-hs-backend), [detexify-next](https://github.com/kirel/detexify-next)) by [Daniel Kirsch](https://github.com/kirel).

## Sponsors

<p align="center">
  <a href="https://cdn.jsdelivr.net/gh/antfu/static/sponsors.svg">
    <img src="https://cdn.jsdelivr.net/gh/antfu/static/sponsors.svg" alt="Sponsors"/>
  </a>
</p>

## License

[MIT](./LICENSE.md) License © [Anthony Fu](https://github.com/antfu)

<!-- Badges -->

[npm-version-src]: https://img.shields.io/npm/v/sketch-svg-match?style=flat&colorA=080f12&colorB=1fa669
[npm-version-href]: https://npmx.dev/package/sketch-svg-match
[npm-downloads-src]: https://img.shields.io/npm/dm/sketch-svg-match?style=flat&colorA=080f12&colorB=1fa669
[npm-downloads-href]: https://npmx.dev/package/sketch-svg-match
[bundle-src]: https://img.shields.io/bundlephobia/minzip/sketch-svg-match?style=flat&colorA=080f12&colorB=1fa669&label=minzip
[bundle-href]: https://bundlephobia.com/result?p=sketch-svg-match
[license-src]: https://img.shields.io/github/license/antfu/sketch-svg-match.svg?style=flat&colorA=080f12&colorB=1fa669
[license-href]: https://github.com/antfu/sketch-svg-match/blob/main/LICENSE.md
[jsdocs-src]: https://img.shields.io/badge/jsdocs-reference-080f12?style=flat&colorA=080f12&colorB=1fa669
[jsdocs-href]: https://www.jsdocs.io/package/sketch-svg-match
