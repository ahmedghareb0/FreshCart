import { Suspense } from 'react'
import { Loading } from '../../../components/common/Loading'
import { ProductsPage } from '../../../legacy-pages/ProductsPage'

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <ProductsPage />
    </Suspense>
  )
}
