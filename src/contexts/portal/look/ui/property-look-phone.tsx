// The portal's arrival page in a phone, with the draft look laid over it (board
// 9) and, in the photograph dialog (board 14), the photograph being chosen. A
// picture and nothing more: it reads nothing and writes nothing.

import { Smartphone } from 'lucide-react'
import { EmptyState } from '#/components/ui/empty-state'
import { RegionError } from '#/components/ui/region-error'
import { Skeleton } from '#/components/ui/skeleton'
import { GUEST_LOCALE_METADATA } from '#/shared/domain/guest-locale'
import { PHONE_SCALE } from '#/components/features/portal/portal-preview/portal-preview-stage'
import { PreviewGuestPage } from '#/components/features/portal/portal-preview/preview-guest-page'
import {
  PreviewPhone,
  phoneFrameSize,
} from '#/components/features/portal/portal-preview/preview-phone'
import {
  previewBrandOf,
  previewPresentationOf,
  type PreviewMedia,
} from './property-look-preview-brand'
import type { LookDraft } from './property-look-rules'
import type { PreviewPortal, PropertyLookPreviewData } from './use-property-look-preview'

type Props = Readonly<{
  portal: PreviewPortal | null
  data: PropertyLookPreviewData
  draft: LookDraft
  showPhoto: boolean
  media: PreviewMedia
  /** The phone's scale; the page's own unless the dialog wants a smaller one. */
  scale?: number
}>

export function PropertyLookPhone({
  portal,
  data,
  draft,
  showPhoto,
  media,
  scale = PHONE_SCALE,
}: Props) {
  const { preview, experience, copy, locale, isPending, isError, isRetrying, refetch } =
    data
  if (portal === null) {
    return (
      <EmptyState
        size="compact"
        icon={Smartphone}
        title="Make a portal to see the look on a page"
      />
    )
  }
  if (isError) {
    return (
      <RegionError
        size="compact"
        message="The preview couldn’t be loaded."
        onRetry={() => void refetch()}
        retrying={isRetrying}
      />
    )
  }
  if (isPending || !preview || !experience || !copy.data) {
    return (
      <div className="flex flex-col items-center gap-3" aria-busy="true">
        <Skeleton className="rounded-[2.2rem]" style={phoneFrameSize(scale)} />
        <span className="sr-only">Loading preview…</span>
      </div>
    )
  }
  const { initial } = data
  return (
    <div className="flex flex-col items-center gap-3">
      <PreviewPhone
        scale={scale}
        label={`Preview of the customer page: ${portal.name}, ${initial.state.phase === 'arrival' ? 'arrival' : initial.name}`}
      >
        <div inert>
          <PreviewGuestPage
            experience={{
              ...experience,
              presentation: previewPresentationOf(experience, draft, portal.sources),
              brand: previewBrandOf(
                experience.brand,
                draft,
                showPhoto,
                media,
                portal.sources,
              ),
            }}
            copy={copy.data}
            locale={locale}
            hasLanguageChip={preview.locales.length > 1}
            state={initial.state}
            googleReviewAvailable={preview.googleReviewAvailable}
          />
        </div>
      </PreviewPhone>
      <p className="text-center text-sm text-muted-foreground" aria-live="polite">
        Draft look · {portal.name} · {initial.label} ·{' '}
        {GUEST_LOCALE_METADATA[locale].englishName}
      </p>
    </div>
  )
}
