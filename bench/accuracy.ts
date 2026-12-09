/* eslint-disable no-console */
import type { SketchAlgorithm, Stroke } from '../src'
import { icons as iconParkTwotone } from '@iconify-json/icon-park-twotone'
import { icons as lucide } from '@iconify-json/lucide'
import { icons as mdi } from '@iconify-json/mdi'
import { icons as tabler } from '@iconify-json/tabler'
import {
  ALGORITHM_DIMS,
  buildIndexFromIconifyJSON,
  matchPrepared,
  mergeIndexes,
  prepareStrokeQuery,
  serializeIndex,
} from '../src'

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
  index: ReturnType<typeof buildIndexFromIconifyJSON>,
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
    const q = prepareStrokeQuery(strokes, algorithm)!
    const matches = matchPrepared(index, q, { limit: 5 })
    if (matches[0] && c.expected.test(matches[0].id))
      top1++
    if (matches.some(m => c.expected.test(m.id)))
      top5++
  }
  return { top1, top5, total: cases.length }
}

function measureQueryMs(
  index: ReturnType<typeof buildIndexFromIconifyJSON>,
  algorithm: SketchAlgorithm,
  iterations = 100,
): number {
  const q = prepareStrokeQuery(LUCIDE_CASES[7].strokes, algorithm)!
  // Warmup
  for (let i = 0; i < 10; i++)
    matchPrepared(index, q, { limit: 60 })
  const t0 = performance.now()
  for (let i = 0; i < iterations; i++)
    matchPrepared(index, q, { limit: 60 })
  return (performance.now() - t0) / iterations
}

function main(): void {
  const lucideCount = Object.keys(lucide.icons).length
  const mdiCount = Object.keys(mdi.icons).length
  const tablerCount = Object.keys(tabler.icons).length
  const parkCount = Object.keys(iconParkTwotone.icons).length
  const combinedCount = lucideCount + mdiCount + tablerCount + parkCount

  console.log(`Datasets: lucide (${lucideCount}), mdi (${mdiCount}), tabler (${tablerCount}), icon-park-twotone (${parkCount}) -> total ${combinedCount} icons\n`)
  console.log(`| Algorithm | Dims | Build lucide (ms) | Icons/sec | SKM1 size (combined) | Query (${combinedCount} icons) | Lucide Top-1 | Lucide Top-5 | Lucide Jitter Top-5 | MDI Top-5 |`)
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')

  for (const algo of ALGORITHMS) {
    const t0 = performance.now()
    const lucideIdx = buildIndexFromIconifyJSON(lucide, { algorithm: algo })
    const lucideMs = performance.now() - t0
    const iconsPerSec = Math.round((lucideCount / lucideMs) * 1000)

    const mdiIdx = buildIndexFromIconifyJSON(mdi, { algorithm: algo })
    const tablerIdx = buildIndexFromIconifyJSON(tabler, { algorithm: algo })
    const parkIdx = buildIndexFromIconifyJSON(iconParkTwotone, { algorithm: algo })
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
  }
}

main()
