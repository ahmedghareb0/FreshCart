"use client"

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { ErrorMessage } from '../components/common/ErrorMessage'
import { Loading } from '../components/common/Loading'
import { useCart } from '../context/useCart'
import { ApiError } from '../services/api'
import { canIncreaseCartQuantity, isValidCartQuantity } from '../utils/cart'
import type {
  CartItem,
  CartOperationResult,
} from '../context/cart-context'

const priceFormatter = new Intl.NumberFormat('en-EG', {
  maximumFractionDigits: 2,
})

function formatPrice(value: number): string {
  return `${priceFormatter.format(value)} EGP`
}

function requestError(error: unknown): string {
  if (error instanceof ApiError) {
    return `Cart request failed (HTTP ${error.status}).`
  }
  return error instanceof Error ? error.message : 'The cart request failed.'
}

type CartActionFeedback = {
  message: string
  uncertain: boolean
}

function operationFeedback(
  result: CartOperationResult,
): CartActionFeedback | null {
  if (result.status === 'uncertain') {
    return {
      message: result.synchronizationError
        ? 'The request timed out and the cart could not be refreshed. Its outcome is unknown; do not retry yet.'
        : 'The request timed out. The cart was refreshed, but this action may or may not have completed.',
      uncertain: true,
    }
  }
  if (result.status === 'blocked') {
    if (result.reason === 'operation-in-progress') {
      return {
        message: 'Another cart operation is in progress. Please wait.',
        uncertain: false,
      }
    }
    if (result.reason === 'reconciliation-required') {
      return {
        message: 'The cart must be refreshed before another change.',
        uncertain: false,
      }
    }
    if (result.reason === 'cart-not-ready') {
      return {
        message: 'The cart is not ready yet. Try again after it loads.',
        uncertain: false,
      }
    }
    return {
      message: 'Your session is no longer active.',
      uncertain: false,
    }
  }
  return result.status === 'failure'
    ? { message: requestError(result.error), uncertain: false }
    : null
}

function CartLine({ item }: { item: CartItem }) {
  const cart = useCart()
  const product = item.product
  const pending = cart.mutationPending || cart.reconciliationRequired
  const [feedback, setFeedback] = useState<CartActionFeedback | null>(null)

  async function updateCount(count: number) {
    if (!isValidCartQuantity(count)) {
      return
    }
    setFeedback(null)
    try {
      const result = await cart.update(product._id, count)
      setFeedback(operationFeedback(result))
    } catch (cause: unknown) {
      setFeedback({ message: requestError(cause), uncertain: false })
    }
  }

  async function remove() {
    setFeedback(null)
    try {
      const result = await cart.remove(product._id)
      setFeedback(operationFeedback(result))
    } catch (cause: unknown) {
      setFeedback({ message: requestError(cause), uncertain: false })
    }
  }

  return (
    <article className="cart-line">
      <Link
        className="cart-line__image"
        href={`/products/${encodeURIComponent(product._id)}`}
        aria-label={`View ${product.title}`}
      >
        <img src={product.imageCover} alt={product.title} />
      </Link>
      <div className="cart-line__details">
        <p className="cart-line__category">{product.category.name}</p>
        <h2><Link href={`/products/${encodeURIComponent(product._id)}`}>{product.title}</Link></h2>
        <p className="cart-line__price">{formatPrice(item.price)} <span>each</span></p>
        <div className="cart-line__controls">
          <div className="quantity-control" aria-label={`Quantity for ${product.title}`}>
            <button
              type="button"
              aria-label={`Decrease ${product.title} quantity`}
              disabled={pending || item.count <= 1}
              onClick={() => void updateCount(item.count - 1)}
            >
              −
            </button>
            <output aria-label="Quantity">{item.count}</output>
            <button
              type="button"
              aria-label={`Increase ${product.title} quantity`}
              disabled={pending || !canIncreaseCartQuantity(item.count, product.quantity)}
              onClick={() => void updateCount(item.count + 1)}
            >
              +
            </button>
          </div>
          <button className="cart-line__remove" type="button" disabled={pending} onClick={() => void remove()}>
            Remove
          </button>
        </div>
        {feedback && (
          <p
            className={feedback.uncertain ? 'cart-page__sync-warning' : 'cart-line__error'}
            role={feedback.uncertain ? 'status' : 'alert'}
          >
            {feedback.message}
          </p>
        )}
      </div>
      <p className="cart-line__subtotal" aria-label={`Item subtotal ${formatPrice(item.subtotal)}`}>
        {formatPrice(item.subtotal)}
      </p>
    </article>
  )
}

export function CartPage() {
  const cart = useCart()
  const [couponName, setCouponName] = useState('')
  const [actionFeedback, setActionFeedback] =
    useState<CartActionFeedback | null>(null)
  const [clearFeedback, setClearFeedback] =
    useState<CartActionFeedback | null>(null)

  async function submitCoupon(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setActionFeedback(null)
    cart.clearCouponFeedback()
    try {
      const result = await cart.apply(couponName)
      setActionFeedback(operationFeedback(result))
    } catch (error: unknown) {
      setActionFeedback({ message: requestError(error), uncertain: false })
    }
  }

  async function clearAll() {
    if (
      cart.items.length === 0 ||
      cart.mutationPending ||
      cart.reconciliationRequired
    ) {
      return
    }
    if (!window.confirm('Clear every item from your cart?')) {
      return
    }
    setClearFeedback(null)
    try {
      const result = await cart.clear()
      setClearFeedback(operationFeedback(result))
    } catch (error: unknown) {
      setClearFeedback({ message: requestError(error), uncertain: false })
    }
  }

  return (
    <section className="cart-page" aria-labelledby="cart-title">
      <header className="cart-page__heading">
        <div>
          <p className="eyebrow">Your FreshCart bag</p>
          <h1 id="cart-title">Shopping cart</h1>
          {!cart.loading && !cart.error && (
            <p className="products-page__intro">
              {cart.itemCount} {cart.itemCount === 1 ? 'item' : 'items'} in your cart.
            </p>
          )}
        </div>
        {cart.items.length > 0 && (
          <button
            className="button button--outline"
            type="button"
            disabled={cart.mutationPending || cart.reconciliationRequired}
            onClick={() => void clearAll()}
          >
            {cart.clearPending ? 'Clearing…' : 'Clear cart'}
          </button>
        )}
      </header>

      {clearFeedback && (
        <p
          className={
            clearFeedback.uncertain
              ? 'cart-page__sync-warning'
              : 'cart-coupon__error'
          }
          role={clearFeedback.uncertain ? 'status' : 'alert'}
        >
          {clearFeedback.message}
        </p>
      )}
      {(cart.syncError || cart.reconciliationRequired) && (
        <div
          className="cart-page__sync-warning"
          role={cart.reconciliationRequired ? 'alert' : 'status'}
        >
          <p>
            {cart.reconciliationRequired
              ? cart.reconciliationReason === 'uncertain-write'
                ? 'A cart write timed out or lost its response. Its outcome is uncertain; a safe refresh is required before making another change.'
                : 'A cart write completed after its session changed. Refresh the cart before making another change.'
              : 'The latest cart state could not be synchronized. Displayed values are the last confirmed snapshot.'}
          </p>
          <button
            className="button button--outline"
            type="button"
            disabled={cart.loading || cart.mutationPending}
            onClick={() => void cart.refresh().catch(() => undefined)}
          >
            Retry synchronization
          </button>
        </div>
      )}

      {cart.error ? (
        <div className="cart-page__state">
          <ErrorMessage message={cart.error} />
          {!cart.reconciliationRequired && (
            <button
              className="button button--outline"
              type="button"
              disabled={cart.loading}
              onClick={() => void cart.refresh().catch(() => undefined)}
            >
              {cart.loading ? 'Loading…' : 'Try again'}
            </button>
          )}
        </div>
      ) : cart.loading ? (
        <Loading />
      ) : cart.items.length === 0 ? (
        <div className="cart-empty">
          <span className="cart-empty__icon" aria-hidden="true">🛒</span>
          <h2>Your cart is empty</h2>
          <p>Browse the catalog and add something you love.</p>
          <Link className="button button--solid" href="/products">
            Continue shopping
          </Link>
        </div>
      ) : (
        <>
          <div className="cart-layout">
            <div className="cart-lines" aria-label="Cart items">
              {cart.items.map((item) => (
                <CartLine key={item.product._id} item={item} />
              ))}
            </div>
            <aside className="cart-summary" aria-label="Cart summary">
              <h2>Order summary</h2>
              <div className="cart-summary__row">
                <span>Subtotal ({cart.itemCount} items)</span>
                <strong>{cart.subtotal === null ? 'Unavailable' : formatPrice(cart.subtotal)}</strong>
              </div>
              {actionFeedback && (
                <p
                  className={
                    actionFeedback.uncertain
                      ? 'cart-page__sync-warning'
                      : 'cart-coupon__error'
                  }
                  role={actionFeedback.uncertain ? 'status' : 'alert'}
                >
                  {actionFeedback.message}
                </p>
              )}
              {cart.couponMessage && <p className="cart-coupon__success" role="status">{cart.couponMessage}</p>}
              {cart.couponError && (
                <p className="cart-coupon__error" role="alert">{cart.couponError}</p>
              )}
              <form className="cart-coupon" onSubmit={(event) => void submitCoupon(event)}>
                <label htmlFor="cart-coupon-code">Coupon code</label>
                <div>
                  <input
                    id="cart-coupon-code"
                    value={couponName}
                    onChange={(event) => setCouponName(event.target.value)}
                    autoComplete="off"
                    required
                  />
                  <button
                    className="button button--outline"
                    type="submit"
                    disabled={
                      cart.mutationPending ||
                      cart.reconciliationRequired ||
                      cart.loading
                    }
                  >
                    {cart.couponPending ? 'Applying…' : 'Apply'}
                  </button>
                </div>
              </form>
              <div className="cart-summary__total">
                <span>{cart.total === null ? 'Total unavailable' : 'Estimated total'}</span>
                <strong>{cart.total === null ? 'Provided by server at checkout' : formatPrice(cart.total)}</strong>
              </div>
              <p className="cart-summary__note">
                Totals are calculated from the validated product prices and quantities. Tax, shipping, and coupon adjustments are not estimated here.
              </p>
              <Link className="button button--solid cart-summary__continue" href="/products">
                Continue shopping
              </Link>
              <Link className="button button--outline cart-summary__checkout" href="/checkout">
                Proceed to checkout
              </Link>
            </aside>
          </div>
        </>
      )}
    </section>
  )
}
