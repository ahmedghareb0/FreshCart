import { Outlet, Route, Routes } from 'react-router-dom'
import { ErrorMessage } from './components/common/ErrorMessage'
import { Loading } from './components/common/Loading'
import { MainLayout } from './components/layout/MainLayout'
import { ProductDetailsPage } from './legacy-pages/ProductDetailsPage'
import { ProductsPage } from './legacy-pages/ProductsPage'
import { BrandsPage } from './legacy-pages/BrandsPage'
import { BrandDetailsPage } from './legacy-pages/BrandDetailsPage'
import { CategoriesPage } from './legacy-pages/CategoriesPage'
import { CategoryDetailsPage } from './legacy-pages/CategoryDetailsPage'
import { HomePage } from './legacy-pages/HomePage'
import { NotFound } from './legacy-pages/NotFound'
import { WishlistPage } from './legacy-pages/WishlistPage'
import { CartPage } from './legacy-pages/CartPage'
import { CheckoutPage } from './legacy-pages/CheckoutPage'
import { OrdersPage } from './legacy-pages/OrdersPage'
import {
  ChangePasswordPage,
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyResetCodePage,
} from './legacy-pages/AuthPages'
import { GuestRoute, ProtectedRoute } from './routes/AuthRoutes'

export default function App() {
  return (
    <Routes>
      <Route element={<MainLayout><Outlet /></MainLayout>}>
        <Route index element={<HomePage />} />
        <Route path="products" element={<ProductsPage />} />
        <Route path="products/:productId" element={<ProductDetailsPage />} />
        <Route path="categories" element={<CategoriesPage />} />
        <Route path="categories/:categoryId" element={<CategoryDetailsPage />} />
        <Route path="brands" element={<BrandsPage />} />
        <Route path="brands/:brandId" element={<BrandDetailsPage />} />
        <Route element={<GuestRoute />}>
          <Route path="login" element={<LoginPage />} />
          <Route path="register" element={<RegisterPage />} />
          <Route path="forgot-password" element={<ForgotPasswordPage />} />
          <Route path="verify-reset-code" element={<VerifyResetCodePage />} />
          <Route path="reset-password" element={<ResetPasswordPage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route path="change-password" element={<ChangePasswordPage />} />
          <Route path="wishlist" element={<WishlistPage />} />
          <Route path="cart" element={<CartPage />} />
          <Route path="checkout" element={<CheckoutPage />} />
          <Route path="orders" element={<OrdersPage />} />
        </Route>
        <Route path="loading" element={<Loading />} />
        <Route
          path="error"
          element={<ErrorMessage message="Something went wrong. Please try again." />}
        />
        <Route path="not-found" element={<NotFound />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
