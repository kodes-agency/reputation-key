import { useState } from 'react'

/** The browser can finish an eager image before hydration installs onError. */
export function useGuestImage(url: string | undefined) {
  const [failedUrl, setFailedUrl] = useState<string>()
  return {
    failed: !!url && url === failedUrl,
    imageProps: {
      ref(image: HTMLImageElement | null) {
        if (image?.complete && image.naturalWidth === 0) setFailedUrl(url)
      },
      onError: () => setFailedUrl(url),
    },
  }
}
