import type { CartItem } from '../types/cart'

export const CASH_ORDER_OUTCOME_LOCK_NAME =
  'freshcart.cash-order-outcomes.v1'

const STORAGE_KEY_PREFIX = 'freshcart.cash-order-outcome.v1:'
const STORAGE_VERSION = 1

export type CashCartSnapshot = {
  cartId: string | null
  items: readonly CartItem[]
}

export type CashOrderOutcome = {
  status: 'pending' | 'succeeded' | 'unknown'
  attemptId: string
  submittedSnapshotKey: string | null
  cartRefreshFailed: boolean
}

export type CashOrderBlockReason =
  | 'user-identity-unavailable'
  | 'outcome-pending'
  | 'outcome-succeeded'
  | 'outcome-unknown'
  | 'registry-unavailable'

export type CashOrderReservation =
  | { status: 'reserved'; attemptId: string }
  | { status: 'blocked'; reason: CashOrderBlockReason }

export type CashOrderRegistryLoadResult =
  | { status: 'ready' }
  | { status: 'unavailable'; reason: CashOrderBlockReason }

type StoredCashOrderOutcome = CashOrderOutcome & {
  version: typeof STORAGE_VERSION
}

type CashCartSnapshotLine = {
  lineId: string
  productId: string
  count: number
  price: number
  subtotal: number
}

export class CashOrderSafetyError extends Error {
  readonly reason: CashOrderBlockReason

  constructor(reason: CashOrderBlockReason) {
    super(`Cash checkout is blocked: ${reason}.`)
    this.reason = reason
    this.name = 'CashOrderSafetyError'
  }
}

class CashOrderRegistryError extends Error {
  readonly reason: CashOrderBlockReason

  constructor(
    reason: CashOrderBlockReason,
    options?: ErrorOptions,
  ) {
    super(`Cash order safety registry is unavailable: ${reason}.`, options)
    this.reason = reason
    this.name = 'CashOrderRegistryError'
  }
}

function normalizeUserId(userId: string | null | undefined): string | null {
  const normalized = userId?.trim()
  return normalized ? normalized : null
}

function getStorageKey(userId: string): string {
  return `${STORAGE_KEY_PREFIX}${encodeURIComponent(userId)}`
}

function createAttemptId(): string {
  try {
    const attemptId = globalThis.crypto?.randomUUID?.()
    if (attemptId) {
      return attemptId
    }
  } catch (error: unknown) {
    throw new CashOrderRegistryError('registry-unavailable', { cause: error })
  }
  throw new CashOrderRegistryError('registry-unavailable')
}

function parseStoredOutcome(
  raw: string,
): CashOrderOutcome {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch (error: unknown) {
    throw new CashOrderRegistryError('registry-unavailable', { cause: error })
  }

  if (
    typeof value !== 'object' ||
    value === null ||
    !('version' in value) ||
    value.version !== STORAGE_VERSION ||
    !('attemptId' in value) ||
    typeof value.attemptId !== 'string' ||
    !value.attemptId.trim() ||
    !('status' in value) ||
    (value.status !== 'pending' &&
      value.status !== 'succeeded' &&
      value.status !== 'unknown') ||
    !('submittedSnapshotKey' in value) ||
    (value.submittedSnapshotKey !== null &&
      typeof value.submittedSnapshotKey !== 'string') ||
    !('cartRefreshFailed' in value) ||
    typeof value.cartRefreshFailed !== 'boolean'
  ) {
    throw new CashOrderRegistryError('registry-unavailable')
  }

  return {
    status: value.status,
    attemptId: value.attemptId,
    submittedSnapshotKey: value.submittedSnapshotKey,
    cartRefreshFailed: value.cartRefreshFailed,
  }
}

function readStoredOutcome(
  storage: Storage,
  userId: string,
): CashOrderOutcome | null {
  let raw: string | null
  try {
    raw = storage.getItem(getStorageKey(userId))
  } catch (error: unknown) {
    throw new CashOrderRegistryError('registry-unavailable', { cause: error })
  }
  return raw === null ? null : parseStoredOutcome(raw)
}

function writeStoredOutcome(
  storage: Storage,
  userId: string,
  outcome: CashOrderOutcome,
): void {
  const key = getStorageKey(userId)
  const storedOutcome: StoredCashOrderOutcome = {
    version: STORAGE_VERSION,
    ...outcome,
  }
  const serialized = JSON.stringify(storedOutcome)
  try {
    storage.setItem(key, serialized)
    const confirmed = storage.getItem(key)
    if (confirmed !== serialized) {
      throw new Error('Cash outcome marker could not be verified.')
    }
  } catch (error: unknown) {
    throw new CashOrderRegistryError('registry-unavailable', { cause: error })
  }
}

async function withCashOutcomeLock<T>(
  callback: (storage: Storage) => T | Promise<T>,
): Promise<T> {
  let locks: LockManager | undefined
  try {
    locks = globalThis.navigator?.locks
  } catch (error: unknown) {
    throw new CashOrderRegistryError('registry-unavailable', { cause: error })
  }
  if (!locks) {
    throw new CashOrderRegistryError('registry-unavailable')
  }

  try {
    return await locks.request(
      CASH_ORDER_OUTCOME_LOCK_NAME,
      { mode: 'exclusive' },
      async () => {
        let storage: Storage
        try {
          storage = globalThis.localStorage
          if (!storage) {
            throw new Error('localStorage is unavailable.')
          }
        } catch (error: unknown) {
          throw new CashOrderRegistryError('registry-unavailable', {
            cause: error,
          })
        }
        return callback(storage)
      },
    )
  } catch (error: unknown) {
    if (error instanceof CashOrderRegistryError) {
      throw error
    }
    throw new CashOrderRegistryError('registry-unavailable', {
      cause: error,
    })
  }
}

function outcomeRank(status: CashOrderOutcome['status']): number {
  switch (status) {
    case 'pending':
      return 0
    case 'unknown':
      return 1
    case 'succeeded':
      return 2
  }
}

function mergeSameAttempt(
  first: CashOrderOutcome,
  second: CashOrderOutcome,
): CashOrderOutcome {
  if (first.attemptId !== second.attemptId) {
    throw new CashOrderRegistryError('registry-unavailable')
  }
  const outcome = outcomeRank(first.status) >= outcomeRank(second.status)
    ? first
    : second
  return {
    ...outcome,
    cartRefreshFailed: first.cartRefreshFailed || second.cartRefreshFailed,
  }
}

function blockReasonForOutcome(
  outcome: CashOrderOutcome,
): CashOrderBlockReason {
  switch (outcome.status) {
    case 'pending':
      return 'outcome-pending'
    case 'succeeded':
      return 'outcome-succeeded'
    case 'unknown':
      return 'outcome-unknown'
  }
}

export function getCashCartSnapshotKey(
  snapshot: CashCartSnapshot,
): string | null {
  if (
    snapshot.cartId !== null &&
    (typeof snapshot.cartId !== 'string' || !snapshot.cartId.trim())
  ) {
    return null
  }

  const items: Array<CashCartSnapshotLine | null> = snapshot.items.map((item) => {
    if (
      !item ||
      typeof item._id !== 'string' ||
      !item._id.trim() ||
      typeof item.product?._id !== 'string' ||
      !item.product._id.trim() ||
      !Number.isSafeInteger(item.count) ||
      item.count < 1 ||
      !Number.isFinite(item.price) ||
      item.price < 0 ||
      !Number.isFinite(item.subtotal) ||
      item.subtotal < 0
    ) {
      return null
    }
    return {
      lineId: item._id,
      productId: item.product._id,
      count: item.count,
      price: item.price,
      subtotal: item.subtotal,
    }
  })

  if (items.some((item) => item === null)) {
    return null
  }

  const validItems = items.filter(
    (item): item is CashCartSnapshotLine => item !== null,
  )
  validItems.sort((first, second) =>
    first.lineId.localeCompare(second.lineId),
  )
  return JSON.stringify({
    cartId: snapshot.cartId?.trim() ?? null,
    items: validItems,
  })
}

export function createCashOrderOutcomeRegistry() {
  const outcomesByUser = new Map<string, CashOrderOutcome>()
  const errorsByUser = new Map<string, CashOrderBlockReason>()
  const listenersByUser = new Map<string, Set<() => void>>()
  let storageListenerInstalled = false

  function notifyUser(userId: string): void {
    for (const listener of listenersByUser.get(userId) ?? []) {
      listener()
    }
  }

  function setOutcome(userId: string, outcome: CashOrderOutcome): void {
    outcomesByUser.set(userId, outcome)
    errorsByUser.delete(userId)
    notifyUser(userId)
  }

  function setError(
    userId: string,
    reason: CashOrderBlockReason,
  ): void {
    errorsByUser.set(userId, reason)
    notifyUser(userId)
  }

  function reconcileStoredAndRuntime(
    storage: Storage,
    userId: string,
  ): CashOrderOutcome | null {
    const stored = readStoredOutcome(storage, userId)
    const runtime = outcomesByUser.get(userId) ?? null
    if (stored && runtime && stored.attemptId !== runtime.attemptId) {
      throw new CashOrderRegistryError('registry-unavailable')
    }
    if (stored && runtime) {
      const merged = mergeSameAttempt(stored, runtime)
      if (
        merged.status !== stored.status ||
        merged.cartRefreshFailed !== stored.cartRefreshFailed
      ) {
        writeStoredOutcome(storage, userId, merged)
      }
      setOutcome(userId, merged)
      return merged
    }
    if (stored) {
      setOutcome(userId, stored)
      return stored
    }
    if (runtime) {
      writeStoredOutcome(storage, userId, runtime)
      setOutcome(userId, runtime)
      return runtime
    }
    errorsByUser.delete(userId)
    notifyUser(userId)
    return null
  }

  function ensureStorageListener(): void {
    if (storageListenerInstalled || typeof window === 'undefined') {
      return
    }
    storageListenerInstalled = true
    window.addEventListener('storage', (event) => {
      if (!event.key?.startsWith(STORAGE_KEY_PREFIX)) {
        return
      }
      let userId: string
      try {
        userId = decodeURIComponent(event.key.slice(STORAGE_KEY_PREFIX.length))
      } catch {
        return
      }
      void loadCashOrderOutcome(userId)
    })
  }

  async function loadCashOrderOutcome(
    userId: string | null | undefined,
  ): Promise<CashOrderRegistryLoadResult> {
    const normalized = normalizeUserId(userId)
    if (!normalized) {
      return {
        status: 'unavailable',
        reason: 'user-identity-unavailable',
      }
    }
    try {
      await withCashOutcomeLock((storage) => {
        reconcileStoredAndRuntime(storage, normalized)
      })
      return { status: 'ready' }
    } catch (error: unknown) {
      const reason = error instanceof CashOrderRegistryError
        ? error.reason
        : 'registry-unavailable'
      setError(normalized, reason)
      return { status: 'unavailable', reason }
    }
  }

  function getCashOrderOutcome(
    userId: string | null | undefined,
  ): CashOrderOutcome | null {
    const normalized = normalizeUserId(userId)
    return normalized ? outcomesByUser.get(normalized) ?? null : null
  }

  function getCashOrderBlockReason(
    userId: string | null | undefined,
  ): CashOrderBlockReason | null {
    const normalized = normalizeUserId(userId)
    if (!normalized) {
      return 'user-identity-unavailable'
    }
    const registryError = errorsByUser.get(normalized)
    if (registryError) {
      return registryError
    }
    const outcome = outcomesByUser.get(normalized)
    return outcome ? blockReasonForOutcome(outcome) : null
  }

  async function reserveCashOrder(
    userId: string | null | undefined,
    snapshotKey: string | null,
  ): Promise<CashOrderReservation> {
    const normalized = normalizeUserId(userId)
    if (!normalized) {
      return {
        status: 'blocked',
        reason: 'user-identity-unavailable',
      }
    }
    try {
      return await withCashOutcomeLock((storage) => {
        const existing = reconcileStoredAndRuntime(storage, normalized)
        if (existing) {
          return {
            status: 'blocked',
            reason: blockReasonForOutcome(existing),
          }
        }

        const outcome: CashOrderOutcome = {
          status: 'pending',
          attemptId: createAttemptId(),
          submittedSnapshotKey: snapshotKey,
          cartRefreshFailed: false,
        }
        writeStoredOutcome(storage, normalized, outcome)
        setOutcome(normalized, outcome)
        return { status: 'reserved', attemptId: outcome.attemptId }
      })
    } catch (error: unknown) {
      const reason = error instanceof CashOrderRegistryError
        ? error.reason
        : 'registry-unavailable'
      setError(normalized, reason)
      return { status: 'blocked', reason }
    }
  }

  async function updateOutcome(
    userId: string | null | undefined,
    attemptId: string,
    update: (outcome: CashOrderOutcome) => CashOrderOutcome,
  ): Promise<boolean> {
    const normalized = normalizeUserId(userId)
    if (!normalized) {
      return false
    }
    try {
      return await withCashOutcomeLock((storage) => {
        const stored = readStoredOutcome(storage, normalized)
        const runtime = outcomesByUser.get(normalized) ?? null
        if (stored && runtime && stored.attemptId !== runtime.attemptId) {
          throw new CashOrderRegistryError('registry-unavailable')
        }
        const current = stored && runtime
          ? mergeSameAttempt(stored, runtime)
          : stored ?? runtime
        if (!current || current.attemptId !== attemptId) {
          if (stored) {
            setOutcome(normalized, stored)
          }
          return false
        }
        const next = update(current)
        if (
          next.status === current.status &&
          next.cartRefreshFailed === current.cartRefreshFailed
        ) {
          setOutcome(normalized, current)
          return true
        }
        writeStoredOutcome(storage, normalized, next)
        setOutcome(normalized, next)
        return true
      })
    } catch (error: unknown) {
      const reason = error instanceof CashOrderRegistryError
        ? error.reason
        : 'registry-unavailable'
      setError(normalized, reason)
      return false
    }
  }

  function markCashOrderSucceeded(
    userId: string | null | undefined,
    attemptId: string,
  ): Promise<boolean> {
    return updateOutcome(userId, attemptId, (outcome) => ({
      ...outcome,
      status: 'succeeded',
    }))
  }

  function markCashOrderOutcomeUnknown(
    userId: string | null | undefined,
    attemptId: string,
  ): Promise<boolean> {
    return updateOutcome(userId, attemptId, (outcome) =>
      outcome.status === 'succeeded'
        ? outcome
        : { ...outcome, status: 'unknown' },
    )
  }

  function markCashOrderCartRefreshFailed(
    userId: string | null | undefined,
    attemptId: string,
  ): Promise<boolean> {
    return updateOutcome(userId, attemptId, (outcome) =>
      outcome.status === 'succeeded'
        ? { ...outcome, cartRefreshFailed: true }
        : outcome,
    )
  }

  function subscribeCashOrderOutcome(
    userId: string | null | undefined,
    listener: () => void,
  ): () => void {
    const normalized = normalizeUserId(userId)
    if (!normalized) {
      return () => undefined
    }
    ensureStorageListener()
    let listeners = listenersByUser.get(normalized)
    if (!listeners) {
      listeners = new Set()
      listenersByUser.set(normalized, listeners)
    }
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) {
        listenersByUser.delete(normalized)
      }
    }
  }

  return {
    getCashOrderOutcome,
    getCashOrderBlockReason,
    loadCashOrderOutcome,
    reserveCashOrder,
    markCashOrderSucceeded,
    markCashOrderOutcomeUnknown,
    markCashOrderCartRefreshFailed,
    subscribeCashOrderOutcome,
  }
}

const cashOrderOutcomeRegistry = createCashOrderOutcomeRegistry()

export const getCashOrderOutcome =
  cashOrderOutcomeRegistry.getCashOrderOutcome
export const getCashOrderBlockReason =
  cashOrderOutcomeRegistry.getCashOrderBlockReason
export const loadCashOrderOutcome =
  cashOrderOutcomeRegistry.loadCashOrderOutcome
export const reserveCashOrder = cashOrderOutcomeRegistry.reserveCashOrder
export const markCashOrderSucceeded =
  cashOrderOutcomeRegistry.markCashOrderSucceeded
export const markCashOrderOutcomeUnknown =
  cashOrderOutcomeRegistry.markCashOrderOutcomeUnknown
export const markCashOrderCartRefreshFailed =
  cashOrderOutcomeRegistry.markCashOrderCartRefreshFailed
export const subscribeCashOrderOutcome =
  cashOrderOutcomeRegistry.subscribeCashOrderOutcome
