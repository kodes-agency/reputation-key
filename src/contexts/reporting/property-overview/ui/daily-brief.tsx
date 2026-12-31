import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import { ShieldAlert, ListChecks } from 'lucide-react'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { RetryButton } from '#/components/ui/region-error'
import { TONE_ICON } from '#/components/ui/tone'
import { SectionTitle } from '#/components/ui/section-title'
import { Button } from '#/components/ui/button'
import { formatLocalDate, formatNumber } from '#/shared/format/format'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { refreshBriefDashboard } from './brief-dashboard'
import { dailyPriority, portalCheckMessage, type ReportStatus } from './daily-priority'
import type { AttentionBandProps } from './attention-band'

interface BriefProps extends AttentionBandProps {
  report: ReportStatus
  evidence?: ReactNode
  refreshFailed?: boolean
}

function RefreshNotice({
  propertyId,
  refreshFailed,
}: Pick<BriefProps, 'propertyId' | 'refreshFailed'>) {
  const client = useQueryClient()
  const reading = useIsFetching({ queryKey: dashboardKeys.property({ propertyId }) })
  const retry = useReadRetry(() => void refreshBriefDashboard(client, propertyId))
  return (
    <Alert variant={refreshFailed ? 'warning' : 'info'}>
      <AlertTitle wrap>
        {refreshFailed
          ? 'The daily brief couldn’t be updated.'
          : 'Updating the daily brief…'}
      </AlertTitle>
      <AlertDescription spaced>
        <p>Some figures are from the previous check.</p>
        {refreshFailed && (
          <RetryButton
            onRetry={retry.tryAgain}
            retrying={reading > 0 || retry.reloading}
          />
        )}
      </AlertDescription>
    </Alert>
  )
}

function nextStep({
  propertyId,
  signals,
  blockedPortals = 0,
  report,
  evidence,
}: BriefProps) {
  const first = dailyPriority(signals, blockedPortals, report)
  const { overdue, privateFeedback, goalsBehindPace } = signals
  switch (first) {
    case 'report': {
      if (typeof report !== 'object') return null
      const count =
        report.count === 1
          ? '1 open review'
          : `${formatNumber(report.count)} open reviews`
      return {
        title: report.title,
        detail: `${count} · Last reported ${formatLocalDate(report.latest)}. Read the original reviews before drawing conclusions.`,
        action: evidence,
      }
    }
    case 'overdue':
      return {
        title:
          overdue === 1
            ? 'One reply is overdue'
            : `${formatNumber(overdue)} replies are overdue`,
        detail:
          'The response target has passed. Check the open reviews and reply to the oldest first.',
        action: (
          <Link to="/inbox" search={{ propertyId, queue: 'open', sourceType: 'review' }}>
            Check reviews
          </Link>
        ),
      }
    case 'feedback':
      return {
        title:
          privateFeedback === 1
            ? 'Read one private message'
            : `Read ${formatNumber(privateFeedback ?? 0)} private messages`,
        detail:
          'Only your team can see this feedback. Check what still needs a follow-up.',
        action: (
          <Link to="/inbox" search={{ propertyId, queue: 'feedback' }}>
            Read feedback
          </Link>
        ),
      }
    case 'portal':
      if (typeof blockedPortals !== 'number') return null
      return {
        title:
          blockedPortals === 1
            ? 'One portal is unavailable'
            : `${formatNumber(blockedPortals)} portals are unavailable`,
        detail:
          'Customers can’t use these portals. Check the live page, code and Google connection.',
        action: (
          <Link
            to="/properties/$propertyId/portals"
            params={{ propertyId }}
            search={{ show: 'attention', sort: 'attention' }}
          >
            Check portals
          </Link>
        ),
      }
    case 'goal':
      return {
        title:
          goalsBehindPace === 1
            ? 'One goal is below pace'
            : `${formatNumber(goalsBehindPace)} goals are below pace`,
        detail: 'Compare progress with the remaining days this month.',
        action: (
          <Link
            to="/properties/$propertyId/goals"
            params={{ propertyId }}
            search={{ view: 'active' }}
            hash="portal-goals"
          >
            Check progress
          </Link>
        ),
      }
    case 'escalation':
      return {
        title: 'Check escalated items',
        detail: 'Review what your team has flagged for attention.',
        action: (
          <Link to="/inbox" search={{ propertyId, queue: 'escalated' }}>
            View escalations
          </Link>
        ),
      }
    case 'triage':
      return {
        title: 'Review new Inbox items',
        detail: 'Check open reviews and feedback for anything that needs a response.',
        action: (
          <Link to="/inbox" search={{ propertyId, queue: 'open' }}>
            Open Inbox
          </Link>
        ),
      }
    case 'rating':
      return {
        title: 'Your average rating has fallen',
        detail: 'Compare recent ratings with the previous period.',
        action: (
          <Link to="/properties/$propertyId/ratings" params={{ propertyId }}>
            View Ratings
          </Link>
        ),
      }
    default:
      return null
  }
}

function reportCheckMessage(report: ReportStatus) {
  if (report === 'checking') return 'Checking recent reports…'
  if (report === 'unavailable') return 'Recent report status is unavailable.'
  return null
}

function briefHeading(
  serious: boolean,
  step: ReturnType<typeof nextStep>,
  note: string,
  previous?: boolean,
) {
  if (serious) return { Icon: ShieldAlert, label: 'Needs verification' }
  if (step) return { Icon: ListChecks, label: 'Start here' }
  if (note) return { Icon: ListChecks, label: 'Daily check' }
  return {
    Icon: TONE_ICON.positive,
    label: previous ? 'No urgent actions at last check' : 'No urgent actions',
  }
}

export function DailyBrief(props: BriefProps) {
  const step = nextStep(props)
  const serious = typeof props.report === 'object'
  const note = [
    reportCheckMessage(props.report),
    portalCheckMessage(props.blockedPortals),
  ]
    .filter(Boolean)
    .join(' ')
  const { Icon, label } = briefHeading(serious, step, note, props.previous)
  return (
    <>
      {props.previous && (
        <RefreshNotice
          propertyId={props.propertyId}
          refreshFailed={props.refreshFailed}
        />
      )}
      <section
        aria-label={props.previous ? 'Last known priority' : 'Today’s priority'}
        className={serious ? 'rounded-xl bg-warn-muted p-5' : 'rounded-xl bg-muted p-5'}
      >
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="min-w-0 space-y-1">
            <p
              className={
                serious
                  ? 'flex items-center gap-1.5 text-sm font-medium text-negative'
                  : 'flex items-center gap-1.5 text-sm font-medium'
              }
            >
              <Icon className="size-4" aria-hidden="true" />
              {label}
            </p>
            {step ? (
              <>
                <SectionTitle>{step.title}</SectionTitle>
                <p className="text-sm">{step.detail}</p>
              </>
            ) : (
              !note && (
                <p className="text-sm">No open tasks were flagged in the latest check.</p>
              )
            )}
            {note && (
              <p className="text-sm text-muted-foreground" role="status">
                {note}
              </p>
            )}
          </div>
          {step && (
            <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
              <Button asChild>{step.action}</Button>
              <details className="max-w-64 text-sm text-muted-foreground">
                <summary className="cursor-pointer max-md:min-h-(--control-touch) max-md:py-3">
                  Why this first?
                </summary>
                <p className="mt-1">
                  Open serious reports lead for 14 days including the day of the review.
                  Overdue replies, private feedback, blocked portals and goals follow in
                  that order.
                </p>
              </details>
            </div>
          )}
        </div>
      </section>
    </>
  )
}
