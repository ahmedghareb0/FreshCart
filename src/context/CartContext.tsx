import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ApiError, NetworkError } from '../services/api'
import {
  addToCart,
  applyCoupon,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItem,
} from '../services/cart.service'
import { parseCartResponse, type CartSnapshot } from '../services/cart-response'
import { canUpdateCartQuantity } from '../utils/cart'
import {
  CartRequestTimeoutError,
  DEFAULT_CART_REQUEST_TIMEOUT_MS,
  withCartRequestTimeout,
} from '../utils/cart-request'
import {
  CartConcurrencyCoordinator,
  type CartOperationResult,
  type CartPendingOperation,
  type CartSession,
  type CheckoutReservationResult,
} from '../utils/cart-concurrency'
import { useAuth } from './useAuth'
import {
  CartContext,
  type CartContextValue,
  type CartItem,
  type CheckoutReservationRequest,
} from './cart-context'

type CartStatus = 'idle' | 'loading' | 'success' | 'error'

type CartState = {
  session: CartSession | null
  items: CartItem[]
  cartId: string | null
  status: CartStatus
  error: string | null
  syncError: string | null
}

const EMPTY_STATE: CartState = {
  session: null,
  items: [],
  cartId: null,
  status: 'idle',
  error: null,
  syncError: null,
}

type CartRequest = {
  token: string
  version: number
  ownershipId?: string
  storageRevision?: string
  userId: string | null
  promise: Promise<CartSnapshot>
}

function sameSession(
  first: CartSession | null,
  second: CartSession | null,
): boolean {
  return first?.generation === second?.generation &&
    first?.token === second?.token &&
    first?.ownershipId === second?.ownershipId &&
    first?.storageRevision === second?.storageRevision
}

function requestCart(
  requestsBySession: Map<number, CartRequest>,
  session: CartSession,
  version: number,
  timeoutMs: number,
  userId: string | null,
): Promise<CartSnapshot> {
  const existing = requestsBySession.get(session.generation)
  if (
    existing?.token === session.token &&
    existing.version === version &&
    existing.ownershipId === session.ownershipId &&
    existing.storageRevision === session.storageRevision &&
    existing.userId === userId
  ) {
    return existing.promise
  }

  const promise = withCartRequestTimeout(
    (signal) => getCart(session.token, signal),
    timeoutMs,
  ).then(parseCartResponse)
  const request = {
    token: session.token,
    version,
    ownershipId: session.ownershipId,
    storageRevision: session.storageRevision,
    userId,
    promise,
  }
  requestsBySession.set(session.generation, request)
  void promise.finally(() => {
    if (requestsBySession.get(session.generation) === request) {
      requestsBySession.delete(session.generation)
    }
  }).catch(() => undefined)
  return promise
}

function getErrorMessage(error: unknown): string {
  if (error instanceof CartRequestTimeoutError) {
    return 'The cart request timed out.'
  }
  if (error instanceof ApiError) {
    return `Cart request failed (HTTP ${error.status}).`
  }
  return error instanceof Error
    ? error.message
    : 'Could not load the cart. Check your connection and try again.'
}

const useCommittedLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

export function CartProvider({
  children,
  requestTimeoutMs = DEFAULT_CART_REQUEST_TIMEOUT_MS,
}: {
  children: ReactNode
  requestTimeoutMs?: number
}) {
  const {
    isAuthenticated,
    isSessionGenerationCurrent,
    sessionGeneration,
    sessionOwnershipId,
    sessionStorageRevision,
    status: authStatus,
    token,
    userId,
    logout,
  } = useAuth()
  const coordinatorRef = useRef<CartConcurrencyCoordinator | null>(null)
  if (!coordinatorRef.current) {
    coordinatorRef.current = new CartConcurrencyCoordinator()
  }
  const requestsBySessionRef = useRef<Map<number, CartRequest> | null>(null)
  if (!requestsBySessionRef.current) {
    requestsBySessionRef.current = new Map()
  }
  const coordinator = coordinatorRef.current
  const requestsBySession = requestsBySessionRef.current
  const session = useMemo(
    () => isAuthenticated && token
      ? {
          token,
          generation: sessionGeneration,
          ownershipId: sessionOwnershipId ?? undefined,
          storageRevision: sessionStorageRevision ?? undefined,
        }
      : null,
    [
      isAuthenticated,
      sessionGeneration,
      sessionOwnershipId,
      sessionStorageRevision,
      token,
    ],
  )
  const isCurrentSession = useCallback(
    (candidate: CartSession) =>
      coordinator.isCurrentSession(candidate) &&
      isSessionGenerationCurrent(candidate.generation, candidate.ownershipId),
    [coordinator, isSessionGenerationCurrent],
  )
  const [state, setState] = useState<CartState>(EMPTY_STATE)
  const [, setMutationRevision] = useState(0)
  const [couponMessage, setCouponMessage] = useState<string | null>(null)
  const [couponError, setCouponError] = useState<string | null>(null)

  const refreshSession = useCallback(async (
    requestSession: CartSession,
    mode: 'page' | 'synchronize' = 'page',
  ) => {
    if (!isCurrentSession(requestSession)) {
      return false
    }
    const requestVersion = coordinator.requestVersion(requestSession)
    const reconciliationEpoch =
      coordinator.beginReconciliation(requestSession)
    if (mode === 'page') {
      setState((current) => ({
        session: requestSession,
        items: sameSession(current.session, requestSession) ? current.items : [],
        cartId: sameSession(current.session, requestSession)
          ? current.cartId
          : null,
        status: 'loading',
        error: null,
        syncError: null,
      }))
    } else {
      setState((current) => sameSession(current.session, requestSession)
        ? { ...current, syncError: null }
        : current)
    }

    try {
      const snapshot = await requestCart(
        requestsBySession,
        requestSession,
        requestVersion,
        requestTimeoutMs,
        userId,
      )
      if (
        coordinator.isCurrentRequest(requestSession, requestVersion) &&
        isSessionGenerationCurrent(
          requestSession.generation,
          requestSession.ownershipId,
        )
      ) {
        coordinator.markReconciled(
          requestSession,
          requestVersion,
          reconciliationEpoch,
        )
        setState({
          session: requestSession,
          items: snapshot.items,
          cartId: snapshot.cartId,
          status: 'success',
          error: null,
          syncError: null,
        })
        return true
      }
      return false
    } catch (error: unknown) {
      if (
        !coordinator.isCurrentRequest(requestSession, requestVersion) ||
        !isSessionGenerationCurrent(
          requestSession.generation,
          requestSession.ownershipId,
        )
      ) {
        return false
      }
      if (error instanceof ApiError && error.status === 401) {
        logout()
      }
      if (mode === 'synchronize') {
        setState((current) => sameSession(current.session, requestSession)
          ? { ...current, syncError: getErrorMessage(error) }
          : current)
      } else {
        setState((current) => ({
          session: requestSession,
          items: sameSession(current.session, requestSession)
            ? current.items
            : [],
          cartId: sameSession(current.session, requestSession)
            ? current.cartId
            : null,
          status: 'error',
          error: getErrorMessage(error),
          syncError: null,
        }))
      }
      throw error
    } finally {
      coordinator.finishReconciliation(requestSession)
    }
  }, [
    coordinator,
    isCurrentSession,
    isSessionGenerationCurrent,
    logout,
    requestsBySession,
    requestTimeoutMs,
    userId,
  ])

  const refresh = useCallback(
    () => session
      ? refreshSession(session).then(() => undefined)
      : Promise.resolve(),
    [refreshSession, session],
  )

  useCommittedLayoutEffect(() => {
    coordinator.activate(session)
    return () => coordinator.deactivate(session)
  }, [coordinator, session])

  useEffect(() => {
    if (!session) {
      return
    }
    return coordinator.subscribe(session, () => {
      if (
        coordinator.isCurrentSession(session) &&
        isSessionGenerationCurrent(session.generation, session.ownershipId)
      ) {
        setMutationRevision((revision) => revision + 1)
      }
    })
  }, [coordinator, isSessionGenerationCurrent, session])

  useEffect(() => {
    if (authStatus === 'loading') {
      return
    }
    setCouponMessage(null)
    setCouponError(null)
    if (!session) {
      setState(EMPTY_STATE)
      return
    }
    void refreshSession(session).catch(() => undefined)
  }, [authStatus, coordinator, refreshSession, session])

  const runCartMutation = useCallback(
    (
      operation: CartPendingOperation,
      mutate: (authToken: string, signal: AbortSignal) => Promise<unknown>,
    ): Promise<CartOperationResult> => {
      if (
        !session ||
        !isAuthenticated ||
        !isSessionGenerationCurrent(session.generation, session.ownershipId)
      ) {
        return Promise.resolve({ status: 'blocked', reason: 'session-inactive' })
      }
      if (!sameSession(state.session, session) || state.status !== 'success') {
        return Promise.resolve({ status: 'blocked', reason: 'cart-not-ready' })
      }

      return coordinator.runMutation(session, {
        operation,
        mutate: () => withCartRequestTimeout(
          (signal) => {
            if (!isSessionGenerationCurrent(
              session.generation,
              session.ownershipId,
            )) {
              return Promise.reject(
                new Error('The cart operation belongs to an inactive session.'),
              )
            }
            return mutate(session.token, signal)
          },
          requestTimeoutMs,
        ),
        synchronize: () => refreshSession(session, 'synchronize'),
        isSessionCurrent: () =>
          isSessionGenerationCurrent(
            session.generation,
            session.ownershipId,
          ),
        isUnauthorized: (error) =>
          error instanceof ApiError && error.status === 401,
        isUncertain: (error) =>
          error instanceof CartRequestTimeoutError ||
          error instanceof NetworkError ||
          (error instanceof Error && error.name === 'AbortError'),
        onUnauthorized: () => {
          if (isCurrentSession(session)) {
            logout()
          }
        },
        onPendingChange: (pending) => {
          if (
            !coordinator.isCurrentSession(session) ||
            !isSessionGenerationCurrent(
              session.generation,
              session.ownershipId,
            )
          ) {
            return
          }
          setMutationRevision((revision) => revision + 1)
          if (pending) {
            setState((current) => sameSession(current.session, session)
              ? { ...current, syncError: null }
              : current)
          }
        },
      })
    },
    [
      coordinator,
      isAuthenticated,
      isCurrentSession,
      isSessionGenerationCurrent,
      logout,
      requestTimeoutMs,
      refreshSession,
      session,
      state.session,
      state.status,
    ],
  )

  const add = useCallback(
    (productId: string) =>
      runCartMutation(
        { kind: 'item', productId },
        (authToken, signal) => addToCart(authToken, productId, signal),
      ),
    [runCartMutation],
  )
  const update = useCallback(
    (productId: string, count: number): Promise<CartOperationResult> => {
      if (!session || !sameSession(state.session, session) || state.status !== 'success') {
        return runCartMutation(
          { kind: 'item', productId },
          (authToken, signal) =>
            updateCartItem(authToken, productId, count, signal),
        )
      }
      const item = state.items.find(
        (cartItem) => cartItem.product._id === productId,
      )
      if (!canUpdateCartQuantity(item, count)) {
        return Promise.resolve({
          status: 'failure',
          error: new Error(
            'Quantity must be a positive whole number within available stock.',
          ),
        })
      }
      return runCartMutation(
        { kind: 'item', productId },
        (authToken, signal) =>
          updateCartItem(authToken, productId, count, signal),
      )
    },
    [
      runCartMutation,
      session,
      state.items,
      state.session,
      state.status,
    ],
  )
  const remove = useCallback(
    (productId: string) =>
      runCartMutation(
        { kind: 'item', productId },
        (authToken, signal) => removeCartItem(authToken, productId, signal),
      ),
    [runCartMutation],
  )
  const clear = useCallback(
    () => runCartMutation(
      { kind: 'clear' },
      (authToken, signal) => clearCart(authToken, signal),
    ),
    [runCartMutation],
  )

  const apply = useCallback(async (couponName: string) => {
    const normalizedCoupon = couponName.trim()
    if (!normalizedCoupon) {
      return {
        status: 'failure',
        error: new Error('Enter a coupon code.'),
      } satisfies CartOperationResult
    }

    setCouponMessage(null)
    setCouponError(null)
    const result = await runCartMutation(
      { kind: 'coupon' },
      (authToken, signal) =>
        applyCoupon(authToken, normalizedCoupon, signal),
    )
    if (
      result.status === 'success' &&
      session &&
      isCurrentSession(session)
    ) {
      setCouponMessage(
        'Coupon request accepted. No verified discount amount was available to display.',
      )
    } else if (
      result.status === 'failure' &&
      session &&
      isCurrentSession(session)
    ) {
      setCouponError(getErrorMessage(result.error))
    }
    return result
  }, [isCurrentSession, runCartMutation, session])

  const clearCouponFeedback = useCallback(() => {
    setCouponMessage(null)
    setCouponError(null)
  }, [])

  const reserveCheckout = useCallback(
    <T,>(
      callbacks: CheckoutReservationRequest<T>,
    ): Promise<CheckoutReservationResult<T>> => {
      if (
        !session ||
        !isAuthenticated ||
        !isSessionGenerationCurrent(session.generation, session.ownershipId)
      ) {
        return Promise.resolve({
          status: 'blocked',
          reason: 'session-inactive',
        })
      }
      if (!sameSession(state.session, session) || state.status !== 'success') {
        return Promise.resolve({
          status: 'blocked',
          reason: 'cart-not-ready',
        })
      }

      return coordinator.reserveCheckout(session, {
        execute: () => withCartRequestTimeout(
          callbacks.execute,
          requestTimeoutMs,
        ),
        isSessionCurrent: () =>
          isSessionGenerationCurrent(session.generation, session.ownershipId),
      })
    },
    [
      coordinator,
      isAuthenticated,
      isSessionGenerationCurrent,
      requestTimeoutMs,
      session,
      state.session,
      state.status,
    ],
  )

  const pendingOperation = session
    ? coordinator.pendingOperation(session)
    : null
  const reconciliationRequired = session
    ? coordinator.requiresReconciliation(session)
    : false
  const reconciliationReason = session
    ? coordinator.reconciliationReason(session)
    : null
  const pendingIds = useMemo(
    () => new Set(
      pendingOperation?.kind === 'item'
        ? [pendingOperation.productId]
        : [],
    ),
    [pendingOperation],
  )
  const clearPending = pendingOperation?.kind === 'clear'
  const couponPending = pendingOperation?.kind === 'coupon'
  const mutationPending = pendingOperation !== null
  const items = useMemo(
    () => sameSession(state.session, session) ? state.items : [],
    [session, state.items, state.session],
  )
  const itemCount = items.reduce((sum, item) => sum + item.count, 0)
  const subtotal = items.reduce((sum, item) => sum + item.subtotal, 0)
  const visibleState = sameSession(state.session, session)

  const value = useMemo<CartContextValue>(
    () => ({
      items,
      cartId: visibleState ? state.cartId : null,
      itemCount,
      subtotal: items.every((item) => Number.isFinite(item.subtotal)) ? subtotal : null,
      total:
        couponMessage || !items.every((item) => Number.isFinite(item.subtotal))
          ? null
          : subtotal,
      loading:
        isAuthenticated &&
        (!visibleState || (state.status === 'loading' && items.length === 0)),
      error: visibleState ? state.error : null,
      syncError: visibleState ? state.syncError : null,
      mutationPending,
      reconciliationRequired,
      reconciliationReason,
      pendingIds,
      clearPending,
      couponPending,
      couponMessage,
      couponError,
      contains: (productId) => items.some((item) => item.product._id === productId),
      countFor: (productId) =>
        items.find((item) => item.product._id === productId)?.count ?? 0,
      refresh,
      add,
      update,
      remove,
      clear,
      apply,
      clearCouponFeedback,
      reserveCheckout,
    }),
    [
      items,
      state.cartId,
      itemCount,
      subtotal,
      isAuthenticated,
      visibleState,
      state.status,
      state.error,
      state.syncError,
      mutationPending,
      reconciliationRequired,
      reconciliationReason,
      pendingIds,
      clearPending,
      couponPending,
      couponMessage,
      couponError,
      refresh,
      add,
      update,
      remove,
      clear,
      apply,
      clearCouponFeedback,
      reserveCheckout,
    ],
  )

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>
}
