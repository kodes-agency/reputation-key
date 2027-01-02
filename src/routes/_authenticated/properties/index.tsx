// Properties — every property, side by side (docs/plan/property-list-table.md).
//
// Absorbs what `/dashboard` was for. The list itself comes from the parent
// layout's cached `propertiesQuery`; the comparison figures and setup progress
// are enrichments, each read with `useQuery` and started by the loader for at
// most its grace (`-properties-prefetch.ts`), so a denial or an outage costs a
// column, not the page. A manager whose fleet read is gated
// (`dashboard.fleet_read`) still gets the management list they came for.
//
// Search, filter and sort live in the URL (`propertyListSearchSchema`), and the
// default view writes nothing there, so `/properties` stays bare.
import { useEffect } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { useInfiniteQuery, useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { can } from '#/shared/domain/permissions'
import {
  PropertyListPage,
  type PropertyComparison,
  type PropertySetupProgress,
} from '#/contexts/property/lifecycle/ui/list/property-list-page'
import { propertyListSearchSchema } from '#/contexts/property/lifecycle/ui/list/property-list-search-schema'
import type { DataState } from '#/contexts/property/lifecycle/ui/list/property-list-view'
import { primeWithinGrace } from '#/routes/-queries/prime-within-grace'
import {
  propertiesQuery,
  propertySetupSummariesQuery,
} from '#/routes/-queries/route-queries'
import { dashboardKeys, propertyKeys } from '#/shared/queries/query-keys'
import { fleetQuery } from './-properties-prefetch'

/**
 * How long the list waits for its figures and its setup progress once the
 * layout's list is in. Both reads start together, so it is the slower of the
 * two, never longer. Counted from the loader's start, so the chunk fetch below
 * is inside it. A read that has not answered by then goes on in the browser; on
 * the server it is dropped (`primeWithinGrace`) and starts again after hydration.
 */
const LIST_GRACE_MS = 300

export const Route = createFileRoute('/_authenticated/properties/')({
  staticData: { page: { title: 'Properties', tier: 'dashboard', loading: 'list' } },
  beforeLoad: ({ context }) => {
    const { role } = context
    // Properties admin list is a manager surface (property.admin).
    if (!can(role, 'property.admin')) {
      throw roleUnavailable('Properties', 'profile')
    }
  },
  validateSearch: (search) => propertyListSearchSchema.parse(search),
  // The figures and the setup progress are enrichments, so the page never waits
  // for them past the grace: they are usually in by then, which is what lets the
  // first paint be the finished list instead of rows that grow and re-sort.
  // Fresh for a minute, so typing a search (a search-only navigation) does not
  // run the loader again for every key.
  staleTime: 60_000,
  // Route loaders are eager (first paint), so the prefetch and the fleet read it
  // starts load on demand, as the Goals routes do. A chunk that fails to load
  // costs the figures only: the page's own chunk reports that failure.
  loader: async ({ context }) => {
    const primed = import('./-properties-prefetch')
      .then(({ prefetchPropertyList }) => prefetchPropertyList(context.queryClient))
      .catch(() => undefined)
    // The reads' keys are named here, not taken from that chunk. On the server a
    // read still pending when the grace ends is dropped, so the browser is not
    // handed its answer before the page hydrates (`prime-within-grace.ts`).
    await primeWithinGrace(
      context.queryClient,
      primed,
      [dashboardKeys.fleets(), propertyKeys.setupSummaries()],
      LIST_GRACE_MS,
    )
  },
  component: PropertyListRoute,
})

function PropertyListRoute() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data: propsData } = useSuspenseQuery(propertiesQuery)
  const fleet = useInfiniteQuery(fleetQuery())
  const setupSummaries = useQuery(propertySetupSummariesQuery)

  // The fleet read pages by 50. Sorting by attention or rating is only honest
  // over every property, so read the rest before the order is applied.
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = fleet
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError) {
      void fetchNextPage()
    }
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage])

  const fleetState: DataState =
    fleet.isError || isFetchNextPageError
      ? 'unavailable'
      : fleet.isPending || hasNextPage
        ? 'loading'
        : 'ready'
  const setupState: DataState = setupSummaries.isError
    ? 'unavailable'
    : setupSummaries.isPending
      ? 'loading'
      : 'ready'

  const comparison = new Map<string, PropertyComparison>()
  for (const page of fleet.data?.pages ?? []) {
    for (const entry of page.entries) {
      const signals = entry.attentionSignals
      comparison.set(entry.propertyId, {
        timezone: entry.timezone,
        google: entry.google,
        ratingGoal: entry.ratingGoal,
        attention: {
          total: entry.totalAttention,
          overdue: signals.overdue,
          oldestOverdueItemId: signals.oldestOverdueItemId,
          itemsToTriage: signals.itemsToTriage,
          escalated: signals.escalated,
          goalsBehindPace: signals.goalsBehindPace,
        },
      })
    }
  }

  const setup = setupSummaries.data
    ? new Map<string, PropertySetupProgress>(
        setupSummaries.data.map((entry) => [
          entry.propertyId,
          {
            completedCount: entry.completedCount,
            stepCount: entry.stepCount,
            nextStep: entry.nextStep,
            nextRequiredStep: entry.nextRequiredStep,
          },
        ]),
      )
    : undefined

  return (
    <PropertyListPage
      properties={propsData.properties}
      comparison={comparison}
      fleet={fleetState}
      setup={setup}
      setupState={setupState}
      search={search}
      // A change that leaves the search text alone (a filter, a sort, a tab) keeps
      // the text of the newest navigation: the page builds `next` from the
      // committed search, which on a slow network is still the one before what was
      // just typed.
      onSearchChange={(next) =>
        void navigate({
          search: (latest: { q?: string }) => ({
            ...next,
            q: next.q === (search as { q?: string }).q ? latest.q : next.q,
          }),
          replace: true,
        })
      }
    />
  )
}
