// The workspace header. One row: the way back, the portal's name with a single
// quiet status line, and — only where they apply — what is waiting to go live
// and the way to publish it. Status is deliberately not a panel (round-4 owner
// decision): a portal that needs nothing shows only its name and its state. When
// guests cannot open a live portal the line says why, as the Portals list does
// ("Live · no working code"), with a link to where it is put right.
//
// "Review & publish" is the filled, loudest control only while there is
// something to put live (`hasSomethingToPublish`); a live page that matches its
// draft reads "up to date" instead and offers no publish step.
//
// In review mode the row is the same but the way back reads "Back to editing"
// and the publish actions and "Open live page" are absent, because the page
// below is the publish step.
//
// On a phone the first row is the way back (an arrow), the name, the live page (an
// icon) and "Review & publish"; the status line and the save line stand under it.
// What is waiting is said in the status line there, and the Property's name is left
// out. Flex `order` drops the two lines below the actions; the document keeps the
// wider order, which is the order the Tab key and a screen reader follow. From
// `sm` the actions are one group, so when the row runs out of room (a tablet)
// they wrap together and the button stays beside the note it acts on.
//
// On the Share tab "Review & publish" is outlined, because "Download PDF" is the
// filled button there.

import { Link } from '@tanstack/react-router'
import { PAGE_GUTTER_X } from '#/components/layout/page-shell'
import { BackLink } from '#/components/ui/back-link'
import { Button } from '#/components/ui/button'
import { InlineLink } from '#/components/ui/inline-link'
import { PHONE_LINK_TOUCH } from '#/components/ui/row-link'
import { cn } from '#/shared/class-names/utils'
import type { ReactNode } from 'react'
import type { PortalDetailTab } from '#/contexts/portal/workspace/ui/portal-detail-rules'
import type { PortalEditorSection } from '#/contexts/portal/editor/ui/portal-editor-sections'
import type { WorkspaceBackTarget } from './portal-workspace-origin'
import type { WorkspaceStatusProblem } from './portal-workspace-status'

export type PortalWorkspaceHeaderProps = Readonly<{
  propertyId: string
  portalId: string
  publicName?: string
  portalName: string
  propertyName: string
  /** `workspaceStatus().line`: "Live · version 5 · up to date". */
  statusLine: string
  /** What stops guests opening a live portal (`workspaceStatus().problem`); null for nothing. */
  statusProblem?: WorkspaceStatusProblem | null
  /** From `describePendingChanges`; null when nothing is waiting. */
  pendingNote: string | null
  /** Whether this person may take the publish step (`canReviewAndPublish`). */
  canReview: boolean
  /**
   * Whether the publish step has anything to put live (`hasSomethingToPublish`).
   * "Review & publish" is drawn only when both this and `canReview` hold.
   */
  publishWaiting: boolean
  /** Where the way back leads in edit mode (`workspaceBackTarget`); the property's Portals list when absent. */
  back?: WorkspaceBackTarget
  mode: 'edit' | 'review'
  /**
   * The tab being edited. The review links carry it as `?tab=`, so "Back to
   * editing" returns to it.
   */
  activeTab: PortalDetailTab
  /** The Page tab's section; carried the same way, so review returns to it. */
  activeSection?: PortalEditorSection
  /**
   * The autosave line ("Saving…", "Draft saved"). A slot, so the header stays
   * presentational and the layout supplies the one that reads the coordinator.
   */
  saveStatus?: ReactNode
  /**
   * "Open live page" (`PortalOpenPageControl`), a slot like `saveStatus`. It sits
   * after the save status and the pending note, right before "Review & publish".
   * Absent in review mode, where the header is a focused step.
   */
  openPage?: ReactNode
}>

export function PortalWorkspaceHeader(props: PortalWorkspaceHeaderProps) {
  const { propertyId, portalId, portalName, propertyName, statusLine, mode } = props
  const reviewing = mode === 'review'
  const phoneLine = reviewing ? undefined : 'max-sm:order-last max-sm:basis-full'
  return (
    <header
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 border-b py-2 sm:gap-x-4 sm:gap-y-2 sm:py-3',
        PAGE_GUTTER_X,
      )}
    >
      {reviewing ? (
        <BackLink
          to="/properties/$propertyId/portals/$portalId"
          params={{ propertyId, portalId }}
          search={{ tab: props.activeTab, section: props.activeSection }}
          label="Back to editing"
          flush
        />
      ) : props.back ? (
        <BackLink
          // A path the router built for this app (`workspaceBackTarget`), with
          // the list's own search, so the typed route union does not apply.
          to={props.back.to as never}
          search={props.back.search as never}
          label={props.back.label}
          iconBelow="sm"
          flush
        />
      ) : (
        <BackLink
          to="/properties/$propertyId/portals"
          params={{ propertyId }}
          label="Back to portals"
          iconBelow="sm"
          flush
        />
      )}
      {/* In review the way back keeps its words ("Back to editing" is the only
          way back on a phone), so the title takes a row of its own there. In the
          editor the block is no box of its own on a phone: the name shares the
          first row with the actions, and each line under it takes a full row. */}
      <div
        className={cn(
          'sm:min-w-0 sm:flex-1 sm:basis-56 sm:border-l sm:pl-4',
          reviewing ? 'min-w-0 flex-1 basis-56' : 'max-sm:contents',
        )}
      >
        <div
          className={cn(
            'flex flex-wrap items-baseline gap-x-2',
            !reviewing && 'max-sm:contents',
          )}
        >
          <h1
            className={cn(
              'truncate text-base font-semibold tracking-tight',
              !reviewing && 'max-sm:grow max-sm:basis-16',
            )}
          >
            {reviewing ? `Review changes to ${portalName}` : portalName}
          </h1>
          <p className={cn('text-xs text-muted-foreground', phoneLine)}>
            <span aria-hidden>• </span>
            {statusLine}
            {props.pendingNote !== null && !reviewing ? (
              <span className="sm:hidden"> · changes not live</span>
            ) : null}
            {props.statusProblem ? (
              <StatusProblem {...props} problem={props.statusProblem} />
            ) : null}
          </p>
        </div>
        {props.publicName ? (
          <p className={cn('text-xs text-muted-foreground', phoneLine)}>
            Customers see: {props.publicName}
          </p>
        ) : null}
        <p className="hidden truncate text-xs text-muted-foreground sm:block">
          {propertyName}
        </p>
      </div>
      {reviewing ? null : <ReviewActions {...props} />}
    </header>
  )
}

/** " · no working code", the problem a link to where it is put right when there is one here. */
function StatusProblem({
  propertyId,
  portalId,
  problem,
  canReview,
  activeTab,
  activeSection,
}: PortalWorkspaceHeaderProps & Readonly<{ problem: WorkspaceStatusProblem }>) {
  const link =
    problem.fix === 'share' ? (
      <InlineLink
        to="/properties/$propertyId/portals/$portalId"
        params={{ propertyId, portalId }}
        search={{ tab: 'share' }}
        underline="always"
      >
        {problem.text}
      </InlineLink>
    ) : problem.fix === 'review' && canReview ? (
      <InlineLink
        to="/properties/$propertyId/portals/$portalId/review"
        params={{ propertyId, portalId }}
        search={{ tab: activeTab, section: activeSection }}
        underline="always"
      >
        {problem.text}
      </InlineLink>
    ) : (
      <span className="font-medium text-foreground">{problem.text}</span>
    )
  return (
    <>
      <span aria-hidden> · </span>
      <span className="sr-only">, </span>
      {link}
    </>
  )
}

function ReviewActions({
  propertyId,
  portalId,
  pendingNote,
  canReview,
  publishWaiting,
  activeTab,
  activeSection,
  saveStatus,
  openPage,
}: PortalWorkspaceHeaderProps) {
  const reviewSearch = { tab: activeTab, section: activeSection }
  return (
    // `contents` on a phone, so `order` can drop the save line under the first row;
    // one group from `sm`, so the button wraps with the note, never alone.
    <div className="contents sm:ml-auto sm:flex sm:flex-wrap sm:items-center sm:justify-end sm:gap-x-4 sm:gap-y-2">
      <div className="order-last flex basis-full flex-wrap items-center gap-x-3 gap-y-1 sm:order-none sm:basis-auto">
        {saveStatus}
        {pendingNote === null ? null : canReview ? (
          <Link
            to="/properties/$propertyId/portals/$portalId/review"
            params={{ propertyId, portalId }}
            search={reviewSearch}
            className={cn(
              'text-sm text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground max-sm:hidden',
              PHONE_LINK_TOUCH,
            )}
          >
            {pendingNote}
          </Link>
        ) : (
          <p className="text-sm text-muted-foreground max-sm:hidden">{pendingNote}</p>
        )}
      </div>
      {openPage}
      {canReview && publishWaiting ? (
        <Button asChild variant={activeTab === 'share' ? 'outline' : 'default'}>
          <Link
            to="/properties/$propertyId/portals/$portalId/review"
            params={{ propertyId, portalId }}
            search={reviewSearch}
          >
            Review &amp; publish
          </Link>
        </Button>
      ) : null}
    </div>
  )
}
