export type CartSession = {
  token: string
  generation: number
  ownershipId?: string
  storageRevision?: string
}

export type CartPendingOperation =
  | { kind: 'item'; productId: string }
  | { kind: 'clear' }
  | { kind: 'coupon' }

export type CartReconciliationReason = 'uncertain-write' | 'stale-write'
export type CheckoutBlockReason =
  | 'session-inactive'
  | 'cart-not-ready'
  | 'operation-in-progress'
  | 'reconciliation-required'

export type CheckoutReservationResult<T> =
  | { status: 'success'; value: T }
  | { status: 'blocked'; reason: CheckoutBlockReason }
  | { status: 'stale' }

export type CheckoutReservationCallbacks<T> = {
  execute: () => Promise<T>
  isSessionCurrent: () => boolean
}

export type CartOperationResult =
  | { status: 'success'; synchronizationError?: unknown }
  | {
      status: 'blocked'
      reason:
        | 'session-inactive'
        | 'cart-not-ready'
        | 'operation-in-progress'
        | 'reconciliation-required'
    }
  | { status: 'failure'; error: unknown; synchronizationError?: unknown }
  | { status: 'uncertain'; error: unknown; synchronizationError?: unknown }
  | { status: 'stale' }

export type CartMutationCallbacks = {
  operation: CartPendingOperation
  mutate: () => Promise<unknown>
  synchronize: () => Promise<boolean>
  isSessionCurrent: () => boolean
  isUnauthorized: (error: unknown) => boolean
  isUncertain: (error: unknown) => boolean
  onUnauthorized: (error: unknown) => void
  onPendingChange: (pending: boolean) => void
}

type SharedTokenState = {
  activeOperation: symbol | null
  requestVersion: number
  reconciliationEpoch: number
  reconciliationReason: CartReconciliationReason | null
  reconciliationReaders: number
  listeners: Set<() => void>
}

const sharedStateByToken = new Map<string, SharedTokenState>()

function sharedState(token: string): SharedTokenState {
  let state = sharedStateByToken.get(token)
  if (!state) {
    state = {
      activeOperation: null,
      requestVersion: 0,
      reconciliationEpoch: 0,
      reconciliationReason: null,
      reconciliationReaders: 0,
      listeners: new Set(),
    }
    sharedStateByToken.set(token, state)
  }
  return state
}

function cleanupSharedState(token: string, state: SharedTokenState): void {
  if (
    state.activeOperation === null &&
    state.reconciliationReason === null &&
    state.reconciliationReaders === 0 &&
    state.listeners.size === 0 &&
    sharedStateByToken.get(token) === state
  ) {
    sharedStateByToken.delete(token)
  }
}

function notifySharedState(state: SharedTokenState): void {
  for (const listener of state.listeners) {
    listener()
  }
}

export class CartConcurrencyCoordinator {
  private activeSession: CartSession | null = null
  private readonly pendingByToken = new Map<
    string,
    { generation: number; operation: CartPendingOperation }
  >()

  activate(session: CartSession | null): void {
    if (
      this.activeSession?.generation === session?.generation &&
      this.activeSession?.token === session?.token &&
      this.activeSession?.ownershipId === session?.ownershipId &&
      this.activeSession?.storageRevision === session?.storageRevision
    ) {
      return
    }
    this.activeSession = session
  }

  deactivate(session: CartSession | null): void {
    if (this.isCurrentSession(session)) {
      this.activeSession = null
    }
  }

  isCurrentSession(session: CartSession | null): boolean {
    return session !== null &&
      this.activeSession?.generation === session.generation &&
      this.activeSession.token === session.token &&
      this.activeSession.ownershipId === session.ownershipId &&
      this.activeSession.storageRevision === session.storageRevision
  }

  requestVersion(session: CartSession): number {
    return sharedState(session.token).requestVersion
  }

  invalidateRequests(session: CartSession): void {
    sharedState(session.token).requestVersion += 1
  }

  isCurrentRequest(session: CartSession, version: number): boolean {
    return this.isCurrentSession(session) &&
      sharedState(session.token).requestVersion === version
  }

  pendingOperation(session: CartSession): CartPendingOperation | null {
    const pending = this.pendingByToken.get(session.token)
    return pending?.generation === session.generation
      ? pending.operation
      : null
  }

  requiresReconciliation(session: CartSession): boolean {
    return sharedState(session.token).reconciliationReason !== null
  }

  reconciliationReason(
    session: CartSession,
  ): CartReconciliationReason | null {
    return sharedState(session.token).reconciliationReason
  }

  async reserveCheckout<T>(
    session: CartSession,
    callbacks: CheckoutReservationCallbacks<T>,
  ): Promise<CheckoutReservationResult<T>> {
    const isCurrent = () =>
      this.isCurrentSession(session) && callbacks.isSessionCurrent()
    if (!isCurrent()) {
      return { status: 'blocked', reason: 'session-inactive' }
    }

    const shared = sharedState(session.token)
    if (shared.reconciliationReason !== null) {
      return { status: 'blocked', reason: 'reconciliation-required' }
    }
    if (shared.activeOperation !== null) {
      return { status: 'blocked', reason: 'operation-in-progress' }
    }

    const reservationId = Symbol('checkout-reservation')
    shared.activeOperation = reservationId
    notifySharedState(shared)

    try {
      if (!isCurrent()) {
        return { status: 'stale' }
      }
      const value = await callbacks.execute()
      return isCurrent()
        ? { status: 'success', value }
        : { status: 'stale' }
    } finally {
      if (shared.activeOperation === reservationId) {
        shared.activeOperation = null
        notifySharedState(shared)
      }
      cleanupSharedState(session.token, shared)
    }
  }

  beginReconciliation(session: CartSession): number {
    const state = sharedState(session.token)
    state.reconciliationReaders += 1
    return state.reconciliationEpoch
  }

  finishReconciliation(session: CartSession): void {
    const state = sharedStateByToken.get(session.token)
    if (!state) {
      return
    }
    state.reconciliationReaders = Math.max(0, state.reconciliationReaders - 1)
    cleanupSharedState(session.token, state)
  }

  subscribe(
    session: CartSession,
    listener: () => void,
  ): () => void {
    const state = sharedState(session.token)
    state.listeners.add(listener)
    return () => {
      state.listeners.delete(listener)
      cleanupSharedState(session.token, state)
    }
  }

  markReconciliationRequired(
    session: CartSession,
    reason: CartReconciliationReason,
  ): void {
    const state = sharedState(session.token)
    state.reconciliationEpoch += 1
    state.reconciliationReason = reason
    notifySharedState(state)
  }

  markReconciled(
    session: CartSession,
    version: number,
    reconciliationEpoch: number,
  ): void {
    if (
      this.isCurrentRequest(session, version) &&
      sharedState(session.token).reconciliationEpoch === reconciliationEpoch
    ) {
      const state = sharedState(session.token)
      if (state.reconciliationReason !== null) {
        state.reconciliationReason = null
        notifySharedState(state)
      }
      cleanupSharedState(session.token, state)
    }
  }

  async runMutation(
    session: CartSession,
    callbacks: CartMutationCallbacks,
  ): Promise<CartOperationResult> {
    const isCurrent = () =>
      this.isCurrentSession(session) && callbacks.isSessionCurrent()
    if (!isCurrent()) {
      return { status: 'blocked', reason: 'session-inactive' }
    }
    if (this.requiresReconciliation(session)) {
      return { status: 'blocked', reason: 'reconciliation-required' }
    }
    const shared = sharedState(session.token)
    if (
      shared.activeOperation !== null ||
      this.pendingByToken.has(session.token)
    ) {
      return { status: 'blocked', reason: 'operation-in-progress' }
    }

    const mutationId = Symbol('cart-mutation')
    shared.activeOperation = mutationId
    notifySharedState(shared)
    this.pendingByToken.set(session.token, {
      generation: session.generation,
      operation: callbacks.operation,
    })
    try {
      callbacks.onPendingChange(true)
      this.invalidateRequests(session)

      try {
        await callbacks.mutate()
      } catch (error: unknown) {
        const unauthorized = callbacks.isUnauthorized(error)
        const uncertain = callbacks.isUncertain(error)
        if (isCurrent() && unauthorized) {
          callbacks.onUnauthorized(error)
        }
        this.invalidateRequests(session)
        if (uncertain) {
          this.markReconciliationRequired(session, 'uncertain-write')
        }

        let synchronizationError: unknown
        let synchronized = false
        if (isCurrent() && !unauthorized) {
          try {
            synchronized = await callbacks.synchronize()
            if (!synchronized) {
              synchronizationError = new Error(
                'The cart could not be confirmed by a current synchronization request.',
              )
            }
          } catch (syncError: unknown) {
            synchronizationError = syncError
          }
        }

        if (!isCurrent()) {
          return { status: 'stale' }
        }
        if (uncertain) {
          return {
            status: 'uncertain',
            error,
            ...(synchronizationError === undefined
              ? {}
              : { synchronizationError }),
          }
        }
        return {
          status: 'failure',
          error,
          ...(synchronizationError === undefined ? {} : { synchronizationError }),
        }
      }

      this.invalidateRequests(session)
      if (!isCurrent()) {
        this.markReconciliationRequired(session, 'stale-write')
        return { status: 'stale' }
      }

      try {
        const synchronized = await callbacks.synchronize()
        if (!synchronized) {
          if (!isCurrent()) {
            return { status: 'stale' }
          }
          return {
            status: 'success',
            synchronizationError: new Error(
              'The cart could not be confirmed by a current synchronization request.',
            ),
          }
        }
      } catch (synchronizationError: unknown) {
        if (!isCurrent()) {
          return { status: 'stale' }
        }
        return { status: 'success', synchronizationError }
      }

      return isCurrent()
        ? { status: 'success' }
        : { status: 'stale' }
    } finally {
      const pending = this.pendingByToken.get(session.token)
      if (
        pending?.generation === session.generation &&
        pending.operation === callbacks.operation
      ) {
        this.pendingByToken.delete(session.token)
      }
      if (shared.activeOperation === mutationId) {
        shared.activeOperation = null
        notifySharedState(shared)
      }
      try {
        callbacks.onPendingChange(false)
      } finally {
        cleanupSharedState(session.token, shared)
      }
    }
  }
}
