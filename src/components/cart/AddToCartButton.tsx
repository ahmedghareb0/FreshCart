"use client"

import { useState } from 'react'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { useAuth } from '../../context/useAuth'
import { useCart } from '../../context/useCart'
import { ApiError } from '../../services/api'

function getActionError(error: unknown): string {
  if (error instanceof ApiError) {
    return `Could not update the cart (HTTP ${error.status}).`
  }
  return error instanceof Error ? error.message : 'Could not update the cart.'
}

export function AddToCartButton({
  productId,
  placement = 'card',
}: {
  productId: string
  placement?: 'card' | 'details'
}) {
  const { status: authStatus, isAuthenticated } = useAuth()
  const cart = useCart()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState<string | null>(null)

  if (authStatus === 'loading') {
    return (
      <button className={`cart-add-button cart-add-button--${placement}`} type="button" disabled>
        Checking session…
      </button>
    )
  }

  if (!isAuthenticated) {
    return (
      <Link
        className={`cart-add-button cart-add-button--${placement} is-guest`}
        href={`/login?redirect=${encodeURIComponent(
          `${pathname}${searchParams.size ? `?${searchParams.toString()}` : ''}`,
        )}`}
      >
        Sign in to add to cart
      </Link>
    )
  }

  async function addProduct() {
    setBusy(true)
    setMessage('')
    setError(null)
    try {
      const result = await cart.add(productId)
      if (result.status === 'success') {
        setMessage(
          result.synchronizationError
            ? 'Added to cart, but the latest cart state could not be synchronized.'
            : 'Added to cart.',
        )
      } else if (result.status === 'failure') {
        setError(getActionError(result.error))
      } else if (result.status === 'uncertain') {
        setMessage(
          result.synchronizationError
            ? 'The request timed out and the cart could not be refreshed. Its outcome is unknown; do not retry yet.'
            : 'The request timed out. The cart was refreshed, but this action may or may not have completed.',
        )
      } else if (result.status === 'blocked') {
        setError(
          result.reason === 'operation-in-progress'
            ? 'Another cart operation is in progress. Please wait.'
            : result.reason === 'reconciliation-required'
              ? 'The cart must be refreshed before another change.'
            : result.reason === 'cart-not-ready'
              ? 'The cart is not ready yet. Try again after it loads.'
              : 'Your session is no longer active.',
        )
      }
    } catch (actionError: unknown) {
      setError(getActionError(actionError))
    } finally {
      setBusy(false)
    }
  }

  const isPending =
    busy ||
    cart.loading ||
    cart.mutationPending ||
    cart.reconciliationRequired
  const count = cart.countFor(productId)

  return (
    <div className={`cart-add-action cart-add-action--${placement}`}>
      <button
        className={`cart-add-button cart-add-button--${placement}`}
        type="button"
        disabled={isPending}
        onClick={() => void addProduct()}
      >
        {isPending
          ? 'Please wait…'
          : count > 0
            ? `Add to cart · ${count} in cart`
            : 'Add to cart'}
      </button>
      {(message || error) && (
        <span className={error ? 'cart-add-feedback is-error' : 'cart-add-feedback'} role={error ? 'alert' : 'status'}>
          {error ?? message}
        </span>
      )}
    </div>
  )
}
