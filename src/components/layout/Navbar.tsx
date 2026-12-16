'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useAuth } from '../../context/useAuth'
import { useCart } from '../../context/useCart'

const navigation = [
  { to: '/', label: 'Home' },
  { to: '/products', label: 'Shop' },
  { to: '/categories', label: 'Categories' },
  { to: '/brands', label: 'Brands' },
]

export function Navbar() {
  const pathname = usePathname()
  const { isAuthenticated, logout } = useAuth()
  const cart = useCart()

  return (
    <>
      <div className="announcement">
        <div className="container announcement__inner">
          <span>Free shipping on orders over 500 EGP</span>
          <span className="announcement__secondary">Fresh picks, delivered daily</span>
        </div>
      </div>
      <header className="site-header">
        <div className="container site-header__main">
          <Link className="brand" href="/" aria-label="FreshCart home">
            <span className="brand__mark" aria-hidden="true">F</span>
            <span>Fresh<span className="brand__accent">Cart</span></span>
          </Link>
          <nav className="primary-nav" aria-label="Main navigation">
            {navigation.map(({ to, label }) => (
              <Link
                key={to}
                href={to}
                className={
                  pathname === to || (to !== '/' && pathname.startsWith(`${to}/`))
                    ? 'primary-nav__link is-active'
                    : 'primary-nav__link'
                }
              >
                {label}
              </Link>
            ))}
          </nav>
          <div className="header-actions">
            <Link className="header-actions__link header-actions__wishlist" href="/wishlist">
              <span aria-hidden="true">♡</span> Wishlist
            </Link>
            <Link className="header-actions__link header-actions__cart" href="/cart">
              <span aria-hidden="true">▣</span> Cart
              {isAuthenticated && !cart.loading && !cart.error && cart.itemCount > 0 && (
                <span className="cart-count" aria-label={`${cart.itemCount} items in cart`}>
                  {cart.itemCount}
                </span>
              )}
            </Link>
            {isAuthenticated ? (
              <>
                <Link className="header-actions__link" href="/change-password">Account</Link>
                <Link className="header-actions__link header-actions__orders" href="/orders">
                  My Orders
                </Link>
                <button className="button button--outline" type="button" onClick={logout}>Sign out</button>
              </>
            ) : (
              <Link className="button button--outline" href="/login">Sign in</Link>
            )}
          </div>
        </div>
      </header>
    </>
  )
}
