import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { useQuery } from '@tanstack/react-query'
import { SegmentedControl } from '#/components/ui/segmented-control'
import { ControlSize } from '#/components/ui/control-size'
import { CompareSwitch } from '#/components/ui/period-control'
import { Skeleton } from '#/components/ui/skeleton'
import { RegionError } from '#/components/ui/region-error'
import { actionErrorMessage } from '#/components/hooks/use-action-mutation'
import { isServerFunctionError } from '#/shared/auth/server-function-error'
import { createKeys } from '#/shared/queries/query-keys'
import { StaffResultsView, StaffGoals, StaffColleagues } from './staff-results-view'
import { useStaffResults } from './use-staff-results'
import type { StaffHomeFns, StaffParticipation, StaffPeriod } from './types'

const PERIODS: readonly Readonly<{ value: StaffPeriod; label: string }>[] = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'This week' },
  { value: 'month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
]

export function StaffResults({
  participation,
  period,
  onPeriod,
  compare = false,
  onCompare,
  fns,
}: Readonly<{
  participation: StaffParticipation
  period: StaffPeriod
  onPeriod: (period: StaffPeriod) => void
  /** The Compare switch: off unless the link or the person turned it on. */
  compare?: boolean
  onCompare?: (compare: boolean) => void
  fns: StaffHomeFns
}>) {
  const { staffSelfKeys } = createKeys(useTenantScope())
  const { participationId, colleagueListEnabled } = participation
  const results = useStaffResults(fns.getMyResults, participationId, period, compare)
  const goals = useQuery({
    queryKey: staffSelfKeys.goals(participationId),
    queryFn: () => fns.getMyGoals({ data: { participationId } }),
    retry: false,
    staleTime: 0,
    refetchInterval: 30_000,
  })
  const colleagues = useQuery({
    queryKey: staffSelfKeys.colleagues(participationId, period),
    queryFn: async ({ client }) => {
      try {
        return await fns.getMyColleagues({ data: { participationId, period } })
      } catch (error) {
        // The list can close while the home refresh is still in flight. Its
        // setting says nothing about access to the person's own results or pass.
        if (
          !isServerFunctionError(error) ||
          error.status !== 403 ||
          error.code !== 'colleague_list_disabled'
        )
          throw error
        void client.invalidateQueries(
          { queryKey: staffSelfKeys.home() },
          { cancelRefetch: false },
        )
        return null
      }
    },
    enabled: colleagueListEnabled,
    retry: false,
    staleTime: 0,
    refetchInterval: 30_000,
  })
  return (
    <>
      <ControlSize value="touch">
        <SegmentedControl
          aria-label="Period"
          value={period}
          onValueChange={(value) => {
            const option = PERIODS.find((entry) => entry.value === value)
            if (option) onPeriod(option.value)
          }}
          options={PERIODS}
        />
      </ControlSize>
      {onCompare ? (
        <div className="staff-results__controls">
          <CompareSwitch
            on={compare}
            isLoading={compare && results.isFetching && !results.data}
            onToggle={onCompare}
          />
        </div>
      ) : null}
      {results.isError ? (
        <RegionError
          message={actionErrorMessage(results.error)}
          onRetry={() => void results.refetch()}
          retrying={results.isFetching}
        />
      ) : results.data ? (
        <StaffResultsView period={period} results={results.data} compare={compare} />
      ) : (
        <Skeleton className="h-32 w-full" />
      )}
      {goals.isError ? (
        <RegionError
          message={actionErrorMessage(goals.error)}
          onRetry={() => void goals.refetch()}
          retrying={goals.isFetching}
        />
      ) : goals.data ? (
        <StaffGoals goals={goals.data.goals} />
      ) : (
        <Skeleton className="h-16 w-full" />
      )}
      {colleagueListEnabled &&
        colleagues.data !== null &&
        (colleagues.isError ? (
          <RegionError
            message={actionErrorMessage(colleagues.error)}
            onRetry={() => void colleagues.refetch()}
            retrying={colleagues.isFetching}
          />
        ) : colleagues.data ? (
          <StaffColleagues
            propertyName={participation.propertyName}
            colleagues={colleagues.data.colleagues}
          />
        ) : (
          <Skeleton className="h-24 w-full" />
        ))}
    </>
  )
}
