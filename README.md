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
import {
  buildIndexFromIcons,
  matchStrokes,
  parseSvgString,
} from 'sketch-svg-match'

// Build an index from IconSvgInput objects or raw <svg> strings
const index = buildIndexFromIcons([
  parseSvgString('<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M12 5v14M5 12h14"/></svg>', 'plus'),
  parseSvgString('<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg>', 'circle'),
  parseSvgString('<svg viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-width="2" d="M5 12h14m-6-6 6 6-6 6"/></svg>', 'arrow-right'),
])

// User-drawn strokes in any canvas coordinate space (auto-centered & normalized)
const matches = matchStrokes(index, [
  {
    points: [
      { x: 50, y: 12 },
      { x: 51, y: 88 }
    ]
  },
  {
    points: [
      { x: 14, y: 51 },
      { x: 87, y: 49 }
    ]
  },
], { limit: 10 })

console.log(matches[0])
// { id: 'plus', score: 0.96... }
```

### 2. Index an Iconify JSON icon set

```ts
import { icons as lucide } from '@iconify-json/lucide'
import { buildIndexFromIconifyJSON, matchStrokes } from 'sketch-svg-match'

const index = buildIndexFromIconifyJSON(lucide, {
  algorithm: 'hybrid',
  includePrefix: true, // IDs become "lucide:house", etc.
})

const matches = matchStrokes(index, [
  {
    points: [
      { x: 14, y: 48 },
      { x: 50, y: 16 },
      { x: 86, y: 48 }
    ]
  },
  {
    points: [
      { x: 24, y: 46 },
      { x: 24, y: 86 },
      { x: 76, y: 86 },
      { x: 76, y: 46 }
    ]
  },
], { limit: 5 })
```

### 3. Find visually similar icons

Use `matchById` to find similar icons already inside an index with zero re-rasterization, or `matchIcon` to query with any external SVG:

```ts
import { matchById, matchIcon, parseSvgString } from 'sketch-svg-match'

// Fast lookup using precomputed vectors (automatically excludes 'lucide:heart')
const similar = matchById(index, 'lucide:heart', { limit: 12 })

// Query with any standalone SVG string
const externalMatches = matchIcon(index, parseSvgString(svgMarkup), {
  limit: 20,
  mirror: true, // also match horizontally mirrored icons
  rotate: true, // also match 90 / 180 / 270 degree rotations
})
```

### 4. Serialize and load binary `SKM1` indexes

Prebuild indexes at build time (e.g. into `public/sketch-index.bin`) and load them instantly in the browser or IndexedDB:

```ts
import {
  deserializeIndex,
  isSketchIndexBuffer,
  serializeIndex,
} from 'sketch-svg-match'

// Build-time or cache write
const buffer: ArrayBuffer = serializeIndex(index)

// Runtime load
if (isSketchIndexBuffer(buffer)) {
  const restored = deserializeIndex(buffer)
  console.log(restored.ids.length)
}
```

### 5. Progressive / multi-index search

When loading icon collections progressively, compute the query descriptor once with `prepareStrokeQuery` (or `prepareIconQuery` / `prepareIdQuery`) and score each chunk as it arrives:

```ts
import {
  matchPrepared,
  mergeMatches,
  prepareStrokeQuery,
} from 'sketch-svg-match'

const query = prepareStrokeQuery(strokes, 'hybrid', { mirror: true })
if (query) {
  // Score multiple indexes at once without merging buffers
  const combined = matchPrepared([lucideIndex, tablerIndex], query, { limit: 60 })
  console.log(combined.length)

  // Or merge results incrementally as chunks stream in
  let top = matchPrepared(lucideIndex, query, { limit: 60 })
  top = mergeMatches(top, matchPrepared(tablerIndex, query, { limit: 60 }), 60)
  console.log(top[0])
}
```

### 6. Offload indexing to a Web Worker

Keep the browser main thread responsive when indexing large collections on demand:

```ts
// sketch-worker.ts
import { registerSketchWorker } from 'sketch-svg-match'

registerSketchWorker()
```

```ts
// main.ts
import { createWorkerIndexer, deserializeIndex } from 'sketch-svg-match'
import SketchWorker from './sketch-worker?worker'

// Falls back to synchronous main-thread indexing if Web Workers are unavailable
const indexer = createWorkerIndexer(() => new SketchWorker())

const buffer = await indexer.build(iconifyJson, 'hybrid', true)
const index = deserializeIndex(buffer)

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

1. **Rasterize** - `rasterizeIconSvg` (pure TS) or `rasterizeStrokes` renders shapes into a 32x32 `Float32Array` ink bitmap.
2. **Normalize** - `normalizeBitmap` crops to the tight ink bounding box and uniformly centers and scales with consistent padding.
3. **Extract contours** - `extractContours` applies a 3x3 morphological internal gradient with peak normalization so filled, duotone, and stroked icons share a consistent outline representation.
4. **Describe & quantize** - `computeDescriptor` extracts the chosen feature vector and `quantizeVector` packs unit vectors into `Int8Array` (`[-127, 127]`) with precomputed L2 norms (or 512-bit hashes for `dhash`).
5. **Match** - `matchPrepared` runs tight unrolled dot-product or byte-LUT popcount loops with top-K insertion and optional mirror/rotation query variants.

## API Reference

### Indexing & Matching

| Export | Description |
| --- | --- |
| `buildIndexFromIcons(icons, options?)` | Build a `SketchIndex` from `IconSvgInput[]` |
| `buildIndexFromIconifyJSON(set, options?)` | Build a `SketchIndex` directly from an Iconify JSON object |
| `matchStrokes(index, strokes, options?)` | Match freehand strokes against one or more indexes |
| `matchIcon(index, icon, options?)` | Match an `IconSvgInput` against one or more indexes |
| `matchBitmap(index, bitmap, options?)` | Match a `RasterBitmap` against one or more indexes |
| `matchById(index, id, options?)` | Find visually similar icons to an already-indexed ID (excludes self) |
| `prepareStrokeQuery(strokes, algo, options?)` | Precompute reusable `PreparedQuery` from strokes |
| `prepareIconQuery(icon, algo, options?)` | Precompute reusable `PreparedQuery` from an SVG icon |
| `prepareBitmapQuery(bitmap, algo, options?)` | Precompute reusable `PreparedQuery` from a bitmap |
| `prepareIdQuery(index, id)` | Extract a zero-cost `PreparedQuery` for an indexed icon |
| `matchPrepared(index, query, options?)` | Score a `PreparedQuery` against one or more indexes |
| `mergeMatches(a, b, limit)` | Merge and deduplicate two sorted match lists |
| `mergeIndexes(indexes)` | Combine multiple indexes of the same algorithm |
| `filterIndex(index, predicate)` | Create a filtered `SketchIndex` |
| `getIconIndex(index, id)` | O(1) cached lookup of an icon's index position |
| `resolveIconifyIcon(set, name, options?)` | Resolve Iconify alias chains, flips, and rotations |
| `applyBitmapTransforms(bitmap, transforms)` | Apply Iconify-style `hFlip`, `vFlip`, and 90-degree `rotate` |

### Binary Serialization (`SKM1`)

| Export | Description |
| --- | --- |
| `SKETCH_INDEX_MAGIC` | `0x314D4B53` (`'SKM1'` little-endian header magic) |
| `serializeIndex(index)` | Serialize a `SketchIndex` to a compact `ArrayBuffer` |
| `deserializeIndex(buffer)` | Deserialize an `SKM1` `ArrayBuffer` with precomputed norms |
| `isSketchIndexBuffer(buffer)` | Validate an `SKM1` header before deserializing |

### Rasterization, Preprocessing & Descriptors

| Export | Description |
| --- | --- |
| `parseSvgString(svg, id?)` | Parse a standalone `<svg>` string into `IconSvgInput` |
| `rasterizeSvgString(svg, size?)` | Rasterize a standalone `<svg>` string directly |
| `rasterizeIconSvg(icon, size?, out?)` | Rasterize an `IconSvgInput` into a `RasterBitmap` |
| `drawSegment(data, size, x0, y0, x1, y1, radius)` | Draw an anti-aliased capsule segment onto a bitmap |
| `rasterizeStrokes(strokes, size?)` | Rasterize freehand strokes into a canonical bitmap |
| `normalizeBitmap(bitmap, size?, outBuf?)` | Tight-crop, center, and uniformly scale a bitmap |
| `extractContours(bitmap, interiorWeight?, outBuf?, edgeGain?)` | Convert filled/duotone shapes to outlines |
| `mirrorBitmapHorizontal(bitmap)` | Flip a bitmap horizontally |
| `mirrorBitmapVertical(bitmap)` | Flip a bitmap vertically |
| `rotateBitmap90CW(bitmap)` | Rotate a bitmap 90 degrees clockwise |
| `ALGORITHM_DIMS` | Descriptor dimension map per algorithm |
| `computeDescriptor(bitmap, algo, out?)` | Compute descriptor for any supported algorithm |
| `computeHybridDescriptor` / `computeHogDescriptor` / `computeDistanceGridDescriptor` / `computeDHashDescriptor` | Individual descriptor extractors |
| `quantizeVector(vec, out, offset)` | Quantize a Float32 vector to Int8 and return its L2 norm |

### Web Worker RPC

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
| `matchStrokes` (default) | 2.11 ms | 474 ops/s |
| `matchStrokes` (`mirror: true`) | 5.97 ms | 168 ops/s |
| `matchStrokes` (`mirror: true, rotate: true`) | 23.69 ms | 42 ops/s |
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
