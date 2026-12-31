// The Properties list's cells (docs/plan/property-list-table.md rows 4–8).
//
// Only the property name keeps the link accent: it is the row's one way to open
// the property. The attention and setup cells are links too, but figures must
// not turn purple (row 2 of the plan's findings), so those links name their ink.
import { Link } from '@tanstack/react-router'
import { Building2, Check, Link2Off } from 'lucide-react'
import { RatingFigure } from '#/components/ui/rating-figure'
import { StatusBadge } from '#/components/ui/status-badge'
import { Skeleton } from '#/components/ui/skeleton'
import {
  PHONE_LINK_TOUCH,
  ROW_FIGURE_LINK,
  ROW_NAME_LINK,
} from '#/components/ui/row-link'
import { cn } from '#/shared/class-names/utils'
import { PROPERTY_LIFECYCLE_STATUS } from '#/contexts/property/lifecycle/ui/property-lifecycle-model'
import {
  propertySetupStepLabel,
  propertySetupStepSearch,
  propertySetupStepTarget,
} from '../../../../../components/features/property-setup/property-setup-steps'
import {
  attentionQualifiers,
  attentionTarget,
  googleLinkNotice,
  type DataState,
  type PropertyComparison,
  type PropertyListRow,
  type PropertySetupProgress,
} from './property-list-view'
import { formatNumber, formatShortDate } from '#/shared/format/format'

/** A link that keeps its own display and still reaches 44 px on a phone. */
const PHONE_TOUCH_BOX =
  'max-md:min-h-(--control-touch) max-md:min-w-(--control-touch) max-md:content-center'

function Pending({ className }: Readonly<{ className?: string }>) {
  return <Skeleton className={cn('h-4', className)} aria-hidden="true" />
}

export function PropertyNameCell({ row }: Readonly<{ row: PropertyListRow }>) {
  const { property } = row
  const notice = googleLinkNotice(property.googleBindingState)
  const location = property.address?.trim() || row.country
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="hidden size-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground @6xl:flex">
        <Building2 className="size-4" aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            to="/properties/$propertyId"
            params={{ propertyId: property.id }}
            className={cn('truncate font-medium', PHONE_LINK_TOUCH, ROW_NAME_LINK)}
          >
            {property.name}
          </Link>
          {row.paused ? (
            <StatusBadge status="suspended" map={PROPERTY_LIFECYCLE_STATUS} />
          ) : null}
        </div>
        {location || notice ? (
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            {location ? (
              <span className="truncate" title={location}>
                {location}
              </span>
            ) : null}
            {notice ? (
              <Link
                to="/properties/$propertyId/settings/google"
                params={{ propertyId: property.id }}
                aria-label={`${notice} for ${property.name}`}
                className={cn(
                  'inline-flex items-center gap-1 font-medium text-warn',
                  PHONE_TOUCH_BOX,
                  ROW_NAME_LINK,
                )}
              >
                <Link2Off className="size-3" aria-hidden="true" />
                {notice}
              </Link>
            ) : null}
          </p>
        ) : null}
      </div>
    </div>
  )
}

type FigureProps = Readonly<{
  comparison: PropertyComparison | undefined
  fleet: DataState
}>

/** No Google numbers for the Property's current binding: a dash, named for a screen reader. */
function NoGoogleNumbers({ what }: Readonly<{ what: string }>) {
  return (
    <span className="text-muted-foreground">
      <span aria-hidden="true">–</span>
      <span className="sr-only">{what}</span>
    </span>
  )
}

/**
 * Google's own number (decision 16). Numbers more than a day old, or read
 * while Google is not linked, are Google's last ones: they keep their date.
 */
export function RatingValue({
  comparison,
  fleet,
  now,
}: FigureProps & Readonly<{ now: Date }>) {
  if (!comparison)
    return fleet === 'loading' ? <Pending className="ml-auto w-10" /> : null
  const { google } = comparison
  if (google === null) return <NoGoogleNumbers what="No rating from Google yet" />
  if (google.shows === null) {
    return <span className="text-muted-foreground">No reviews</span>
  }
  const asOf = google.current
    ? null
    : formatShortDate(google.asOf, comparison.timezone, now)
  return (
    <span className="inline-flex flex-col items-end">
      <RatingFigure value={google.shows} className="font-medium" />
      {asOf === null ? null : (
        <span className="text-xs whitespace-nowrap text-muted-foreground">
          as of {asOf}
        </span>
      )}
    </span>
  )
}

/** Google's own review count. */
export function ReviewsValue({ comparison, fleet }: FigureProps) {
  if (!comparison)
    return fleet === 'loading' ? <Pending className="ml-auto w-12" /> : null
  if (comparison.google === null) {
    return <NoGoogleNumbers what="No review count from Google yet" />
  }
  const count = comparison.google.reviewCount
  return (
    <span className="tabular-nums">
      {formatNumber(count)}
      {/* The column header names the figure in the table; stacked, the words do. */}
      <span className="@4xl:sr-only"> {count === 1 ? 'review' : 'reviews'}</span>
    </span>
  )
}

export function AttentionValue({
  comparison,
  fleet,
  propertyId,
  propertyName,
}: FigureProps & Readonly<{ propertyId: string; propertyName: string }>) {
  if (!comparison) return fleet === 'loading' ? <Pending className="w-16" /> : null
  const { attention } = comparison
  if (attention.total === 0) {
    return <span className="text-muted-foreground">Nothing waiting</span>
  }
  const target = attentionTarget(attention)
  const qualifiers = attentionQualifiers(attention)
  const label = [
    `${attention.total} need attention at ${propertyName}`,
    qualifiers.map((qualifier) => qualifier.text).join(', '),
  ]
    .filter(Boolean)
    .join(': ')
  const content = (
    <>
      <span className="font-semibold tabular-nums">{attention.total}</span>
      <span className="text-muted-foreground @4xl:hidden">need attention</span>
      {qualifiers.map((qualifier) => (
        <span
          key={qualifier.text}
          className={cn(
            "text-xs before:mr-1.5 before:text-muted-foreground before:content-['·']",
            qualifier.urgent ? 'font-medium text-negative' : 'text-muted-foreground',
          )}
        >
          {qualifier.text}
        </span>
      ))}
    </>
  )
  const className = cn(
    'inline-flex flex-wrap items-baseline gap-x-1.5',
    PHONE_TOUCH_BOX,
    ROW_FIGURE_LINK,
  )
  // Work the fleet counts without a page to open (a rating drop, on a bounded
  // window): the figure stands, without a link.
  if (target === null) {
    return (
      <span className="inline-flex flex-wrap items-baseline gap-x-1.5">{content}</span>
    )
  }
  if (target === 'goals') {
    return (
      <Link
        to="/properties/$propertyId/goals"
        params={{ propertyId }}
        search={{ view: 'active' }}
        hash="portal-goals"
        aria-label={label}
        className={className}
      >
        {content}
      </Link>
    )
  }
  return (
    <Link
      to="/properties/$propertyId/reviews"
      params={{ propertyId }}
      search={{ queue: target }}
      aria-label={label}
      className={className}
    >
      {content}
    </Link>
  )
}

function Segments({ done, total }: Readonly<{ done: number; total: number }>) {
  return (
    <span className="flex gap-0.5" aria-hidden="true">
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={cn(
            'h-1.5 w-2.5 rounded-[2px]',
            index < done ? 'bg-foreground/70' : 'bg-border',
          )}
        />
      ))}
    </span>
  )
}

/**
 * The cell while setup is being read: the two lines it will have, so the row
 * does not grow when the figures arrive (a one-line bar became a progress line
 * and a next-step line, 63 to 79 px, and the rows below moved with it).
 */
function SetupPending() {
  return (
    <span className="flex flex-col gap-0.5" aria-hidden="true">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="h-4 w-32" />
    </span>
  )
}

/**
 * The next step is one line, whatever it says: the column is 160 to 176px wide
 * and a longer step ("Connect Google Business Profile") wrapped to a second
 * line, which made the loaded cell taller than the placeholder. The whole step
 * stays in `title`, and the link's `aria-label` already carries it.
 */
const NEXT_STEP_LINE = 'block truncate text-xs text-muted-foreground @3xl:max-w-40'

export function SetupValue({
  setup,
  state,
  propertyId,
  propertyName,
}: Readonly<{
  setup: PropertySetupProgress | undefined
  state: DataState
  propertyId: string
  propertyName: string
}>) {
  if (!setup) return state === 'loading' ? <SetupPending /> : null
  const { completedCount, stepCount, nextStep } = setup
  if (nextStep === null) {
    return (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <Check className="size-3.5 text-positive" aria-hidden="true" />
        Done
      </span>
    )
  }
  const next =
    nextStep.status === 'needs_admin'
      ? 'Waiting on an account admin'
      : propertySetupStepLabel(nextStep)
  const progress = (
    <span className="inline-flex items-center gap-2">
      <Segments done={completedCount} total={stepCount} />
      <span className="tabular-nums">
        {completedCount} of {stepCount}
      </span>
    </span>
  )
  const target = nextStep.status === 'pending' ? propertySetupStepTarget(nextStep) : null
  if (target === null) {
    return (
      <span className="flex flex-col gap-0.5">
        {progress}
        <span className={NEXT_STEP_LINE} title={next}>
          {next}
        </span>
      </span>
    )
  }
  return (
    <Link
      to={target}
      params={{ propertyId }}
      search={propertySetupStepSearch(nextStep)}
      aria-label={`Setup ${completedCount} of ${stepCount} at ${propertyName}. Next: ${next}`}
      className={cn(
        'flex flex-col gap-0.5 max-md:min-h-(--control-touch) max-md:justify-center',
        ROW_FIGURE_LINK,
      )}
    >
      {progress}
      <span className={NEXT_STEP_LINE} title={`Next: ${next}`}>
        Next: {next}
      </span>
    </Link>
  )
}
