import { Suspense } from 'react'
import { Loading } from '../../../components/common/Loading'
import { BrandsPage } from '../../../legacy-pages/BrandsPage'

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <BrandsPage />
    </Suspense>
  )
}
