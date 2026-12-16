import { Suspense } from 'react'
import { Loading } from '../../../../components/common/Loading'
import { CategoryDetailsPage } from '../../../../legacy-pages/CategoryDetailsPage'

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <CategoryDetailsPage />
    </Suspense>
  )
}
