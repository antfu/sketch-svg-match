/* eslint-disable no-console */
import type { SketchAlgorithm, SketchIndex, Stroke, StrokePoint } from '../src'
import { icons as iconParkTwotone } from '@iconify-json/icon-park-twotone'
import { icons as lucide } from '@iconify-json/lucide'
import { icons as mdi } from '@iconify-json/mdi'
import { icons as tabler } from '@iconify-json/tabler'
import {
  createIndex,
  match,
  mergeIndexes,
  prepareQuery,
  serializeIndex,
} from '../src'
import { ALGORITHM_DIMS } from '../src/descriptors'
import {
  makeEllipsePolyline,
  makeRectPolyline,
  parsePath,
  parsePointsAttr,
} from '../src/svg-path'

const ALGORITHMS: readonly SketchAlgorithm[] = [
  'hybrid',
  'hog',
  'distance-grid',
  'dhash',
]

function poly(pts: [number, number][]): Stroke {
  return {
    points: pts.map(([x, y]) => ({ x, y })),
  }
}

function circleStroke(cx: number, cy: number, r: number, steps = 20): Stroke {
  return {
    points: Array.from({ length: steps + 1 }, (_, i) => {
      const a = (i / steps) * Math.PI * 2
      return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r }
    }),
  }
}

function jitterStrokes(strokes: readonly Stroke[], amplitude: number, seed = 42): Stroke[] {
  let state = seed
  const rand = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0
    return (state / 0xFFFFFFFF) * 2 - 1
  }
  return strokes.map(stroke => ({
    points: stroke.points.map(pt => ({
      x: pt.x + rand() * amplitude,
      y: pt.y + rand() * amplitude,
    })),
  }))
}

interface SketchCase {
  name: string
  expected: RegExp
  strokes: Stroke[]
}

const LUCIDE_CASES: SketchCase[] = [
  {
    name: 'plus',
    expected: /^plus$/,
    strokes: [
      poly([
        [50, 12],
        [51, 88],
      ]),
      poly([
        [14, 51],
        [87, 49],
      ]),
    ],
  },
  {
    name: 'check',
    expected: /^check$/,
    strokes: [
      poly([
        [16, 54],
        [40, 78],
        [86, 22],
      ]),
    ],
  },
  {
    name: 'x',
    expected: /^x$/,
    strokes: [
      poly([
        [18, 18],
        [82, 82],
      ]),
      poly([
        [82, 18],
        [18, 82],
      ]),
    ],
  },
  {
    name: 'chevron-right',
    expected: /^chevron-right$/,
    strokes: [
      poly([
        [34, 16],
        [68, 50],
        [33, 84],
      ]),
    ],
  },
  {
    name: 'arrow-right',
    expected: /^arrow-right$/,
    strokes: [
      poly([
        [14, 50],
        [84, 50],
      ]),
      poly([
        [56, 22],
        [84, 50],
        [56, 78],
      ]),
    ],
  },
  {
    name: 'download',
    expected: /^download$/,
    strokes: [
      poly([
        [50, 14],
        [50, 62],
      ]),
      poly([
        [32, 46],
        [50, 64],
        [68, 46],
      ]),
      poly([
        [16, 66],
        [16, 84],
        [84, 84],
        [84, 66],
      ]),
    ],
  },
  {
    name: 'house',
    expected: /^house$/,
    strokes: [
      poly([
        [14, 48],
        [50, 16],
        [86, 48],
      ]),
      poly([
        [24, 46],
        [24, 86],
        [76, 86],
        [76, 46],
      ]),
    ],
  },
  {
    name: 'clock',
    expected: /^clock/,
    strokes: [
      circleStroke(50, 50, 36),
      poly([
        [50, 26],
        [50, 50],
        [68, 60],
      ]),
    ],
  },
  {
    name: 'heart',
    expected: /^heart$/,
    strokes: [
      poly([
        [50, 82],
        [18, 52],
        [16, 32],
        [30, 18],
        [44, 22],
        [50, 32],
        [56, 22],
        [70, 18],
        [84, 32],
        [82, 52],
        [50, 82],
      ]),
    ],
  },
  {
    name: 'search',
    expected: /^search$/,
    strokes: [
      circleStroke(42, 42, 26),
      poly([
        [62, 62],
        [86, 86],
      ]),
    ],
  },
  {
    name: 'play',
    expected: /^play$/,
    strokes: [
      poly([
        [26, 16],
        [82, 50],
        [26, 84],
        [26, 16],
      ]),
    ],
  },
  {
    name: 'star',
    expected: /^star$/,
    strokes: [
      poly([
        [50, 12],
        [61, 36],
        [88, 39],
        [68, 57],
        [73, 84],
        [50, 71],
        [27, 84],
        [32, 57],
        [12, 39],
        [39, 36],
        [50, 12],
      ]),
    ],
  },
]

const MDI_CASES: SketchCase[] = [
  {
    name: 'plus',
    expected: /^plus$/,
    strokes: [
      poly([
        [50, 12],
        [51, 88],
      ]),
      poly([
        [14, 51],
        [87, 49],
      ]),
    ],
  },
  {
    name: 'check',
    expected: /^check$/,
    strokes: [
      poly([
        [16, 54],
        [40, 78],
        [86, 22],
      ]),
    ],
  },
  {
    name: 'magnify',
    expected: /^magnify/,
    strokes: [
      circleStroke(42, 42, 26),
      poly([
        [62, 62],
        [86, 86],
      ]),
    ],
  },
  {
    name: 'clock',
    expected: /^clock/,
    strokes: [
      circleStroke(50, 50, 36),
      poly([
        [50, 26],
        [50, 50],
        [68, 60],
      ]),
    ],
  },
  {
    name: 'play',
    expected: /^play/,
    strokes: [
      poly([
        [26, 16],
        [82, 50],
        [26, 84],
        [26, 16],
      ]),
    ],
  },
  {
    name: 'heart',
    expected: /^heart/,
    strokes: [
      poly([
        [50, 82],
        [18, 52],
        [16, 32],
        [30, 18],
        [44, 22],
        [50, 32],
        [56, 22],
        [70, 18],
        [84, 32],
        [82, 52],
        [50, 82],
      ]),
    ],
  },
]

function evaluateCases(
  index: ReturnType<typeof createIndex>,
  cases: readonly SketchCase[],
  algorithm: SketchAlgorithm,
  jitter = 0,
): { top1: number, top5: number, total: number } {
  let top1 = 0
  let top5 = 0
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i]
    const strokes = jitter > 0
      ? jitterStrokes(c.strokes, jitter, 100 + i)
      : c.strokes
    const q = prepareQuery(strokes, { algorithm })!
    const matches = match(index, q, { limit: 5 })
    if (matches[0] && c.expected.test(matches[0].id))
      top1++
    if (matches.some(m => c.expected.test(m.id)))
      top5++
  }
  return { top1, top5, total: cases.length }
}

function measureQueryMs(
  index: ReturnType<typeof createIndex>,
  algorithm: SketchAlgorithm,
  iterations = 100,
): number {
  const q = prepareQuery(LUCIDE_CASES[7].strokes, { algorithm })!
  // Warmup
  for (let i = 0; i < 10; i++)
    match(index, q, { limit: 60 })
  const t0 = performance.now()
  for (let i = 0; i < iterations; i++)
    match(index, q, { limit: 60 })
  return (performance.now() - t0) / iterations
}

const SVG_SHAPE_RE = /<(path|circle|rect|line|polyline|polygon|ellipse)\b([^>]*)>/gi
const SVG_ATTR_RE = /([a-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi

function makePrng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
}

function polylineToStroke(points: readonly number[], closed: boolean): Stroke | null {
  if (points.length < 2)
    return null
  const pts: StrokePoint[] = []
  for (let i = 0; i < points.length; i += 2)
    pts.push({ x: points[i], y: points[i + 1] })
  if (closed && pts.length > 1)
    pts.push({ ...pts[0] })
  return { points: pts }
}

function parseShapeAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  SVG_ATTR_RE.lastIndex = 0
  let matchAttr = SVG_ATTR_RE.exec(raw)
  while (matchAttr !== null) {
    attrs[matchAttr[1]] = matchAttr[2] ?? matchAttr[3] ?? ''
    matchAttr = SVG_ATTR_RE.exec(raw)
  }
  return attrs
}

function numAttr(attrs: Record<string, string>, key: string): number {
  return Number(attrs[key] || 0)
}

function pushPolyline(out: Stroke[], points: readonly number[], closed: boolean): void {
  const st = polylineToStroke(points, closed)
  if (st)
    out.push(st)
}

function extractShapeStrokes(tag: string, attrs: Record<string, string>, out: Stroke[]): void {
  if (tag === 'path' && attrs.d) {
    for (const pl of parsePath(attrs.d))
      pushPolyline(out, pl.points, pl.closed)
    return
  }
  if (tag === 'line') {
    out.push({
      points: [
        {
          x: numAttr(attrs, 'x1'),
          y: numAttr(attrs, 'y1'),
        },
        {
          x: numAttr(attrs, 'x2'),
          y: numAttr(attrs, 'y2'),
        },
      ],
    })
    return
  }
  if (tag === 'circle') {
    const r = numAttr(attrs, 'r')
    pushPolyline(out, makeEllipsePolyline(numAttr(attrs, 'cx'), numAttr(attrs, 'cy'), r, r).points, true)
    return
  }
  if (tag === 'ellipse') {
    pushPolyline(out, makeEllipsePolyline(numAttr(attrs, 'cx'), numAttr(attrs, 'cy'), numAttr(attrs, 'rx'), numAttr(attrs, 'ry')).points, true)
    return
  }
  if (tag === 'rect') {
    pushPolyline(
      out,
      makeRectPolyline(
        numAttr(attrs, 'x'),
        numAttr(attrs, 'y'),
        numAttr(attrs, 'width'),
        numAttr(attrs, 'height'),
        numAttr(attrs, 'rx'),
        numAttr(attrs, 'ry'),
      ).points,
      true,
    )
    return
  }
  if ((tag === 'polyline' || tag === 'polygon') && attrs.points) {
    const pl = parsePointsAttr(attrs.points, tag === 'polygon')
    if (pl)
      pushPolyline(out, pl.points, pl.closed)
  }
}

function extractSvgStrokes(body: string): Stroke[] {
  const strokes: Stroke[] = []
  SVG_SHAPE_RE.lastIndex = 0
  let shape = SVG_SHAPE_RE.exec(body)
  while (shape !== null) {
    extractShapeStrokes(shape[1].toLowerCase(), parseShapeAttrs(shape[2]), strokes)
    shape = SVG_SHAPE_RE.exec(body)
  }
  return strokes
}

function densifyStroke(points: readonly StrokePoint[], step = 0.35): StrokePoint[] {
  const dense: StrokePoint[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step))
    for (let k = 0; k < steps; k++) {
      const t = k / steps
      dense.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
  }
  const last = points[points.length - 1]
  dense.push({ x: last.x, y: last.y })
  return dense
}

function degradeToFreehand(strokes: readonly Stroke[], seed: number): Stroke[] {
  const rand = makePrng(seed)
  const gauss = (): number => (rand() + rand() + rand() - 1.5) * 1.15
  const angle = gauss() * 0.12
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const scaleX = 1 + gauss() * 0.1
  const scaleY = 1 + gauss() * 0.1
  const out: Stroke[] = []

  for (const stroke of strokes) {
    if (!stroke.points.length)
      continue
    const dense = densifyStroke(stroke.points)
    const sdx = gauss() * 0.55
    const sdy = gauss() * 0.55
    const phaseX = rand() * Math.PI * 2
    const phaseY = rand() * Math.PI * 2
    const pts: StrokePoint[] = []
    for (let i = 0; i < dense.length; i++) {
      const t = i / Math.max(1, dense.length - 1)
      const p = dense[i]
      const cx = (p.x - 12) * scaleX
      const cy = (p.y - 12) * scaleY
      const rx = cx * cos - cy * sin + 12 + sdx + Math.sin(t * Math.PI * 2 + phaseX) * 0.75 + gauss() * 0.45
      const ry = cx * sin + cy * cos + 12 + sdy + Math.sin(t * Math.PI * 2 + phaseY) * 0.75 + gauss() * 0.45
      pts.push({ x: rx * 4, y: ry * 4 })
      if (rand() < 0.15) {
        pts.push({
          x: rx * 4 + gauss() * 0.2,
          y: ry * 4 + gauss() * 0.2,
        })
      }
    }
    out.push({ points: pts })
  }
  return out
}

function evaluateExactStrokes(
  index: SketchIndex,
  items: readonly { id: string, strokes: Stroke[] }[],
  algorithm: SketchAlgorithm,
): string {
  let top1 = 0
  let top5 = 0
  for (const item of items) {
    const q = prepareQuery(item.strokes, { algorithm })
    if (!q)
      continue
    const res = match(index, q, { limit: 5 })
    if (res[0]?.id === item.id)
      top1++
    if (res.some(m => m.id === item.id))
      top5++
  }
  const n = items.length
  return `${((top1 / n) * 100).toFixed(1)}% / ${((top5 / n) * 100).toFixed(1)}%`
}

function evaluateExactSvgs(
  index: SketchIndex,
  ids: readonly string[],
  algorithm: SketchAlgorithm,
): string {
  let top1 = 0
  let top5 = 0
  for (const id of ids) {
    const icon = lucide.icons[id]
    const q = prepareQuery({
      body: icon.body,
      width: icon.width ?? lucide.width ?? 24,
      height: icon.height ?? lucide.height ?? 24,
    }, { algorithm })
    if (!q)
      continue
    const res = match(index, q, { limit: 5 })
    if (res[0]?.id === id)
      top1++
    if (res.some(m => m.id === id))
      top5++
  }
  const n = ids.length
  return `${((top1 / n) * 100).toFixed(1)}% / ${((top5 / n) * 100).toFixed(1)}%`
}

function main(): void {
  const lucideCount = Object.keys(lucide.icons).length
  const mdiCount = Object.keys(mdi.icons).length
  const tablerCount = Object.keys(tabler.icons).length
  const parkCount = Object.keys(iconParkTwotone.icons).length
  const combinedCount = lucideCount + mdiCount + tablerCount + parkCount

  const lucideNames = Object.keys(lucide.icons).sort()
  const rng = makePrng(2026)
  const sample200 = [...lucideNames].sort(() => rng() - 0.5).slice(0, 200)
  const messyLucide = sample200.map((id, i) => ({
    id,
    strokes: degradeToFreehand(extractSvgStrokes(lucide.icons[id].body), 3000 + i),
  }))
  const sharedTabler = lucideNames.filter(id => id in tabler.icons).slice(0, 200)
  const sharedMdi = lucideNames.filter(id => id in mdi.icons).slice(0, 200)
  const messyLucideToTabler = sharedTabler.map((id, i) => ({
    id,
    strokes: degradeToFreehand(extractSvgStrokes(lucide.icons[id].body), 4000 + i),
  }))

  console.log(`Datasets: lucide (${lucideCount}), mdi (${mdiCount}), tabler (${tablerCount}), icon-park-twotone (${parkCount}) -> total ${combinedCount} icons\n`)
  console.log(`| Algorithm | Dims | Build lucide (ms) | Icons/sec | SKM1 size (combined) | Query (${combinedCount} icons) | Lucide Top-1 | Lucide Top-5 | Lucide Jitter Top-5 | MDI Top-5 |`)
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')

  const stressRows: string[] = []

  for (const algo of ALGORITHMS) {
    const t0 = performance.now()
    const lucideIdx = createIndex(lucide, { algorithm: algo })
    const lucideMs = performance.now() - t0
    const iconsPerSec = Math.round((lucideCount / lucideMs) * 1000)

    const mdiIdx = createIndex(mdi, { algorithm: algo })
    const tablerIdx = createIndex(tabler, { algorithm: algo })
    const parkIdx = createIndex(iconParkTwotone, { algorithm: algo })
    const combined = mergeIndexes([lucideIdx, mdiIdx, tablerIdx, parkIdx])
    const buf = serializeIndex(combined)
    const sizeMB = (buf.byteLength / (1024 * 1024)).toFixed(2)
    const queryMs = measureQueryMs(combined, algo, 60)

    const lucideAcc = evaluateCases(lucideIdx, LUCIDE_CASES, algo, 0)
    const lucideJitterAcc = evaluateCases(lucideIdx, LUCIDE_CASES, algo, 3.5)
    const mdiAcc = evaluateCases(mdiIdx, MDI_CASES, algo, 0)

    console.log(
      `| \`${algo}\` | ${ALGORITHM_DIMS[algo]} | ${lucideMs.toFixed(0)} ms | ${iconsPerSec.toLocaleString()} | ${sizeMB} MB | ${queryMs.toFixed(2)} ms | ${lucideAcc.top1}/${lucideAcc.total} | ${lucideAcc.top5}/${lucideAcc.total} | ${lucideJitterAcc.top5}/${lucideJitterAcc.total} | ${mdiAcc.top5}/${mdiAcc.total} |`,
    )

    const messyL = evaluateExactStrokes(lucideIdx, messyLucide, algo)
    const messyLT = evaluateExactStrokes(tablerIdx, messyLucideToTabler, algo)
    const svgLT = evaluateExactSvgs(tablerIdx, sharedTabler, algo)
    const svgLM = evaluateExactSvgs(mdiIdx, sharedMdi, algo)
    stressRows.push(`| \`${algo}\` | ${messyL} | ${messyLT} | ${svgLT} | ${svgLM} |`)
  }

  console.log('\nLarge-scale accuracy (200 deterministic icons per suite, Top-1 / Top-5):\n')
  console.log('| Algorithm | Messy Freehand (Lucide) | Messy Freehand (Lucide -> Tabler) | SVG (Lucide -> Tabler) | SVG (Lucide -> MDI) |')
  console.log('| --- | ---: | ---: | ---: | ---: |')
  for (const row of stressRows)
    console.log(row)
}

main()
