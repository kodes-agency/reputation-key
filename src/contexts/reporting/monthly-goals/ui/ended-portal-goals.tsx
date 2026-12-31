import { Link } from '@tanstack/react-router'
import type { GoalResultsMatrix } from '#/contexts/reporting/public-api'
import { Button } from '#/components/ui/button'
import { GoalColumns } from '#/components/goals/goal-columns'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { PHONE_LINK_TOUCH, ROW_NAME_LINK } from '#/components/ui/row-link'
import { cn } from '#/shared/class-names/utils'

import { endedResults } from './portal-goal-results-list-view'
import {
  ENDED_PORTAL_GOALS_ID,
  ENDED_PORTAL_GOALS_TITLE,
  type EndedPortalGoal,
} from './portal-goal-results-view'

/** Where `#ended` lands: below the sticky header, as `#portal-goals` does. */
const ANCHOR_MARGIN = '6rem'
/** The ended Portal goals, the most recently ended first, each opening its goal. */
export function EndedPortalGoals({
  propertyId,
  ended,
  matrix,
  select,
}: Readonly<{
  propertyId: string
  ended: readonly EndedPortalGoal[]
  matrix: GoalResultsMatrix
  select: (id: string) => void
}>) {
  const { figures, latest } = endedResults(matrix, ended)
  return (
    <div className="@container">
      <div className="grid items-start gap-6 @3xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader>
            {/* Focusable, so the link that leads here (`#ended`) can hand it the focus. */}
            <CardTitle
              as="h2"
              id={ENDED_PORTAL_GOALS_ID}
              tabIndex={-1}
              className="outline-none"
              style={{ scrollMarginTop: ANCHOR_MARGIN }}
            >
              {ENDED_PORTAL_GOALS_TITLE}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul aria-label={ENDED_PORTAL_GOALS_TITLE} className="flex flex-col divide-y">
              {ended.map((goal) => (
                <li
                  key={goal.programId}
                  className="flex flex-wrap items-center justify-between gap-3 py-5"
                >
                  <div className="flex min-w-0 flex-col gap-1 [overflow-wrap:anywhere]">
                    <Link
                      className={cn(
                        'self-start font-medium',
                        ROW_NAME_LINK,
                        PHONE_LINK_TOUCH,
                      )}
                      to="/properties/$propertyId/goals/$goalId"
                      params={{ propertyId, goalId: goal.programId }}
                    >
                      {goal.name}
                    </Link>
                    <p className="text-sm text-muted-foreground">{goal.summary}</p>
                    <p className="text-sm text-muted-foreground">{goal.ended}</p>
                  </div>
                  {figures.has(goal.programId) ? (
                    <span className="text-sm font-medium tabular-nums">
                      {figures.get(goal.programId)}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
        <aside
          aria-label="Ended goal results"
          className="@container flex min-w-0 flex-col gap-4"
        >
          <div className="rounded-lg bg-muted p-4 text-sm">
            <p className="font-medium">Results stay available</p>
            <p className="mt-1 text-muted-foreground">
              A running goal counts through its last month even if you stop it earlier.
            </p>
          </div>
          {latest ? (
            <>
              <h2 className="font-display text-lg font-semibold">Last closed month</h2>
              <div className="text-sm [overflow-wrap:anywhere]">
                <p className="font-medium">{latest.name}</p>
                <p className="text-muted-foreground">
                  {latest.month} · {latest.measure}
                </p>
              </div>
              {latest.bars ? (
                <GoalColumns
                  caption={latest.bars.caption}
                  columns={latest.bars.columns}
                  label="Each month; use left and right arrows to read each one."
                  hint="Hover or tap a bar to read that month."
                />
              ) : null}
              <div>
                <Button
                  type="button"
                  variant="link"
                  touch
                  size="inline"
                  onClick={() => select(latest.id)}
                >
                  Check {latest.month}
                </Button>
              </div>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
