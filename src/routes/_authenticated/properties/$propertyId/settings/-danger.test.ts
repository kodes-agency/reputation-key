import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { PropertyRecoveryAlerts } from '#/contexts/property/lifecycle/ui/property-recovery-alerts'
import { membersQuery, propertyQuery } from '#/routes/-queries/route-queries'
import { createRouteHarness } from '#/routes/route-harness'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { responsibleManagersQuery } from '../-settings-queries'
import { Route } from './danger'

// Stand in for a dialog that was already open when the refresh failed.
vi.mock('#/contexts/property/lifecycle/ui/property-recovery-alerts', () => ({
  PropertyRecoveryAlerts: ({
    members,
    refreshError,
  }: ComponentProps<typeof PropertyRecoveryAlerts>) =>
    createElement(
      'div',
      null,
      'Edit recipients ',
      members.map((row) => row.name).join(', '),
      refreshError,
    ),
}))

afterEach(() => {
  vi.restoreAllMocks()
})

const failures = [
  ['offline', 0, true],
  ['unavailable', 503, true],
  ['policy_unavailable', 403, true],
  ['unauthorized', 401, false],
  ['forbidden', 403, false],
  ['not_found', 404, false],
  ['gone', 410, false],
  ['no_active_org', 400, false],
  ['organization_membership_conflict', 409, false],
] as const

it.each(
  failures.flatMap(([code, status, keep]) =>
    (['members', 'recipients', 'property'] as const).map((source) => ({
      source,
      code,
      status,
      keep,
    })),
  ),
)(
  'keeps the Restore editor only for transient failures ($source, $code)',
  async ({ source, code, status, keep }) => {
    const { provide, context, queryClient } = await createRouteHarness({
      authz: {
        effectivePermissions: ['member.list', 'property.restore', 'property.update'],
        scopeByPermission: {},
      },
    })
    const reads = {
      property: propertyQuery('a'),
      members: membersQuery(tenantScope(context)),
      recipients: responsibleManagersQuery('a'),
    }
    queryClient.setQueryData([...reads.property.queryKey], {
      property: {
        id: 'a',
        name: 'Harbor',
        lifecycleState: 'archived',
        googleBindingState: 'disconnected',
        purgeScheduledFor: '2099-09-27T12:00:00Z',
      },
    })
    queryClient.setQueryData([...reads.members.queryKey], {
      members: [{ name: 'Riley Chen', userId: 'riley', email: 'riley@example.test' }],
    })
    queryClient.setQueryData([...reads.recipients.queryKey], {
      assignments: [{ userId: 'riley' }],
      eligibleManagers: [{ userId: 'riley' }],
      revision: 5,
      responsibilityNeeded: false,
    })
    const error = status
      ? new ServerFunctionError('MemberError', 'Unavailable', code, status)
      : new Error('Offline')
    await expect(
      queryClient.fetchQuery({
        queryKey: [...reads[source].queryKey],
        meta: reads[source].meta,
        retry: reads[source].retry,
        retryDelay: 0,
        queryFn: vi.fn().mockRejectedValue(error),
        staleTime: 0,
      }),
    ).rejects.toBe(error)
    vi.spyOn(Route, 'useParams').mockReturnValue({ propertyId: 'a' })
    const component = Route.options.component
    if (!component) throw new Error('Missing recovery page')
    const render = () => renderToStaticMarkup(provide(createElement(component)))
    if (!keep && source !== 'members') {
      // These reads suspend. With no retained data, the route handles the failure.
      expect(render).toThrow(error)
      return
    }
    const page = render()
    expect(page).toContain('Try again')
    if (keep) expect(page).toContain('Edit recipients Riley Chen')
    else {
      expect(page).not.toContain('Edit recipients')
      expect(page).not.toContain('Riley Chen')
    }
  },
)
