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
  GooglePerformanceCompare,
  GooglePerformancePeriod,
} from '#/shared/dashboard/google-performance-search'
import type { probeGooglePerformanceHistory } from '#/contexts/integration/server/google-performance'
import { GoogleHistoryProbePanel } from './google-history-probe-panel'
import type { GooglePerformanceSelection } from './google-performance-period-words'
import { GooglePerformanceSection } from './google-performance-section'
import type { GooglePerformanceServerFns } from './use-google-performance'

export interface PropertyGooglePageProps {
  property: Readonly<{ id: string; name: string; timezone: string }>
  propertyId: string
  period: GooglePerformancePeriod
  compare: GooglePerformanceCompare
  onSelectionChange: (selection: GooglePerformanceSelection) => void
  performanceFns: GooglePerformanceServerFns
  /** TEMPORARY: set only for an Account Admin on `?probe=history`. */
  historyProbe?: typeof probeGooglePerformanceHistory | null
}

export function PropertyGooglePage({
  property,
  propertyId,
  period,
  compare,
  onSelectionChange,
  performanceFns,
  historyProbe = null,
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
        timezone={property.timezone}
        period={period}
        compare={compare}
        serverFns={performanceFns}
        onSelectionChange={onSelectionChange}
      />

      {historyProbe ? (
        <GoogleHistoryProbePanel propertyId={propertyId} probe={historyProbe} />
      ) : null}
    </PageShell>
  )
}
