import { apiRequest } from './api'

const CART_API_BASE = '/api/v2/cart'

export function getCart(token: string, signal?: AbortSignal): Promise<unknown> {
  return apiRequest<unknown>(CART_API_BASE, { token, signal })
}

export function addToCart(
  token: string,
  productId: string,
  signal?: AbortSignal,
): Promise<unknown> {
  return apiRequest<unknown>(CART_API_BASE, {
    method: 'POST',
    token,
    body: { productId },
    signal,
  })
}

export function updateCartItem(
  token: string,
  productId: string,
  count: number,
  signal?: AbortSignal,
): Promise<unknown> {
  return apiRequest<unknown>(`${CART_API_BASE}/${encodeURIComponent(productId)}`, {
    method: 'PUT',
    token,
    body: { count },
    signal,
  })
}

export function removeCartItem(
  token: string,
  productId: string,
  signal?: AbortSignal,
): Promise<unknown> {
  return apiRequest<unknown>(`${CART_API_BASE}/${encodeURIComponent(productId)}`, {
    method: 'DELETE',
    token,
    signal,
  })
}

export function clearCart(token: string, signal?: AbortSignal): Promise<unknown> {
  return apiRequest<unknown>(CART_API_BASE, {
    method: 'DELETE',
    token,
    signal,
  })
}

export function applyCoupon(
  token: string,
  couponName: string,
  signal?: AbortSignal,
): Promise<unknown> {
  return apiRequest<unknown>(`${CART_API_BASE}/applyCoupon`, {
    method: 'PUT',
    token,
    body: { couponName },
    signal,
  })
}
