// Dashboard → Google (redesign rows 1, 7b).
//
// One heading and the report. The period and the comparison it is read against
// are the page's own (`?period=`, `?compare=`), not the Dashboard's range: the
// section holds the control, because what it names is the report on screen.
import { PageShell } from '#/components/layout/page-shell'
import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { trailCrumbs } from '#/components/layout/page-identity'
import type {
  GooglePerformanceCompareChoice,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import type { GooglePerformanceSelection } from './google-performance-period-words'
import { GooglePerformanceSection } from './google-performance-section'
import type { GooglePerformanceServerFns } from './use-google-performance'
import type { GoogleSearchWordsServerFns } from './use-google-search-words'

export interface PropertyGooglePageProps {
  property: Readonly<{ id: string; name: string; timezone: string }>
  propertyId: string
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompareChoice
  onSelectionChange: (selection: GooglePerformanceSelection) => void
  performanceFns: GooglePerformanceServerFns
  searchWordsFns?: GoogleSearchWordsServerFns
}

export function PropertyGooglePage({
  property,
  propertyId,
  period,
  compare,
  onSelectionChange,
  performanceFns,
  searchWordsFns,
}: PropertyGooglePageProps) {
  return (
    <PageShell tier="dashboard">
      <PageHeader
        title="Google Business Profile"
        description="How people find you on Search and Maps, and what they do next."
        breadcrumbs={trailCrumbs(
          'property',
          { propertyId, propertyName: property.name },
          NAV_LABEL.google,
        )}
      />

      {/* No remount on a new period: the report on screen stays, dimmed, while
          the next one loads, and the section clears it at its own deadline. */}
      <GooglePerformanceSection
        key={propertyId}
        propertyId={propertyId}
        propertyName={property.name}
        timezone={property.timezone}
        period={period}
        compare={compare}
        serverFns={performanceFns}
        {...(searchWordsFns ? { searchWordsFns } : {})}
        onSelectionChange={onSelectionChange}
      />
    </PageShell>
  )
}
