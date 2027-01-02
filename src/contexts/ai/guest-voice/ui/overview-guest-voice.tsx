// The Customer voice row of Overview (redesign rows 4, 12).
//
// One row, not a section. It reads through the shared page reader (the same entry, key
// and refresh policy as the Customer voice page, so opening the page from here finds it
// warm) and leads with what matters most: a serious report, opening its exact detail,
// then the coverage line, then the first recurring complaint and strength.
//
// Self-contained and failure-isolated: its own retry, so the other Overview sections
// stay usable whatever this row's read does. It is offered on a failure, on a counts-only
// answer a read can still change, and on a range too large to count, which the design
// keeps with a retry. A property with the capability off gets the one line and the
// action that turns it on (row 12).
import { useMemo, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { MessagesSquare } from 'lucide-react'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import { Badge } from '#/components/ui/badge'
import { Button } from '#/components/ui/button'
import { RetryButton } from '#/components/ui/region-error'
import { ROW_FIGURE_LINK } from '#/components/ui/row-link'
import { Skeleton } from '#/components/ui/skeleton'
import { cn } from '#/shared/class-names/utils'
import { formatNumber } from '#/shared/format/format'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import type { GuestVoicePageRead, GuestVoicePeriodPageRead } from '../contracts'
import { concernCoverageOf } from '../guest-voice-interactive-rules.contracts'
import {
  changeKeyOf,
  countsAnswer,
  GuestVoiceChangeAnnouncer,
  GuestVoiceCoverage,
  periodCoverageText,
  type GuestVoiceChange,
} from './guest-voice-coverage'
import {
  useGuestVoicePageRead,
  type GuestVoicePageFetcher,
  type GuestVoiceRetry,
} from './guest-voice-reads'
import { reviewsPhrase } from './guest-voice-words'
import {
  OVERVIEW_GUEST_VOICE_RANGE,
  overviewGuestVoiceModel,
  overviewIssueCountText,
  overviewLeadSearch,
  type OverviewGuestVoiceModel,
  type OverviewIssue,
  type OverviewSerious,
} from './overview-guest-voice-issues'
import { guestVoiceFailureText } from './property-guest-voice-state'

export type OverviewGuestVoiceServerFns = Readonly<{
  getGuestVoice: GuestVoicePageFetcher
}>

function Row({
  children,
  action,
}: Readonly<{ children: ReactNode; action?: ReactNode }>) {
  return (
    <section aria-labelledby="overview-guest-voice" className="space-y-3">
      <h2 id="overview-guest-voice" className="text-lg font-semibold tracking-tight">
        Customer voice
      </h2>
      <div className="flex flex-col items-start gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <MessagesSquare
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-2">{children}</div>
        </div>
        {action}
      </div>
    </section>
  )
}

function ReadMore({
  propertyId,
  label = 'All topics',
}: Readonly<{ propertyId: string; label?: string }>) {
  return (
    <Button asChild variant="outline" className="shrink-0">
      <Link to="/properties/$propertyId/guests" params={{ propertyId }}>
        {label}
      </Link>
    </Button>
  )
}

function AnalysisOff({ propertyId }: Readonly<{ propertyId: string }>) {
  const { can } = usePermissions()
  const canManage = can('ai.manage')
  return (
    <Row
      action={
        canManage ? (
          <Button asChild variant="outline" className="shrink-0">
            <Link to="/properties/$propertyId/settings/ai" params={{ propertyId }}>
              Turn on AI analysis
            </Link>
          </Button>
        ) : undefined
      }
    >
      <p className="text-sm">
        Turn on AI analysis to see what customers praise and complain about.
      </p>
      {canManage ? null : (
        <p className="text-sm text-muted-foreground">
          An account admin can turn it on in this property&apos;s AI settings.
        </p>
      )}
    </Row>
  )
}

function LocalRetry({ retry }: Readonly<{ retry: GuestVoiceRetry }>) {
  const { tryAgain, reloading } = useReadRetry(retry.onRetry)
  return <RetryButton onRetry={tryAgain} retrying={retry.retrying || reloading} />
}

/** This row's own Try again beside the way to the page. */
function RetryBeside({
  retry,
  children,
}: Readonly<{ retry: GuestVoiceRetry; children: ReactNode }>) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <LocalRetry retry={retry} />
      {children}
    </div>
  )
}

/**
 * This row's own failure, why when the server said, and always a retry of its read:
 * the rest of Overview untouched.
 */
function Unavailable({
  message,
  why,
  retry,
}: Readonly<{ message: string; why?: string; retry: GuestVoiceRetry }>) {
  return (
    <Row action={<LocalRetry retry={retry} />}>
      <p className="text-sm">{message}</p>
      <p className="text-sm text-muted-foreground">
        {why ? `${why} ` : ''}Everything else on this page still works.
      </p>
    </Row>
  )
}

/**
 * The matching drawer proves the complete set of reviews, including replies
 * that an ordinary Inbox search would omit.
 */
function IssueChip({
  tone,
  issue,
  model,
  propertyId,
  searchPermitted,
}: Readonly<{
  tone: 'praise' | 'complaint'
  issue: OverviewIssue
  model: OverviewGuestVoiceModel
  propertyId: string
  searchPermitted: boolean
}>) {
  const name = tone === 'praise' ? 'Praise' : 'Complaints'
  const text = overviewIssueCountText(issue)
  const badge = (
    <Badge variant={tone === 'praise' ? 'positive' : 'negative'}>{name}</Badge>
  )
  if (!searchPermitted)
    return (
      <span className="flex items-center gap-1.5">
        {badge}
        {text}
      </span>
    )
  return (
    <Link
      to="/properties/$propertyId/guests"
      params={{ propertyId }}
      search={overviewLeadSearch(
        {
          kind: 'issue',
          issueId: issue.issueId,
          sense: tone,
        },
        model,
      )}
      aria-label={`${name}: ${text}; open Customer voice`}
      className={cn('flex min-h-11 items-center gap-1.5 md:min-h-0', ROW_FIGURE_LINK)}
    >
      {badge}
      {text}
    </Link>
  )
}

/** "9 serious reports in 2 groups": every group's reviews, beyond the lead too. */
function seriousTotalText(serious: OverviewSerious): string {
  const reports = `${formatNumber(serious.reviewCount)} serious ${
    serious.reviewCount === 1 ? 'report' : 'reports'
  }`
  return serious.groupCount > 1
    ? `${reports} in ${formatNumber(serious.groupCount)} groups`
    : reports
}

/** The first ordered group opens its own detail on the Customer voice page: same count, same target. */
function SeriousLead({
  propertyId,
  serious,
  model,
}: Readonly<{
  propertyId: string
  serious: OverviewSerious
  model: OverviewGuestVoiceModel
}>) {
  const { lead } = serious
  return (
    <div className="flex flex-col items-start gap-1.5">
      {lead ? (
        <Button asChild variant="outline" size="sm" wrap>
          <Link
            to="/properties/$propertyId/guests"
            params={{ propertyId }}
            search={overviewLeadSearch(lead.target, model)}
          >
            {lead.title} · {reviewsPhrase(lead.reviewCount)}
          </Link>
        </Button>
      ) : null}
      <p className="text-sm text-muted-foreground">{seriousTotalText(serious)}</p>
    </div>
  )
}

/** What the row announces when a refresh changes it, and only then. */
function overviewChanges(
  read: GuestVoicePeriodPageRead,
  model: OverviewGuestVoiceModel,
): readonly GuestVoiceChange[] {
  const coverage = `${periodCoverageText(read.coverage.selected)}.`
  return [
    {
      key: `${model.bounds.startLocalDate}|${model.bounds.endLocalDate}|${coverage}`,
      text: coverage,
    },
    {
      key: changeKeyOf(model.serious),
      text:
        model.serious && model.serious.reviewCount > 0
          ? `${seriousTotalText(model.serious)}.`
          : 'No serious report is listed.',
    },
    {
      key: changeKeyOf([read.status, model.complaint, model.praise, model.sentence]),
      text: 'The summary changed.',
    },
  ]
}

/**
 * What a period read says: its counts-only answer (with why it may still change), or its
 * findings: the sentence and the lead praise and complaint, or that none stands out.
 */
function PeriodFindings({
  propertyId,
  model,
  counts,
  searchPermitted,
}: Readonly<{
  propertyId: string
  model: OverviewGuestVoiceModel
  counts: ReturnType<typeof countsAnswer> | null
  searchPermitted: boolean
}>) {
  if (counts) {
    return (
      <>
        <p className="text-sm">{counts.answer}</p>
        {counts.offerRetry && counts.hint ? (
          <p className="text-sm text-muted-foreground">{counts.hint}</p>
        ) : null}
      </>
    )
  }
  const { complaint, praise, sentence } = model
  if (!praise && !complaint) {
    return (
      <p className="text-sm">No issue or praise stands out in the reviews assessed.</p>
    )
  }
  return (
    <>
      {sentence === null ? null : <p className="text-sm font-medium">{sentence}</p>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {praise ? (
          <IssueChip
            tone="praise"
            issue={praise}
            model={model}
            propertyId={propertyId}
            searchPermitted={searchPermitted}
          />
        ) : null}
        {complaint ? (
          <IssueChip
            tone="complaint"
            issue={complaint}
            model={model}
            propertyId={propertyId}
            searchPermitted={searchPermitted}
          />
        ) : null}
      </div>
    </>
  )
}

/**
 * A period read's row. A counts-only answer a read can still change (a start not yet
 * checked, a facts gap, a 12-month total that can't be checked) says why and offers this
 * row's own Try again beside the way to the page; a settled answer stays one sentence.
 */
function PeriodRow({
  propertyId,
  read,
  retry,
}: Readonly<{
  propertyId: string
  read: GuestVoicePeriodPageRead
  retry: GuestVoiceRetry
}>) {
  const model = useMemo(() => overviewGuestVoiceModel(read), [read])
  const changes = useMemo(() => overviewChanges(read, model), [read, model])
  const counts = read.status === 'ready' ? null : countsAnswer(read)
  const { serious } = model
  const readMore = (
    <ReadMore
      propertyId={propertyId}
      label={read.status === 'ready' ? 'All topics' : 'Open Customer voice'}
    />
  )
  return (
    <Row
      action={
        counts?.offerRetry ? (
          <RetryBeside retry={retry}>{readMore}</RetryBeside>
        ) : (
          readMore
        )
      }
    >
      <GuestVoiceChangeAnnouncer parts={changes} />
      {serious && serious.reviewCount > 0 ? (
        <SeriousLead propertyId={propertyId} serious={serious} model={model} />
      ) : null}
      <GuestVoiceCoverage coverage={read.coverage.selected} />
      <PeriodFindings
        propertyId={propertyId}
        model={model}
        counts={counts}
        searchPermitted={read.inboxSearch === 'permitted'}
      />
    </Row>
  )
}

/**
 * The row for one accepted page read, any variant: what the reader's answer says, with
 * its retry. Every finding of a period with comments still owed an assessment is shown
 * under the coverage line's provisional label, which goes once the work settles.
 */
export function OverviewGuestVoiceAnswer({
  propertyId,
  page,
  retry,
}: Readonly<{ propertyId: string; page: GuestVoicePageRead; retry: GuestVoiceRetry }>) {
  switch (page.status) {
    case 'disabled':
      return <AnalysisOff propertyId={propertyId} />
    case 'failed':
      return (
        <Unavailable
          message="Customer voice couldn’t be loaded."
          why={guestVoiceFailureText(page.reason)}
          retry={retry}
        />
      )
    case 'unknown_total':
      // No valid population: the range stays and a retry is offered, as on the page.
      return (
        <Row
          action={
            <RetryBeside retry={retry}>
              <ReadMore propertyId={propertyId} label="Open Customer voice" />
            </RetryBeside>
          }
        >
          <p className="text-sm">
            Too many reviews to count in one read. A shorter range on the Customer voice
            page shows them.
          </p>
        </Row>
      )
    default:
      return <PeriodRow propertyId={propertyId} read={page} retry={retry} />
  }
}

export function useOverviewGuestVoice({
  propertyId,
  serverFns,
}: Readonly<{ propertyId: string; serverFns: OverviewGuestVoiceServerFns }>) {
  return useGuestVoicePageRead({
    scope: useTenantScope(),
    propertyId,
    range: OVERVIEW_GUEST_VOICE_RANGE,
    getPage: serverFns.getGuestVoice,
  })
}

type Reading = ReturnType<typeof useOverviewGuestVoice>

/** With no daily check or reports, only a fully checked selection proves a quiet day. */
function reportFromCounts(selected: GuestVoicePeriodPageRead['coverage']['selected']) {
  if (selected.breakdown.status === 'known' && selected.textReviewCount === 0)
    return 'none' as const
  switch (concernCoverageOf(selected)) {
    case 'complete':
      return 'none' as const
    case 'provisional':
      return 'checking' as const
    case 'partial':
      return 'unavailable' as const
  }
}

export function overviewReport(reading: Reading) {
  if (reading.status === 'loading') return 'checking' as const
  if (reading.status !== 'ready') return 'unavailable' as const
  const page = reading.page
  if (page.status === 'disabled') return 'none' as const
  if (!('coverage' in page)) return 'unavailable' as const
  const report = page.dailyConcern
  if (report === null) return 'none' as const
  if (page.status === 'preparing')
    return page.coverage.selected.breakdown.status === 'unknown' &&
      page.coverage.selected.breakdown.reason === 'starting'
      ? ('checking' as const)
      : ('unavailable' as const)
  if (typeof report === 'string') return report
  const groups = page.seriousConcerns
  if (!report)
    return groups?.groupCount
      ? ('unavailable' as const)
      : reportFromCounts(page.coverage.selected)
  if (!groups) return 'unavailable' as const
  const group = [...groups.items, ...groups.additionalItems].find(
    (item) => item.key === report.key,
  )
  if (!group) return 'unavailable' as const
  return {
    title: group.title,
    count: report.openCount,
    latest: report.lastLocalDate,
    search: overviewLeadSearch(
      {
        kind: 'concern',
        openOnly: true,
        issueId: group.issueId,
        reason: group.urgentReason,
      },
      { window: page.window, bounds: page.coverage.selected },
    ),
  }
}

export function OverviewGuestVoice(
  props: Readonly<{ propertyId: string; serverFns: OverviewGuestVoiceServerFns }>,
) {
  const reading = useOverviewGuestVoice(props)
  return <OverviewGuestVoiceContent propertyId={props.propertyId} reading={reading} />
}
export function OverviewGuestVoiceContent({
  propertyId,
  reading,
}: Readonly<{ propertyId: string; reading: Reading }>) {
  switch (reading.status) {
    case 'loading':
      return (
        // The action's height is held: the answer this strip most often gives
        // ("Turn on AI analysis") has a button, and a card without one is 16 px
        // shorter than the page it becomes (server HTML vs hydrated page).
        <Row action={<Skeleton className="h-9 w-40 shrink-0" aria-hidden="true" />}>
          <p className="text-sm text-muted-foreground">Reading what customers said…</p>
        </Row>
      )
    case 'denied':
      return (
        <Row>
          <p className="text-sm text-muted-foreground">
            Customer voice isn’t available with your access to this property.
          </p>
        </Row>
      )
    case 'failed':
      return (
        <Unavailable
          message={
            reading.reload
              ? 'Customer voice couldn’t be loaded in this out-of-date tab. Reload the page.'
              : 'Customer voice couldn’t be loaded.'
          }
          retry={reading.retry}
        />
      )
    case 'ready':
      return (
        <OverviewGuestVoiceAnswer
          propertyId={propertyId}
          page={reading.page}
          retry={reading.retry}
        />
      )
  }
}
