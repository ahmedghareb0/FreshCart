import { Suspense } from 'react'
import { Loading } from '../../../../components/common/Loading'
import { BrandDetailsPage } from '../../../../legacy-pages/BrandDetailsPage'

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <BrandDetailsPage />
    </Suspense>
  )
}
