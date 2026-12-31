import { tenantScope } from '#/shared/queries/tenant-scope'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { createFileRoute } from '@tanstack/react-router'
import { roleUnavailable } from '#/shared/auth/route-notice'
import { useQuery, useSuspenseQuery } from '@tanstack/react-query'
import { useServerFn } from '@tanstack/react-start'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import { can } from '#/shared/domain/permissions'
import {
  disconnectGoogle,
  listGoogleConnectionUsage,
} from '#/contexts/integration/server/google-connections'
import { getGoogleAuthUrl } from '#/contexts/integration/server/google-auth-url'
import { IntegrationsSettingsPage } from '#/contexts/integration/connections/ui/integrations-settings-page'
import { createKeys } from '#/shared/queries/query-keys'
import { googleConnectionsQuery } from '#/routes/-queries/route-queries'

export const Route = createFileRoute('/_authenticated/settings/integrations')({
  staticData: { page: { title: 'Google accounts', tier: 'narrow', under: 'settings' } },
  beforeLoad: ({ context }) => {
    const { role } = context
    if (!can(role, 'integration.manage')) {
      throw roleUnavailable('Integrations', 'profile')
    }
  },
  loader: async ({ context }) => {
    await context.queryClient.ensureQueryData(
      googleConnectionsQuery(tenantScope(context)),
    )
  },
  staleTime: 60_000,
  component: IntegrationsSettings,
})

function IntegrationsSettings() {
  const { integrationKeys } = createKeys(useTenantScope())
  const { data } = useSuspenseQuery(googleConnectionsQuery(useTenantScope()))
  const connections = data.connections
  const usage = useQuery({
    queryKey: integrationKeys.connectionUsage(),
    queryFn: () => listGoogleConnectionUsage(),
    enabled: connections.length > 0,
    retry: false,
  })
  // getGoogleAuthUrl is a GET (generates a signed OAuth URL) — treat as an action
  // since it has a side effect (CSRF state) and the result drives a redirect.
  const connectGoogle = useActionMutation(useServerFn(getGoogleAuthUrl))
  // Confirmed in a dialog that stays open and says a refusal itself.
  const disconnectAction = useActionMutation(disconnectGoogle, {
    successMessage: 'Google account disconnected',
    invalidateKeys: [integrationKeys.connections()],
  })

  return (
    <>
      <PageHeader
        title="Google accounts"
        description="Connect Google accounts to import locations and reviews for your properties."
        breadcrumbs={trailCrumbs('settings', {}, 'Google accounts')}
      />
      <div className="mt-6">
        <IntegrationsSettingsPage
          connections={connections}
          usage={usage.isError ? null : usage.data}
          connectGoogle={connectGoogle}
          disconnectGoogle={disconnectAction}
        />
      </div>
    </>
  )
}
