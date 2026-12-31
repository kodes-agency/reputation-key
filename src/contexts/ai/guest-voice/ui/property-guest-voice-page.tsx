import type { BusinessFamily } from '#/shared/google-contracts/google-business-family'
import type { GoogleNumbersView } from '#/contexts/reporting/public-api'
import { RangeBusyRegion } from '#/components/features/dashboard/range-busy-region'
import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { trailCrumbs } from '#/components/layout/page-identity'
import { PageShell } from '#/components/layout/page-shell'
import { RangeControl } from '#/components/ui/range-control'
import { Skeleton } from '#/components/ui/skeleton'
import type { GuestVoiceRange } from '#/shared/dashboard/dashboard-range'
import { GuestVoiceHowWeCount } from './guest-voice-how-we-count'
import { GuestVoiceRatingGoal } from './guest-voice-rating-goal'
import type { GuestVoiceGoalFacts } from './guest-voice-rating-goal-words'
import { GuestVoiceV2Body, hasPeriod, type GuestVoiceV2View } from './guest-voice-v2-body'
import type { GuestVoiceRetry } from './guest-voice-reads'
import { GUEST_VOICE_V2_RANGE_OPTIONS } from './property-guest-voice-ranges'
import {
  GuestVoiceDisabled,
  GuestVoiceReadFailed,
  GuestVoiceUnknownTotal,
} from './property-guest-voice-state'

/**
 * What the route hands the page for the chosen range:
 * - `loading`: nothing read for it yet; the header and range stay put.
 * - `disabled`: AI analysis is off; there is no range to choose.
 * - `failed`: the read failed or its answer could not be used (`reload`: a stale tab
 *   whose reload was declined); the range stays usable.
 * - `read`: the current accepted page read, any variant, with the reader's manual
 *   recheck: a bounded failure (a scope change included) is always offered a retry.
 */
export type GuestVoicePageContent =
  | Readonly<{ kind: 'loading' }>
  | Readonly<{ kind: 'disabled' }>
  | Readonly<{ kind: 'failed'; retry: GuestVoiceRetry; reload?: boolean }>
  | Readonly<{ kind: 'read'; view: GuestVoicePageView }>

/** A read as the page draws it: the reader's recheck always comes with it. */
export type GuestVoicePageView = GuestVoiceV2View & Readonly<{ retry: GuestVoiceRetry }>

export type PropertyGuestVoicePageProps = Readonly<{
  propertyId: string
  propertyName: string
  businessFamily?: BusinessFamily | null
  /** Already a read range: a historic `all` arrives as `auto`. */
  range: GuestVoiceRange
  onRangeChange: (range: GuestVoiceRange) => void
  /** The range just chosen and still being read: its segment shows the wait. */
  pendingRange?: GuestVoiceRange
  /** The previous range's read is shown, dimmed, while `pendingRange` loads. */
  busy?: boolean
  content: GuestVoicePageContent
  /** The rating goal and Google's figures are their own reads: shown whatever Guest voice's state. */
  ratingGoal?: GuestVoiceGoalFacts | null
  googleNumbers?: GoogleNumbersView | null
}>

function GuestVoiceLoading() {
  return (
    <div className="flex flex-col gap-4 md:gap-6" aria-hidden="true">
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  )
}

function PageContent({
  propertyId,
  businessFamily,
  content,
  busy,
}: Readonly<{
  propertyId: string
  businessFamily: BusinessFamily | null | undefined
  content: GuestVoicePageContent
  busy: boolean
}>) {
  switch (content.kind) {
    case 'loading':
      return <GuestVoiceLoading />
    case 'disabled':
      return <GuestVoiceDisabled propertyId={propertyId} />
    case 'failed':
      return <GuestVoiceReadFailed retry={content.retry} reload={content.reload} />
  }
  const { view } = content
  const { read } = view
  if (read.status === 'disabled') return <GuestVoiceDisabled propertyId={propertyId} />
  if (read.status === 'failed')
    return <GuestVoiceReadFailed retry={view.retry} reason={read.reason} />
  if (read.status === 'unknown_total')
    return <GuestVoiceUnknownTotal retry={view.retry} />
  if (!hasPeriod(read)) return null
  return (
    <GuestVoiceV2Body
      propertyId={propertyId}
      businessFamily={businessFamily}
      view={{ ...view, read }}
      busy={busy}
    />
  )
}

/**
 * Guest voice for one property. The header, its rating goal and the range control keep
 * their places through loading, counts-only, settled and failed reads, so focus on the
 * range survives every answer; only disabled analysis has no range to choose.
 */
export function PropertyGuestVoicePage({
  propertyId,
  propertyName,
  businessFamily,
  range,
  onRangeChange,
  pendingRange,
  busy = false,
  content,
  ratingGoal,
  googleNumbers,
}: PropertyGuestVoicePageProps) {
  const view = content.kind === 'read' ? content.view : null
  const disabled = content.kind === 'disabled' || view?.read.status === 'disabled'
  const goal = ratingGoal ?? view?.ratingGoal ?? null
  const google = googleNumbers ?? view?.googleNumbers ?? null
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title={NAV_LABEL.guests}
        titleAside={
          view && hasPeriod(view.read) ? (
            <GuestVoiceHowWeCount read={view.read} range={range} />
          ) : undefined
        }
        meta={
          google?.shows != null || goal
            ? [
                <GuestVoiceRatingGoal
                  key="rating"
                  propertyId={propertyId}
                  goal={goal}
                  google={google}
                />,
              ]
            : undefined
        }
        breadcrumbs={trailCrumbs(
          'property',
          { propertyId, propertyName },
          NAV_LABEL.guests,
        )}
        // Analysis that is off has nothing to choose a window for.
        actions={
          disabled ? undefined : (
            <RangeControl
              value={range}
              onValueChange={onRangeChange}
              options={GUEST_VOICE_V2_RANGE_OPTIONS}
              pendingValue={pendingRange}
            />
          )
        }
      />
      <RangeBusyRegion busy={busy}>
        <PageContent
          propertyId={propertyId}
          businessFamily={businessFamily}
          content={content}
          busy={busy}
        />
      </RangeBusyRegion>
    </PageShell>
  )
}
