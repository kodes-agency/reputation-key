// The Profile views tile of the Overview scorecard (redesign rows 4, 12).
//
// The one Google number that belongs on the front page: how many people saw the
// profile in the last 28 days, against the 28 days before, with the change as a
// count and a percent at any size (a small move keeps its number, in grey).
// Everything else Google reports lives on its own page.
//
// Self-fetching for the same reason the Google section is — the report is
// leased, and an unavailable integration must degrade this tile, not the page.
// The window is fixed to the page's default: Overview has no range control, and
// the Google page opens on the same 28 days, so the two figures match.
import {
  OverviewTile,
  TileCaption,
} from '../../../../components/features/property/overview-tile'
import {
  googlePerformanceTileBaseline,
  googlePerformanceTileNoChange,
} from './google-performance-baseline-words'
import { useGooglePerformance } from './use-google-performance'
import type { GooglePerformanceServerFns } from './use-google-performance'
import { usePermissions } from '#/shared/hooks/usePermissions'
import { formatNumber } from '#/shared/format/format'
import { MetricDelta } from '#/components/ui/metric-delta'

export type OverviewProfileViewsServerFns = GooglePerformanceServerFns

export function OverviewProfileViews({
  propertyId,
  serverFns,
}: Readonly<{ propertyId: string; serverFns: OverviewProfileViewsServerFns }>) {
  const { can } = usePermissions()
  const performance = useGooglePerformance({
    propertyId,
    period: '28d',
    compare: 'previous',
    serverFns,
  })

  const googleTile = (value: string | null, context: React.ReactNode) => (
    <OverviewTile
      label="Profile views"
      value={value}
      context={context}
      link={{ to: '/properties/$propertyId/google', params: { propertyId } }}
      linkLabel="Profile views — open Google Business Profile"
    />
  )

  if (performance.isPending) return googleTile(null, 'Reading Google…')

  const report = performance.report
  if (!report) {
    // Setup is missing rather than the report being late: the tile becomes the
    // action, because a tile cannot contain a link of its own.
    if (performance.unavailable) {
      return can('integration.manage') ? (
        <OverviewTile
          label="Profile views"
          value={null}
          context="Connect Google to see how people find you."
          link={{ to: '/settings/integrations', search: { propertyId } }}
          linkLabel="Connect Google"
        />
      ) : (
        googleTile(null, "Ask an account admin to finish this property's Google setup.")
      )
    }
    return googleTile(null, 'Google is not answering right now.')
  }

  const views = report.metrics.find((metric) => metric.key === 'views')
  const total = views?.current.total ?? null
  if (!views || total === null || report.sourceHealth.state === 'no_data') {
    return googleTile(null, 'Google has not reported any complete days yet.')
  }

  return googleTile(
    formatNumber(total),
    <TileCaption
      caption="in the last 28 days"
      detail={
        views.change ? (
          <MetricDelta
            value={views.change.diff}
            unit="count"
            percent={views.change.percent}
            noise={views.change.noise}
            comparisonLabel={googlePerformanceTileBaseline(report, views.change)}
          />
        ) : (
          googlePerformanceTileNoChange(report)
        )
      }
    />,
  )
}
