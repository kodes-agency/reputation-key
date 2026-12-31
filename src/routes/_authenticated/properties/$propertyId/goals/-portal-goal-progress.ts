import { queryOptions } from '@tanstack/react-query'
import { getGoalListProgress } from '#/contexts/reporting/server/goal-programs'
import { goalKeys } from '#/shared/queries/query-keys'

// Read progress separately so a slow figure does not block the goal list.
export const goalsLiveQuery = (propertyId: string) =>
  queryOptions({
    queryKey: goalKeys.listProgress(propertyId),
    queryFn: () => getGoalListProgress({ data: { propertyId } }),
    staleTime: 30_000,
  })
