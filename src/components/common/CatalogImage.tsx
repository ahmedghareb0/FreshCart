'use client'

import { useState, type ImgHTMLAttributes } from 'react'

type CatalogImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> & {
  src?: string
}

export function CatalogImage({
  src,
  alt = '',
  className,
  onError,
  ...imageProps
}: CatalogImageProps) {
  const [failedSource, setFailedSource] = useState<string | null>(null)

  if (!src || failedSource === src) {
    return (
      <span
        className={['catalog-image-fallback', className].filter(Boolean).join(' ')}
        role={alt ? 'img' : undefined}
        aria-label={alt ? `${alt} image unavailable` : undefined}
        aria-hidden={!alt}
      >
        Image unavailable
      </span>
    )
  }

  return (
    <img
      {...imageProps}
      src={src}
      alt={alt}
      className={className}
      onError={(event) => {
        setFailedSource(src)
        onError?.(event)
      }}
    />
  )
}
