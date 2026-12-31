import { tenantScope, type TenantScope } from '#/shared/queries/tenant-scope'
import { partitionWorkspaceProperties } from '#/contexts/property/lifecycle/ui/property-workspace'
import { AlertRecipients } from '../-alert-recipients'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import { createFileRoute, getRouteApi, useNavigate } from '@tanstack/react-router'
import { z } from 'zod/v4'
import {
  queryOptions,
  useQuery,
  useQueryClient,
  useSuspenseQuery,
  type QueryKey,
  type UseQueryResult,
} from '@tanstack/react-query'
import { InlineLink } from '#/components/ui/inline-link'
import { PageHeader } from '#/components/layout/page-header'
import { trailCrumbs } from '#/components/layout/page-identity'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import {
  getNotificationPreferencesFn,
  updateNotificationPreferenceFn,
  updateNotificationDefaultFn,
  updateNotificationQuietHoursFn,
  resetNotificationPropertyCategoryFn,
} from '#/contexts/feed/server/notifications'
import { NotificationsSettingsPage } from '#/contexts/feed/preferences/ui/notifications-settings-page'
import { notificationPropertyScopeKey } from '#/contexts/feed/preferences/ui/notification-property-selection'
import { createKeys } from '#/shared/queries/query-keys'
import {
  notificationUserSettingsQuery,
  propertiesQuery,
} from '#/routes/-queries/route-queries'
import { checkControlledRoute } from '#/shared/auth/controlled-route-check'
import { hasFailed, isRetrying } from '#/components/hooks/is-retrying'

const authRoute = getRouteApi('/_authenticated')

const preferencesQuery = (scope: TenantScope) =>
  queryOptions({
    queryKey: createKeys(scope).notificationKeys.preferences(
      scope.organizationId ?? 'no-active-organization',
    ),
    queryFn: () => getNotificationPreferencesFn(),
    staleTime: 60_000,
  })

/** No property means the person's own defaults. Reloading an exception
 * keeps the selected property and never picks one by list position. */
const notificationsSearchSchema = z.object({
  propertyId: z.uuid().optional().catch(undefined),
})

export const Route = createFileRoute('/_authenticated/settings/notifications')({
  staticData: { page: { title: 'My notifications', tier: 'narrow', under: 'settings' } },
  validateSearch: (search) => notificationsSearchSchema.parse(search),
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.ensureQueryData(preferencesQuery(tenantScope(context))),
      context.queryClient.ensureQueryData(
        notificationUserSettingsQuery(tenantScope(context)),
      ),
      context.queryClient.ensureQueryData(propertiesQuery),
    ])
  },
  staleTime: 60_000,
  component: NotificationsSettings,
})

function NotificationsSettings() {
  const context = authRoute.useRouteContext()
  const organizationId = context.activeOrganization?.id ?? 'no-active-organization'
  const { data: properties } = useSuspenseQuery(propertiesQuery)
  const { workspace } = partitionWorkspaceProperties(properties.properties)
  const { propertyId } = Route.useSearch()
  const selected = workspace.find((row) => row.id === propertyId)

  return (
    <>
      <PageHeader
        title="My notifications"
        description="These settings apply only to you."
        actions={
          <InlineLink standalone to="/notifications" search={{ property: selected?.id }}>
            View notifications
          </InlineLink>
        }
        breadcrumbs={trailCrumbs('settings', {}, 'My notifications')}
      />
      <NotificationSettingsPropertyScope
        key={`${organizationId}:${notificationPropertyScopeKey(workspace)}`}
        organizationId={organizationId}
        workspace={workspace}
      />
    </>
  )
}

// A failed check stays unknown while it retries. Only an explicit yes
// enables the email controls.
function emailAvailability(
  check: UseQueryResult<Awaited<ReturnType<typeof checkControlledRoute>>>,
) {
  if (hasFailed(check)) return 'unknown'
  if (check.isPending) return 'checking'
  return check.data?.allowed ? 'allowed' : 'unavailable'
}

function NotificationSettingsPropertyScope({
  organizationId,
  workspace,
}: Readonly<{
  organizationId: string
  workspace: readonly Readonly<{ id: string; name: string }>[]
}>) {
  const scope = useTenantScope()
  const client = useQueryClient()
  const { notificationKeys } = createKeys(scope)
  const { data: preferences } = useSuspenseQuery(preferencesQuery(scope))
  const { data: userSettings } = useSuspenseQuery(notificationUserSettingsQuery(scope))
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  // A propertyId in the URL wins, but only while it still names a property
  // this operator can see — a stale or hand-edited link falls back rather
  // than rendering an empty scope.
  const selected = workspace.find((property) => property.id === search.propertyId)
  const propertyId: string = selected?.id ?? ''
  // Explicitly `string`: the id is branded, so an inferred setter would refuse
  // the plain string the Select hands back.
  const setPropertyId = (next: string) =>
    navigate({ search: { propertyId: next || undefined }, replace: true })
  // Owned here because routes own data in this codebase; the view stays a pure
  // function of its props.
  const emailCapability = useQuery({
    queryKey: notificationKeys.emailCapability(organizationId, propertyId),
    queryFn: () =>
      checkControlledRoute({
        data: {
          capability: 'notification.send_email',
          featureLabel: 'Email notifications',
        },
      }),
    enabled: userSettings !== null,
    staleTime: 60_000,
  })
  // A changed in-app choice also changes which notices count in the bell.
  const invalidateKeys = [
    notificationKeys.preferences(organizationId),
    notificationKeys.feed(organizationId),
  ]
  const updateDefault = useActionMutation(updateNotificationDefaultFn, { invalidateKeys })
  const updatePreference = useActionMutation(updateNotificationPreferenceFn, {
    invalidateKeys,
  })
  // A reset and a follow send the versions the person reviewed. A refusal can mean
  // this page is behind (the bell, an email link, another tab), so it reads again:
  // the next confirmation then shows, and sends, what is stored now.
  const reread = async (keys: readonly QueryKey[]) => {
    await Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })))
  }
  const resetPropertyCategory = useActionMutation(resetNotificationPropertyCategoryFn, {
    invalidateKeys,
    onError: () => reread(invalidateKeys),
  })
  // A quiet-hours save writes the person's row or one Property override, so
  // both reads are stale afterwards.
  const quietHoursKeys = [
    notificationKeys.userSettings(organizationId),
    notificationKeys.preferences(organizationId),
  ]
  const updateQuietHours = useActionMutation(updateNotificationQuietHoursFn, {
    invalidateKeys: quietHoursKeys,
    onError: () => reread(quietHoursKeys),
  })

  return (
    <div className="mt-6 min-w-0">
      {search.propertyId && !selected ? (
        <p role="status" className="mb-3 text-sm text-muted-foreground">
          That property is unavailable. You’re viewing your personal defaults.
        </p>
      ) : null}
      {userSettings ? (
        <NotificationsSettingsPage
          properties={workspace}
          recipients={
            selected && <AlertRecipients key={propertyId} propertyId={propertyId} />
          }
          preferences={preferences.preferences}
          categoryDefaults={preferences.categoryDefaults}
          propertyWindows={preferences.propertyWindows}
          userSettings={userSettings}
          propertyId={propertyId}
          // Treating an in-flight or failed check as "allowed" is what rendered
          // a whole column of controls that could only ever fail.
          emailAvailability={emailAvailability(emailCapability)}
          retryEmailAvailability={() => void emailCapability.refetch()}
          emailAvailabilityRetrying={isRetrying(emailCapability)}
          setPropertyId={setPropertyId}
          updateDefault={updateDefault}
          updatePreference={updatePreference}
          resetPropertyCategory={resetPropertyCategory}
          updateQuietHours={updateQuietHours}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          Choose an organization to configure notifications.
        </p>
      )}
    </div>
  )
}
