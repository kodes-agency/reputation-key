import { createFileRoute, redirect, stripSearchParams } from '@tanstack/react-router'
import {
  keepPreviousData,
  queryOptions,
  useQuery,
  useSuspenseQuery,
} from '@tanstack/react-query'
import { getPropertyRatingsCheckInFn } from '#/contexts/reporting/server/ratings-check-in'
import { PropertyRatingsPage } from '#/contexts/reporting/property-overview/ui/property-ratings-page'
import { dashboardKeys } from '#/shared/queries/query-keys'
import { propertyQuery } from '#/routes/-queries/route-queries'
import {
  ratingsLegacyRedirect,
  ratingsSearch,
  ratingsSearchOfLocation,
  type RatingsSearch,
} from '#/shared/dashboard/ratings-search'
import { PERIOD_COMPARE_OFF } from '#/shared/domain/period/period-vocabulary'
import type { PeriodSelection } from '#/components/ui/period-control-words'
import { keptData } from './-dashboard-range-read'
import { RoutePending } from '#/components/layout/route-page-state'

/**
 * One period of the check-in, keyed by what it asks: the period and the
 * comparison. The address is the source of truth, so a link carries both.
 */
const ratingsQuery = (propertyId: string, { period, compare }: RatingsSearch) =>
  queryOptions({
    queryKey: dashboardKeys.ratingsCheckIn({ propertyId, period, compare }),
    queryFn: () => getPropertyRatingsCheckInFn({ data: { propertyId, period, compare } }),
    staleTime: 60_000,
  })

export const Route = createFileRoute('/_authenticated/properties/$propertyId/ratings')({
  staticData: { page: { title: 'Ratings', tier: 'dashboard', under: 'property' } },
  // First paint: zod only. Every fallback is already applied (a retired or
  // mismatched value reads as the default), so the page never sees a bad one.
  validateSearch: ratingsSearch,
  // Comparing off is the default, so the address never spells it out.
  search: { middlewares: [stripSearchParams({ compare: PERIOD_COMPARE_OFF })] },
  // An old `?range=` link opens the period it stands for, once, replacing the
  // address: nothing keeps reading it.
  beforeLoad: ({ location, params }) => {
    const search = ratingsLegacyRedirect(location)
    if (search === null) return
    throw redirect({
      to: '/properties/$propertyId/ratings',
      params,
      search,
      replace: true,
    })
  },
  staleTime: 60_000,
  // The period is not a loader dependency: choosing one would make a new route
  // match, and a new match shows the route's pending fallback at once, replacing
  // the page (header, period control and all) with a skeleton and losing the
  // keyboard focus. The loader primes the period the URL names when the page is
  // entered, and the page reads the rest through the cache, keeping the previous
  // report on screen, dimmed, until the next arrives.
  loader: async ({ params: { propertyId }, location, context }) => {
    await context.queryClient.ensureQueryData(
      ratingsQuery(propertyId, ratingsSearchOfLocation(location)),
    )
  },
  component: PropertyRatingsRoute,
})

function PropertyRatingsRoute() {
  const { propertyId } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data: propData } = useSuspenseQuery(propertyQuery(propertyId))
  const reading = useQuery({
    ...ratingsQuery(propertyId, search),
    placeholderData: keepPreviousData,
  })
  const result = keptData(reading)

  const onSelectionChange = (selection: PeriodSelection) => {
    // A window on the page, not a place: replace, so arrowing through the
    // segments (a radio group chooses on focus) is no history entry per step.
    // Comparing is off unless the address says so, so the switch off leaves
    // `?compare=` out rather than writing `off`.
    void navigate({
      search: (previous) => ({
        ...previous,
        period: selection.period,
        compare: selection.compare === PERIOD_COMPARE_OFF ? undefined : selection.compare,
      }),
      replace: true,
    })
  }

  // Entered at a period nothing has read yet (the loader is not re-run within its
  // fresh window): the page's own loading state, not an empty frame.
  if (result === null) return <RoutePending />

  return (
    <PropertyRatingsPage
      property={propData.property}
      result={result}
      selection={search}
      onSelectionChange={onSelectionChange}
      busy={reading.isPlaceholderData}
    />
  )
}
