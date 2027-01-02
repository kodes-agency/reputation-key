import { createFileRoute, Outlet, useMatches } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { PageHeader } from '#/components/layout/page-header'
import { NAV_LABEL } from '#/components/layout/nav-labels'
import { PageShell } from '#/components/layout/page-shell'
import { SectionNavLayout } from '#/components/ui/section-nav-layout'
import { WorkspaceSettingsNav } from '#/components/layout/workspace-settings-nav'
import { propertiesQuery } from '#/routes/-queries/route-queries'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import {
  activePropertySettingsSection,
  propertySettingsHeader,
} from '#/contexts/property/profile/ui/settings/property-settings-sections'
import { PropertySetupStrip } from '#/components/features/property-setup/property-setup-strip'
import { primeWithinGrace } from '#/routes/-queries/prime-within-grace'
import { propertyQuery, propertySetupQuery } from '#/routes/-queries/route-queries'
import { can } from '#/shared/domain/permissions'
import { useRatingGoalNotNow } from './goals/-rating-goal-not-now'

/**
 * How long the page waits for the setup strip once the property is in. A read that
 * has not answered by then goes on in the browser; on the server it is dropped
 * (`primeWithinGrace`) and starts again after hydration.
 */
const SETUP_GRACE_MS = 300

export const Route = createFileRoute('/_authenticated/properties/$propertyId/settings')({
  staticData: {
    page: { title: NAV_LABEL.propertySettings, under: 'property', headerLines: 0 },
  },
  beforeLoad: ({ context }) => {
    const { role } = context
    if (!can(role, 'property.read'))
      throw roleUnavailable(NAV_LABEL.propertySettings, 'properties')
  },
  // The setup strip above the section draws nothing until its read arrives, so
  // the card below it jumped down (200 to 362 px). It is read with the property,
  // as a side read (no retry, so a failure does not hold the page): the strip is
  // then in the first paint, and a failure leaves it to its own read.
  loader: async ({ params: { propertyId }, context }) => {
    const setupRead = propertySetupQuery(propertyId)
    const setup = context.queryClient.prefetchQuery({ ...setupRead, retry: false })
    await context.queryClient.ensureQueryData(propertyQuery(propertyId))
    // Never longer than the grace: a slow side read must not hold the page, and
    // on the server one still pending then is dropped, so the browser is not
    // handed its answer before the page hydrates.
    await primeWithinGrace(
      context.queryClient,
      setup,
      [setupRead.queryKey],
      SETUP_GRACE_MS,
    )
  },
  component: PropertySettingsLayout,
})

function PropertySettingsLayout() {
  const { propertyId } = Route.useParams()
  const { data: portfolio } = useSuspenseQuery(propertiesQuery)
  const { workspace } = partitionWorkspaceProperties(portfolio.properties)
  const { data } = useSuspenseQuery(propertyQuery(propertyId))
  const { data: setup } = useQuery(propertySetupQuery(propertyId))
  const notNow = useRatingGoalNotNow(propertyId)
  // The section that is on screen, from the rendered leaf: while the next
  // section loads, the location is already the new one, and the header and the
  // nav would name a section whose page has not arrived.
  const active = useMatches({
    select: (matches) =>
      activePropertySettingsSection(matches[matches.length - 1]?.pathname ?? ''),
  })
  // The header names the section that is open, as every account settings page does.
  const header = propertySettingsHeader({
    propertyId,
    propertyName: data.property.name,
    active,
  })

  return (
    <PageShell tier="dashboard">
      <SectionNavLayout frame="inline">
        <WorkspaceSettingsNav
          // The open property, not its workspace row: an archived or disconnected
          // property still has settings to read, restore or remove.
          property={{ id: propertyId, name: data.property.name }}
          propertyCount={workspace.length}
        />
        <div className="min-w-0">
          <PageShell tier="narrow" align="start">
            <PageHeader title={header.title} breadcrumbs={header.breadcrumbs} />
            <PropertySetupStrip
              propertyId={propertyId}
              setup={setup}
              ratingGoalNotNow={notNow}
            />
            <Outlet />
          </PageShell>
        </div>
      </SectionNavLayout>
    </PageShell>
  )
}
