import type { SketchAlgorithm } from '../src'
import { describe, expect, it } from 'vitest'
import {
  createIndex,
  deserializeIndex,
  isSketchIndexBuffer,
  serializeIndex,
} from '../src'
import { SKETCH_INDEX_MAGIC } from '../src/binary'
import { SAMPLE_ICONS } from './helpers'

describe('binary serialization (SKM1)', () => {
  it.each<SketchAlgorithm>([
    'hybrid',
    'distance-grid',
    'hog',
    'dhash',
  ])(
    'round-trips index faithfully for %s (ArrayBuffer and sliced Uint8Array)',
    (algorithm) => {
      const index = createIndex(SAMPLE_ICONS, { algorithm })
      const buffer = serializeIndex(index)

      expect(isSketchIndexBuffer(buffer)).toBe(true)
      const view = new DataView(buffer)
      expect(view.getUint32(0, true)).toBe(SKETCH_INDEX_MAGIC)

      const restored = deserializeIndex(buffer)
      expect(restored.algorithm).toBe(algorithm)
      expect(restored.dims).toBe(index.dims)
      expect(restored.ids).toEqual(index.ids)
      expect(Array.from(restored.vectors)).toEqual(Array.from(index.vectors))

      // Also verify Uint8Array with non-zero byteOffset (like pooled Node Buffers)
      const padded = new Uint8Array(buffer.byteLength + 11)
      padded.set(new Uint8Array(buffer), 7)
      const sliced = padded.subarray(7, 7 + buffer.byteLength)
      expect(isSketchIndexBuffer(sliced)).toBe(true)
      const fromSlice = deserializeIndex(sliced)
      expect(fromSlice.ids).toEqual(index.ids)
      expect(Array.from(fromSlice.vectors)).toEqual(Array.from(index.vectors))

      if (algorithm === 'dhash') {
        expect(restored.norms).toBeUndefined()
      }
      else {
        expect(restored.norms?.length).toBe(index.ids.length)
        for (let i = 0; i < index.ids.length; i++)
          expect(restored.norms![i]).toBeCloseTo(index.norms![i], 4)
      }
    },
  )

  it('handles empty indexes and multi-byte UTF-8 icon IDs', () => {
    const empty = createIndex([], { algorithm: 'hybrid' })
    const restoredEmpty = deserializeIndex(serializeIndex(empty))
    expect(restoredEmpty.ids).toEqual([])
    expect(restoredEmpty.vectors.length).toBe(0)
    expect(restoredEmpty.norms?.length).toBe(0)

    const unicodeIcons = [
      { ...SAMPLE_ICONS[0], id: 'set:加号-★' },
      { ...SAMPLE_ICONS[1], id: 'set:円-●' },
    ]
    const unicodeIdx = createIndex(unicodeIcons, { algorithm: 'hybrid' })
    const restoredUnicode = deserializeIndex(serializeIndex(unicodeIdx))
    expect(restoredUnicode.ids).toEqual(['set:加号-★', 'set:円-●'])
  })

  it('rejects malformed, unsupported, and truncated buffers', () => {
    expect(isSketchIndexBuffer(new ArrayBuffer(8))).toBe(false)
    expect(isSketchIndexBuffer(new ArrayBuffer(64))).toBe(false)
    expect(() => deserializeIndex(new ArrayBuffer(8))).toThrow(/too small/i)
    expect(() => deserializeIndex(new ArrayBuffer(64))).toThrow(/bad magic/i)

    const valid = serializeIndex(createIndex(SAMPLE_ICONS, { algorithm: 'hybrid' }))

    // Bad version
    const badVersion = valid.slice(0)
    new DataView(badVersion).setUint8(4, 99)
    expect(isSketchIndexBuffer(badVersion)).toBe(false)
    expect(() => deserializeIndex(badVersion)).toThrow(/version/i)

    // Unknown algorithm code
    const badAlgo = valid.slice(0)
    new DataView(badAlgo).setUint8(5, 77)
    expect(isSketchIndexBuffer(badAlgo)).toBe(false)
    expect(() => deserializeIndex(badAlgo)).toThrow(/algorithm/i)

    // Truncated ids payload
    const badIdsLen = valid.slice(0)
    new DataView(badIdsLen).setUint32(12, 999999, true)
    expect(() => deserializeIndex(badIdsLen)).toThrow(/truncated ids/i)

    // Mismatched icon count
    const badCount = valid.slice(0)
    new DataView(badCount).setUint32(8, 99, true)
    expect(() => deserializeIndex(badCount)).toThrow(/expected 99 ids/i)

    // Truncated descriptor payload
    const truncated = valid.slice(0, valid.byteLength - 10)
    expect(() => deserializeIndex(truncated)).toThrow(/truncated descriptor/i)
  })
})
