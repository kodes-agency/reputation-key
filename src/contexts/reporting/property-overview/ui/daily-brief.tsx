import type { ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { useIsFetching, useQueryClient } from '@tanstack/react-query'
import {
  ChevronRight,
  Clock,
  Globe,
  Inbox,
  ListChecks,
  ShieldAlert,
  Target,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import type { AttentionSignals } from '#/contexts/reporting/public-api'
import { useReadRetry } from '#/components/hooks/use-read-retry'
import { Alert, AlertDescription, AlertTitle } from '#/components/ui/alert'
import { BandDisclosure } from '#/components/ui/check-in-parts'
import { RetryButton } from '#/components/ui/region-error'
import { ROW_LINK_SURFACE } from '#/components/ui/row-link'
import { TONE_ICON } from '#/components/ui/tone'
import { SectionTitle } from '#/components/ui/section-title'
import { Button } from '#/components/ui/button'
import { cn } from '#/shared/class-names/utils'
import { formatDate, formatLocalDate, formatNumber, plural } from '#/shared/format/format'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { refreshBriefDashboard } from './brief-dashboard'
import {
  dailyActions,
  portalCheckMessage,
  type DailyAction,
  type PortalCheck,
  type ReportStatus,
} from './daily-priority'

type BriefProps = Readonly<{
  signals: AttentionSignals
  propertyId: string
  /** The property's own zone: the dates in the brief are on its clock. */
  timeZone: string
  /** The figures are from an earlier check than today's. */
  previous?: boolean
  /**
   * How many of the property's portals guests cannot use as they are, counted by
   * the Portals page's own rule (`countBlockedPortals`), so the two agree. Left out
   * when the reader may not read portals.
   */
  blockedPortals?: PortalCheck
  report: ReportStatus
  /** The link to the reports, when there are any. */
  evidence?: ReactNode
  refreshFailed?: boolean
}>

/** What one line of the brief says and where it leads: the button and the row share it. */
type BriefRow = Readonly<{
  title: string
  icon: LucideIcon
  link: (content: ReactNode, className?: string) => ReactNode
}>

type BriefStep = BriefRow & Readonly<{ detail: string; button: string }>

/** Rows under the first action before the rest go behind "More". */
const ROWS_SHOWN = 2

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
        {refreshFailed ? 'Overview couldn’t be updated.' : 'Updating Overview…'}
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

const counted = (count: number, one: string, many: string) =>
  count === 1 ? one : `${formatNumber(count)} ${many}`

/** A link to one list of the property's Inbox, with one of its items open if named. */
const inboxLink =
  (
    propertyId: string,
    list: Readonly<{
      queue: 'open' | 'escalated' | 'feedback'
      sourceType?: 'review'
      itemId?: string
    }>,
  ): BriefRow['link'] =>
  (content, className) => (
    <Link to="/inbox" search={{ propertyId, ...list }} className={className}>
      {content}
    </Link>
  )

function reportStep(report: ReportStatus, evidence: ReactNode): BriefStep | null {
  if (typeof report !== 'object') return null
  const count = counted(report.count, '1 open review', 'open reviews')
  return {
    title: report.title,
    detail: `${count} · Last reported ${formatLocalDate(report.latest)}. Read the original reviews before drawing conclusions.`,
    button: 'Check reports',
    icon: ShieldAlert,
    // A report always leads, so it is never a row: its link comes with its words.
    link: () => evidence,
  }
}

function overdueWords({ overdue, oldestOverdueItemId }: AttentionSignals) {
  const detail = 'The response target has passed.'
  if (oldestOverdueItemId === null) return { detail, button: 'Check reviews' }
  if (overdue === 1) return { detail, button: 'Open the reply' }
  // "Most overdue", not "oldest": a review with few stars can be due sooner than
  // an older one.
  return {
    detail: `${detail} This opens the most overdue one.`,
    button: 'Open the most overdue',
  }
}

function overdueStep({ propertyId, signals }: BriefProps): BriefStep {
  return {
    ...overdueWords(signals),
    title: counted(signals.overdue, 'One reply is overdue', 'replies are overdue'),
    icon: Clock,
    // Only a Review has a reply to be late with, in any reply stage: All open.
    link: inboxLink(propertyId, {
      queue: 'open',
      sourceType: 'review',
      itemId: signals.oldestOverdueItemId ?? undefined,
    }),
  }
}

/** What is known of the one escalated item: its stars, and the day it was escalated. */
function escalatedItemDetail(
  { rating, escalatedAt }: NonNullable<AttentionSignals['escalatedItem']>,
  timeZone: string,
) {
  const date = formatDate(escalatedAt, timeZone)
  if (date === null) return 'Your team flagged it for attention.'
  if (rating === null) return `Escalated ${date}.`
  return `${plural(rating, 'star')} · escalated ${date}.`
}

function escalationStep({ propertyId, signals, timeZone }: BriefProps): BriefStep {
  const { escalated, escalatedItem } = signals
  const title = counted(
    escalated,
    '1 escalated item is still open',
    'escalated items are still open',
  )
  if (escalatedItem) {
    return {
      title,
      detail: escalatedItemDetail(escalatedItem, timeZone),
      button: 'Open it',
      icon: TriangleAlert,
      link: inboxLink(propertyId, {
        queue: 'escalated',
        itemId: escalatedItem.inboxItemId,
      }),
    }
  }
  return {
    title,
    detail:
      escalated === 1
        ? 'Your team flagged it for attention.'
        : 'Your team flagged them for attention.',
    button: 'View escalations',
    icon: TriangleAlert,
    link: inboxLink(propertyId, { queue: 'escalated' }),
  }
}

function stepFor(kind: DailyAction, props: BriefProps): BriefStep | null {
  const { propertyId, signals, blockedPortals, report, evidence } = props
  switch (kind) {
    case 'report':
      return reportStep(report, evidence)
    case 'overdue':
      return overdueStep(props)
    case 'escalation':
      return escalationStep(props)
    case 'feedback':
      return {
        title: `Read ${counted(signals.privateFeedback ?? 0, 'one private message', 'private messages')}`,
        detail:
          'Only your team can see this feedback. Check what still needs a follow-up.',
        button: 'Read feedback',
        icon: Inbox,
        link: inboxLink(propertyId, { queue: 'feedback' }),
      }
    case 'portal':
      if (typeof blockedPortals !== 'number') return null
      return {
        title: counted(
          blockedPortals,
          'One portal is unavailable',
          'portals are unavailable',
        ),
        detail:
          'Customers can’t use these portals. Check the live page, code and Google connection.',
        button: 'Check portals',
        icon: Globe,
        link: (content, className) => (
          <Link
            to="/properties/$propertyId/portals"
            params={{ propertyId }}
            search={{ show: 'attention', sort: 'attention' }}
            className={className}
          >
            {content}
          </Link>
        ),
      }
    case 'goal':
      return {
        title: counted(
          signals.goalsBehindPace,
          'One goal is below pace',
          'goals are below pace',
        ),
        detail: 'Compare progress with the remaining days this month.',
        button: 'Check progress',
        icon: Target,
        link: (content, className) => (
          <Link
            to="/properties/$propertyId/goals"
            params={{ propertyId }}
            search={{ view: 'active' }}
            hash="portal-goals"
            className={className}
          >
            {content}
          </Link>
        ),
      }
    case 'triage':
      return {
        title: counted(signals.itemsToTriage, '1 open item', 'open items'),
        detail: 'Reviews and private messages that still need handling.',
        button: 'Open Inbox',
        icon: Inbox,
        link: inboxLink(propertyId, { queue: 'open' }),
      }
  }
}

/** Closed work with a mark left on it: worth a line, never an action. */
function closedEscalationRow({ propertyId, signals }: BriefProps): BriefRow | null {
  if (signals.closedEscalated === 0) return null
  return {
    title: counted(
      signals.closedEscalated,
      '1 closed item is still marked escalated',
      'closed items are still marked escalated',
    ),
    icon: TriangleAlert,
    link: inboxLink(propertyId, { queue: 'escalated' }),
  }
}

/**
 * The first action, and every other line under it. A closed escalation is always
 * the last line.
 */
function briefLines(props: BriefProps) {
  const actions = dailyActions(props.signals, props.blockedPortals ?? 0, props.report)
  const [step = null, ...others] = actions.map((kind) => stepFor(kind, props))
  const rows = [...others, closedEscalationRow(props)].filter((row) => row !== null)
  return { step, rows, isOpenItems: actions[0] === 'triage' }
}

/**
 * How many open items there are in all, when something else leads and no single
 * line already names every one of them.
 */
function AllOpenItems({ propertyId, signals }: BriefProps) {
  const { itemsToTriage, overdue, escalated, privateFeedback = 0 } = signals
  if (itemsToTriage <= Math.max(overdue, escalated, privateFeedback)) return null
  return (
    <Button variant="link" size="inline" touch asChild>
      {inboxLink(propertyId, { queue: 'open' })(
        itemsToTriage === 1
          ? '1 open item'
          : `All ${formatNumber(itemsToTriage)} open items`,
      )}
    </Button>
  )
}

function BriefRows({ rows }: Readonly<{ rows: readonly BriefRow[] }>) {
  return (
    <ul className="divide-y rounded-xl border">
      {rows.map(({ title, icon: Icon, link }) => (
        // The row's hover tint follows the list's own corners.
        <li key={title} className="first:rounded-t-xl last:rounded-b-xl">
          {link(
            <>
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 flex-1">{title}</span>
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
            </>,
            cn(
              'flex min-h-11 items-center gap-3 rounded-[inherit] px-4 py-2 text-sm',
              ROW_LINK_SURFACE,
            ),
          )}
        </li>
      ))}
    </ul>
  )
}

function reportCheckMessage(report: ReportStatus) {
  if (report === 'checking') return 'Checking recent reports…'
  if (report === 'unavailable') return 'Recent report status is unavailable.'
  return null
}

function briefHeading(
  serious: boolean,
  step: BriefStep | null,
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

/** The box: the first action, or why there is none. It holds the one filled button. */
function FirstAction({
  report,
  blockedPortals,
  previous,
  step,
  isQuiet,
}: BriefProps & Readonly<{ step: BriefStep | null; isQuiet: boolean }>) {
  const serious = typeof report === 'object'
  const note = [reportCheckMessage(report), portalCheckMessage(blockedPortals)]
    .filter(Boolean)
    .join(' ')
  const { Icon, label } = briefHeading(serious, step, note, previous)
  return (
    <div
      className={cn(
        'flex flex-col justify-between gap-3 rounded-xl p-5 sm:flex-row sm:items-center',
        serious ? 'bg-warn-muted' : 'bg-muted',
      )}
    >
      <div className="min-w-0 space-y-1">
        <p
          className={cn(
            'flex items-center gap-1.5 text-sm font-medium',
            serious && 'text-negative',
          )}
        >
          <Icon className="size-4" aria-hidden="true" />
          {label}
        </p>
        {step && (
          <>
            <SectionTitle>{step.title}</SectionTitle>
            <p className="text-sm">{step.detail}</p>
          </>
        )}
        {isQuiet && !note && (
          <p className="text-sm">No open tasks were flagged in the latest check.</p>
        )}
        {note && (
          <p className="text-sm text-muted-foreground" role="status">
            {note}
          </p>
        )}
      </div>
      {step && (
        <div className="shrink-0">
          <Button asChild>{step.link(step.button)}</Button>
        </div>
      )}
    </div>
  )
}

export function DailyBrief(props: BriefProps) {
  const { step, rows, isOpenItems } = briefLines(props)
  const hidden = rows.slice(ROWS_SHOWN)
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
        className="space-y-3"
      >
        <FirstAction {...props} step={step} isQuiet={!step && rows.length === 0} />
        {rows.length > 0 && <BriefRows rows={rows.slice(0, ROWS_SHOWN)} />}
        {hidden.length > 0 && (
          <BandDisclosure label={`More (${hidden.length})`}>
            <BriefRows rows={hidden} />
          </BandDisclosure>
        )}
        {step && !isOpenItems && <AllOpenItems {...props} />}
      </section>
    </>
  )
}
