// The Google section's view never changes Portal goals. A read failure stays in this
// section; readers who cannot set goals receive only the other-goal slots.

import { useEffect, type ReactNode } from 'react'
import { useRouterState } from '@tanstack/react-router'
import type { PortalGoalCardView } from '#/contexts/reporting/monthly-goals/contracts'
import { RegionError } from '#/components/ui/region-error'
import { SectionTitle } from '#/components/ui/section-title'
import { Skeleton } from '#/components/ui/skeleton'
import { PortalGoalCard } from './portal-goal-card'
import type { PortalGoalCommands } from './portal-goal-card-ready'
import { portalGoalSectionLine } from './portal-goal-words'

/** The section's anchor: a link to the goal lands here (`#portal-goals`). */
const PORTAL_GOALS_SECTION_ID = 'portal-goals'

/** The section's title, which a link that leads here may hand the focus. */
const PORTAL_GOALS_TITLE_ID = 'portal-goals-title'

declare module '@tanstack/react-router' {
  interface HistoryState {
    /**
     * Set by a link to `#portal-goals` that hands the section's title the
     * focus once the section is drawn: the Google rating goal's done screen
     * ("See your portal goal"), which may lead here from another page.
     */
    focusPortalGoals?: true
  }
}

/** A read as the section draws it: its data, whether it failed, and its "Try again". */
export type PortalGoalRead = Readonly<{
  data: PortalGoalCardView | undefined
  failed: boolean
  retrying: boolean
  retry: () => void
}>

type Props = Readonly<{
  propertyId: string
  /** The card's read; null where no card is drawn. */
  card: PortalGoalRead | null
  canCreatePortal: boolean
  /** What the card sends (Use), handed down by the page. */
  commands: PortalGoalCommands
  overview?: Readonly<{ rating: ReactNode; propertyName: string }>
  extras?: ReactNode
  footer?: ReactNode
  /** The way to each month's result and the ended goals, at the very foot. */
  results?: ReactNode
}>

/**
 * The room the card takes while it is read, so the read that fills it moves
 * nothing below it. Measured in the compiled stories on 2026-10-18 for the
 * beta's most common card, the no-portal gate with its button: 178px at 320,
 * 375 and 390px, 158px from 640px (its fact takes two lines) and 150px from
 * 768px (the button drops its tap height). The first weeks' card is taller
 * (420px at 320px, 308px from 640px, with three Portals) and the unreadable
 * card shorter (102px). Each term below holds one of those bands and drops out
 * above it.
 */
const PORTAL_GOAL_PENDING_HEIGHT =
  'max(150px, min(158px, calc((768px - 100vw) * 1000)), min(178px, calc((640px - 100vw) * 1000)))'

/** Where the page's anchor lands: below the sticky header. */
const ANCHOR_MARGIN = '6rem'

function Pending() {
  return (
    <Skeleton
      aria-hidden="true"
      data-slot="portal-goal-pending"
      className="rounded-xl"
      style={{ minHeight: PORTAL_GOAL_PENDING_HEIGHT }}
    />
  )
}

function SectionCard({
  card,
  ...props
}: Readonly<{
  summary?: boolean
  card: PortalGoalRead
  propertyId: string
  canCreatePortal: boolean
  commands: PortalGoalCommands
}>) {
  if (card.failed) {
    return (
      <RegionError
        message="The monthly portal goal can’t be read right now."
        onRetry={card.retry}
        retrying={card.retrying}
      />
    )
  }
  if (card.data === undefined) return <Pending />
  return <PortalGoalCard card={card.data} {...props} />
}

/**
 * The title takes the focus when the address that drew the section asks for it
 * (`focusPortalGoals`), on whichever page the link was taken. Any other way to
 * `#portal-goals` (an address typed or bookmarked) leaves the focus alone; a
 * notice about the goal and its old address open `/goals/portals` instead.
 */
function useFocusOnArrival() {
  const asked = useRouterState({
    select: (state) => state.location.state.focusPortalGoals === true,
  })
  useEffect(() => {
    if (asked) document.getElementById(PORTAL_GOALS_TITLE_ID)?.focus()
  }, [asked])
}

export function PortalGoalSection({
  propertyId,
  card,
  canCreatePortal,
  commands,
  overview,
  extras,
  footer,
  results,
}: Props) {
  useFocusOnArrival()
  const line = card?.data === undefined ? null : portalGoalSectionLine(card.data)
  const portal =
    card === null ? null : (
      <SectionCard
        summary={overview !== undefined}
        card={card}
        propertyId={propertyId}
        canCreatePortal={canCreatePortal}
        commands={commands}
      />
    )
  return (
    <section
      id={PORTAL_GOALS_SECTION_ID}
      aria-labelledby={PORTAL_GOALS_TITLE_ID}
      className="flex flex-col gap-4"
      style={{ scrollMarginTop: ANCHOR_MARGIN }}
    >
      {overview ? (
        <div className="@container">
          {/* Two rows when side by side: the Google section's tabs, then both cards. */}
          <div className="grid items-start gap-x-5 border-y py-5 @max-4xl:gap-y-5 @4xl:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] @4xl:grid-rows-[auto_1fr] @4xl:gap-y-0">
            <div className="min-w-0 @4xl:row-span-2 @4xl:grid @4xl:grid-rows-subgrid">
              {overview.rating}
            </div>
            <div className="min-w-0 @4xl:col-start-2 @4xl:row-start-2 @4xl:border-l @4xl:pl-5">
              {portal}
            </div>
          </div>
        </div>
      ) : null}
      {/* Under the goal's card, a title with nothing after it is for screen readers
          and for the links that focus it. */}
      <div
        className={
          overview && card?.data?.state === 'goal'
            ? 'flex flex-wrap items-baseline justify-between gap-2 last:sr-only'
            : 'flex flex-col gap-1'
        }
      >
        {/* Focusable, so a link that leads here (`#portal-goals`) can hand it the focus. */}
        <SectionTitle id={PORTAL_GOALS_TITLE_ID} tabIndex={-1} className="outline-none">
          Portal goals
        </SectionTitle>
        {overview && card?.data?.state === 'goal' ? (
          <p className="hidden text-sm text-muted-foreground md:block">
            {overview.propertyName}
          </p>
        ) : line === null ? null : (
          <p className="text-sm text-muted-foreground">{line}</p>
        )}
      </div>
      {overview ? null : portal}
      {extras}
      {footer}
      {results}
    </section>
  )
}
