"use client"

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ErrorMessage } from '../components/common/ErrorMessage'
import { Loading } from '../components/common/Loading'
import { useAuth } from '../context/useAuth'
import { addAddress, deleteAddress, getAddresses } from '../services/address.service'
import { ApiError } from '../services/api'
import type { Address, AddressInput } from '../types/address'

const EMPTY_ADDRESS: AddressInput = {
  name: '',
  details: '',
  phone: '',
  city: '',
}

type AddressSession = {
  token: string | null
  generation: number
  ownershipId: string | null
}

function requestError(error: unknown): string {
  if (error instanceof ApiError) {
    return `Address request failed (HTTP ${error.status}).`
  }
  return error instanceof Error
    ? error.message
    : 'Could not complete the address request. Try again.'
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

export function AddressesPage() {
  const { sessionGeneration, sessionOwnershipId } = useAuth()
  const sessionKey = JSON.stringify([sessionGeneration, sessionOwnershipId])
  return <AddressBook key={sessionKey} />
}

function AddressBook() {
  const {
    token,
    logout,
    isAuthenticated,
    sessionGeneration,
    sessionOwnershipId,
    isSessionGenerationCurrent,
  } = useAuth()
  const [addresses, setAddresses] = useState<Address[]>([])
  const [addressesToken, setAddressesToken] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<AddressInput>(EMPTY_ADDRESS)
  const [actionPending, setActionPending] = useState<'adding' | string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const requestIdRef = useRef(0)
  const requestControllerRef = useRef<AbortController | null>(null)

  const isCurrentSession = useCallback(
    (session: AddressSession) =>
      token === session.token &&
      isSessionGenerationCurrent(
        session.generation,
        session.ownershipId ?? undefined,
      ),
    [isSessionGenerationCurrent, token],
  )

  const loadAddresses = useCallback(async () => {
    const requestSession: AddressSession = {
      token,
      generation: sessionGeneration,
      ownershipId: sessionOwnershipId,
    }
    if (!token || !isAuthenticated || !isCurrentSession(requestSession)) {
      setAddresses([])
      setAddressesToken(null)
      setLoading(false)
      setLoadError('Sign in to manage shipping addresses.')
      return
    }

    requestControllerRef.current?.abort()
    const controller = new AbortController()
    requestControllerRef.current = controller
    const requestId = ++requestIdRef.current
    setAddresses([])
    setAddressesToken(token)
    setLoading(true)
    setLoadError(null)
    try {
      const nextAddresses = await getAddresses(token, controller.signal)
      if (
        controller.signal.aborted ||
        requestId !== requestIdRef.current ||
        !isCurrentSession(requestSession)
      ) {
        return
      }
      setAddresses(nextAddresses)
      return true
    } catch (error: unknown) {
      if (
        controller.signal.aborted ||
        isAbortError(error) ||
        requestId !== requestIdRef.current ||
        !isCurrentSession(requestSession)
      ) {
        return false
      }
      if (error instanceof ApiError && error.status === 401) {
        logout()
      }
      setLoadError(requestError(error))
      throw error
    } finally {
      if (requestId === requestIdRef.current) {
        requestControllerRef.current = null
        setLoading(false)
      }
    }
  }, [
    isAuthenticated,
    isCurrentSession,
    logout,
    sessionGeneration,
    sessionOwnershipId,
    token,
  ])

  useEffect(() => {
    let active = true
    void Promise.resolve()
      .then(() => active ? loadAddresses() : undefined)
      .catch(() => undefined)
    return () => {
      active = false
      requestIdRef.current += 1
      requestControllerRef.current?.abort()
      requestControllerRef.current = null
    }
  }, [loadAddresses])

  function updateField(field: keyof AddressInput, value: string) {
    setForm((current) => ({ ...current, [field]: value }))
  }

  async function submitAddress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setActionError(null)
    setActionMessage(null)
    setConfirmDeleteId(null)

    if (!token || !isAuthenticated) {
      setActionError('Sign in before adding a shipping address.')
      return
    }

    const input: AddressInput = {
      name: form.name.trim(),
      details: form.details.trim(),
      phone: form.phone.trim(),
      city: form.city.trim(),
    }
    if (!input.name || !input.details || !input.phone || !input.city) {
      setActionError('Complete all address fields before saving.')
      return
    }

    const operationSession: AddressSession = {
      token,
      generation: sessionGeneration,
      ownershipId: sessionOwnershipId,
    }
    setActionPending('adding')
    try {
      await addAddress(token, input)
      if (!isCurrentSession(operationSession)) {
        return
      }
      setActionMessage('Address added.')
      setForm(EMPTY_ADDRESS)
      setFormOpen(false)
      try {
        await loadAddresses()
      } catch {
        setActionError('Address added, but the address list could not be refreshed.')
      }
    } catch (error: unknown) {
      if (!isCurrentSession(operationSession)) {
        return
      }
      if (error instanceof ApiError && error.status === 401) {
        logout()
      }
      setActionError(requestError(error))
    } finally {
      if (isCurrentSession(operationSession)) {
        setActionPending(null)
      }
    }
  }

  async function confirmDelete(addressId: string) {
    if (!token || !isAuthenticated) {
      setActionError('Sign in before deleting a shipping address.')
      return
    }
    const operationSession: AddressSession = {
      token,
      generation: sessionGeneration,
      ownershipId: sessionOwnershipId,
    }
    setActionError(null)
    setActionMessage(null)
    setActionPending(addressId)
    try {
      await deleteAddress(token, addressId)
      if (!isCurrentSession(operationSession)) {
        return
      }
      setActionMessage('Address deleted.')
      setConfirmDeleteId(null)
      try {
        await loadAddresses()
      } catch {
        setActionError('Address deleted, but the address list could not be refreshed.')
      }
    } catch (error: unknown) {
      if (!isCurrentSession(operationSession)) {
        return
      }
      if (error instanceof ApiError && error.status === 401) {
        logout()
      }
      setActionError(requestError(error))
    } finally {
      if (isCurrentSession(operationSession)) {
        setActionPending(null)
      }
    }
  }

  const visibleAddresses = addressesToken === token ? addresses : []
  const visibleLoadError = addressesToken === token ? loadError : null
  const visibleLoading = Boolean(token) &&
    (addressesToken !== token || loading)

  return (
    <section className="addresses-page" aria-labelledby="addresses-title">
      <header className="addresses-page__heading">
        <div>
          <p className="eyebrow">Delivery preferences</p>
          <h1 id="addresses-title">Shipping addresses</h1>
          <p className="products-page__intro">
            Add and manage the addresses available during checkout.
          </p>
        </div>
        <Link className="button button--outline" href="/checkout">
          Return to checkout
        </Link>
      </header>

      {visibleLoading ? (
        <Loading />
      ) : (
        <>
          {visibleLoadError && (
            <div className="addresses-page__state">
              <ErrorMessage message={visibleLoadError} />
              <button
                className="button button--outline"
                type="button"
                data-address-retry
                disabled={loading}
                onClick={() => void loadAddresses().catch(() => undefined)}
              >
                {loading ? 'Loading…' : 'Try again'}
              </button>
            </div>
          )}

          <section className="checkout-panel" aria-labelledby="addresses-list-title">
            <div className="checkout-panel__heading">
              <h2 id="addresses-list-title">Your addresses</h2>
              <button
                className="button button--outline"
                type="button"
                data-address-add
                onClick={() => {
                  setFormOpen((open) => !open)
                  setActionError(null)
                  setActionMessage(null)
                }}
              >
                {formOpen ? 'Cancel' : 'Add address'}
              </button>
            </div>

            {visibleAddresses.length === 0 && !visibleLoadError ? (
              <div className="addresses-empty">
                <h3>No saved addresses</h3>
                <p>Add a shipping address to use it during checkout.</p>
              </div>
            ) : (
              <div className="checkout-addresses">
                {visibleAddresses.map((address) => (
                  <article className="checkout-address" key={address._id}>
                    <div className="checkout-address__details">
                      <strong>{address.name}</strong>
                      <span>{address.details}</span>
                      <span>{address.city} · {address.phone}</span>
                      {address.postalCode && (
                        <span>Postal code: {address.postalCode}</span>
                      )}
                    </div>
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
                          data-address-delete-confirm
                          disabled={actionPending !== null}
                          onClick={() => void confirmDelete(address._id)}
                        >
                          {actionPending === address._id ? 'Deleting…' : 'Confirm'}
                        </button>
                        <button
                          className="checkout-address__cancel"
                          type="button"
                          data-address-delete-cancel
                          disabled={actionPending !== null}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          Keep address
                        </button>
                      </div>
                    ) : (
                      <button
                        className="checkout-address__delete"
                        type="button"
                        data-address-delete
                        disabled={actionPending !== null}
                        onClick={() => {
                          setActionError(null)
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

            {formOpen && (
              <form
                className="checkout-address-form"
                onSubmit={(event) => void submitAddress(event)}
              >
                <label>
                  Address name
                  <input
                    value={form.name}
                    onChange={(event) => updateField('name', event.target.value)}
                    autoComplete="off"
                    required
                  />
                </label>
                <label>
                  Address details
                  <input
                    value={form.details}
                    onChange={(event) => updateField('details', event.target.value)}
                    autoComplete="street-address"
                    required
                  />
                </label>
                <label>
                  Phone
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(event) => updateField('phone', event.target.value)}
                    autoComplete="tel"
                    required
                  />
                </label>
                <label>
                  City
                  <input
                    value={form.city}
                    onChange={(event) => updateField('city', event.target.value)}
                    autoComplete="address-level2"
                    required
                  />
                </label>
                <button
                  className="button button--solid"
                  type="submit"
                  data-address-save
                  disabled={actionPending !== null}
                >
                  {actionPending === 'adding' ? 'Saving address…' : 'Save address'}
                </button>
              </form>
            )}

            {actionError && <ErrorMessage message={actionError} />}
            {actionMessage && (
              <p
                className="checkout-feedback checkout-feedback--success"
                role="status"
              >
                {actionMessage}
              </p>
            )}
          </section>
        </>
      )}
    </section>
  )
}
