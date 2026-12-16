"use client"

import { useParams } from 'next/navigation'
import { EntityDetailsPage } from '../components/common/EntityDetailsPage'
import { getBrand } from '../services/brands.service'
import type { Brand } from '../types/entities'

export function BrandDetailsPage() {
  const { brandId } = useParams<{ brandId: string }>()
  return (
    <EntityDetailsPage<Brand>
      id={brandId}
      kind="brand"
      fetchEntity={getBrand}
    />
  )
}
