import type { ReactNode } from 'react'
import { Suspense } from 'react'
import { Loading } from '../common/Loading'
import { Footer } from './Footer'
import { Navbar } from './Navbar'

export function MainLayout({ children }: { children: ReactNode }) {
  return (
    <div className="app-shell">
      <Navbar />
      <main className="main-content">
        <div className="container">
          <Suspense fallback={<Loading />}>{children}</Suspense>
        </div>
      </main>
      <Footer />
    </div>
  )
}
