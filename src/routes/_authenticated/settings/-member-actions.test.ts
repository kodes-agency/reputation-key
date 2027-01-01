import { act, createElement, useEffect, useState, type ComponentProps } from 'react'
import { useQuery } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRouteHarness } from '#/routes/route-harness'
import { setupHookRoot } from '#/shared/testing/hook-root'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import type { MemberAccessSheet } from '#/contexts/identity/members/ui/member-access-sheet'
import type { MemberRow } from '#/contexts/identity/members/ui/member-table'
import type { OrganizationInvitation } from '#/contexts/identity/members/invitation.contracts'
import { responsibleManagersQuery } from '#/routes/_authenticated/properties/$propertyId/-settings-queries'
import { Route as Team } from '#/routes/_authenticated/properties/$propertyId/people'
import {
  membersQuery,
  propertiesQuery,
  propertyQuery,
} from '#/routes/-queries/route-queries'
import type { PeoplePageProps } from '#/contexts/identity/staff/ui/people/people-page'
import type { TeamManagers } from '#/contexts/identity/staff/ui/people/team-managers'
import type { ChangeRoleDialog } from '#/contexts/identity/members/ui/change-role-dialog'
import {
  managerReplacement,
  type ReplaceInvitationDialog,
} from '#/contexts/identity/members/ui/invite-member-form'
import { MemberAccessContainer } from './-member-access-container'
import { createKeys, propertyKeys, staffKeys } from '#/shared/queries/query-keys'
import { tenantScope } from '#/shared/queries/tenant-scope'
import { shellContextKeys } from '#/shared/queries/shell-context-cache'
import {
  invitationsQuery,
  memberPropertyAccessQuery,
  useMemberActions,
} from './-member-actions'

const server = vi.hoisted(() => ({
  updateMemberRole: vi.fn(async () => {}),
  removeMember: vi.fn().mockResolvedValue(undefined),
  inviteMember: vi.fn(),
  setMemberPropertyAccess: vi.fn(),
  listPropertyResponsibleManagers: vi.fn(),
  listMembers: vi.fn(),
  listProperties: vi.fn(),
  listInvitations: vi.fn(),
  listMemberPropertyAccess: vi.fn(),
  notice: vi.fn(),
}))
vi.mock('#/contexts/identity/server/organizations.members', () => server)
vi.mock('#/contexts/identity/server/organizations.query', () => server)
vi.mock('#/contexts/property/server/properties', () => ({
  listProperties: server.listProperties,
  getProperty: vi.fn(async () => ({
    property: { id: 'a', name: 'a', lifecycleState: 'active' },
  })),
}))
vi.mock('#/contexts/identity/server/organizations.invitations', () => ({
  listInvitations: server.listInvitations,
  resendInvitation: vi.fn(),
  cancelInvitation: vi.fn(),
}))
vi.mock('#/contexts/identity/server/organizations.member-access', () => ({
  listMemberPropertyAccess: server.listMemberPropertyAccess,
  setMemberPropertyAccess: server.setMemberPropertyAccess,
}))
vi.mock('#/contexts/property/server/property-responsible-managers', () => ({
  listPropertyResponsibleManagers: server.listPropertyResponsibleManagers,
  updatePropertyResponsibleManagers: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: server.notice } }))

let pageProps: PeoplePageProps
let managers: ComponentProps<typeof TeamManagers>
let closeRole: () => void
let changeRole: ComponentProps<typeof ChangeRoleDialog>['updateRoleAction']
let retry: (() => void) | undefined
const dialogs = new Set<string>()
function useDialogProbe(name: string, open: boolean) {
  useEffect(() => {
    if (open) dialogs.add(name)
    return () => {
      dialogs.delete(name)
    }
  }, [name, open])
  return null
}
vi.mock('#/contexts/identity/staff/ui/people/people-page', () => ({
  PeoplePage: (props: PeoplePageProps) => {
    pageProps = props
    return props.managers
  },
}))
vi.mock('#/contexts/identity/staff/ui/people/team-managers', async (original) => ({
  ...(await original<object>()),
  TeamManagers: (props: ComponentProps<typeof TeamManagers>) => {
    managers = props
    return props.refreshError ?? null
  },
}))
vi.mock('#/routes/_authenticated/-alert-recipients', () => ({
  AlertRecipients: () => null,
}))
vi.mock('#/components/ui/region-error', () => ({
  RegionError: ({ onRetry }: { onRetry: () => void }) => {
    useEffect(() => {
      retry = onRetry
      return () => {
        retry = undefined
      }
    }, [onRetry])
    return null
  },
}))
vi.mock('#/components/ui/dialog', async (original) => ({
  ...(await original<object>()),
  Dialog: () => useDialogProbe('invite', true),
}))
vi.mock('#/contexts/identity/members/ui/invite-member-form', async (original) => ({
  ...(await original<object>()),
  InviteMemberForm: () => null,
  ReplaceInvitationDialog: ({
    replacement,
  }: ComponentProps<typeof ReplaceInvitationDialog>) =>
    useDialogProbe('replace', !!replacement),
}))
vi.mock('#/contexts/identity/members/ui/change-role-dialog', () => ({
  ChangeRoleDialog: ({
    member,
    onClose,
    updateRoleAction,
  }: ComponentProps<typeof ChangeRoleDialog>) => {
    useEffect(() => {
      closeRole = onClose
      changeRole = updateRoleAction
    }, [onClose, updateRoleAction])
    return useDialogProbe('role', !!member)
  },
}))

// Keep a local draft in place of the sheet's DOM. The container, reads,
// mutation callbacks and editor lifetime all run on the client.
type Sheet = ComponentProps<typeof MemberAccessSheet>
let sheet: (Sheet & { draft: string[]; edit: (ids: string[]) => void }) | null
function Draft(props: Sheet) {
  const [draft, edit] = useState<string[]>([])
  useEffect(() => {
    sheet = { ...props, draft, edit }
    return () => {
      sheet = null
    }
  }, [props, draft])
  return null
}
vi.mock('#/contexts/identity/members/ui/member-access-sheet', async (original) => ({
  ...(await original<object>()),
  MemberAccessSheet: (props: Sheet) =>
    props.member ? createElement(Draft, { ...props, key: props.member.id }) : null,
}))

describe('member editors across a refused refresh', () => {
  const root = setupHookRoot()
  afterEach(() => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })
  const ana: MemberRow = {
    id: 'm1',
    userId: 'ana',
    name: 'Ana',
    email: 'ana@example.test',
    role: 'PropertyManager',
    rawRole: 'PropertyManager',
  }
  const ben = { ...ana, id: 'm2', userId: 'ben', name: 'Ben', email: 'ben@example.test' }
  const refusal = new ServerFunctionError('MemberError', 'Forbidden', 'forbidden', 403)
  const outage = new ServerFunctionError('MemberError', 'Unavailable', 'offline', 503)
  const invitation: OrganizationInvitation = {
    id: 'invitation',
    email: 'manager@example.test',
    role: 'PropertyManager',
    rawRole: 'PropertyManager',
    status: 'pending',
    inviterName: 'Ana',
    createdAt: new Date('2026-03-01'),
    expiresAt: new Date('2026-03-08'),
    properties: [{ id: 'a', name: 'a' }],
  }
  const recipients = {
    assignments: [ana],
    eligibleManagers: [ana, ben],
    revision: 1,
    responsibilityNeeded: false,
  }

  async function editor(route: 'Team' | 'Members' = 'Team') {
    vi.stubGlobal('self', globalThis)
    const { queryClient, provide, context } = await createRouteHarness()
    // The production client retries once. Only shorten the backoff for the test.
    const defaults = queryClient.getDefaultOptions()
    queryClient.setDefaultOptions({
      ...defaults,
      queries: { ...defaults.queries, staleTime: 30_000, retry: 1, retryDelay: 0 },
    })
    const scope = tenantScope(context)
    const properties = ['a', 'b', 'c'].map((id) => ({
      id,
      name: id,
      lifecycleState: 'active',
    }))
    const grants = new Map([
      ['ana', ['a', 'b']],
      ['ben', ['a']],
    ])
    const access = Array.from(grants, ([userId, propertyIds]) => ({
      userId,
      propertyIds,
    }))
    const members = [ana, ben]
    const reads = {
      a: responsibleManagersQuery('a'),
      b: responsibleManagersQuery('b'),
      members: membersQuery(scope),
      grants: memberPropertyAccessQuery(scope),
      properties: propertiesQuery,
      invitations: invitationsQuery(scope),
    }
    server.listPropertyResponsibleManagers.mockResolvedValue(recipients)
    server.listMembers.mockResolvedValue({ members })
    server.listMemberPropertyAccess.mockResolvedValue({ access })
    server.listProperties.mockResolvedValue({ properties })
    server.listInvitations.mockReset().mockResolvedValue({ invitations: [invitation] })
    queryClient.setQueryData([...propertyQuery('a').queryKey], {
      property: properties[0],
    })
    queryClient.setQueryData([...reads.members.queryKey], { members })
    queryClient.setQueryData([...reads.grants.queryKey], { access })
    queryClient.setQueryData([...reads.properties.queryKey], { properties })
    queryClient.setQueryData([...reads.invitations.queryKey], {
      invitations: [invitation],
    })
    queryClient.setQueryData([...reads.a.queryKey], recipients)
    queryClient.setQueryData([...reads.b.queryKey], recipients)
    vi.spyOn(Team, 'useSearch').mockReturnValue({})
    vi.spyOn(Team, 'useParams').mockReturnValue({ propertyId: 'a' })
    vi.spyOn(Team, 'useRouteContext').mockReturnValue(context as never)
    let actions: ReturnType<typeof useMemberActions>
    // The Members route keeps the container mounted when its grants disappear.
    function MembersEditor() {
      const read = useQuery(reads.grants)
      const invitations = useQuery(reads.invitations)
      const current = useMemberActions(!!read.data, invitations)
      useDialogProbe('replace', !!current.replacement)
      useDialogProbe('role', !!current.roleTarget)
      useEffect(() => {
        actions = current
        changeRole = current.updateRoleMutation
      }, [current])
      return createElement(MemberAccessContainer, {
        key: current.accessEditorKey,
        member: current.accessTarget,
        onClose: current.closeAccessEditor,
        properties,
        propertyIdsByUser: grants,
        canRemove: true,
        removeMemberAction: current.removeMemberMutation,
        reportFailure: vi.fn(),
      })
    }
    const page = route === 'Team' ? Team.options.component : MembersEditor
    if (!page) throw new Error('Missing Team page')
    await root.render(provide(createElement(page)))
    const invitationKey = reads.invitations.queryKey
    return {
      replace: () =>
        act(() =>
          (route === 'Team' ? managers.actions.setReplacement : actions.openInvitation)?.(
            managerReplacement(invitation),
          ),
        ),
      cachedInvitations: () => queryClient.getQueryData(invitationKey)?.invitations,
      refreshInvitations: async () => {
        await act(async () => {
          await queryClient.refetchQueries({ queryKey: invitationKey, exact: true })
        })
        await root.flush()
      },
      open: (target: MemberRow) =>
        act(() =>
          (route === 'Team' ? managers.actions : actions).setAccessTarget(target),
        ),
      openRole: (target: MemberRow) =>
        act(() =>
          (route === 'Team' ? managers.actions : actions).setRoleTarget?.(target),
        ),
      async refresh(id: keyof typeof reads, error?: Error) {
        const { queryKey, meta, retry } = reads[id]
        // A live observer can reinstall its query function between attempts.
        // Keep the failure at the transport for the entire refresh.
        const transport = {
          a: server.listPropertyResponsibleManagers,
          b: server.listPropertyResponsibleManagers,
          members: server.listMembers,
          grants: server.listMemberPropertyAccess,
          properties: server.listProperties,
          invitations: server.listInvitations,
        }[id]
        const fetch = () =>
          queryClient.fetchQuery({
            queryKey: [...queryKey],
            meta,
            queryFn: () => transport(),
            retry,
            retryDelay: 0,
            staleTime: 0,
          })
        await act(async () => {
          if (!error) {
            await fetch()
            return
          }
          await transport.withImplementation(
            async () => {
              throw error
            },
            async () => {
              await expect(fetch()).rejects.toBe(error)
            },
          )
        })
        await root.flush()
      },
    }
  }

  const operations = [
    { kind: 'save', command: server.setMemberPropertyAccess, notice: /access/i },
    { kind: 'remove', command: server.removeMember, notice: /remov/i },
    { kind: 'role', command: server.updateMemberRole, notice: /role/i },
  ] as const

  function submit(kind: (typeof operations)[number]['kind']) {
    if (kind === 'role')
      return changeRole({ data: { memberId: ana.id, role: 'AccountAdmin' } })
    const form = sheet!
    if (kind === 'remove') {
      return form.removeMemberAction({ data: { memberId: ana.id } }).then(form.onClose)
    }
    return form.saveAction({
      memberId: ana.id,
      userId: ana.userId,
      grantPropertyIds: [],
      revokePropertyIds: ['b'],
      responsibleOnPropertyIds: [],
      responsibleOffPropertyIds: [],
    })
  }

  describe.each(['Team', 'Members'] as const)('%s failure feedback', (route) => {
    it.each(operations)(
      'leaves a $kind failure to the open editor',
      async ({ kind, command }) => {
        const page = await editor(route)
        if (kind === 'role') await page.openRole(ana)
        else await page.open(ana)
        command.mockRejectedValueOnce(refusal)
        await act(async () => {
          await expect(submit(kind)).rejects.toBe(refusal)
        })
        await root.flush()
        if (kind === 'role') expect(dialogs.has('role')).toBe(true)
        else expect(sheet?.member?.id).toBe(ana.id)
        if (kind === 'save') expect(sheet?.saveAction.error).toBe(refusal)
        expect(server.notice).not.toHaveBeenCalled()
      },
    )

    it.each(operations)(
      'reports a late $kind failure once after dismissal',
      async ({ kind, command, notice }) => {
        const page = await editor(route)
        if (kind === 'role') await page.openRole(ana)
        else await page.open(ana)
        const held = Promise.withResolvers<never>()
        command.mockReturnValueOnce(held.promise)
        const result = submit(kind).catch((error: unknown) => error)
        await root.flush()
        expect(command).toHaveBeenCalledOnce()

        if (kind !== 'role') {
          await page.refresh('b', refusal)
          expect(sheet).toBeNull()
          await page.open(ben)
          await act(() => sheet!.edit(['c']))
        } else if (route === 'Team') {
          await page.refresh('properties', refusal)
          expect(dialogs.has('role')).toBe(false)
          await act(() => retry?.())
          await root.flush()
          await page.openRole(ben)
        } else {
          await root.unmount()
        }

        const failure = new Error('confidential transport detail')
        await act(async () => {
          held.reject(failure)
          expect(await result).toBe(failure)
        })
        await root.flush()
        expect(server.notice).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(notice),
        )
        expect(server.notice.mock.calls[0]?.[0]).not.toContain(failure.message)
        if (kind !== 'role') {
          expect(sheet?.member?.id).toBe(ben.id)
          expect(sheet?.draft).toEqual(['c'])
          expect(sheet?.saveAction.error).toBeNull()
        } else if (route === 'Team') {
          expect(dialogs.has('role')).toBe(true)
        }
      },
    )
  })

  it.each(['Team', 'Members'] as const)(
    '%s forgets the manager invitation on the first refusal, even if the next read fails offline',
    async (route) => {
      const page = await editor(route)
      await page.replace()
      expect(dialogs.has('replace')).toBe(true)
      expect(page.cachedInvitations()).toEqual([invitation])

      server.listInvitations.mockRejectedValueOnce(refusal).mockRejectedValue(outage)
      await page.refreshInvitations()
      expect(server.listInvitations).toHaveBeenCalledOnce()
      expect(page.cachedInvitations()).toBeUndefined()
      expect(dialogs.has('replace')).toBe(false)
      if (route === 'Team') expect(managers.roster.invitations).toEqual([])

      await page.refreshInvitations()
      expect(server.listInvitations).toHaveBeenCalledTimes(3)
      expect(page.cachedInvitations()).toBeUndefined()
      expect(dialogs.has('replace')).toBe(false)

      server.listInvitations.mockResolvedValue({ invitations: [invitation] })
      await page.refreshInvitations()
      expect(page.cachedInvitations()).toEqual([invitation])
      expect(dialogs.has('replace')).toBe(false)
      await page.replace()
      expect(dialogs.has('replace')).toBe(true)
    },
  )

  it.each(['Team', 'Members'] as const)(
    '%s keeps the manager invitation draft through a transient outage',
    async (route) => {
      const page = await editor(route)
      await page.replace()
      server.listInvitations.mockRejectedValue(outage)
      await page.refreshInvitations()
      expect(server.listInvitations).toHaveBeenCalledTimes(2)
      expect(page.cachedInvitations()).toEqual([invitation])
      expect(dialogs.has('replace')).toBe(true)
    },
  )

  it('keeps a staff invitation replacement independent of a refused manager invitation list', async () => {
    const page = await editor()
    await act(() =>
      pageProps.onReplace?.({
        email: 'staff@example.test',
        role: 'PropertyManager',
        propertyIds: ['a'],
        target: {
          kind: 'staff',
          propertyId: 'a',
          participationId: 'staff',
          portalId: 'p',
        },
      }),
    )
    expect(dialogs.has('replace')).toBe(true)
    server.listInvitations.mockRejectedValue(refusal)
    await page.refreshInvitations()
    expect(page.cachedInvitations()).toBeUndefined()
    expect(dialogs.has('replace')).toBe(true)
  })

  it.each([
    { route: 'Team', operation: 'save', next: ben },
    { route: 'Team', operation: 'save', next: ana },
    { route: 'Members', operation: 'save', next: ben },
    { route: 'Team', operation: 'remove', next: ben },
  ] as const)(
    '$route keeps the draft for $next.name when the previous $operation succeeds',
    async ({ route, operation, next }) => {
      const page = await editor(route)
      await page.open(ana)
      const held = Promise.withResolvers<void>()
      const command =
        operation === 'save' ? server.setMemberPropertyAccess : server.removeMember
      command.mockImplementationOnce(async () => {
        await held.promise
        return { grantedPropertyIds: ['c'], revokedPropertyIds: [] }
      })
      const original = sheet!
      const pending =
        operation === 'save'
          ? original.saveAction({
              memberId: ana.id,
              userId: ana.userId,
              grantPropertyIds: ['c'],
              revokePropertyIds: [],
              responsibleOnPropertyIds: [],
              responsibleOffPropertyIds: [],
            })
          : original
              .removeMemberAction({ data: { memberId: ana.id } })
              .then(original.onClose)
      await root.flush()
      expect(command).toHaveBeenCalled()
      const roster = route === 'Team' ? 'a' : 'grants'
      await page.refresh(roster, refusal)
      expect(sheet).toBeNull()
      if (route === 'Team') {
        expect(retry).toBeDefined()
        await act(() => retry?.())
        await root.flush()
        expect(retry).toBeUndefined()
      } else {
        await page.refresh(roster)
      }
      expect(sheet).toBeNull()
      await page.open(next)
      expect(sheet?.saveAction.isPending).toBe(false)
      await act(() => sheet!.edit(['c']))
      await act(async () => {
        held.resolve()
        await pending
      })
      await root.flush()
      expect(sheet?.member?.id).toBe(next.id)
      expect(sheet?.draft).toEqual(['c'])
      await act(() => sheet!.onClose())
      expect(sheet).toBeNull()
    },
  )

  it('ignores a late confirmation from the previous role dialog, even for the same member', async () => {
    const page = await editor()
    await act(() => managers.actions.setRoleTarget?.(ana))
    expect(dialogs.has('role')).toBe(true)
    const firstClose = closeRole
    await page.refresh('members', refusal)
    expect(dialogs.has('role')).toBe(false)
    await act(() => retry?.())
    await root.flush()
    await act(() => managers.actions.setRoleTarget?.(ana))
    await act(firstClose)
    expect(dialogs.has('role')).toBe(true)
    await act(closeRole)
    expect(dialogs.has('role')).toBe(false)
  })

  it.each(['invite', 'replace', 'role'])(
    'keeps %s closed after a refused property list recovers',
    async (dialog) => {
      const page = await editor()
      await act(() => {
        if (dialog === 'invite') pageProps.onInvite?.('PropertyManager')
        else if (dialog === 'role') pageProps.onPromote?.(ana)
        else
          pageProps.onReplace?.({
            email: ana.email,
            role: 'PropertyManager',
            propertyIds: ['a'],
            target: { kind: 'manager', invitationId: 'invitation' },
          })
      })
      expect(dialogs.has(dialog)).toBe(true)
      await page.refresh('properties', outage)
      expect(dialogs.has(dialog)).toBe(true)
      await page.refresh('properties', refusal)
      expect(dialogs.has(dialog)).toBe(false)
      await page.refresh('properties', outage)
      expect(dialogs.has(dialog)).toBe(false)
      expect(retry).toBeDefined()
      await act(() => retry?.())
      await root.flush()
      expect(pageProps.onInvite).toBeDefined()
      expect(dialogs.has(dialog)).toBe(false)
    },
  )

  it.each(['grants', 'properties', 'invitations'] as const)(
    'retries only the failed %s read',
    async (source) => {
      const page = await editor()
      await page.refresh(source, outage)
      expect(retry).toBeDefined()
      if (source !== 'invitations') expect(managers.canEditAccess).toBe(false)
      vi.clearAllMocks()
      await act(() => retry?.())
      await root.flush()
      expect(retry).toBeUndefined()
      expect(managers.canEditAccess).toBe(true)
      expect(server.listMemberPropertyAccess).toHaveBeenCalledTimes(
        source === 'grants' ? 1 : 0,
      )
      expect(server.listProperties).toHaveBeenCalledTimes(source === 'properties' ? 1 : 0)
      expect(server.listInvitations).toHaveBeenCalledTimes(
        source === 'invitations' ? 1 : 0,
      )
    },
  )

  it.each(['Team', 'Members'] as const)(
    '%s keeps the draft on an outage but drops it on refusal of the other property, even after another outage',
    async (route) => {
      const page = await editor(route)
      await page.open(ana)
      expect(sheet?.responsibility).toEqual({
        status: 'ready',
        responsibleIds: ['a', 'b'],
      })
      await act(() => sheet!.edit(['b']))
      await page.refresh('b', outage)
      expect(sheet?.draft).toEqual(['b'])
      await page.refresh('b', refusal)
      expect(sheet).toBeNull()
      await page.refresh('b', outage)
      expect(sheet).toBeNull()
      await page.refresh('b')
      expect(sheet).toBeNull()
    },
  )
})

const noInvitations = { isEnabled: false, data: undefined }

it('does not reopen the manager access sheet after rights return', async () => {
  const { renderHook } = await createRouteHarness()
  const target = renderHook(() => {
    const [stage, setStage] = useState('open')
    const { accessTarget, setAccessTarget } = useMemberActions(
      stage !== 'refused',
      noInvitations,
    )
    if (stage === 'open') {
      setAccessTarget({
        id: 'm',
        userId: 'ana',
        name: 'Ana',
        email: 'ana@example.test',
        role: 'PropertyManager',
        rawRole: 'PropertyManager',
      })
      setStage('refused')
    } else if (stage === 'refused') {
      expect(accessTarget?.userId).toBe('ana')
      setStage('recovered')
    }
    return accessTarget
  })
  expect(target).toBeNull()
})

// The same actions run in Team and in the account directory. Keep the actual
// mutation callbacks and query keys, replacing only the command transport.
async function memberPage() {
  const { queryClient, renderHook, context } = await createRouteHarness()
  const scope = tenantScope(context)
  const shell = shellContextKeys.organization(scope.userId)
  const access = memberPropertyAccessQuery(scope).queryKey
  const responsible = propertyKeys.responsibleManagers('harbor')
  const staff = staffKeys.accounts('harbor')
  const other = createKeys({
    ...scope,
    organizationId: 'other',
  }).identityKeys.memberPropertyAccess()
  queryClient.setQueryData(shell, { role: 'AccountAdmin' })
  queryClient.setQueryData([...access], { access: [] })
  queryClient.setQueryData(responsible, { eligibleManagers: [] })
  queryClient.setQueryData(staff, { members: [] })
  queryClient.setQueryData(other, { access: [] })

  const actions = renderHook(() => useMemberActions(true, noInvitations))
  return {
    updateMemberRole: () =>
      actions.updateRoleMutation({
        data: { memberId: 'member-1', role: 'PropertyManager' },
      }),
    removeMember: () => actions.removeMemberMutation({ data: { memberId: 'member-1' } }),
    cache: () => ({
      shell: queryClient.getQueryData(shell),
      accessStale: queryClient.getQueryState(access)?.isInvalidated,
      responsibleStale: queryClient.getQueryState(responsible)?.isInvalidated,
      staffStale: queryClient.getQueryState(staff)?.isInvalidated,
      otherStale: queryClient.getQueryState(other)?.isInvalidated,
    }),
  }
}

it.each(['updateMemberRole', 'removeMember'] as const)(
  '%s only forgets the shell and refreshes access and manager eligibility after success',
  async (command) => {
    const page = await memberPage()
    const before = page.cache()
    expect(before.shell).toEqual({ role: 'AccountAdmin' })
    server[command].mockRejectedValueOnce(new Error('Change refused'))
    await expect(page[command]()).rejects.toThrow('Change refused')
    expect(page.cache()).toEqual(before)

    await page[command]()
    expect(page.cache()).toEqual({
      shell: undefined,
      accessStale: true,
      responsibleStale: true,
      otherStale: false,
      staffStale: true,
    })
  },
)
