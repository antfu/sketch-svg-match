import type { IconifyJSONLike } from '../src'
import type {
  SketchWorkerErrorEvent,
  SketchWorkerLike,
  SketchWorkerMessageEvent,
  SketchWorkerRequest,
  SketchWorkerResponse,
  SketchWorkerScopeLike,
} from '../src/worker'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deserializeIndex, isSketchIndexBuffer } from '../src'
import { createWorkerIndexer, registerSketchWorker } from '../src/worker'

const MINI_SET: IconifyJSONLike = {
  prefix: 'mini',
  width: 24,
  height: 24,
  icons: {
    plus: { body: '<path fill="none" stroke="currentColor" stroke-width="2" d="M12 5v14M5 12h14"/>' },
    circle: { body: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>' },
  },
}

interface MockWorkerPair {
  client: SketchWorkerLike
  scope: SketchWorkerScopeLike
  triggerError: (message: string) => void
  terminated: () => boolean
}

function createMockWorkerPair(): MockWorkerPair {
  const workerListeners: ((event: SketchWorkerMessageEvent<SketchWorkerRequest>) => void)[] = []
  const clientMsgListeners: ((event: SketchWorkerMessageEvent<SketchWorkerResponse>) => void)[] = []
  const clientErrListeners: ((event: SketchWorkerErrorEvent) => void)[] = []
  let isTerminated = false

  const scope: SketchWorkerScopeLike = {
    addEventListener(_type, listener) {
      workerListeners.push(listener)
    },
    postMessage(message) {
      queueMicrotask(() => {
        if (isTerminated)
          return
        for (const listener of clientMsgListeners)
          listener({ data: message })
      })
    },
  }

  const client: SketchWorkerLike = {
    addEventListener(type: 'message' | 'error', listener: ((event: SketchWorkerMessageEvent<SketchWorkerResponse>) => void) | ((event: SketchWorkerErrorEvent) => void)) {
      if (type === 'message')
        clientMsgListeners.push(listener as (event: SketchWorkerMessageEvent<SketchWorkerResponse>) => void)
      else
        clientErrListeners.push(listener as (event: SketchWorkerErrorEvent) => void)
    },
    postMessage(message) {
      queueMicrotask(() => {
        if (isTerminated)
          return
        for (const listener of workerListeners)
          listener({ data: message })
      })
    },
    terminate() {
      isTerminated = true
    },
  }

  return {
    client,
    scope,
    triggerError(message: string) {
      for (const listener of clientErrListeners)
        listener({ message })
    },
    terminated: () => isTerminated,
  }
}

describe('worker', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('falls back to main-thread building when Worker is unavailable or throws', async () => {
    const createWorker = vi.fn<() => SketchWorkerLike>()
    const indexer = createWorkerIndexer(createWorker)

    const buf = await indexer.build(MINI_SET, { algorithm: 'hybrid', includePrefix: true })
    expect(createWorker).not.toHaveBeenCalled()
    expect(isSketchIndexBuffer(buf)).toBe(true)
    expect(deserializeIndex(buf).ids).toEqual(['mini:plus', 'mini:circle'])

    // Even when global Worker exists, a throwing factory falls back safely
    vi.stubGlobal('Worker', class MockGlobalWorker {})
    const throwingIndexer = createWorkerIndexer(() => {
      throw new Error('worker blocked')
    })
    const fallbackBuf = await throwingIndexer.build(MINI_SET, { algorithm: 'dhash' })
    expect(deserializeIndex(fallbackBuf).ids).toEqual(['plus', 'circle'])
  })

  it('builds and transfers serialized SKM1 buffers over worker RPC', async () => {
    vi.stubGlobal('Worker', class MockGlobalWorker {})
    const pair = createMockWorkerPair()
    registerSketchWorker(pair.scope)

    const indexer = createWorkerIndexer(() => pair.client)
    const [bufA, bufB] = await Promise.all([
      indexer.build(MINI_SET, { algorithm: 'hybrid', includePrefix: true }),
      indexer.build(MINI_SET, { algorithm: 'hog' }),
    ])

    const idxA = deserializeIndex(bufA)
    const idxB = deserializeIndex(bufB)
    expect(idxA.algorithm).toBe('hybrid')
    expect(idxA.ids).toEqual(['mini:plus', 'mini:circle'])
    expect(idxB.algorithm).toBe('hog')
    expect(idxB.ids).toEqual(['plus', 'circle'])

    indexer.dispose()
    expect(pair.terminated()).toBe(true)
  })

  it('propagates worker errors, worker crashes, and disposal rejections', async () => {
    vi.stubGlobal('Worker', class MockGlobalWorker {})
    const pair = createMockWorkerPair()
    registerSketchWorker(pair.scope)

    const indexer = createWorkerIndexer(() => pair.client)

    // Invalid payload triggers catch path inside registerSketchWorker
    const badSet: IconifyJSONLike = {
      prefix: 'bad',
      get icons(): IconifyJSONLike['icons'] {
        throw new Error('corrupt icon set')
      },
    }
    await expect(indexer.build(badSet)).rejects.toThrow('corrupt icon set')

    // Simulate worker crash while request is pending
    const hangingPair = createMockWorkerPair()
    const crashIndexer = createWorkerIndexer(() => hangingPair.client)
    const pendingCrash = crashIndexer.build(MINI_SET)
    hangingPair.triggerError('boom')
    await expect(pendingCrash).rejects.toThrow('boom')

    // Simulate dispose while request is pending
    const disposePair = createMockWorkerPair()
    const disposeIndexer = createWorkerIndexer(() => disposePair.client)
    const pendingDispose = disposeIndexer.build(MINI_SET)
    disposeIndexer.dispose()
    await expect(pendingDispose).rejects.toThrow(/disposed/i)
  })
})
