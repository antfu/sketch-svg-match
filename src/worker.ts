import type {
  SketchWorkerLike,
  SketchWorkerRequest,
  SketchWorkerResponse,
  SketchWorkerScopeLike,
  WorkerIndexer,
} from './types'
import { serializeIndex } from './binary'
import { createIndex } from './matcher'

export type {
  SketchWorkerErrorEvent,
  SketchWorkerLike,
  SketchWorkerMessageEvent,
  SketchWorkerRequest,
  SketchWorkerResponse,
  SketchWorkerScopeLike,
  WorkerIndexer,
} from './types'

function isWorkerScope(value: unknown): value is SketchWorkerScopeLike {
  return typeof value === 'object'
    && value !== null
    && 'addEventListener' in value
    && typeof value.addEventListener === 'function'
    && 'postMessage' in value
    && typeof value.postMessage === 'function'
}

function getDefaultWorkerScope(): SketchWorkerScopeLike | null {
  const candidate: unknown = globalThis
  return isWorkerScope(candidate)
    ? candidate
    : null
}

/**
 * Attach the sketch-index build handler to a Web Worker global scope.
 * Transfers the resulting `SKM1` ArrayBuffer back zero-copy.
 */
export function registerSketchWorker(scope?: SketchWorkerScopeLike): void {
  const target = scope ?? getDefaultWorkerScope()
  if (!target)
    throw new Error('Sketch worker global scope is unavailable')

  target.addEventListener('message', (event) => {
    const { requestId, source, options } = event.data
    try {
      const index = createIndex(source, options)
      const buffer = serializeIndex(index)
      const response: SketchWorkerResponse = { requestId, buffer }
      target.postMessage(response, [buffer])
    }
    catch (error) {
      const response: SketchWorkerResponse = {
        requestId,
        error: error instanceof Error
          ? error.message
          : String(error),
      }
      target.postMessage(response)
    }
  })
}

/**
 * Create a lazy Web Worker RPC client for building serialized `SKM1` indexes off the main thread.
 * Gracefully falls back to synchronous main-thread building if Web Workers are unavailable.
 */
export function createWorkerIndexer(createWorker: () => SketchWorkerLike): WorkerIndexer {
  let workerInstance: SketchWorkerLike | null = null
  let nextRequestId = 1
  const pendingRequests = new Map<number, {
    resolve: (buffer: ArrayBuffer) => void
    reject: (err: Error) => void
  }>()

  function getWorker(): SketchWorkerLike | null {
    if (!('Worker' in globalThis) || typeof (globalThis as { Worker?: unknown }).Worker === 'undefined')
      return null
    if (!workerInstance) {
      try {
        workerInstance = createWorker()
        workerInstance.addEventListener('message', (event) => {
          const { requestId, buffer, error } = event.data
          const pending = pendingRequests.get(requestId)
          if (!pending)
            return
          pendingRequests.delete(requestId)
          if (error || !buffer)
            pending.reject(new Error(error || 'Empty worker response'))
          else
            pending.resolve(buffer)
        })
        workerInstance.addEventListener('error', (err) => {
          for (const pending of pendingRequests.values())
            pending.reject(new Error(err.message || 'Sketch worker crashed'))
          pendingRequests.clear()
          workerInstance = null
        })
      }
      catch {
        return null
      }
    }
    return workerInstance
  }

  return {
    async build(source, options) {
      const worker = getWorker()
      if (!worker) {
        const index = createIndex(source, options)
        return serializeIndex(index)
      }

      const requestId = nextRequestId++
      return await new Promise<ArrayBuffer>((resolve, reject) => {
        pendingRequests.set(requestId, { resolve, reject })
        const message: SketchWorkerRequest = {
          requestId,
          source,
          options,
        }
        worker.postMessage(message)
      })
    },
    dispose() {
      if (workerInstance) {
        workerInstance.terminate()
        workerInstance = null
      }
      for (const pending of pendingRequests.values())
        pending.reject(new Error('Sketch worker disposed'))
      pendingRequests.clear()
    },
  }
}
