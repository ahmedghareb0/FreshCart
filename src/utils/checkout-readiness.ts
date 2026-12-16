import type { CartContextValue } from '../context/cart-context'
import type { Address } from '../types/address'

export type CheckoutReadinessCart = Pick<
  CartContextValue,
  | 'loading'
  | 'error'
  | 'syncError'
  | 'cartId'
  | 'items'
  | 'mutationPending'
  | 'reconciliationRequired'
>

export function getCheckoutReadinessError({
  isAuthenticated,
  hasToken,
  hasStableUserIdentity,
  isSessionCurrent,
  cart,
  selectedAddress,
}: {
  isAuthenticated: boolean
  hasToken: boolean
  hasStableUserIdentity: boolean
  isSessionCurrent: boolean
  cart: CheckoutReadinessCart
  selectedAddress: Address | null
}): string | null {
  if (cart.loading) {
    return 'The cart is still loading. Wait for it to finish before placing the order.'
  }
  if (cart.error) {
    return 'The cart could not be loaded. Retry loading it before placing the order.'
  }
  if (cart.syncError) {
    return 'The cart could not be synchronized after an update. Refresh it before placing the order.'
  }
  if (cart.mutationPending) {
    return 'A cart update is still in progress. Wait for it to finish before placing the order.'
  }
  if (cart.reconciliationRequired) {
    return 'The cart needs reconciliation. Refresh it successfully before placing the order.'
  }
  if (!isAuthenticated || !hasToken || !isSessionCurrent) {
    return 'Your sign-in session is not current. Sign in again before placing the order.'
  }
  if (!hasStableUserIdentity) {
    return 'Your verified account ID is unavailable. Cash checkout is disabled to prevent duplicate orders.'
  }
  if (typeof cart.cartId !== 'string' || !cart.cartId.trim()) {
    return 'The cart ID is unavailable; the order was not submitted.'
  }
  if (
    cart.items.length === 0 ||
    cart.items.some((item) => {
      const productId = item?.product?._id
      return typeof productId !== 'string' ||
        !productId.trim() ||
        !Number.isSafeInteger(item.count) ||
        item.count < 1 ||
        !Number.isFinite(item.price) ||
        item.price < 0 ||
        !Number.isFinite(item.subtotal) ||
        item.subtotal < 0 ||
        item.subtotal !== item.price * item.count
    })
  ) {
    return 'The cart must contain valid items before placing the order.'
  }
  if (!Number.isFinite(cart.items.reduce((sum, item) => sum + item.subtotal, 0))) {
    return 'The cart total is not valid. Refresh the cart before placing the order.'
  }
  if (
    !selectedAddress ||
    typeof selectedAddress._id !== 'string' ||
    !selectedAddress._id.trim() ||
    typeof selectedAddress.details !== 'string' ||
    !selectedAddress.details.trim() ||
    typeof selectedAddress.phone !== 'string' ||
    !selectedAddress.phone.trim() ||
    typeof selectedAddress.city !== 'string' ||
    !selectedAddress.city.trim()
  ) {
    return 'Choose a valid shipping address before placing the order.'
  }
  return null
}
