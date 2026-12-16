export const DEFAULT_CART_REQUEST_TIMEOUT_MS = 15_000

export class CartRequestTimeoutError extends Error {
  readonly timeoutMs: number

  constructor(timeoutMs: number) {
    super(`The cart request timed out after ${timeoutMs} ms.`)
    this.name = 'CartRequestTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

export function withCartRequestTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMs = DEFAULT_CART_REQUEST_TIMEOUT_MS,
  externalSignal?: AbortSignal,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(new RangeError('Cart request timeout must be positive.'))
  }
  if (externalSignal?.aborted) {
    return Promise.reject(
      externalSignal.reason ??
        new DOMException('The cart request was aborted.', 'AbortError'),
    )
  }

  const controller = new AbortController()
  let timedOut = false
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const handleExternalAbort = () => controller.abort(externalSignal?.reason)
  externalSignal?.addEventListener('abort', handleExternalAbort, { once: true })

  const requestPromise = Promise.resolve().then(() =>
    request(controller.signal),
  )
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
      reject(new CartRequestTimeoutError(timeoutMs))
    }, timeoutMs)
  })

  return Promise.race([requestPromise, timeoutPromise])
    .catch((error: unknown) => {
      if (timedOut) {
        throw new CartRequestTimeoutError(timeoutMs)
      }
      throw error
    })
    .finally(() => {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId)
      }
      externalSignal?.removeEventListener('abort', handleExternalAbort)
    })
}
