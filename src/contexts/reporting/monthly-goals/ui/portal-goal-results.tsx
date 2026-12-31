// Omit empty sections; entry links appear only after a month closes or a goal ends.

import { useEffect } from 'react'
import { Link, useRouterState, useNavigate } from '@tanstack/react-router'
import type { GoalResultsMatrix as GoalResultsMatrixModel } from '#/contexts/reporting/public-api'
import { useHydrated } from '#/components/hooks/use-hydrated'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { PageShell } from '#/components/layout/page-shell'
import { Button } from '#/components/ui/button'
import { RegionError } from '#/components/ui/region-error'
import { EndedPortalGoals } from './ended-portal-goals'
import { resultsComparison } from './portal-goal-results-grid-view'
import { PortalGoalResultsGrid, ResultsWindow } from './portal-goal-results-grid'
import { PortalGoalResultsList } from './portal-goal-results-list'
import {
  ENDED_PORTAL_GOALS_ID,
  PORTAL_GOAL_RESULTS_TITLE,
  type EndedPortalGoal,
} from './portal-goal-results-view'

type Props = Readonly<{
  propertyId: string
  propertyName: string
  failure?: Readonly<{ onRetry: () => void; retrying: boolean }>
  matrix: GoalResultsMatrixModel
  ended: readonly EndedPortalGoal[]
  /** The instant the page was opened, which decides whether a day prints its year. */
  now: Date
  /** Who changed a month's number, by name; null where the directory cannot say. */
  personName: (userId: string) => string | null
}>

declare module '@tanstack/react-router' {
  interface HistoryState {
    /**
     * Set by the Portal goals section's "Ended portal goals (n)": the
     * list's title takes the focus once the page is drawn, so a keyboard or a
     * screen reader arrives where the link said, not at the top of the page.
     */
    focusEndedPortalGoals?: true
    focusGoalResult?: string
    fromEndedPortalGoals?: boolean
  }
}

/** The ended goals' title takes the focus when the link that led here asks for it. */
function useFocusOnArrival(hydrated: boolean) {
  const asked = useRouterState({
    select: (state) => state.location.state.focusEndedPortalGoals === true,
  })
  const selected = useRouterState({
    select: (state) => state.location.state.focusGoalResult,
  })
  useEffect(() => {
    if (!hydrated) return
    if (selected) document.getElementById('result-' + selected)?.focus()
    if (asked) document.getElementById(ENDED_PORTAL_GOALS_ID)?.focus()
  }, [asked, selected, hydrated])
}

function useResultsView(matrix: GoalResultsMatrixModel, ended: Props['ended']) {
  // Fragments and browser history state never reach the server. Keep the
  // first client render identical, then reveal and focus the requested view.
  const hydrated = useHydrated()
  useFocusOnArrival(hydrated)
  const through = useRouterState({ select: (state) => state.location.search.through })
  const comparison = resultsComparison(matrix, through)
  const requested = useRouterState({
    select: (state) => state.location.search.monthResult,
  })
  const atEnded = useRouterState({
    select: (state) => state.location.hash === ENDED_PORTAL_GOALS_ID,
  })
  const showEnded = ended.length > 0 && ((hydrated && atEnded) || !comparison.rows.length)
  const selected =
    requested && !showEnded
      ? matrix.months
          .flatMap((month) => month.rows)
          .find((row) => row.resultId === requested)
      : undefined
  const fromEnded =
    useRouterState({
      select: (state) => state.location.state.fromEndedPortalGoals === true,
    }) &&
    hydrated &&
    !!selected
  return {
    comparison,
    showEnded,
    selected,
    fromEnded,
    returning: showEnded || !!selected,
  }
}

function ResultsActions({
  propertyId,
  view,
  hasEnded,
}: Readonly<{
  propertyId: string
  view: ReturnType<typeof useResultsView>
  hasEnded: boolean
}>) {
  const navigate = useNavigate()
  const { comparison, fromEnded, returning, selected } = view
  const returnToResults = () =>
    void navigate({
      to: '.',
      search: (previous) => ({ ...previous, monthResult: undefined }),
      hash: fromEnded ? ENDED_PORTAL_GOALS_ID : '',
      state: fromEnded
        ? { focusEndedPortalGoals: true }
        : { focusGoalResult: selected?.resultId },
    })
  if (returning)
    return (
      <>
        {comparison.rows.length > 0 ? (
          <Button type="button" variant="outline" onClick={returnToResults}>
            {fromEnded ? 'Ended goals' : 'Monthly results'}
          </Button>
        ) : null}
        {selected ? (
          <Button asChild>
            <Link
              to="/properties/$propertyId/goals/$goalId"
              params={{ propertyId, goalId: selected.programId }}
            >
              Open goal
            </Link>
          </Button>
        ) : null}
      </>
    )
  return (
    <>
      <ResultsWindow
        comparison={comparison}
        move={(key) =>
          void navigate({
            to: '.',
            search: (previous) => ({
              ...previous,
              through: key,
              monthResult: undefined,
            }),
            resetScroll: false,
          })
        }
      />
      {hasEnded ? (
        <Button
          type="button"
          variant="outline"
          onClick={() =>
            void navigate({
              to: '.',
              search: true,
              hash: ENDED_PORTAL_GOALS_ID,
              state: { focusEndedPortalGoals: true },
            })
          }
        >
          Ended goals
        </Button>
      ) : null}
    </>
  )
}

export function PortalGoalResults({
  propertyId,
  propertyName,
  matrix,
  failure,
  ended,
  now,
  personName,
}: Props) {
  const view = useResultsView(matrix, ended)
  const { comparison, showEnded, selected, returning } = view
  const navigate = useNavigate()
  const select = (id: string) =>
    void navigate({
      to: '.',
      search: (previous) => ({ ...previous, monthResult: id }),
      state: { fromEndedPortalGoals: showEnded },
    })
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title={PORTAL_GOAL_RESULTS_TITLE}
        meta={returning ? [propertyName] : ['Actual / Target']}
        actions={
          <ResultsActions
            propertyId={propertyId}
            view={view}
            hasEnded={ended.length > 0}
          />
        }
        breadcrumbs={trailCrumbs(
          'goals',
          { propertyId, propertyName },
          PORTAL_GOAL_RESULTS_TITLE,
        )}
      />
      {failure && !showEnded ? (
        <RegionError message="This month’s figures couldn’t be loaded." {...failure} />
      ) : null}
      {showEnded ? (
        <EndedPortalGoals
          propertyId={propertyId}
          ended={ended}
          matrix={matrix}
          select={select}
        />
      ) : selected ? (
        <PortalGoalResultsList
          key={selected.resultId}
          matrix={matrix}
          now={now}
          personName={personName}
          selected={selected.resultId}
        />
      ) : (
        <PortalGoalResultsGrid comparison={comparison} select={select} />
      )}
    </PageShell>
  )
}
