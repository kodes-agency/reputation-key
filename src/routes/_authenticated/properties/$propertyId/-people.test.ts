import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { Permission } from '#/shared/domain/permissions'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { createRouteHarness } from '#/routes/route-harness'
import {
  membersQuery,
  propertyQuery,
  propertiesQuery,
} from '#/routes/-queries/route-queries'
import { responsibleManagersQuery } from './-settings-queries'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { memberPropertyAccessQuery } from '#/routes/_authenticated/settings/-member-actions'
import type { PeoplePageProps } from '#/contexts/identity/staff/ui/people/people-page'
import { Route } from './people'
it('keeps the Team route free of profile reads and mutations', () => {
  expect(Route.options.loader).toBeUndefined()
  expect(Route.options.staticData?.page?.title).toBe('Team')
  expect(Route.options.validateSearch).toBeTypeOf('function')
})

vi.mock('#/contexts/identity/staff/ui/people/people-page', () => ({
  PeoplePage: ({ allProperties, onInvite, managers }: PeoplePageProps) =>
    createElement(
      'div',
      null,
      [allProperties && 'all properties', onInvite && 'invite'].filter(Boolean).join(' '),
      managers,
    ),
}))
vi.mock('./-review-alerts', () => ({
  ReviewAlerts: ({
    members,
    refreshError,
  }: {
    members: { name: string }[]
    refreshError?: ReactNode
  }) =>
    createElement(
      'div',
      null,
      'Edit recipients ',
      members.map((row) => row.name).join(', '),
      refreshError,
    ),
}))
vi.mock('#/routes/_authenticated/-alert-recipients', () => ({
  AlertRecipients: () => null,
}))
vi.mock('#/routes/_authenticated/settings/-member-access-container', () => ({
  MemberAccessContainer: ({ properties }: { properties: readonly { name: string }[] }) =>
    properties.map((p) => p.name).join(' '),
}))
// Render the menu inline for SSR. The Team rows, member actions, and menu
// choices are real. Only the dropdown's portalled content needs a substitute.
vi.mock('#/components/ui/dropdown-menu', async (original) => {
  const inline = ({ children }: { children: ReactNode }) => children
  return {
    ...(await original<object>()),
    DropdownMenuContent: inline,
    DropdownMenuItem: inline,
    DropdownMenuSeparator: () => null,
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function teamPage(secondState: string, ...permissions: Permission[]) {
  const { provide, context, queryClient } = await createRouteHarness({
    authz: {
      effectivePermissions: ['member.list', ...permissions],
      scopeByPermission: {},
    },
  })
  const property = { id: 'a', name: 'Harbor', lifecycleState: 'active' }
  queryClient.setQueryData([...propertyQuery('a').queryKey], { property })
  queryClient.setQueryData([...propertiesQuery.queryKey], {
    properties: [property, { id: 'b', name: 'Annex', lifecycleState: secondState }],
  })
  const reads = {
    members: membersQuery(tenantScope(context)),
    recipients: responsibleManagersQuery('a'),
    grants: memberPropertyAccessQuery(tenantScope(context)),
    properties: propertiesQuery,
  }
  const keys = {
    members: [...reads.members.queryKey],
    recipients: [...reads.recipients.queryKey],
    grants: [...reads.grants.queryKey],
    properties: [...reads.properties.queryKey],
  }
  queryClient.setQueryData(keys.grants, { access: [] })
  queryClient.setQueryData(keys.members, { members: [] })
  queryClient.setQueryData(keys.recipients, {
    assignments: [],
    eligibleManagers: [],
    revision: 5,
    responsibilityNeeded: true,
  })
  vi.spyOn(Route, 'useSearch').mockReturnValue({})
  vi.spyOn(Route, 'useParams').mockReturnValue({ propertyId: 'a' })
  vi.spyOn(Route, 'useRouteContext').mockReturnValue(context as never)
  const component = Route.options.component
  if (!component) throw new Error('Missing Team page')
  return {
    keys,
    reads,
    queryClient,
    render: () => renderToStaticMarkup(provide(createElement(component))),
  }
}

async function renderTeam(secondState: string, ...permissions: Permission[]) {
  return (await teamPage(secondState, ...permissions)).render()
}

it('omits removed properties from access options and the all-property link threshold', async () => {
  const page = await renderTeam(
    'archived',
    'invitation.create',
    'organization.update',
    'member.update',
  )
  expect(page).toContain('Harbor')
  expect(page).not.toContain('Annex')
  expect(page).not.toContain('all properties')
})

it('checks organization management independently of invitation permissions for the directory', async () => {
  expect(await renderTeam('active', 'invitation.create')).not.toContain('all properties')
  expect(await renderTeam('suspended', 'organization.update')).toContain('all properties')
})

it.each([
  { status: 403, canRemove: true },
  { status: 403, canRemove: false },
  { status: 503, canRemove: false },
])(
  'offers Change role only with a usable property list ($status, remove=$canRemove)',
  async ({ status, canRemove }) => {
    const permissions: Permission[] = ['member.update']
    if (canRemove) permissions.push('member.delete')
    const { keys, queryClient, render } = await teamPage('active', ...permissions)
    const colleague = {
      id: 'm2',
      name: 'Riley Chen',
      userId: 'other',
      email: 'riley@example.test',
      role: 'PropertyManager',
      rawRole: 'PropertyManager',
    }
    queryClient.setQueryData(keys.members, { members: [colleague] })
    queryClient.setQueryData(keys.recipients, {
      assignments: [],
      eligibleManagers: [colleague],
      revision: 1,
      responsibilityNeeded: true,
    })
    const saved = queryClient.getQueryData(keys.properties)
    if (status === 503) {
      // No successful read to retain on the first attempt.
      queryClient.removeQueries({ queryKey: keys.properties, exact: true })
    } else {
      expect(render()).toContain('Change role')
    }
    const error = new ServerFunctionError(
      'MemberError',
      'Unavailable',
      'unavailable',
      status,
    )
    await expect(
      queryClient.fetchQuery({
        ...propertiesQuery,
        queryFn: vi.fn().mockRejectedValue(error),
        staleTime: 0,
        retryDelay: 0,
      }),
    ).rejects.toBe(error)
    const failed = render()
    expect(failed).toContain('Riley Chen')
    expect(failed).toContain('Try again')
    expect(failed).not.toContain('Change role')
    expect(failed).not.toContain('Edit access')
    if (canRemove) expect(failed).toContain('Remove member')
    else expect(failed).not.toContain('More actions for Riley Chen')

    queryClient.setQueryData(keys.properties, saved)
    const recovered = render()
    expect(recovered).toContain('More actions for Riley Chen')
    expect(recovered).toContain('Change role')
    expect(recovered).toContain('Edit access')
  },
)

const refreshFailures = [
  ['offline', 0, true],
  ['unavailable', 503, true],
  ['policy_unavailable', 403, true],
  ['forbidden', 403, false],
  ['not_found', 404, false],
  ['gone', 410, false],
  ['no_active_org', 400, false],
  ['organization_membership_conflict', 409, false],
] as const

it.each(
  refreshFailures.flatMap(([code, status, keep]) =>
    (['members', 'recipients', 'properties', 'grants'] as const).map((source) => ({
      source,
      code,
      status,
      keep,
    })),
  ),
)(
  'retains the editor and directory on transient errors only ($source, $code)',
  async ({ source, code, status, keep }) => {
    const { keys, reads, queryClient, render } = await teamPage('active', 'member.update')
    queryClient.setQueryData(keys.members, {
      members: [{ name: 'Riley Chen', userId: 'old', role: 'PropertyManager' }],
    })
    const error = status
      ? new ServerFunctionError('MemberError', 'Unavailable', code, status)
      : new Error('Offline')
    const { meta, retry } = reads[source]
    const queryFn = vi.fn().mockRejectedValue(error)
    await expect(
      queryClient.fetchQuery({
        queryKey: keys[source],
        queryFn,
        meta,
        retry,
        retryDelay: 0,
        staleTime: 0,
      }),
    ).rejects.toBe(error)
    expect(queryFn).toHaveBeenCalledTimes(keep ? 2 : 1)
    const rendered = render()
    if (keep) expect(rendered).toContain('Harbor Annex')
    else expect(rendered).not.toContain('Harbor Annex')
    expect(rendered).toContain('Try again')
    if (source === 'properties' || source === 'grants') return
    if (keep) expect(rendered).toContain('Edit recipients Riley Chen')
    else {
      expect(rendered).not.toContain('Edit recipients')
      expect(rendered).not.toContain('Riley Chen')
    }
  },
)

it.each(['members', 'recipients'] as const)(
  'keeps the busy retry button when the first %s read fails',
  async (source) => {
    const { keys, queryClient, render } = await teamPage('active')
    const queryKey = keys[source]
    queryClient.removeQueries({ queryKey, exact: true })
    const error = new Error('Unavailable')
    const held = Promise.withResolvers<never>()
    const queryFn = vi
      .fn<() => Promise<never>>()
      .mockRejectedValueOnce(error)
      .mockReturnValueOnce(held.promise)
    await expect(queryClient.fetchQuery({ queryKey, queryFn })).rejects.toBe(error)
    expect(render()).toContain('Try again')
    const retry = queryClient.fetchQuery({ queryKey, queryFn })
    try {
      const pending = render()
      expect(pending).toContain('Try again')
      expect(pending).toContain('aria-busy="true"')
      expect(pending).not.toContain('Loading managers')
    } finally {
      held.reject(error)
      await expect(retry).rejects.toBe(error)
    }
  },
)
