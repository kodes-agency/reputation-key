// The Portals overview's results strip (boards 01, 10 and 11): the window the
// figures cover and its five measures over every Portal of the Property (or, on
// the All properties page, of the whole Organization), in the same ruled strip a
// single Portal's Results tab prints. The range is the strip's own remembered
// choice from the shared presets (the Results page keeps its period in its
// address, so the two are separate). There is no All Time: a lifetime figure
// comes from the lifetime aggregate, not from readings.
import { Fragment, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight } from 'lucide-react'
import { useIsMobile } from '#/components/hooks/use-mobile'
import { buttonVariants } from '#/components/ui/button'
import { RegionError } from '#/components/ui/region-error'
import { RangeControl } from '#/components/ui/range-control'
import { cn } from '#/shared/class-names/utils'
import type { PortalResultsTimeRange } from '#/contexts/reporting/public-api'
import {
  PortalResultsLoadingStrip,
  PortalResultsStrip,
} from '../../../../contexts/reporting/portal-results/ui/portal-results-strip'
import { PORTAL_OVERVIEW_RANGES } from '../../../../contexts/reporting/portal-results/ui/portal-results-window'
import { INBOX_WAITING_QUEUE, inboxWaitingLabel } from './portal-overview-inbox'
import type { PortalOverviewResultsState } from './portal-overview-results'
import { organizationScopeLine } from './portal-overview-strip-scope'
import {
  UncountedScansNote,
  type UncountedScanPortal,
} from './portal-overview-uncounted-note'

/** What the route tells the page about the results: where they are, and the window. */
export type PortalOverviewResultsControls = Readonly<{
  state: PortalOverviewResultsState
  timeRange: PortalResultsTimeRange
  onTimeRangeChange: (timeRange: PortalResultsTimeRange) => void
  onRetry: () => void
  /** The figures shown are the previous range's while the new ones load. */
  busy?: boolean
}>

type Props = Readonly<{
  controls: PortalOverviewResultsControls
  /** The Property the strip is for; null is the whole Organization. */
  propertyId: string | null
  /** Organization strip: how many Properties the list shows, to say when the total has fewer. */
  propertiesListed?: number
  /** One group's own figures (a group's page) instead of every Portal of the Property. */
  groupId?: string
  /**
   * Property scope only: how many private notes from its Portals wait in the
   * Inbox, linked under the Private notes figure. Null or zero leaves the link
   * out; the Organization's and a group's strips never carry it.
   */
  inboxWaiting?: number | null
  /** Live Portals whose scans nobody counted (an older code): the strip says they are not in it. */
  uncounted?: readonly UncountedScanPortal[]
}>

const COLLAPSE_NOTE = 'collapsed properties stay collapsed for you'

function stripOf(
  state: PortalOverviewResultsState,
  propertyId: string | null,
  groupId: string | undefined,
) {
  if (state.status !== 'ready') return null
  if (propertyId === null) return state.index.total()
  return groupId === undefined
    ? state.index.strip(propertyId)
    : state.index.groupStrip(groupId)
}

/** "Sep 1 – Sep 30, Sofia time · all portals · compared with …"; the Organization's says "all properties". */
function scopeLine(
  state: PortalOverviewResultsState,
  strip: ReturnType<typeof stripOf>,
  propertyId: string | null,
  propertiesListed: number | undefined,
  groupId: string | undefined,
): string {
  const everything =
    propertyId === null
      ? organizationScopeLine(
          state.status === 'ready' ? state.index.propertiesRead : null,
          propertiesListed,
        )
      : groupId === undefined
        ? 'all portals'
        : 'this group'
  const covered = strip?.caption ? `${strip.caption} · ${everything}` : everything
  // A non-breaking space keeps the dot off the start of a wrapped line.
  return strip?.comparedWith
    ? `${covered}\u00a0· compared with ${strip.comparedWith}`
    : covered
}

/**
 * "3 waiting in Inbox →", the Private notes cell's detail line, into the Inbox's
 * private feedback queue for the Property. The accent link colour and the cell
 * detail's size are the boards'; on a phone it is a tap target (the Button's own
 * `touch` minimum), on a desktop the line's own height.
 */
function InboxWaitingLink({
  propertyId,
  label,
}: Readonly<{ propertyId: string; label: string }>) {
  return (
    <Link
      to="/inbox"
      search={{ propertyId, queue: INBOX_WAITING_QUEUE }}
      className={cn(
        buttonVariants({ variant: 'link', size: 'inline', touch: true }),
        'justify-start gap-1 text-xs leading-4',
      )}
    >
      {label}
      <ArrowRight className="size-3" aria-hidden="true" />
    </Link>
  )
}

export function PortalOverviewResultsStrip({
  controls,
  propertyId,
  propertiesListed,
  groupId,
  inboxWaiting = null,
  uncounted = [],
}: Props) {
  const { state, timeRange, onTimeRangeChange, onRetry, busy = false } = controls
  if (state.status === 'off') return null
  const strip = stripOf(state, propertyId, groupId)
  const waitingLabel =
    propertyId !== null && groupId === undefined ? inboxWaitingLabel(inboxWaiting) : null
  return (
    <section aria-label="Results" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <RangeControl
          value={timeRange}
          onValueChange={onTimeRangeChange}
          options={PORTAL_OVERVIEW_RANGES}
        />
        <p className="text-sm text-muted-foreground first-letter:uppercase">
          {scopeLine(state, strip, propertyId, propertiesListed, groupId)}
        </p>
      </div>
      {state.status === 'loading' ? <PortalResultsLoadingStrip /> : null}
      {state.status === 'failed' ? (
        <RegionError
          size="compact"
          message="Results couldn’t be loaded."
          description="The list of portals is unaffected."
          onRetry={onRetry}
          retrying={state.retrying === true}
        />
      ) : null}
      {strip ? (
        <div className={cn('transition-opacity', busy && 'opacity-75')} aria-busy={busy}>
          <PortalResultsStrip
            cells={strip.cells}
            notesDetail={
              propertyId !== null && waitingLabel !== null ? (
                <InboxWaitingLink propertyId={propertyId} label={waitingLabel} />
              ) : undefined
            }
          />
        </div>
      ) : null}
      {strip ? <UncountedScansNote portals={uncounted} /> : null}
    </section>
  )
}

/**
 * The two parts of a Portals page: the results above the list, and on a phone, where
 * they would fill the first screen, below it. The document has the order of the screen,
 * so a keyboard and a screen reader follow it.
 */
export function PortalResultsAndList({
  results,
  list,
}: Readonly<{ results: ReactNode; list: ReactNode }>) {
  const isMobile = useIsMobile()
  const resultsPart = <Fragment key="results">{results}</Fragment>
  const listPart = <Fragment key="list">{list}</Fragment>
  return isMobile ? [listPart, resultsPart] : [resultsPart, listPart]
}

/** The footer line under the table: the window, the zone and the floor for an average. */
export function PortalOverviewResultsFooter({ controls, propertyId, groupId }: Props) {
  const { state, busy = false } = controls
  const strip = stripOf(state, propertyId, groupId)
  if (!strip) return null
  return (
    <p
      aria-busy={busy}
      className={cn(
        'text-xs text-muted-foreground transition-opacity',
        busy && 'opacity-75',
      )}
    >
      {propertyId === null ? `${strip.footer} · ${COLLAPSE_NOTE}` : strip.footer}
    </p>
  )
}
