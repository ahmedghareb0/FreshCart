import { createContext } from 'react'
import type { CartItem } from '../types/cart'
import type {
  CheckoutReservationResult,
  CartReconciliationReason,
  CartOperationResult,
} from '../utils/cart-concurrency'

export type CheckoutReservationRequest<T> = {
  execute: (signal: AbortSignal) => Promise<T>
}

export type { CartItem } from '../types/cart'
export type {
  CheckoutBlockReason,
  CheckoutReservationResult,
  CartOperationResult,
  CartReconciliationReason,
} from '../utils/cart-concurrency'

export type CartContextValue = {
  items: CartItem[]
  cartId: string | null
  itemCount: number
  subtotal: number | null
  total: number | null
  loading: boolean
  error: string | null
  syncError: string | null
  mutationPending: boolean
  reconciliationRequired: boolean
  reconciliationReason: CartReconciliationReason | null
  pendingIds: ReadonlySet<string>
  clearPending: boolean
  couponPending: boolean
  couponMessage: string | null
  couponError: string | null
  contains: (productId: string) => boolean
  countFor: (productId: string) => number
  refresh: () => Promise<void>
  add: (productId: string) => Promise<CartOperationResult>
  update: (productId: string, count: number) => Promise<CartOperationResult>
  remove: (productId: string) => Promise<CartOperationResult>
  clear: () => Promise<CartOperationResult>
  apply: (couponName: string) => Promise<CartOperationResult>
  clearCouponFeedback: () => void
  reserveCheckout: <T>(
    callbacks: CheckoutReservationRequest<T>,
  ) => Promise<CheckoutReservationResult<T>>
}

export const CartContext = createContext<CartContextValue | null>(null)
