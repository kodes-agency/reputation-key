// The Property look: the photo, colours, name and logo, and default languages
// every portal of a Property starts with, beside a preview of the page with and
// without a photo.
//
// Presentational: the route owns the reads and the two writes. Edits autosave to
// the draft through the portal editor's coordinator, with its leave guard
// mounted here: a reload or a tab close with a write waiting or in flight asks
// first, and an in-app navigation writes what is waiting, then asks only if a
// save failed or was refused. Guests see the look only when each live portal
// is published again.
// The photograph and logo are written when the person puts one on or takes one
// off (the dialogs), and the photograph's focal point autosaves as it is moved.
// The batch "Review & publish" sits in the status bar: it reads each live
// portal's review and publishes the ones that are ready, in turn.
// It is the look every portal starts with (ADR 0070): a portal can have its own
// photo, colours, or name and logo, so the rail, the status line and the preview
// follow only the parts a portal still takes from here.
import { useRef, useState } from 'react'
import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import { GuestLayoutPicker } from './guest-layout-picker'
import { RatingQuestionField } from './rating-question-field'
import { previewBrandOf, type PreviewMedia } from './property-look-preview-brand'
import { useIsBelowLarge } from '#/components/hooks/use-mobile'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { PageShell } from '#/components/layout/page-shell'
import { Alert, AlertDescription } from '#/components/ui/alert'
import { GUEST_FONT_STYLESHEET } from '#/shared/fonts/font-sets'
import type { SavePublicDisplayNameAction } from '#/contexts/portal/look/ui/property-public-display-name-card'
import {
  resolvedPresentation,
  type PropertyLookMedia,
} from '#/contexts/portal/application/portal-management-contracts'
import type { PortalImageUploader } from '#/contexts/portal/look/ui/portal-media/upload-portal-image'
import type { PortalPreviewReader } from '#/components/features/portal/portal-preview/portal-preview-pane'
import { PortalUnsavedChangesPrompt } from '#/contexts/portal/workspace/ui/portal-unsaved-changes-prompt'
import { PortalDraftAutosaveProvider } from '#/contexts/portal/editor/ui/portal-draft-autosave-context'
import { PropertyLookBatchPublish } from './property-look-batch-publish'
import { PropertyLookColoursSection } from './property-look-colours-section'
import { PropertyLookIdentitySection } from './property-look-identity-section'
import { PropertyLookLanguagesSection } from './property-look-languages-section'
import { PropertyLookNameGate } from './property-look-name-gate'
import { PropertyLookPhotoSection } from './property-look-photo-section'
import { PropertyLookPortals } from './property-look-portals'
import { PropertyLookPreview } from './property-look-preview'
import { PropertyLookPreviewSheet } from './property-look-preview-sheet'
import type { PhotoDescriptions } from './property-photo-rules'
import {
  describeLookHeader,
  offersLookEdit,
  offersOwnLook,
  portalCountOf,
  sourcesOf,
} from './property-look-reach'
import {
  affectedPortals,
  defaultPreviewPortal,
  describeLookStatus,
  type AffectedPortalRow,
  type LookDraft,
} from './property-look-rules'
import { PropertyLookStatusBar } from './property-look-status-bar'
import type { PropertyLookProfile } from './property-look-types'
import type { PortalReviewReader, PublishPortalsAction } from './use-property-look-batch'
import {
  PROPERTY_LOOK_AUTOSAVE_DELAY_MS,
  usePropertyLookDraft,
  type PropertyLookSaves,
} from './use-property-look-draft'
import { usePropertyLookMediaControls } from './use-property-look-media-controls'
import type { PropertyLookMediaSaves } from './use-property-look-media'
import {
  usePropertyLookPreview,
  type PropertyLookPreviewData,
} from './use-property-look-preview'

export type PropertyLookPageProps = PropertyLookSaves &
  PropertyLookMediaSaves &
  Readonly<{
    propertyId: string
    propertyName: string
    businessFamily?: BusinessFamily | null
    /** Null while the property has no public display name (nothing to look at yet). */
    profile: PropertyLookProfile | null
    /** An account admin, with portal writes switched on. */
    canEdit: boolean
    /** Saves the public display name alone, for a property that has none yet. */
    saveDisplayName?: SavePublicDisplayNameAction
    /** Every portal of the property. */
    rows: readonly AffectedPortalRow[]
    /** The last read of `rows` failed: what they say is waiting may be from before a save. */
    rowsOutdated?: boolean
    getPortalPreview: PortalPreviewReader
    /** The photograph and logo the Property has, as a page draws them. */
    media: PropertyLookMedia
    /** What the Property has written to describe the photograph, by language. */
    photoDescriptions: PhotoDescriptions
    /** Sends an image to the media endpoint; the real upload unless a story hands in a stub. */
    uploadImage?: PortalImageUploader
    /** Takes a photograph down for good (`takeDownPortalMedia`); left out, the dialog offers no takedown. */
    takeDownImage?: (assetId: string) => Promise<unknown>
    /** What publishing would do to one portal, and whether anything stops it. */
    getPortalReview: PortalReviewReader
    /** Publishes the named live portals in turn and reports each (`publishPortalsChanges`). */
    publishPortals: PublishPortalsAction
    /** The viewer holds `portal.update` and Portals writes are switched on. */
    canPublish: boolean
  }>

const SIDE_COLUMN =
  'min-w-0 min-[90rem]:sticky min-[90rem]:top-(--app-top-bar-height) min-[90rem]:self-start'

/**
 * The portal list grows with the portals, and a portal with a look of its own is
 * a taller row (its chips and its link). A sticky column taller than the screen
 * hides its own bottom, so from 90rem the list scrolls inside the column instead.
 * The small padding and the matching negative margin keep a row's focus ring from
 * being clipped at the column's edge.
 */
const PORTALS_COLUMN = `${SIDE_COLUMN} min-[90rem]:-mx-1 min-[90rem]:max-h-[calc(100dvh-var(--app-top-bar-height)-1.5rem)] min-[90rem]:overflow-y-auto min-[90rem]:px-1`

const LEAVE_COPY =
  'Some changes to the look have not been saved. If you go on, they are discarded.'

export function PropertyLookPage(props: PropertyLookPageProps) {
  const { propertyId, propertyName, profile, canEdit, saveDisplayName } = props
  const ownLook = offersOwnLook(props.rows)
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title="Property look"
        description={describeLookHeader(propertyName, ownLook)}
        breadcrumbs={trailCrumbs(
          'portals',
          { propertyId, propertyName },
          'Property look',
        )}
      />
      {profile === null ? (
        <PropertyLookNameGate
          propertyId={propertyId}
          canEdit={canEdit}
          {...(saveDisplayName ? { saveDisplayName } : {})}
        />
      ) : (
        <PortalDraftAutosaveProvider delayMs={PROPERTY_LOOK_AUTOSAVE_DELAY_MS}>
          <PropertyLookEditor {...props} profile={profile} />
        </PortalDraftAutosaveProvider>
      )}
    </PageShell>
  )
}

/**
 * Where there is no room for the preview beside the form, it is a sheet: opened
 * from the status bar, or by picking a portal in the list.
 */
function useStackedPreview() {
  const stacked = useIsBelowLarge()
  const [isSheetOpen, setSheetOpen] = useState(false)
  const openedFromList = useRef(false)
  const portalsRef = useRef<HTMLElement>(null)
  const showSheet = () => {
    if (stacked) setSheetOpen(true)
  }
  const showSheetFromList = () => {
    openedFromList.current = stacked
    showSheet()
  }
  // The sheet would hand the focus back to its button, far above the list, and
  // the page would jump there. It goes back to the row that was picked.
  const focusPickedRow = (event: Event) => {
    if (!openedFromList.current) return
    openedFromList.current = false
    event.preventDefault()
    portalsRef.current?.querySelector<HTMLElement>('button[aria-pressed="true"]')?.focus()
  }
  return {
    stacked,
    isSheetOpen,
    setSheetOpen,
    showSheet,
    showSheetFromList,
    portalsRef,
    focusPickedRow,
  }
}

/** The portal the preview draws: the one chosen, else the first the look still reaches. */
function useSelectedPortal(affected: ReturnType<typeof affectedPortals>) {
  const [chosenId, setChosenId] = useState<string | null>(null)
  const selected =
    affected.listed.find((row) => row.portalId === chosenId) ??
    defaultPreviewPortal(affected)
  const previewPortal = selected
    ? { id: selected.portalId, name: selected.name, sources: sourcesOf(selected) }
    : null
  return { selectedId: selected?.portalId ?? null, previewPortal, setChosenId }
}

function PropertyLayoutSection({
  draft,
  setDraft,
  previewData,
  media,
  showPhoto,
  disabled,
}: Readonly<{
  draft: LookDraft
  setDraft: (patch: Partial<LookDraft>) => void
  previewData: PropertyLookPreviewData
  media: PreviewMedia
  showPhoto: boolean
  disabled: boolean
}>) {
  const presentation = resolvedPresentation(draft)
  const layoutPreview = {
    ...previewData,
    experience: previewData.experience
      ? {
          ...previewData.experience,
          brand: previewBrandOf(previewData.experience.brand, draft, showPhoto, media),
        }
      : undefined,
  }
  return (
    <section aria-label="Page layout" className="space-y-3 pb-5">
      <h2 className="text-sm font-semibold">Page layout</h2>
      {!presentation ? (
        <p className="text-sm text-muted-foreground">
          Your pages use the original design, which you can’t pick here. Choosing a layout
          or a rating question replaces it.
        </p>
      ) : null}
      <GuestLayoutPicker
        data={layoutPreview}
        question={presentation?.ratingQuestion ?? 'experience'}
        selected={presentation?.layout ?? null}
        onChange={(guestLayout) => setDraft({ guestLayout })}
        disabled={disabled}
        showDetails
      />
    </section>
  )
}

function PropertyLookEditor(
  props: PropertyLookPageProps & Readonly<{ profile: PropertyLookProfile }>,
) {
  const { propertyId, propertyName, profile, canEdit, rows } = props
  const { draft, setDraft, locales, setLocales, problem, state, retry } =
    usePropertyLookDraft(propertyId, profile, props)
  const affected = affectedPortals(rows, props.rowsOutdated)
  const lookEditViewer = {
    canEdit,
    portalCount: portalCountOf(rows),
  }
  const [showPhoto, setShowPhoto] = useState(true)
  const { selectedId, previewPortal, setChosenId } = useSelectedPortal(affected)
  const previewData = usePropertyLookPreview(previewPortal, props.getPortalPreview)
  const { media, photo, logo } = usePropertyLookMediaControls({
    propertyId,
    propertyName,
    canEdit,
    savedMedia: props.media,
    saves: props,
    descriptions: props.photoDescriptions,
    locales,
    uploadImage: props.uploadImage,
    takeDownImage: props.takeDownImage,
    preview: { portal: previewPortal, data: previewData, draft },
  })
  const disabled = !canEdit
  const {
    stacked,
    isSheetOpen,
    setSheetOpen,
    showSheet,
    showSheetFromList,
    portalsRef,
    focusPickedRow,
  } = useStackedPreview()
  const preview = (
    <PropertyLookPreview
      portal={previewPortal}
      data={previewData}
      draft={draft}
      media={media}
      showPhoto={showPhoto}
      onShowPhotoChange={setShowPhoto}
    />
  )
  const status = describeLookStatus(
    { status: state.status, ...(problem === null ? {} : { reason: problem }) },
    affected,
  )

  // Board 09's three columns (form, phone, portals) from 90rem, where each of
  // the two side columns is shorter than the screen and so can stay in view.
  // From 1024 px the phone and the portal list stack in one column and scroll with
  // the page: stacked they are taller than a screen, and a sticky box that is
  // taller than the screen hides its own bottom. Narrower than that the preview
  // opens as a sheet, from the status bar or from a portal in the list, and only
  // the portal list stacks under the form.
  return (
    <>
      {/* The layout pictures and the preview are set in the customer page's fonts, which an
          app page does not load. Here, because on a phone the preview may never open. */}
      <link rel="stylesheet" href={GUEST_FONT_STYLESHEET} precedence="default" />
      <PortalUnsavedChangesPrompt description={LEAVE_COPY} />
      {/* Every edit here is saved or guarded by that prompt, so a stale tab need
          not hold its reload for them. */}
      <div
        data-reload-safe
        className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_21rem] min-[90rem]:grid-cols-[minmax(0,1fr)_21rem_15rem]"
      >
        <div className="min-w-0 space-y-4 lg:row-span-2 min-[90rem]:row-span-1">
          {disabled ? (
            <Alert variant="info">
              <AlertDescription>
                An account admin manages the look every portal of this property starts
                with.
              </AlertDescription>
            </Alert>
          ) : null}
          <div>
            <PropertyLayoutSection
              draft={draft}
              setDraft={setDraft}
              previewData={previewData}
              media={media}
              showPhoto={showPhoto}
              disabled={disabled}
            />
            <PropertyLookPhotoSection
              onPreviewWithoutPhoto={() => {
                setShowPhoto(false)
                showSheet()
              }}
              photo={photo}
            />
            <PropertyLookColoursSection
              draft={draft}
              onChange={setDraft}
              disabled={disabled}
            />
            <PropertyLookIdentitySection
              propertyId={propertyId}
              displayName={profile.displayName}
              wordmark={draft.wordmark}
              onWordmarkChange={(wordmark) => setDraft({ wordmark })}
              disabled={disabled}
              logo={logo}
            />
            <div className="border-t py-5">
              <RatingQuestionField
                scope="property"
                hasLayout={!!draft.guestLayout}
                businessFamily={props.businessFamily}
                question={draft.ratingQuestion ?? null}
                onChange={(ratingQuestion) => setDraft({ ratingQuestion })}
                disabled={disabled}
              />
            </div>
            <PropertyLookLanguagesSection
              locales={locales}
              onChange={setLocales}
              disabled={disabled}
            />
          </div>
          <PropertyLookStatusBar
            status={status}
            onRetry={() => void retry()}
            action={
              <div className="flex flex-wrap items-center gap-2 empty:hidden">
                {stacked ? (
                  <PropertyLookPreviewSheet
                    open={isSheetOpen}
                    onOpenChange={setSheetOpen}
                    onCloseAutoFocus={focusPickedRow}
                  >
                    {preview}
                  </PropertyLookPreviewSheet>
                ) : null}
                <PropertyLookBatchPublish
                  propertyId={propertyId}
                  live={affected.following.live}
                  waiting={affected.following.waiting}
                  canPublish={props.canPublish}
                  needsAttention={state.status === 'invalid' || state.status === 'error'}
                  getPortalReview={props.getPortalReview}
                  publishPortals={props.publishPortals}
                />
              </div>
            }
          />
        </div>
        {stacked ? null : <aside className={SIDE_COLUMN}>{preview}</aside>}
        <aside ref={portalsRef} className={PORTALS_COLUMN}>
          <PropertyLookPortals
            propertyId={propertyId}
            affected={affected}
            selectedId={selectedId}
            onSelect={(portalId) => {
              setChosenId(portalId)
              showSheetFromList()
            }}
            offersLookEdit={(row) => offersLookEdit(lookEditViewer, row)}
          />
        </aside>
      </div>
    </>
  )
}
