// The review carries its own draft and publish digest. The editor's independently
// cached preview may show an earlier or later save.

import type { FetchStatus } from '@tanstack/react-query'
import type { GuestLocale } from '#/shared/domain/guest-locale'
import type { GuestPortalCopy } from '#/contexts/guest/page/ui/public-portal/language-packs/guest-copy'
import type {
  PortalPreview,
  PortalPreviewExperience,
  PortalPreviewUnavailableReason,
  PortalReview,
} from '#/contexts/portal/application/portal-management-contracts'
import { previewLocale, usePreviewCopy } from '../portal-preview/use-preview-copy'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'

export type ReviewRead = Readonly<{
  data: PortalReview
  fetchStatus: FetchStatus
  isError: boolean
  refetch: () => void
}>

export type ReviewPreviewData =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'error'; retry: () => void; retrying: boolean }>
  | Readonly<{ status: 'unavailable'; reason: PortalPreviewUnavailableReason }>
  | Readonly<{
      status: 'ready'
      preview: PortalPreview
      experience: PortalPreviewExperience
      copy: GuestPortalCopy
      /** The language drawn: the one chosen, else the portal's own. */
      locale: GuestLocale
    }>

export function useReviewPreview(
  portalId: string,
  read: ReviewRead,
  chosenLocale: GuestLocale | null,
): ReviewPreviewData {
  const { draftPreview } = read.data
  const preview = draftPreview?.status === 'ready' ? draftPreview.preview : null
  const locale = previewLocale(preview, chosenLocale)
  const copy = usePreviewCopy(locale)

  const experience = preview?.experiences[locale]
  const invalidPreview =
    read.data.portalId !== portalId ||
    !draftPreview ||
    (preview !== null &&
      (preview.portalId !== portalId || preview.source !== 'draft' || !experience))
  const reloadReview = read.isError || read.fetchStatus === 'paused' || invalidPreview
  if (reloadReview || hasFailed(copy)) {
    return {
      status: 'error',
      retry: () => {
        if (reloadReview) void read.refetch()
        if (copy.isError) void copy.refetch()
      },
      retrying: read.fetchStatus === 'fetching' || isRetrying(copy),
    }
  }
  // Query keeps the last successful data during a refresh, including on retry.
  if (read.fetchStatus !== 'idle' || copy.fetchStatus !== 'idle')
    return { status: 'loading' }
  if (draftPreview.status === 'unavailable') {
    return { status: 'unavailable', reason: draftPreview.reason }
  }
  if (preview === null || experience === undefined || copy.data === undefined) {
    return { status: 'loading' }
  }
  return { status: 'ready', preview, experience, copy: copy.data, locale }
}
