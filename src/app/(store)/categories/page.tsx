import { Suspense } from 'react'
import { Loading } from '../../../components/common/Loading'
import { CategoriesPage } from '../../../legacy-pages/CategoriesPage'

export default function Page() {
  return (
    <Suspense fallback={<Loading />}>
      <CategoriesPage />
    </Suspense>
  )
}
