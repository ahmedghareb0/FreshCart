"use client"

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react'
import Link from 'next/link'
import { Loading } from '../components/common/Loading'
import { useAuth } from '../context/useAuth'
import { useCart } from '../context/useCart'
import { addAddress, deleteAddress, getAddresses } from '../services/address.service'
import { ApiError } from '../services/api'
import { createCashOrder } from '../services/order.service'
import type { Address, AddressInput } from '../types/address'
import type { CashOrderVersion } from '../types/order'
import {
  CashOrderSafetyError,
  getCashCartSnapshotKey,
  getCashOrderBlockReason,
  getCashOrderOutcome,
  loadCashOrderOutcome,
  markCashOrderCartRefreshFailed,
  markCashOrderOutcomeUnknown,
  markCashOrderSucceeded,
  reserveCashOrder,
  subscribeCashOrderOutcome,
} from '../utils/cash-order-outcomes'
import { getCheckoutReadinessError } from '../utils/checkout-readiness'

const priceFormatter = new Intl.NumberFormat('en-EG', {
  maximumFractionDigits: 2,
})

const EMPTY_ADDRESS: AddressInput = {
  name: '',
  details: '',
  phone: '',
  city: '',
}

type CheckoutSessionIdentity = {
  token: string | null
  generation: number
  ownershipId: string | null
}

type CashOrderState =
  | { status: 'idle' }
  | { status: 'submitting'; session: CheckoutSessionIdentity }
  | {
      status: 'succeeded'
      session: CheckoutSessionIdentity
      cartRefreshFailed: boolean
    }
  | {
      status: 'failed'
      session: CheckoutSessionIdentity
      message: string
    }
  | {
      status: 'unknown'
      session: CheckoutSessionIdentity
      message: string
    }

type ActiveCheckoutSubmission = {
  id: symbol
  session: CheckoutSessionIdentity
}

function sameCheckoutSession(
  first: CheckoutSessionIdentity,
  second: CheckoutSessionIdentity,
): boolean {
  return first.token === second.token &&
    first.generation === second.generation &&
    first.ownershipId === second.ownershipId
}

function formatPrice(value: number): string {
  return `${priceFormatter.format(value)} EGP`
}

function requestError(error: unknown): string {
  if (error instanceof ApiError) {
    return `Request failed (HTTP ${error.status}).`
  }
  return error instanceof Error ? error.message : 'The request failed.'
}

function cashOrderBlockMessage(
  reason: ReturnType<typeof getCashOrderBlockReason>,
): string | null {
  switch (reason) {
    case 'user-identity-unavailable':
      return 'Your verified account ID is unavailable. Cash checkout is disabled to prevent duplicate orders.'
    case 'outcome-pending':
      return 'A previous Cash Order attempt is still pending. Its result has not been confirmed; do not retry until the server can verify it.'
    case 'outcome-succeeded':
      return 'A previous Cash Order received a successful HTTP response. Another Cash Order is blocked until its result is verified with the server.'
    case 'outcome-unknown':
      return 'A previous Cash Order has an unknown outcome. It cannot be retried safely until the server confirms its result.'
    case 'registry-unavailable':
      return 'Cash checkout is disabled because its persistent safety record or cross-tab lock could not be verified.'
    default:
      return null
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function addressInput(address: Address): AddressInput {
  return {
    name: address.name,
    details: address.details,
    phone: address.phone,
    city: address.city,
  }
}

export function CheckoutPage() {
  const {
    token,
    userId,
    logout,
    isAuthenticated,
    sessionGeneration,
    sessionOwnershipId,
    isSessionGenerationCurrent,
  } = useAuth()
  const cart = useCart()
  const subscribeCashOutcome = useCallback(
    (listener: () => void) => subscribeCashOrderOutcome(userId, listener),
    [userId],
  )
  const getCashOutcomeSnapshot = useCallback(
    () => getCashOrderOutcome(userId),
    [userId],
  )
  const cashOrderOutcome = useSyncExternalStore(
    subscribeCashOutcome,
    getCashOutcomeSnapshot,
    getCashOutcomeSnapshot,
  )
  const [cashOutcomeLoad, setCashOutcomeLoad] = useState<{
    userId: string | null
    status: 'loading' | 'ready' | 'error'
  }>({ userId: null, status: 'loading' })
  const cashOutcomeReady = !userId ||
    (cashOutcomeLoad.userId === userId && cashOutcomeLoad.status === 'ready')
  useEffect(() => {
    let active = true
    if (!userId) {
      return () => {
        active = false
      }
    }
    void loadCashOrderOutcome(userId).then((result) => {
      if (active) {
        setCashOutcomeLoad({
          userId,
          status: result.status === 'ready' ? 'ready' : 'error',
        })
      }
    })
    return () => {
      active = false
    }
  }, [userId])
  const cashOrderBlockReason = getCashOrderBlockReason(userId)
  const [addresses, setAddresses] = useState<Address[]>([])
  const [addressesToken, setAddressesToken] = useState<string | null>(null)
  const [addressesLoading, setAddressesLoading] = useState(true)
  const [addressesError, setAddressesError] = useState<string | null>(null)
  const [selectedAddressId, setSelectedAddressId] = useState('')
  const [addressFormOpen, setAddressFormOpen] = useState(false)
  const [addressForm, setAddressForm] = useState<AddressInput>(EMPTY_ADDRESS)
  const [addressPending, setAddressPending] = useState(false)
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [addressActionError, setAddressActionError] = useState<string | null>(null)
  const [addressActionMessage, setAddressActionMessage] = useState<string | null>(null)
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'online'>('cash')
  const [cashVersion, setCashVersion] = useState<CashOrderVersion>('v1')
  const [orderPostalCode, setOrderPostalCode] = useState('')
  const [cashOrderState, setCashOrderState] = useState<CashOrderState>({
    status: 'idle',
  })
  const addressRequestIdRef = useRef(0)
  const addressControllerRef = useRef<AbortController | null>(null)
  const currentTokenRef = useRef(token)
  const activeCheckoutSubmissionRef =
    useRef<ActiveCheckoutSubmission | null>(null)

  useEffect(() => {
    currentTokenRef.current = token
  }, [token])

  const refreshAddresses = useCallback(async () => {
    const requestToken = token
    if (currentTokenRef.current !== requestToken) {
      return
    }
    addressControllerRef.current?.abort()
    const requestId = ++addressRequestIdRef.current

    if (!requestToken) {
      addressControllerRef.current = null
      setAddressesToken(null)
      setAddressesLoading(false)
      setAddresses([])
      setSelectedAddressId('')
      setAddressesError(null)
      return
    }

    const controller = new AbortController()
    addressControllerRef.current = controller
    setAddressesToken(requestToken)
    setAddresses([])
    setSelectedAddressId('')
    setAddressesLoading(true)
    setAddressesError(null)
    try {
      const nextAddresses = await getAddresses(requestToken, controller.signal)
      if (
        controller.signal.aborted ||
        requestId !== addressRequestIdRef.current ||
        currentTokenRef.current !== requestToken
      ) {
        return
      }
      setAddresses(nextAddresses)
      setSelectedAddressId(nextAddresses[0]?._id ?? '')
      setOrderPostalCode(nextAddresses[0]?.postalCode ?? '')
      setAddressFormOpen(nextAddresses.length === 0)
    } catch (error: unknown) {
      if (
        controller.signal.aborted ||
        isAbortError(error) ||
        requestId !== addressRequestIdRef.current ||
        currentTokenRef.current !== requestToken
      ) {
        return
      }
      if (error instanceof ApiError && error.status === 401) {
        logout()
      }
      setAddressesError(requestError(error))
      throw error
    } finally {
      if (requestId === addressRequestIdRef.current) {
        addressControllerRef.current = null
        setAddressesLoading(false)
      }
    }
  }, [logout, token])

  useEffect(() => {
    let active = true
    void Promise.resolve()
      .then(() => active ? refreshAddresses() : undefined)
      .catch(() => undefined)
    return () => {
      active = false
      addressRequestIdRef.current += 1
      addressControllerRef.current?.abort()
      addressControllerRef.current = null
    }
  }, [refreshAddresses])

  const selectedAddress = useMemo(
    () => addressesToken === token
      ? addresses.find((address) => address._id === selectedAddressId) ?? null
      : null,
    [addresses, addressesToken, selectedAddressId, token],
  )

  function updateAddressForm(field: keyof AddressInput, value: string) {
    setAddressForm((current) => ({ ...current, [field]: value }))
  }

  async function submitAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAddressActionError(null)
    setAddressActionMessage(null)
    if (!token) {
      setAddressActionError('Sign in before managing shipping addresses.')
      return
    }

    const input: AddressInput = {
      name: addressForm.name.trim(),
      details: addressForm.details.trim(),
      phone: addressForm.phone.trim(),
      city: addressForm.city.trim(),
    }
    if (!input.name || !input.details || !input.phone || !input.city) {
      setAddressActionError('Complete the required address fields.')
      return
    }

    setAddressPending(true)
    try {
      await addAddress(token, input)
      setAddressActionMessage('Address added.')
      setAddressForm(EMPTY_ADDRESS)
      setAddressFormOpen(false)
      try {
        await refreshAddresses()
      } catch {
        setAddressActionError('Address added, but the address list could not be refreshed.')
      }
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        logout()
      }
      setAddressActionError(requestError(error))
    } finally {
      setAddressPending(false)
    }
  }

  async function removeAddress(addressId: string) {
    if (!token) {
      setAddressActionError('Sign in before managing shipping addresses.')
      return
    }
    setAddressActionError(null)
    setAddressActionMessage(null)
    setPendingDeleteId(addressId)
    try {
      await deleteAddress(token, addressId)
      setAddressActionMessage('Address deleted.')
      try {
        await refreshAddresses()
      } catch {
        setAddressActionError('Address deleted, but the address list could not be refreshed.')
      }
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        logout()
      }
      setAddressActionError(requestError(error))
    } finally {
      setPendingDeleteId(null)
      setConfirmDeleteId(null)
    }
  }

  async function submitOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const operationSession: CheckoutSessionIdentity = {
      token,
      generation: sessionGeneration,
      ownershipId: sessionOwnershipId,
    }
    const isCurrentOperation = () =>
      token === operationSession.token &&
      isSessionGenerationCurrent(
        operationSession.generation,
        operationSession.ownershipId ?? undefined,
      )

    const activeSubmission = activeCheckoutSubmissionRef.current
    if (
      activeSubmission &&
      activeSubmission.session.token === operationSession.token &&
      isSessionGenerationCurrent(
        activeSubmission.session.generation,
        activeSubmission.session.ownershipId ?? undefined,
      )
    ) {
      return
    }

    if (paymentMethod === 'online') {
      setCashOrderState({
        status: 'failed',
        session: operationSession,
        message: 'Online checkout is unavailable until the server payment-session response is verified.',
      })
      return
    }

    const readinessError = getCheckoutReadinessError({
      isAuthenticated,
      hasToken: Boolean(token?.trim()),
      hasStableUserIdentity: Boolean(userId?.trim()),
      isSessionCurrent: isCurrentOperation(),
      cart,
      selectedAddress,
    })
    if (readinessError) {
      setCashOrderState({
        status: 'failed',
        session: operationSession,
        message: readinessError,
      })
      return
    }

    if (!token || !cart.cartId || !selectedAddress) {
      setCashOrderState({
        status: 'failed',
        session: operationSession,
        message: 'The cart, sign-in session, or shipping address changed before the order could be submitted.',
      })
      return
    }

    const postalCode = orderPostalCode.trim() || selectedAddress.postalCode?.trim()
    if (cashVersion === 'v2' && !postalCode) {
      setCashOrderState({
        status: 'failed',
        session: operationSession,
        message: 'Cash v2 requires a postal code.',
      })
      return
    }

    const snapshotKey = getCashCartSnapshotKey({
      cartId: cart.cartId,
      items: cart.items,
    })
    const requestToken = token
    const requestCartId = cart.cartId
    const requestAddress = selectedAddress

    const attemptId = Symbol('checkout-submit')
    activeCheckoutSubmissionRef.current = {
      id: attemptId,
      session: operationSession,
    }
    setCashOrderState({ status: 'submitting', session: operationSession })

    const cashAttemptIdRef: { current: string | null } = { current: null }
    let cashRequestStarted = false
    let cashHttpSucceeded = false
    try {
      const reservation = await cart.reserveCheckout({
        execute: async (signal) => {
          if (signal.aborted || !isCurrentOperation() || !isAuthenticated) {
            return Promise.reject(
              new Error('The checkout belongs to an inactive authentication session.'),
            )
          }
          const cashOutcomeReservation = await reserveCashOrder(
            userId,
            snapshotKey,
          )
          if (cashOutcomeReservation.status === 'blocked') {
            throw new CashOrderSafetyError(cashOutcomeReservation.reason)
          }
          cashAttemptIdRef.current = cashOutcomeReservation.attemptId
          if (
            signal.aborted ||
            !isCurrentOperation() ||
            !isAuthenticated
          ) {
            throw new Error(
              'The checkout belongs to an inactive authentication session.',
            )
          }
          cashRequestStarted = true
          const result = await createCashOrder(
            requestToken,
            requestCartId,
            {
              ...addressInput(requestAddress),
              ...(postalCode ? { postalCode } : {}),
            },
            cashVersion,
            signal,
          )
          cashHttpSucceeded = true
          await markCashOrderSucceeded(
            userId,
            cashOutcomeReservation.attemptId,
          )
          return result
        },
      })

      if (!isCurrentOperation()) {
        return
      }
      if (reservation.status === 'stale') {
        return
      }
      if (reservation.status === 'blocked') {
        const messages = {
          'session-inactive': 'Your sign-in session changed; the order was not submitted.',
          'cart-not-ready': 'The cart is no longer ready. Refresh it before placing the order.',
          'operation-in-progress': 'A cart update or another checkout is already in progress.',
          'reconciliation-required': 'The cart needs reconciliation before placing the order.',
        } as const
        setCashOrderState({
          status: 'failed',
          session: operationSession,
          message: messages[reservation.reason],
        })
        return
      }

      setCashOrderState({
        status: 'succeeded',
        session: operationSession,
        cartRefreshFailed: false,
      })
      let cartRefreshFailed = false
      try {
        await cart.refresh()
      } catch {
        cartRefreshFailed = true
      }
      if (cashAttemptIdRef.current) {
        if (cartRefreshFailed) {
          await markCashOrderCartRefreshFailed(
            userId,
            cashAttemptIdRef.current,
          )
        }
      }
      if (isCurrentOperation()) {
        setCashOrderState({
          status: 'succeeded',
          session: operationSession,
          cartRefreshFailed,
        })
      }
    } catch (error: unknown) {
      if (
        cashAttemptIdRef.current &&
        cashRequestStarted &&
        !cashHttpSucceeded
      ) {
        await markCashOrderOutcomeUnknown(
          userId,
          cashAttemptIdRef.current,
        )
      }
      if (!isCurrentOperation()) {
        return
      }
      if (cashHttpSucceeded) {
        setCashOrderState({
          status: 'succeeded',
          session: operationSession,
          cartRefreshFailed: false,
        })
        return
      }
      if (error instanceof CashOrderSafetyError) {
        setCashOrderState({
          status: 'failed',
          session: operationSession,
          message: cashOrderBlockMessage(error.reason) ??
            'Cash checkout is blocked by its persistent safety record.',
        })
        return
      }
      if (error instanceof ApiError && error.status === 401) {
        logout()
        return
      }
      if (cashRequestStarted) {
        setCashOrderState({
          status: 'unknown',
          session: operationSession,
          message: 'The Cash Order request result could not be confirmed. It will not be retried until the server verifies the result.',
        })
        return
      }
      setCashOrderState({
        status: 'failed',
        session: operationSession,
        message: requestError(error),
      })
    } finally {
      if (activeCheckoutSubmissionRef.current?.id === attemptId) {
        activeCheckoutSubmissionRef.current = null
      }
    }
  }

  const currentSessionIdentity: CheckoutSessionIdentity = {
    token,
    generation: sessionGeneration,
    ownershipId: sessionOwnershipId,
  }
  const visibleCashOrderState =
    cashOrderState.status !== 'idle' &&
    sameCheckoutSession(cashOrderState.session, currentSessionIdentity)
      ? cashOrderState
      : { status: 'idle' as const }
  const checkoutReadinessError = getCheckoutReadinessError({
    isAuthenticated,
    hasToken: Boolean(token?.trim()),
    hasStableUserIdentity: Boolean(userId?.trim()),
    isSessionCurrent:
      isAuthenticated &&
      Boolean(token) &&
      isSessionGenerationCurrent(
        sessionGeneration,
        sessionOwnershipId ?? undefined,
      ),
    cart,
    selectedAddress,
  })

  const visibleAddresses = addressesToken === token ? addresses : []
  const visibleAddressesError = addressesToken === token ? addressesError : null
  const visibleAddressesLoading = Boolean(token) &&
    (addressesToken !== token || addressesLoading)

  if (cart.loading || visibleAddressesLoading) {
    return <Loading />
  }

  return (
    <section className="checkout-page" aria-labelledby="checkout-title">
      <header className="checkout-page__heading">
        <div>
          <p className="eyebrow">Almost there</p>
          <h1 id="checkout-title">Checkout</h1>
          <p className="products-page__intro">Review your cart and delivery details.</p>
        </div>
        <Link className="button button--outline" href="/cart">Back to cart</Link>
      </header>

      {visibleAddressesError && (
        <div className="checkout-feedback checkout-feedback--error" role="alert">
          <p>{visibleAddressesError}</p>
          <button
            className="button button--outline"
            type="button"
            onClick={() => void refreshAddresses().catch(() => undefined)}
          >
            Try loading addresses again
          </button>
        </div>
      )}
      {cart.error && (
        <div className="checkout-feedback checkout-feedback--error" role="alert">
          <p>{cart.error}</p>
          <button
            className="button button--outline"
            type="button"
            onClick={() => void cart.refresh().catch(() => undefined)}
          >
            Try loading the cart again
          </button>
        </div>
      )}

      <div className="checkout-layout">
        <div className="checkout-main">
          <section className="checkout-panel" aria-labelledby="checkout-address-title">
            <div className="checkout-panel__heading">
              <h2 id="checkout-address-title">Shipping address</h2>
              <div className="checkout-address__actions">
                <Link className="button button--outline" href="/addresses">
                  Manage addresses
                </Link>
                <button
                  className="button button--outline"
                  type="button"
                  onClick={() => {
                    setAddressFormOpen((open) => !open)
                    setAddressActionError(null)
                    setAddressActionMessage(null)
                  }}
                >
                  {addressFormOpen ? 'Cancel' : 'Add address'}
                </button>
              </div>
            </div>

            {visibleAddresses.length === 0 && !visibleAddressesError ? (
              <p className="checkout-muted">Add an address to continue.</p>
            ) : (
              <div className="checkout-addresses">
                {visibleAddresses.map((address) => (
                  <article className="checkout-address" key={address._id}>
                    <label className="checkout-address__select">
                      <input
                        type="radio"
                        name="shipping-address"
                        value={address._id}
                        checked={selectedAddressId === address._id}
                        onChange={() => {
                          setSelectedAddressId(address._id)
                          setOrderPostalCode(address.postalCode ?? '')
                        }}
                      />
                      <span>
                        <strong>{address.name}</strong>
                        <span>{address.details}</span>
                        <span>{address.city} · {address.phone}</span>
                        {address.postalCode && <span>Postal code: {address.postalCode}</span>}
                      </span>
                    </label>
                    {confirmDeleteId === address._id ? (
                      <div
                        className="checkout-address__confirmation"
                        role="group"
                        aria-label={`Confirm deleting ${address.name}`}
                      >
                        <span>Delete this address?</span>
                        <button
                          className="checkout-address__delete"
                          type="button"
                          disabled={pendingDeleteId !== null}
                          onClick={() => void removeAddress(address._id)}
                        >
                          {pendingDeleteId === address._id ? 'Deleting…' : 'Confirm'}
                        </button>
                        <button
                          className="checkout-address__cancel"
                          type="button"
                          disabled={pendingDeleteId !== null}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Keep address
                        </button>
                      </div>
                    ) : (
                      <button
                        className="checkout-address__delete"
                        type="button"
                        disabled={pendingDeleteId !== null}
                        onClick={() => {
                          setAddressActionError(null)
                          setConfirmDeleteId(address._id)
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </article>
                ))}
              </div>
            )}

            {addressFormOpen && (
              <form className="checkout-address-form" onSubmit={(event) => void submitAddress(event)}>
                <label>
                  Address name
                  <input
                    value={addressForm.name}
                    onChange={(event) => updateAddressForm('name', event.target.value)}
                    autoComplete="off"
                    required
                  />
                </label>
                <label>
                  Address details
                  <input
                    value={addressForm.details}
                    onChange={(event) => updateAddressForm('details', event.target.value)}
                    autoComplete="street-address"
                    required
                  />
                </label>
                <label>
                  Phone
                  <input
                    type="tel"
                    value={addressForm.phone}
                    onChange={(event) => updateAddressForm('phone', event.target.value)}
                    autoComplete="tel"
                    required
                  />
                </label>
                <label>
                  City
                  <input
                    value={addressForm.city}
                    onChange={(event) => updateAddressForm('city', event.target.value)}
                    autoComplete="address-level2"
                    required
                  />
                </label>
                <button className="button button--solid" type="submit" disabled={addressPending}>
                  {addressPending ? 'Saving address…' : 'Save address'}
                </button>
              </form>
            )}
            {addressActionError && (
              <p className="checkout-feedback checkout-feedback--error" role="alert">
                {addressActionError}
              </p>
            )}
            {addressActionMessage && (
              <p className="checkout-feedback checkout-feedback--success" role="status">
                {addressActionMessage}
              </p>
            )}
          </section>

          <form className="checkout-panel checkout-order-form" onSubmit={(event) => void submitOrder(event)}>
            <h2>Payment method</h2>
            <label className="checkout-choice">
              <input
                type="radio"
                name="payment-method"
                value="cash"
                checked={paymentMethod === 'cash'}
                onChange={() => setPaymentMethod('cash')}
              />
              <span>Cash on delivery</span>
            </label>
            <label className="checkout-choice">
              <input
                type="radio"
                name="payment-method"
                value="online"
                checked={paymentMethod === 'online'}
                onChange={() => setPaymentMethod('online')}
              />
              <span>Online payment</span>
            </label>
            {paymentMethod === 'online' ? (
              <p className="checkout-feedback checkout-feedback--notice" role="status">
                Online checkout is not ready: the Checkout Session response has not been
                verified, so no payment link will be trusted or opened.
              </p>
            ) : (
              <label className="checkout-field">
                Cash API version
                <select
                  value={cashVersion}
                  onChange={(event) =>
                    setCashVersion(event.currentTarget.value === 'v2' ? 'v2' : 'v1')
                  }
                >
                  <option value="v1">Cash v1 (details, phone, city)</option>
                  <option value="v2">Cash v2 (includes postal code)</option>
                </select>
              </label>
            )}
            {paymentMethod === 'cash' && cashVersion === 'v2' && (
              <label className="checkout-field">
                Postal code
                <input
                  value={orderPostalCode}
                  onChange={(event) => setOrderPostalCode(event.target.value)}
                  autoComplete="postal-code"
                  required
                />
              </label>
            )}
            {paymentMethod === 'cash' &&
              checkoutReadinessError &&
              visibleCashOrderState.status === 'idle' && (
                <p className="checkout-feedback checkout-feedback--error" role="alert">
                  {checkoutReadinessError}
                </p>
              )}
            {paymentMethod === 'cash' && !cashOutcomeReady && (
              <p
                className="checkout-feedback checkout-feedback--notice"
                role="status"
              >
                {cashOutcomeLoad.userId === userId &&
                cashOutcomeLoad.status === 'error'
                  ? cashOrderBlockMessage('registry-unavailable')
                  : 'Checking the persistent Cash Order safety record before enabling checkout.'}
              </p>
            )}
            {visibleCashOrderState.status === 'submitting' && (
              <p className="checkout-feedback checkout-feedback--notice" role="status">
                Checkout is in progress. Do not submit the order again.
              </p>
            )}
            {visibleCashOrderState.status === 'failed' && (
              <p className="checkout-feedback checkout-feedback--error" role="alert">
                {visibleCashOrderState.message}
              </p>
            )}
            {paymentMethod === 'cash' && cashOrderBlockReason && (
              <div className="checkout-feedback checkout-feedback--notice" role="alert">
                <p>{cashOrderBlockMessage(cashOrderBlockReason)}</p>
              </div>
            )}
            {visibleCashOrderState.status === 'unknown' &&
              cashOrderOutcome?.status !== 'unknown' && (
                <p className="checkout-feedback checkout-feedback--notice" role="alert">
                  {visibleCashOrderState.message}
                </p>
              )}
            {visibleCashOrderState.status === 'succeeded' && (
              <>
                <p className="checkout-feedback checkout-feedback--success" role="status">
                  The Cash Order request received a successful HTTP response.
                </p>
                {visibleCashOrderState.cartRefreshFailed && (
                  <p className="checkout-feedback checkout-feedback--notice" role="status">
                    The order request succeeded, but the cart could not be refreshed. It was not resubmitted.
                  </p>
                )}
              </>
            )}
            {visibleCashOrderState.status !== 'succeeded' &&
              cashOrderOutcome?.status === 'succeeded' &&
              (
                <p className="checkout-feedback checkout-feedback--success" role="status">
                  The previous Cash Order received a successful HTTP response. No order details were returned or inferred; another Cash Order remains blocked pending server verification.
                </p>
              )}
            {cashOrderOutcome?.status === 'succeeded' &&
              cashOrderOutcome.cartRefreshFailed && (
                <p className="checkout-feedback checkout-feedback--notice" role="status">
                  A previous Cash Order succeeded, but its cart refresh failed. It was not resubmitted.
                </p>
              )}
            <button
              className="button button--solid checkout-submit"
              type="submit"
              disabled={
                visibleCashOrderState.status === 'submitting' ||
                addressPending ||
                pendingDeleteId !== null ||
                !cashOutcomeReady ||
                cashOrderBlockReason !== null ||
                paymentMethod === 'online' ||
                (paymentMethod === 'cash' && checkoutReadinessError !== null)
              }
            >
              {visibleCashOrderState.status === 'submitting'
                ? 'Submitting order…'
                : paymentMethod === 'online'
                  ? 'Online payment unavailable'
                  : 'Place cash order'}
            </button>
          </form>
        </div>

        <aside className="checkout-panel checkout-summary" aria-label="Order summary">
          <h2>Order summary</h2>
          {cart.items.length === 0 ? (
            <p className="checkout-muted">Your cart is empty.</p>
          ) : (
            <ul className="checkout-summary__items">
              {cart.items.map((item) => (
                <li key={item.product._id}>
                  <span>{item.product.title} × {item.count}</span>
                  <strong>{formatPrice(item.subtotal)}</strong>
                </li>
              ))}
            </ul>
          )}
          <div className="checkout-summary__total">
            <span>Current cart total</span>
            <strong>{cart.total === null ? 'Unavailable' : formatPrice(cart.total)}</strong>
          </div>
          <p className="checkout-muted">
            Final charges and any shipping or tax are determined by the server.
          </p>
        </aside>
      </div>
    </section>
  )
}
