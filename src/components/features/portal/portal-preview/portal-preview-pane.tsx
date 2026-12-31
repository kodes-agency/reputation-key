// The editor's live preview (board A8): the guest page as the saved draft would
// publish it, or as it is live now, in any of the Portal's languages and
// guest states, and "Try as guest" to click through it.
//
// It reads one server function (`getPortalPreview`), handed in by the route the
// way the Results tab's read is, and writes nothing. The query key sits where
// every working-copy write already invalidates (portalKeys.preview), so the
// pane follows the draft as it autosaves.

import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useHydrated } from '#/components/hooks/use-hydrated'
import { Smartphone } from 'lucide-react'
import { EmptyState } from '#/components/ui/empty-state'
import { RegionError } from '#/components/ui/region-error'
import { Skeleton } from '#/components/ui/skeleton'
import type { GuestLocale } from '#/shared/domain/guest-locale'
import { portalKeys } from '#/shared/queries/query-keys'
import {
  resolvedPresentation,
  type PresentationDraft,
} from '#/contexts/portal/application/portal-management-contracts'
import {
  patchedBrand,
  type BrandPatches,
} from '#/contexts/portal/look/ui/portal-look-preview-patch'
import type { GuestPortalCopy } from '#/contexts/guest/page/ui/public-portal/language-packs/guest-copy'
import { GUEST_FONT_STYLESHEET } from '#/shared/fonts/font-sets'
import type {
  PortalPreviewExperience,
  PortalPreviewOutcome,
  PortalPreviewSource,
} from '#/contexts/portal/application/portal-management-contracts'
import {
  previewGoesToGoogle,
  previewStateOptions,
  type PreviewStateId,
} from './portal-preview-states'
import { previewPartOf, stateIdForPart, type PreviewSelection } from './preview-parts'
import { describeUnavailable, type PublishedPreviewSource } from './portal-preview-rules'
import { PHONE_SCALE, PortalPreviewStage } from './portal-preview-stage'
import { phoneFrameSize } from './preview-phone'
import { PortalPreviewToolbar } from './portal-preview-toolbar'
import { previewLocale, usePreviewCopy } from './use-preview-copy'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'

/** The highest private-feedback threshold a portal can have. */
const MAX_THRESHOLD = 5

/** The read, as a route hands it in (a server function takes its input as `data`). */
export type PortalPreviewReader = (args: {
  data: { portalId: string; source: PortalPreviewSource }
}) => Promise<PortalPreviewOutcome>

type Props = Readonly<{
  portalId: string
  getPortalPreview: PortalPreviewReader
  /**
   * The editor's: with it the parts of the page can be clicked to edit them
   * (and the part of the active section is outlined). Without it, as on the
   * Review page, the phone is a picture.
   */
  selection?: PreviewSelection
  /**
   * Look edits the draft has not been read with yet (a colour still being
   * picked), laid over the draft's brand so the phone follows them at once.
   */
  brandPatches?: BrandPatches
  presentationDraft?: PresentationDraft
  draftSkipPrivateRating?: boolean
}>

// The server drew the pane unloaded; so does the first browser render.
function useFirstRenderRead<T>(query: { data: T | undefined; isPending: boolean }) {
  const hydrated = useHydrated()
  return {
    data: hydrated ? query.data : undefined,
    isPending: !hydrated || query.isPending,
  }
}

// Live previews use the published copy. Only a draft can include edits still
// waiting for the server read to catch up with the editor.
function previewFor(
  saved: PortalPreviewOutcome | undefined,
  source: PortalPreviewSource,
  chosenLocale: GuestLocale | null,
  { draftSkipPrivateRating, brandPatches, presentationDraft }: Props,
) {
  const data =
    source === 'draft' &&
    saved?.status === 'ready' &&
    draftSkipPrivateRating !== undefined
      ? {
          ...saved,
          preview: { ...saved.preview, skipPrivateRating: draftSkipPrivateRating },
        }
      : saved
  const preview = data?.status === 'ready' ? data.preview : null
  const locale = previewLocale(preview, chosenLocale)
  const read = preview?.experiences[locale]
  // An edit is of the draft: the live version is shown as guests have it.
  const experience =
    read && source === 'draft'
      ? {
          ...read,
          ...(brandPatches ? { brand: patchedBrand(read.brand, brandPatches) } : {}),
          ...(presentationDraft
            ? { presentation: resolvedPresentation(presentationDraft) }
            : {}),
        }
      : read
  return { data, preview, locale, experience }
}

export function PortalPreviewPane(props: Props) {
  const { portalId, getPortalPreview, selection } = props
  const [source, setSource] = useState<PortalPreviewSource>('draft')
  const [chosenLocale, setChosenLocale] = useState<GuestLocale | null>(null)
  // Before the preview has loaded its threshold is not known: every valid one
  // (1 to 5) offers the note after a low rating, which is all this needs.
  const [stateId, setStateId] = useState<PreviewStateId>(() =>
    stateIdForPart(
      previewPartOf(selection?.active),
      'arrival',
      previewStateOptions(MAX_THRESHOLD),
    ),
  )
  // Moving to another section shows the guest state that draws its part: the
  // private note is only on the page after a low rating. A state the manager
  // chose that already draws it is kept.
  const [shownFor, setShownFor] = useState(selection?.active)
  const [isTrying, setIsTrying] = useState(false)
  const query = useQuery({
    queryKey: portalKeys.preview(portalId, source),
    queryFn: () => getPortalPreview({ data: { portalId, source } }),
    // A Google relink can change what a saved version serves without a Portal edit.
    staleTime: 0,
    // Switching the version keeps the last page up while the other one loads.
    placeholderData: keepPreviousData,
  })
  const { data: saved, isPending } = useFirstRenderRead(query)
  const { isError, refetch } = query
  const { data, preview, locale, experience } = previewFor(
    saved,
    source,
    chosenLocale,
    props,
  )
  if (shownFor !== selection?.active) {
    setShownFor(selection?.active)
    setStateId(
      stateIdForPart(
        previewPartOf(selection?.active),
        stateId,
        previewStateOptions(
          preview?.privateFeedbackThreshold ?? MAX_THRESHOLD,
          previewGoesToGoogle(preview),
        ),
      ),
    )
  }
  const copy = usePreviewCopy(locale)

  return (
    <section aria-labelledby="portal-preview-heading" className="space-y-4">
      {/* The guest fonts are linked here: the editor is not a guest route, so
          nothing else loads them. React hoists and de-duplicates the tag. */}
      <link rel="stylesheet" href={GUEST_FONT_STYLESHEET} precedence="default" />
      <h2 id="portal-preview-heading" className="text-sm font-semibold">
        Preview
      </h2>
      <PortalPreviewToolbar
        locales={preview?.locales ?? []}
        locale={locale}
        onLocaleChange={setChosenLocale}
        source={source}
        onSourceChange={(next) => {
          setSource(next)
          setIsTrying(false)
        }}
        isTrying={isTrying}
        onTryChange={setIsTrying}
        canTry={experience !== undefined && copy.data !== undefined}
      />
      <PortalPreviewBody
        hasError={hasFailed(query) || hasFailed(copy)}
        isRetrying={isRetrying(query, copy)}
        isPending={isPending}
        data={data}
        copyData={copy.data}
        experience={experience}
        onRetry={() => {
          if (isError) void refetch()
          if (copy.isError) void copy.refetch()
        }}
        locale={locale}
        stateId={stateId}
        onStateChange={setStateId}
        isTrying={isTrying}
        onTryChange={setIsTrying}
        selection={selection}
      />
    </section>
  )
}

export type PortalPreviewBodyProps = Readonly<{
  hasError: boolean
  /** Try again is reading; the failure stays, its button busy. */
  isRetrying?: boolean
  isPending: boolean
  data: PortalPreviewOutcome | undefined
  copyData: GuestPortalCopy | undefined
  experience: PortalPreviewExperience | undefined
  onRetry: () => void
  locale: GuestLocale
  stateId: PreviewStateId
  onStateChange: (next: PreviewStateId) => void
  isTrying: boolean
  onTryChange: (next: boolean) => void
  selection: PreviewSelection | undefined
  phoneScale?: number
}>

/**
 * What the pane shows under the toolbar: failure, loading, a reason, or the
 * stage. The History's "View" shows a version's page with the same body.
 */
export function PortalPreviewBody({
  hasError,
  isRetrying = false,
  isPending,
  data,
  copyData,
  experience,
  onRetry,
  ...stage
}: PortalPreviewBodyProps) {
  if (hasError) return <PreviewFailure onRetry={onRetry} retrying={isRetrying} />
  const preview = data?.status === 'ready' ? data.preview : null
  if (isPending || (preview !== null && copyData === undefined))
    return <PreviewSkeleton scale={stage.phoneScale} />
  if (data?.status === 'unavailable') {
    return (
      <PreviewUnavailable
        reason={data.reason}
        source={data.source === 'version' ? 'version' : 'live'}
      />
    )
  }
  if (!preview || !experience || !copyData) return null
  return (
    <PortalPreviewStage
      preview={preview}
      experience={experience}
      copy={copyData}
      {...stage}
    />
  )
}

function PreviewSkeleton({ scale = PHONE_SCALE }: Readonly<{ scale?: number }>) {
  return (
    <div className="flex flex-col items-center gap-4" aria-busy="true">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="rounded-[2.2rem]" style={phoneFrameSize(scale)} />
      <span className="sr-only">Loading preview…</span>
    </div>
  )
}

function PreviewUnavailable({
  reason,
  source,
}: Readonly<{
  reason: Parameters<typeof describeUnavailable>[0]
  source: PublishedPreviewSource
}>) {
  const note = describeUnavailable(reason, source)
  return (
    <EmptyState
      size="compact"
      icon={Smartphone}
      title={note.title}
      description={note.body}
    />
  )
}

function PreviewFailure({
  onRetry,
  retrying,
}: Readonly<{ onRetry: () => void; retrying: boolean }>) {
  return (
    <RegionError
      size="compact"
      message="The preview couldn’t be loaded."
      onRetry={onRetry}
      retrying={retrying}
    />
  )
}
