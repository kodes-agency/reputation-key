import { createFileRoute } from '@tanstack/react-router'
import { useSuspenseQuery } from '@tanstack/react-query'
import {
  getPropertyGooglePerformance,
  getPropertyGoogleSearchWords,
  renewPropertyGooglePerformanceLease,
} from '#/contexts/integration/server/google-performance'
import { PropertyGooglePage } from '#/contexts/integration/performance/ui/property-google-page'
import { propertyQuery } from '#/routes/-queries/route-queries'
import { googlePerformanceSearch } from '#/shared/dashboard/google-performance-search'
import type { GooglePerformanceSelection } from '#/contexts/integration/performance/ui/google-performance-period-words'

// The Google report is leased and fetched by its own hook inside the section,
// not by this loader: it carries retry-after and lease-renewal semantics that a
// route loader cannot express, and a denial must degrade the section rather
// than the page (see `use-google-performance`).
export const Route = createFileRoute('/_authenticated/properties/$propertyId/google')({
  staticData: {
    page: {
      title: 'Google Business Profile',
      crumb: 'Google',
      tier: 'dashboard',
      under: 'property',
    },
  },
  // First paint: zod only. Every fallback is already applied (a retired or
  // mismatched value reads as the default), so the page never sees a bad one.
  validateSearch: googlePerformanceSearch,
  component: PropertyGoogleRoute,
})

function PropertyGoogleRoute() {
  const { propertyId } = Route.useParams()
  const { period, compare } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data: propData } = useSuspenseQuery(propertyQuery(propertyId))

  const onSelectionChange = (selection: GooglePerformanceSelection) => {
    // A window on the page, not a place: replace, so arrowing through the
    // segments (a radio group chooses on focus) is no history entry per step.
    // Comparing is off unless the address says so, so the switch off leaves
    // `?compare=` out rather than writing `off`.
    const { compare: chosen, ...rest } = selection
    void navigate({
      search: (previous) => ({
        ...previous,
        ...rest,
        compare: chosen === 'off' ? undefined : chosen,
      }),
      replace: true,
    })
  }

  return (
    <PropertyGooglePage
      property={propData.property}
      propertyId={propertyId}
      period={period}
      compare={compare}
      onSelectionChange={onSelectionChange}
      performanceFns={{
        getPerformance: getPropertyGooglePerformance,
        renewLease: renewPropertyGooglePerformanceLease,
      }}
      searchWordsFns={{
        getSearchWords: getPropertyGoogleSearchWords,
        renewLease: renewPropertyGooglePerformanceLease,
      }}
    />
  )
}
