// Use the governed month figure, never a forecast. An unreadable month has no meter.
// During month-start check-in, the strip owns last month's result so the card does not
// repeat it.

import type {
  PortalGoalCheckIn as Asking,
  PortalGoalOfCard,
  PortalGoalRunningMonth,
} from '#/contexts/reporting/monthly-goals/contracts'
import { DotSeparated } from '#/components/ui/dot-separated'
import { ProgressBar } from '#/components/ui/progress-bar'
import { TouchInlineLink } from '#/components/ui/inline-touch-link'
import { portalGoalRuler } from './portal-goal-ruler-view'
import { Alert, AlertDescription } from '#/components/ui/alert'
import { CardContent } from '#/components/ui/card'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { GoalCardColumns, GoalCardFrame } from '../../goals/ui/goal-card-frame'
import { GoalWithCheckIn } from '../../goals/ui/goal-check-in'
import { PortalGoalCheckIn, type PortalGoalCheckInCommands } from './portal-goal-check-in'
import {
  Details,
  LastMonthLine,
  SameNumberLine,
  SheetLink,
} from './portal-goal-card-lines'
import { PORTAL_GOAL_NAME } from './portal-goal-copy'
import {
  PortalGoalMonthHeadline,
  PortalGoalMonthRuler,
  PortalGoalMonthUnreadable,
} from './portal-goal-month-meter'
import { PortalGoalPortalCounts } from './portal-goal-portal-counts'
import { lastMonthWords, runningWords, stoppedWords } from './portal-goal-running-view'
import type { PortalGoalSheetIntent } from './portal-goal-sheet-intent'
import { portalGoalPace } from './portal-goal-status-view'
import { goalLines, monthName, shownMeasure } from './portal-goal-words'

type OpenSheet = (intent: PortalGoalSheetIntent) => void

type Props = Readonly<{
  /** The short form, while there is no month before and no question to keep in sight. */
  summary?: boolean
  /** The Overview: the short form for every month with a figure, and a quiet question. */
  overview?: boolean
  goal: PortalGoalOfCard
  /** The Property's local day today. */
  today: string
  propertyId: string
  /** The card's `data-slot`: the Goals page's card and the Overview's are the same card. */
  slot: string
  /** The title's id: a sheet or a dialog that closes hands the focus back to it. */
  titleId: string
  /** The title's level; null where the page's own title names the card. */
  titleAs: 'h2' | 'h3' | null
  /** Opens the sheet; a page that draws none leaves it out, and no door is drawn. */
  openSheet?: OpenSheet
  /** The month-start check-in's commands; a page that leaves them out draws none. */
  checkIn?: Readonly<{
    commands: PortalGoalCheckInCommands
    /** Reads the card again once it is answered. */
    onAnswered: () => Promise<void>
  }>
}>

/**
 * A stopped goal still counts to the end of its month (when one is
 * counting now), and the next goal can be set from the month after it. A line
 * under the card's headline; on the goal's page a notice, the first thing it says.
 */
export function PortalGoalStopped({
  goal,
  monthKey,
  openSheet,
  notice = false,
}: Readonly<{
  goal: PortalGoalOfCard
  monthKey: string | null
  openSheet?: OpenSheet
  notice?: boolean
}>) {
  const words =
    goal.stopped === null || monthKey === null
      ? null
      : stoppedWords(goal.stopped, monthKey)
  const from = goal.newGoalFrom
  const door = from !== null && openSheet !== undefined ? from : null
  if (words === null && door === null) return null
  const parts = (
    <>
      {words === null ? null : <span>{words}</span>}
      {door === null ? null : (
        <SheetLink
          label={`Set a goal from ${monthName(door)}`}
          onClick={() => openSheet?.({ measure: shownMeasure(goal), month: door })}
        />
      )}
    </>
  )
  if (notice) {
    return (
      <Alert variant="info">
        <AlertDescription>{parts}</AlertDescription>
      </Alert>
    )
  }
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-sm text-muted-foreground">
      {parts}
    </p>
  )
}

/** The month and its number, with the day it starts and "Change" while scheduled. */
function GoalLines({
  goal,
  today,
  openSheet,
}: Pick<Props, 'goal' | 'today' | 'openSheet'>) {
  const { can } = usePermissions()
  const [headline, ...rest] = goalLines(goal, today)
  const change =
    goal.status === 'scheduled' && openSheet !== undefined && can('goal.update')
      ? openSheet
      : null
  return (
    <div className="flex flex-col gap-1">
      <p className="text-base font-medium tabular-nums">{headline}</p>
      {rest.map((line) => (
        <p key={line} className="text-sm text-muted-foreground tabular-nums">
          {line}
        </p>
      ))}
      {change === null ? null : (
        <SheetLink
          label="Change"
          onClick={() => change({ mode: 'change', measure: goal.measure })}
        />
      )}
      {goal.status === 'ended' ? (
        <PortalGoalStopped goal={goal} monthKey={null} openSheet={openSheet} />
      ) : null}
    </div>
  )
}

type RunningProps = Readonly<{
  goal: PortalGoalOfCard
  month: PortalGoalRunningMonth
  propertyId: string
  openSheet?: OpenSheet
  sameNumber: boolean
  /** The check-in strip is above the card: it says the month before, so the card does not. */
  asking: boolean
}>

/** The running month: its headline, what is stopped and its ruler, and the Portals' counts beside them. */
function MonthColumns({ goal, month, propertyId, openSheet, sameNumber }: RunningProps) {
  return (
    <GoalCardColumns
      story={
        <>
          <PortalGoalMonthHeadline month={month} />
          <PortalGoalStopped goal={goal} monthKey={month.key} openSheet={openSheet} />
          {sameNumber ? (
            <SameNumberLine goal={goal} openSheet={openSheet} propertyId={propertyId} />
          ) : null}
          <PortalGoalMonthRuler month={month} />
        </>
      }
      side={
        <>
          {goal.rows === null ? null : (
            <PortalGoalPortalCounts rows={goal.rows} propertyId={propertyId} />
          )}
          <Details propertyId={propertyId} />
        </>
      }
    />
  )
}

/**
 * A month whose figure cannot be read has no ruler to draw beside anything, so it takes the shape of a goal with no month running: one column
 * of lines, then "View details" under them.
 */
function UnreadableMonth({
  goal,
  month,
  propertyId,
  openSheet,
  sameNumber,
}: RunningProps) {
  return (
    <CardContent className="flex flex-col gap-4">
      <PortalGoalMonthUnreadable month={month} />
      <PortalGoalStopped goal={goal} monthKey={month.key} openSheet={openSheet} />
      {sameNumber ? (
        <SameNumberLine goal={goal} openSheet={openSheet} propertyId={propertyId} />
      ) : null}
      <Details propertyId={propertyId} />
    </CardContent>
  )
}

/** The month before, under whichever body the card draws. */
function MonthBefore({ goal }: Readonly<{ goal: PortalGoalOfCard }>) {
  const last = goal.lastMonth === null ? null : lastMonthWords(goal.lastMonth)
  if (last === null) return null
  return (
    <CardContent>
      <LastMonthLine words={last} />
    </CardContent>
  )
}

/** The running month: a figure in columns, or the lines of one that cannot be read. */
function RunningBody(props: RunningProps) {
  const unreadable = runningWords(props.month).kind === 'unreadable'
  return (
    <>
      {unreadable ? <UnreadableMonth {...props} /> : <MonthColumns {...props} />}
      {props.asking ? null : <MonthBefore goal={props.goal} />}
    </>
  )
}

/**
 * A goal with no month running: its month and number, and the month before. No
 * strip asks here: the read asks only of a running month, so the month before is
 * always the card's to say.
 */
function WaitingBody({
  goal,
  today,
  propertyId,
  openSheet,
  sameNumber,
}: Readonly<{
  goal: PortalGoalOfCard
  today: string
  propertyId: string
  openSheet?: OpenSheet
  sameNumber: boolean
}>) {
  const last = goal.lastMonth === null ? null : lastMonthWords(goal.lastMonth)
  return (
    <CardContent className="flex flex-col gap-4">
      <GoalLines goal={goal} today={today} openSheet={openSheet} />
      {sameNumber ? (
        <SameNumberLine goal={goal} openSheet={openSheet} propertyId={propertyId} />
      ) : null}
      {last === null ? null : <LastMonthLine words={last} />}
      <Details propertyId={propertyId} />
    </CardContent>
  )
}

/**
 * The strip's place while none asks: an empty fragment and not null, so the card
 * keeps its place in the tree when the strip is answered and goes. The title
 * that takes the focus once the card is read again is then the one on the page,
 * not one that a new tree has put in its place.
 */
const NO_STRIP = <></>

export function PortalGoalCardGoal({
  goal,
  today,
  propertyId,
  slot,
  titleId,
  titleAs,
  openSheet,
  checkIn,
  summary = false,
  overview = false,
}: Props) {
  const { can } = usePermissions()
  // Only someone who may change the goal is asked, on a page that can answer.
  const asked: Asking | null =
    checkIn !== undefined && can('goal.update') ? goal.checkIn : null
  const question = asked !== null && asked.kind !== 'same' ? asked : null
  const sameNumber = asked !== null
  const asking = question !== null
  const isShort = overview || (summary && !asked && !goal.lastMonth)
  const brief =
    isShort && goal.status === 'active' && goal.month
      ? summaryOf(goal.month, propertyId)
      : undefined
  const card = (
    <GoalCardFrame
      slot={slot}
      summary={brief}
      title={titleAs === null ? null : PORTAL_GOAL_NAME}
      titleAs={titleAs ?? 'h3'}
      titleId={titleId}
      status={portalGoalPace(goal.month)}
      container
      dataState="goal"
    >
      {goal.month === null ? (
        <WaitingBody
          goal={goal}
          today={today}
          propertyId={propertyId}
          openSheet={openSheet}
          sameNumber={sameNumber}
        />
      ) : (
        <RunningBody
          goal={goal}
          month={goal.month}
          propertyId={propertyId}
          openSheet={openSheet}
          sameNumber={sameNumber}
          asking={asking}
        />
      )}
    </GoalCardFrame>
  )
  return (
    <GoalWithCheckIn
      checkIn={
        checkIn !== undefined && question !== null ? (
          <PortalGoalCheckIn
            goal={goal}
            checkIn={question}
            propertyId={propertyId}
            commands={checkIn.commands}
            onAnswered={checkIn.onAnswered}
            openSheet={openSheet}
            quiet={overview}
          />
        ) : (
          NO_STRIP
        )
      }
    >
      {card}
    </GoalWithCheckIn>
  )
}

function summaryOf(month: PortalGoalRunningMonth, propertyId: string) {
  const ruler = portalGoalRuler(month)
  const words = runningWords(month)
  if (!ruler || month.value === null || words.kind !== 'figure') return undefined
  const expected = ruler.stops.find((stop) => stop.key === 'steady')
  return {
    figures: (
      <>
        <ProgressBar
          value={month.value}
          max={month.target}
          valueText={words.figure}
          label={ruler.label}
          marker={expected?.at}
          tone="info"
        />
        <p className="text-sm text-muted-foreground tabular-nums">
          <DotSeparated
            items={[
              <span className="font-medium text-foreground">
                {words.figure}
                <span className="sr-only">,</span>
              </span>,
              expected?.value ? `${expected.value} expected by today` : null,
              words.headline.kind === 'left'
                ? `${words.headline.count} more needed`
                : 'Goal passed',
            ]}
          />
        </p>
      </>
    ),
    label: 'Progress and counts',
    action: (
      <TouchInlineLink
        size="sm"
        to="/properties/$propertyId/goals/portals"
        params={{ propertyId }}
      >
        View goal
      </TouchInlineLink>
    ),
  }
}
