import { describe, expect, it } from 'vitest'
import {
  drawSegment,
  parseSvgString,
  rasterizeIconSvg,
  rasterizeSvgString,
} from '../src/svg-rasterizer'

function countInkPixels(data: Float32Array, threshold = 0.2): number {
  let count = 0
  for (let i = 0; i < data.length; i++) {
    if (data[i] > threshold)
      count++
  }
  return count
}

describe('svg-rasterizer', () => {
  it('parses standalone <svg> strings with viewBox and fallbacks', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -4 32 48"><circle cx="14" cy="20" r="10"/></svg>'
    const parsed = parseSvgString(svg, 'custom-id')
    expect(parsed).toEqual({
      id: 'custom-id',
      body: '<circle cx="14" cy="20" r="10"/>',
      left: -2,
      top: -4,
      width: 32,
      height: 48,
    })

    const noViewBox = parseSvgString('<svg width="40px" height="20px"><rect x="0" y="0" width="40" height="20"/></svg>')
    expect(noViewBox.width).toBe(40)
    expect(noViewBox.height).toBe(20)
    expect(noViewBox.left).toBe(0)
    expect(noViewBox.top).toBe(0)

    const bare = parseSvgString('<path d="M0 0h24"/>')
    expect(bare.id).toBe('svg')
    expect(bare.width).toBe(24)
    expect(bare.height).toBe(24)
    expect(bare.body).toBe('<path d="M0 0h24"/>')
  })

  it('rasterizes all basic SVG shape primitives', () => {
    const primitives = [
      '<rect x="4" y="4" width="16" height="16" fill="currentColor"/>',
      '<rect x="4" y="4" width="16" height="16" rx="4" ry="4" fill="currentColor"/>',
      '<circle cx="12" cy="12" r="8" fill="currentColor"/>',
      '<ellipse cx="12" cy="12" rx="9" ry="5" fill="currentColor"/>',
      '<line x1="4" y1="4" x2="20" y2="20" stroke="currentColor" stroke-width="2"/>',
      '<polyline points="4,20 12,4 20,20" fill="none" stroke="currentColor" stroke-width="2"/>',
      '<polygon points="12,3 21,21 3,21" fill="currentColor"/>',
    ]

    for (const body of primitives) {
      const bmp = rasterizeIconSvg({ id: 'p', body, width: 24, height: 24 }, 32)
      expect(bmp.width).toBe(32)
      expect(bmp.height).toBe(32)
      expect(countInkPixels(bmp.data)).toBeGreaterThan(10)
    }
  })

  it('parses full SVG path commands including curves, arcs, and scientific notation', () => {
    const pathBody = [
      '<path fill="none" stroke="currentColor" stroke-width="2" d="',
      'M 2e0 4 L 8 4 H 12 V 8 ',
      'C 14 8 16 10 16 12 S 18 16 20 16 ',
      'Q 18 20 12 20 T 4 16 ',
      'A 4 4 0 0 1 4 8 ',
      'm 1 1 l 2 0 h 2 v 2 c 1 0 1 1 2 1 s 1 1 2 1 q 0 2 -2 2 t -2 0 a 2 2 0 1 0 -2 -2 Z',
      '"/>',
    ].join('')

    const bmp = rasterizeIconSvg({
      id: 'complex',
      body: pathBody,
      width: 24,
      height: 24,
    }, 32)
    expect(countInkPixels(bmp.data)).toBeGreaterThan(40)
  })

  it('respects evenodd vs nonzero fill rules for concentric rings', () => {
    // Same winding direction on both outer and inner subpaths:
    // evenodd punches out the hole, nonzero keeps center filled
    const d = 'M2 2h20v20H2ZM7 7h10v10H7Z'
    const evenodd = rasterizeIconSvg({
      id: 'eo',
      body: `<path fill-rule="evenodd" d="${d}"/>`,
      width: 24,
      height: 24,
    }, 32)
    const nonzero = rasterizeIconSvg({
      id: 'nz',
      body: `<path fill-rule="nonzero" d="${d}"/>`,
      width: 24,
      height: 24,
    }, 32)

    const centerIdx = 16 * 32 + 16
    expect(evenodd.data[centerIdx]).toBeLessThan(0.1)
    expect(nonzero.data[centerIdx]).toBeGreaterThan(0.9)
  })

  it('applies nested <g> transforms, inline styles, and opacity', () => {
    const shifted = rasterizeSvgString(
      '<svg viewBox="0 0 24 24"><g transform="translate(12, 0)" style="opacity: 0.5"><rect x="2" y="8" width="8" height="8" fill="currentColor"/></g></svg>',
      32,
    )
    // Left half should be empty; right half should have ~0.5 ink
    expect(shifted.data[16 * 32 + 6]).toBe(0)
    expect(shifted.data[16 * 32 + 22]).toBeCloseTo(0.5, 1)

    // Rotate 90deg around (12, 12) moves top bar to right side
    const rotated = rasterizeIconSvg({
      id: 'rot',
      body: '<g transform="rotate(90 12 12) scale(1)"><rect x="4" y="2" width="16" height="4" fill="currentColor"/></g>',
      width: 24,
      height: 24,
    }, 32)
    expect(rotated.data[16 * 32 + 26]).toBeGreaterThan(0.5)
    expect(rotated.data[4 * 32 + 16]).toBe(0)
  })

  it('supports luminance <mask> layers and skips non-rendered metadata tags', () => {
    const body = [
      '<title>Masked Square</title>',
      '<desc>Ignore me</desc>',
      '<defs><mask id="hole"><rect x="0" y="0" width="24" height="24" fill="#fff"/><rect x="8" y="8" width="8" height="8" fill="#000"/></mask></defs>',
      '<rect x="2" y="2" width="20" height="20" fill="currentColor" mask="url(#hole)"/>',
    ].join('')
    const bmp = rasterizeIconSvg({
      id: 'masked',
      body,
      width: 24,
      height: 24,
    }, 32)
    // Outer frame is opaque, inner hole is masked out
    expect(bmp.data[6 * 32 + 16]).toBeGreaterThan(0.8)
    expect(bmp.data[16 * 32 + 16]).toBeLessThan(0.1)
  })

  it('reuses caller-supplied output buffer and draws anti-aliased segments', () => {
    const out = new Float32Array(32 * 32).fill(1)
    const bmp = rasterizeIconSvg({
      id: 'empty',
      body: '',
      width: 24,
      height: 24,
    }, 32, out)
    expect(bmp.data).toBe(out)
    expect(out.every(v => v === 0)).toBe(true)

    drawSegment(out, 32, 4, 16, 28, 16, 1.2)
    expect(out[16 * 32 + 16]).toBe(1)
    expect(out[4 * 32 + 16]).toBe(0)
  })
})
