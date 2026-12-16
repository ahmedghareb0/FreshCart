import type { ReactNode } from 'react'
import { GuestRoute } from '../../../routes/NextAuthRoutes'

export default function GuestLayout({ children }: { children: ReactNode }) {
  return <GuestRoute>{children}</GuestRoute>
}
