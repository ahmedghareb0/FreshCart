import type { ReactNode } from 'react'
import { ProtectedRoute } from '../../../routes/NextAuthRoutes'

export default function ProtectedLayout({ children }: { children: ReactNode }) {
  return <ProtectedRoute>{children}</ProtectedRoute>
}
