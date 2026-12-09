import type { Stroke } from '../src'
import { icons as iconParkTwotone } from '@iconify-json/icon-park-twotone'
import { icons as lucide } from '@iconify-json/lucide'
import { icons as mdi } from '@iconify-json/mdi'
import { icons as ph } from '@iconify-json/ph'
import { icons as solar } from '@iconify-json/solar'
import { icons as tabler } from '@iconify-json/tabler'
import { describe, expect, it } from 'vitest'
import {
  buildIndexFromIconifyJSON,
  filterIndex,
  matchById,
  matchIcon,
  matchStrokes,
  mergeIndexes,
} from '../src'
import { circleStroke, poly } from './helpers'

describe('real Iconify icon sets', () => {
  it('matches rough sketches in lucide (stroked icons)', () => {
    const index = buildIndexFromIconifyJSON(lucide, { algorithm: 'hybrid' })

    const cases: { expected: RegExp, strokes: Stroke[] }[] = [
      {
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
    ]

    for (const c of cases) {
      const top5 = matchStrokes(index, c.strokes, { limit: 5 }).map(m => m.id)
      expect(top5.some(id => c.expected.test(id)), `Expected ${c.expected} in [${top5.join(', ')}]`).toBe(true)
    }
  })

  it('matches rough sketches in mdi (filled icons)', { timeout: 15_000 }, () => {
    const index = buildIndexFromIconifyJSON(mdi, { algorithm: 'hybrid' })

    const cases: { expected: RegExp, strokes: Stroke[] }[] = [
      {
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
    ]

    for (const c of cases) {
      const top5 = matchStrokes(index, c.strokes, { limit: 5 }).map(m => m.id)
      expect(top5.some(id => c.expected.test(id)), `Expected ${c.expected} in [${top5.join(', ')}]`).toBe(true)
    }
  })

  it('finds visually similar icons within and across collections', { timeout: 15_000 }, () => {
    const lucideIdx = buildIndexFromIconifyJSON(lucide, { algorithm: 'hybrid', includePrefix: true })
    const tablerIdx = buildIndexFromIconifyJSON(tabler, { algorithm: 'hybrid', includePrefix: true })
    const merged = mergeIndexes([lucideIdx, tablerIdx])

    const heartIcon = lucide.icons.heart
    const crossMatches = matchIcon(merged, {
      id: 'lucide:heart',
      body: heartIcon.body,
      width: heartIcon.width ?? lucide.width ?? 24,
      height: heartIcon.height ?? lucide.height ?? 24,
    }, { limit: 10 }).map(m => m.id)

    expect(crossMatches[0]).toBe('lucide:heart')
    expect(crossMatches.some(id => id.startsWith('tabler:heart'))).toBe(true)

    const localIdx = buildIndexFromIconifyJSON(lucide, { algorithm: 'hybrid' })
    const similar = matchById(localIdx, 'heart', { limit: 8 }).map(m => m.id)
    expect(similar).not.toContain('heart')
    expect(similar.length).toBe(8)
    expect(similar.some(id => id.startsWith('heart-'))).toBe(true)
  })

  it('matches Phosphor duotone (opacity=".2") icons and cross-style variants', { timeout: 20_000 }, () => {
    const phIdx = buildIndexFromIconifyJSON(ph, { algorithm: 'hybrid' })
    const phDuo = filterIndex(phIdx, id => id.endsWith('-duotone'))
    const clockStrokes = [
      circleStroke(50, 50, 36),
      poly([
        [50, 26],
        [50, 50],
        [68, 60],
      ]),
    ]
    const phClockTop5 = matchStrokes(phDuo, clockStrokes, { limit: 5 }).map(m => m.id)
    expect(phClockTop5.some(id => id.startsWith('clock'))).toBe(true)

    const phClockSim = matchById(phIdx, 'clock-duotone', { limit: 5 }).map(m => m.id)
    expect(phClockSim.some(id => id === 'clock' || id === 'clock-fill' || id === 'clock-bold')).toBe(true)
  })

  it('matches Solar bold-duotone (opacity=".5") icons with their non-duotone counterparts', { timeout: 20_000 }, () => {
    const solarIdx = buildIndexFromIconifyJSON(solar, { algorithm: 'hybrid' })
    const solarClockSim = matchById(solarIdx, 'clock-circle-bold-duotone', { limit: 5 }).map(m => m.id)
    expect(solarClockSim.some(id => id.startsWith('clock-circle-'))).toBe(true)
    const solarCheckSim = matchById(solarIdx, 'check-circle-bold-duotone', { limit: 5 }).map(m => m.id)
    expect(solarCheckSim.some(id => id.startsWith('check-circle-'))).toBe(true)
  })

  it('matches mask-based twotone icons (icon-park-twotone)', { timeout: 15_000 }, () => {
    const parkIdx = buildIndexFromIconifyJSON(iconParkTwotone, { algorithm: 'hybrid' })
    const houseStrokes = [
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
    ]
    const parkHouseTop5 = matchStrokes(parkIdx, houseStrokes, { limit: 5 }).map(m => m.id)
    expect(parkHouseTop5.some(id => id.includes('home'))).toBe(true)
  })
})
