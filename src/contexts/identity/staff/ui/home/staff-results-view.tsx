import { Flag, QrCode, Star } from 'lucide-react'
import { CheckInSection } from '#/components/ui/check-in-section'
import { CompareKey } from '#/components/ui/compare-key'
import { PairedColumns } from '#/components/ui/paired-columns'
import { GoalMeter } from '#/components/goals/goal-meter'
import { SectionTitle } from '#/components/ui/section-title'
import { compareKeyWords } from '#/shared/domain/period/compare-window-words'
import { formatNumber } from '#/shared/format/format'
import {
  staffGoalAnswer,
  staffGoalCaption,
  staffRatingsAnswer,
  staffRatingsHint,
  staffScansAnswer,
  staffScansQuestion,
} from './staff-results-words'
import { staffNothingToSetAgainst, staffPairs } from './staff-results-columns'
import {
  StaffAverageDelta,
  StaffCompareLine,
  StaffCountDelta,
} from '../staff-comparison-view'
import { staffAverageChange, type StaffCompareDays } from '../staff-comparison'
import type { StaffColleague, StaffGoal, StaffPeriod, StaffResults } from './types'

/** The key under the columns: the days of the period, then the days it is set against. */
function StaffKey({ days }: Readonly<{ days: StaffCompareDays }>) {
  const words = compareKeyWords(
    { startLocalDate: days.start, endLocalDate: days.end },
    { startLocalDate: days.compareStart, endLocalDate: days.compareEnd },
    new Date().getFullYear(),
  )
  return <CompareKey shape="bar" shown={words.shown} compared={words.compared} />
}

export function StaffResultsView({
  period,
  results,
  compare = false,
}: Readonly<{ period: StaffPeriod; results: StaffResults; compare?: boolean }>) {
  const { series, comparison } = results
  const unit = series?.unit === 'day' ? 'day' : 'week'
  const against = compare ? comparison : undefined
  return (
    <>
      {against ? <StaffCompareLine period={period} days={against.days} /> : null}
      <CheckInSection
        title={staffScansQuestion(period)}
        icon={<QrCode className="size-4" />}
        answer={staffScansAnswer(results.scans, period)}
      >
        {against ? (
          <StaffCountDelta
            current={results.scans}
            before={against.scans}
            period={period}
            days={against.days}
          />
        ) : null}
        {series && results.scans > 0 ? (
          <PairedColumns
            caption={`Scans each ${unit}`}
            columns={staffPairs(series, against ?? null)}
            showCompared={Boolean(against?.series)}
            label={`Scans; use left and right arrows to inspect each ${unit}.`}
            hint={
              series.columns.at(-1)?.open
                ? `The hatched column is this ${unit} so far.`
                : `Each ${unit} of the month.`
            }
            notCountedWords={staffNothingToSetAgainst(against ?? null)}
            compareKey={
              against === undefined ? undefined : <StaffKey days={against.days} />
            }
          />
        ) : null}
      </CheckInSection>
      {period === 'today' ? (
        <p className="text-sm text-muted-foreground">Ratings update each morning.</p>
      ) : (
        <CheckInSection
          title="What did they think?"
          icon={<Star className="size-4" />}
          // Amber is the star's own colour here, not a warning.
          tone="warn"
          answer={staffRatingsAnswer(results, period)}
          hint={staffRatingsHint(results, period)}
        >
          {against?.ratingMix && against.priorRatingMix ? (
            <div className="flex flex-col gap-1">
              {staffAverageChange(
                against.ratingMix,
                against.priorRatingMix,
                period,
                against.days,
              ).status === 'change' ? (
                <StaffCountDelta
                  current={results.ratingCount ?? 0}
                  before={against.priorRatingMix.reduce(
                    (total, count) => total + count,
                    0,
                  )}
                  period={period}
                  days={against.days}
                  what="ratings"
                />
              ) : null}
              <StaffAverageDelta
                mix={against.ratingMix}
                before={against.priorRatingMix}
                period={period}
                days={against.days}
                what="average"
                className="text-sm"
                withNote
              />
            </div>
          ) : null}
        </CheckInSection>
      )}
    </>
  )
}

export function StaffGoals({ goals }: Readonly<{ goals: readonly StaffGoal[] }>) {
  if (goals.length === 0) return null
  return (
    <CheckInSection
      title="How is your goal going?"
      icon={<Flag className="size-4" />}
      answer={staffGoalAnswer(goals)}
    >
      <div className="flex flex-col gap-3 py-1.5">
        {goals.map((goal) => {
          const caption = staffGoalCaption(goal)
          const figure = `${formatNumber(goal.scans)} of ${formatNumber(goal.target)} scans`
          return (
            <GoalMeter
              key={goal.id}
              slot="staff-goal"
              caption={caption}
              figure={figure}
              foot={null}
              bar={{
                value: goal.scans,
                max: goal.target,
                label: caption,
                valueText: figure,
              }}
            />
          )
        })}
      </div>
    </CheckInSection>
  )
}

export function StaffColleagues({
  colleagues,
  propertyName = '',
}: Readonly<{ propertyName?: string; colleagues: readonly StaffColleague[] }>) {
  return (
    <section
      aria-labelledby="staff-colleagues-title"
      className="rounded-xl border bg-card p-4 shadow-xs"
    >
      <SectionTitle id="staff-colleagues-title">
        All staff{propertyName ? ` at ${propertyName}` : ''}
      </SectionTitle>
      <ul className="mt-3 flex flex-col gap-2">
        {colleagues.map((person, index) => (
          <li key={index} className="flex items-baseline justify-between gap-4 text-sm">
            <span className="min-w-0 break-words">
              {person.displayName}
              {person.isYou && (
                <span className="ml-2 text-xs text-muted-foreground">you</span>
              )}
            </span>
            <span className="shrink-0 tabular-nums">
              {formatNumber(person.scans)} scans
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
