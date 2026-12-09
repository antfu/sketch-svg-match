import type { IconSvgInput, Stroke } from '../src'

export function poly(pts: [number, number][]): Stroke {
  return {
    points: pts.map(([x, y]) => ({ x, y })),
  }
}

export function circleStroke(cx: number, cy: number, r: number, steps = 20): Stroke {
  return {
    points: Array.from({ length: steps + 1 }, (_, i) => {
      const a = (i / steps) * Math.PI * 2
      return { x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r }
    }),
  }
}

export const SAMPLE_ICONS: IconSvgInput[] = [
  {
    id: 'plus',
    body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M12 5v14M5 12h14"/>',
    width: 24,
    height: 24,
  },
  {
    id: 'circle',
    body: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>',
    width: 24,
    height: 24,
  },
  {
    id: 'chevron-right',
    body: '<path fill="none" stroke="currentColor" stroke-width="2" d="m9 6 6 6-6 6"/>',
    width: 24,
    height: 24,
  },
  {
    id: 'square-filled',
    body: '<rect x="4" y="4" width="16" height="16" fill="currentColor"/>',
    width: 24,
    height: 24,
  },
  {
    id: 'arrow-right',
    body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M5 12h14m-6-6 6 6-6 6"/>',
    width: 24,
    height: 24,
  },
]
