import {
  act,
  createElement,
  useLayoutEffect,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setupHookRoot } from '#/shared/testing/hook-root'
import { createRouteHarness } from '#/routes/route-harness'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { tenantScope } from '#/shared/queries/tenant-scope'
import type { OrganizationInvitation } from '#/contexts/identity/members/invitation.contracts'
import type {
  ReplaceInvitationDialog,
  InviteMemberForm,
} from '#/contexts/identity/members/ui/invite-member-form'
import type { PeoplePageProps } from '#/contexts/identity/staff/ui/people/people-page'
import {
  membersQuery,
  propertiesQuery,
  propertyQuery,
} from '#/routes/-queries/route-queries'
import { responsibleManagersQuery } from '#/routes/_authenticated/properties/$propertyId/-settings-queries'
import { Route as Team } from '#/routes/_authenticated/properties/$propertyId/people'
import { invitationsQuery, memberPropertyAccessQuery } from './-member-actions'
import { Route as Members } from './members'

const server = vi.hoisted(() => ({
  inviteMember: vi.fn(),
  cancelInvitation: vi.fn(),
  listInvitations: vi.fn(),
  listMembers: vi.fn(async () => ({ members: [] })),
  listMemberPropertyAccess: vi.fn(async () => ({ access: [] })),
  success: vi.fn(),
  error: vi.fn(),
}))
vi.mock('#/contexts/identity/server/organizations.members', () => ({
  inviteMember: server.inviteMember,
  updateMemberRole: vi.fn(),
  removeMember: vi.fn(),
}))
vi.mock('#/contexts/identity/server/organizations.invitations', () => ({
  listInvitations: server.listInvitations,
  cancelInvitation: server.cancelInvitation,
  resendInvitation: vi.fn(),
}))
vi.mock('#/contexts/identity/server/organizations.query', () => ({
  listMembers: server.listMembers,
}))
vi.mock('#/contexts/property/server/properties', () => ({
  listProperties: vi.fn(),
  getProperty: vi.fn(),
}))
vi.mock('#/contexts/property/server/property-responsible-managers', () => ({
  listPropertyResponsibleManagers: vi.fn(),
}))
vi.mock('#/contexts/identity/server/organizations.member-access', () => ({
  listMemberPropertyAccess: server.listMemberPropertyAccess,
  setMemberPropertyAccess: vi.fn(),
}))
vi.mock('sonner', () => ({ toast: { success: server.success, error: server.error } }))

// Mount the route, both real invitation tables and ConfirmationDialog. The
// recorders replace portalled controls and let the test press their buttons.
type Children = { children: ReactNode }
type Item = { children: string; disabled?: boolean; onSelect: () => void }
type Replacement = ComponentProps<typeof ReplaceInvitationDialog>
const items = new Map<string, Item>()
let replacement: Replacement | undefined
let form: ComponentProps<typeof InviteMemberForm> | undefined
let startInvite: (() => void) | undefined
let inviteDisabled = false
let confirm: (() => void) | undefined
let banner: unknown
vi.mock('#/components/ui/data-table', () => {
  const inline = ({ children }: Children) => children
  return {
    DataTable: inline,
    DataTableRow: inline,
    DataTableBody: inline,
    DataTableCell: inline,
    DataTableHeader: () => null,
    DataTableHead: () => null,
  }
})
vi.mock('#/components/ui/row-actions-menu', () => ({
  RowActionsMenu: ({ children }: Children) => children,
  RowActionsItem: (item: Item) => {
    useLayoutEffect(() => {
      items.set(item.children, item)
      return () => {
        items.delete(item.children)
      }
    }, [item])
    return null
  },
  RowActionsSeparator: () => null,
}))
vi.mock('#/components/ui/alert-dialog', () => {
  const inline = ({ children }: Children) => children
  return {
    AlertDialog: ({ open, children }: Children & { open: boolean }) =>
      open ? children : null,
    AlertDialogContent: inline,
    AlertDialogHeader: inline,
    AlertDialogTitle: inline,
    AlertDialogDescription: inline,
    AlertDialogFooter: inline,
    AlertDialogCancel: () => null,
    AlertDialogAction: ({ onClick }: { onClick: (event: Event) => void }) => {
      useLayoutEffect(() => {
        confirm = () => onClick(new Event('click'))
        return () => {
          confirm = undefined
        }
      }, [onClick])
      return null
    },
  }
})
vi.mock('#/components/forms/form-error-banner', () => ({
  FormErrorBanner: ({ error }: { error: unknown }) => {
    useLayoutEffect(() => {
      banner = error
      return () => {
        banner = undefined
      }
    }, [error])
    return null
  },
}))
vi.mock('#/components/layout/page-header', () => ({
  PageHeader: ({ actions }: { actions: ReactNode }) => actions,
}))
vi.mock('#/components/ui/add-action', () => ({
  AddAction: ({ disabled }: { disabled?: boolean }) => {
    inviteDisabled = !!disabled
    return null
  },
}))
vi.mock('#/components/ui/dialog', async (original) => {
  const inline = ({ children }: Children) => children
  return {
    ...(await original<object>()),
    Dialog: ({
      open,
      onOpenChange,
      children,
    }: Children & { open: boolean; onOpenChange: (value: boolean) => void }) => {
      if (Array.isArray(children)) {
        startInvite = () => onOpenChange(true)
        return open ? children : children[0]
      }
      return open ? children : null
    },
    DialogTrigger: inline,
    DialogContent: inline,
    DialogHeader: () => null,
  }
})
vi.mock('#/contexts/identity/members/ui/invite-member-form', async (original) => ({
  ...(await original<object>()),
  ReplaceInvitationDialog: (props: Replacement) => {
    useLayoutEffect(() => {
      replacement = props.replacement ? props : undefined
      return () => {
        replacement = undefined
      }
    }, [props])
    return null
  },
  InviteMemberForm: (props: ComponentProps<typeof InviteMemberForm>) => {
    useLayoutEffect(() => {
      form = props
      return () => {
        form = undefined
      }
    }, [props])
    return null
  },
}))
vi.mock('#/contexts/identity/staff/ui/people/people-page', () => ({
  PeoplePage: ({ managers, onInvite }: PeoplePageProps) => {
    startInvite = onInvite ? () => onInvite('PropertyManager') : undefined
    return managers
  },
}))
vi.mock('#/routes/_authenticated/-alert-recipients', () => ({
  AlertRecipients: () => null,
}))
vi.mock('#/routes/_authenticated/properties/$propertyId/-review-alerts', () => ({
  ReviewAlerts: () => null,
}))
vi.mock('./-member-access-container', () => ({ MemberAccessContainer: () => null }))
vi.mock('#/components/ui/region-error', () => ({ RegionError: () => null }))

const root = setupHookRoot()
beforeAll(() => {
  vi.stubGlobal('self', globalThis)
  // setupHookRoot normally mounts hooks alone. The table layout needs only
  // these host operations, as the assertions use the actual menu callbacks.
  class Host extends EventTarget {
    style = {}
    appendChild() {}
    removeChild() {}
    insertBefore() {}
    setAttribute() {}
    removeAttribute() {}
    setAttributeNS() {}
  }
  vi.stubGlobal('EventTarget', Host)
  Object.assign(document, {
    createElement: () => new Host(),
    createElementNS: () => new Host(),
    createTextNode: () => new Host(),
  })
})
afterEach(() => {
  startInvite = undefined
  inviteDisabled = false
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const invitation: OrganizationInvitation = {
  id: 'a',
  email: 'a@example.test',
  role: 'PropertyManager',
  rawRole: 'PropertyManager',
  status: 'pending',
  inviterName: 'Ana',
  createdAt: new Date('2026-03-01'),
  expiresAt: new Date('2026-03-08'),
  properties: [{ id: 'hotel', name: 'Hotel' }],
}
const next = { ...invitation, id: 'b', email: 'b@example.test' }
const denied = new ServerFunctionError('MemberError', 'Forbidden', 'forbidden', 403)
const unavailable = new ServerFunctionError('MemberError', 'Offline', 'offline', 503)
const failure = new Error('confidential transport detail')

async function render(route: 'Members' | 'Team') {
  const { provide, queryClient, context } = await createRouteHarness()
  queryClient.setDefaultOptions({
    queries: { retry: 1, retryDelay: 0, staleTime: 30_000, gcTime: Infinity },
  })
  const scope = tenantScope(context)
  const property = { id: 'hotel', name: 'Hotel', lifecycleState: 'active' }
  const key = invitationsQuery(scope).queryKey
  server.listInvitations.mockResolvedValue({ invitations: [invitation] })
  queryClient.setQueryData([...key], { invitations: [invitation] })
  queryClient.setQueryData([...propertyQuery('hotel').queryKey], { property })
  queryClient.setQueryData([...propertiesQuery.queryKey], { properties: [property] })
  queryClient.setQueryData([...membersQuery(scope).queryKey], { members: [] })
  queryClient.setQueryData([...memberPropertyAccessQuery(scope).queryKey], { access: [] })
  queryClient.setQueryData([...responsibleManagersQuery('hotel').queryKey], {
    assignments: [],
    eligibleManagers: [],
    revision: 1,
    responsibilityNeeded: true,
  })
  vi.spyOn(Team, 'useSearch').mockReturnValue({})
  vi.spyOn(Team, 'useParams').mockReturnValue({ propertyId: 'hotel' })
  vi.spyOn(Team, 'useRouteContext').mockReturnValue(context as never)
  vi.spyOn(Members, 'useLoaderData').mockReturnValue({
    allowedRoles: ['PropertyManager', 'AccountAdmin'],
  })
  const page = route === 'Members' ? Members.options.component : Team.options.component
  if (!page) throw new Error('Missing route component')
  await root.render(provide(createElement(page)))
  return async (result: Error | OrganizationInvitation) => {
    if (result instanceof Error) server.listInvitations.mockRejectedValue(result)
    else server.listInvitations.mockResolvedValue({ invitations: [result] })
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: key, exact: true })
    })
    await root.flush()
  }
}

function choose(label: string) {
  const item = items.get(label)
  if (item && !item.disabled) item.onSelect()
}

function submitReplacement() {
  if (!replacement?.replacement) throw new Error('Missing replacement form')
  const { email, role, target } = replacement.replacement
  return replacement.mutation({
    data: { email, role, propertyIds: ['hotel'], replace: target },
  })
}

describe.each(['Members', 'Team'] as const)('%s invitation actions', (route) => {
  it.each(['cancel', 'replace'])(
    'removes the old invitation after %s even if the list refresh fails',
    async (operation) => {
      const refresh = await render(route)
      server.listInvitations.mockRejectedValue(unavailable)
      if (operation === 'cancel') {
        server.cancelInvitation.mockResolvedValueOnce(undefined)
        await act(() => choose('Cancel invitation'))
        await act(() => confirm?.())
      } else {
        server.inviteMember.mockResolvedValueOnce({
          invitationId: next.id,
          emailSent: true,
        })
        await act(() => choose('Change invitation'))
        await act(async () => {
          await submitReplacement()
        })
      }
      await vi.waitFor(() => expect(server.success).toHaveBeenCalledOnce())
      await root.flush()
      expect(items.has('Cancel invitation')).toBe(false)
      await refresh(next)
      await act(() => choose('Change invitation'))
      expect(replacement?.replacement?.email).toBe(next.email)
    },
  )

  it.each(['resolve', 'reject'])(
    'protects the next editor when a dismissed replacement settles (%s)',
    async (result) => {
      const refresh = await render(route)
      await act(() => choose('Change invitation'))
      expect(replacement?.replacement?.email).toBe(invitation.email)
      const closeOriginal = replacement!.onClose
      const held = Promise.withResolvers<{ emailSent: boolean }>()
      server.inviteMember.mockReturnValueOnce(held.promise)
      const submitted = submitReplacement().catch((error: unknown) => error)
      await root.flush()
      expect(server.inviteMember).toHaveBeenCalledOnce()
      await refresh(denied)
      expect(replacement).toBeUndefined()
      await refresh(next)
      await act(() => {
        if (!inviteDisabled) startInvite?.()
        choose('Change invitation')
      })
      expect(form).toBeUndefined()
      expect(replacement).toBeUndefined()

      await act(async () => {
        if (result === 'resolve') held.resolve({ emailSent: true })
        else held.reject(failure)
        await submitted
      })
      await root.flush()
      if (result === 'resolve') {
        expect(server.success).toHaveBeenCalledExactlyOnceWith('Invitation sent')
        expect(server.error).not.toHaveBeenCalled()
      } else {
        expect(server.error).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(/invit/i),
        )
        expect(server.error.mock.calls[0]?.[0]).not.toContain(failure.message)
      }
      await act(() => choose('Change invitation'))
      await act(closeOriginal)
      expect(replacement?.replacement?.email).toBe(next.email)
      expect(replacement?.mutation.error).toBeNull()
      await act(() => replacement?.onClose())
      await act(() => startInvite?.())
      expect(form?.mutation.error).toBeNull()
    },
  )

  it('keeps an active replacement failure inline through an outage and closes on retry', async () => {
    const refresh = await render(route)
    await act(() => choose('Change invitation'))
    const held = Promise.withResolvers<never>()
    server.inviteMember.mockReturnValueOnce(held.promise)
    const submitted = submitReplacement().catch((error: unknown) => error)
    await root.flush()
    await refresh(unavailable)
    await act(async () => {
      held.reject(failure)
      expect(await submitted).toBe(failure)
    })
    await root.flush()
    expect(replacement?.mutation.error).toBe(failure)
    expect(server.error).not.toHaveBeenCalled()
    await refresh(invitation)
    server.inviteMember.mockResolvedValueOnce({ emailSent: true })
    await act(async () => {
      await submitReplacement()
    })
    await root.flush()
    expect(replacement).toBeUndefined()
    expect(server.success).toHaveBeenCalledExactlyOnceWith('Invitation sent')
  })

  it.each([503, 403])(
    'reports a late cancellation once across a %s refresh',
    async (status) => {
      const refresh = await render(route)
      await act(() => choose('Cancel invitation'))
      expect(confirm).toBeDefined()
      const held = Promise.withResolvers<never>()
      server.cancelInvitation.mockReturnValueOnce(held.promise)
      await act(() => confirm?.())
      await root.flush()
      expect(server.cancelInvitation).toHaveBeenCalledOnce()
      await refresh(status === 403 ? denied : unavailable)
      expect(!!confirm).toBe(status === 503)
      if (status === 403) {
        await refresh(invitation)
        await act(() => choose('Cancel invitation'))
        expect(confirm).toBeUndefined()
      }
      await act(async () => {
        held.reject(failure)
      })
      await root.flush()
      if (status === 503) {
        expect(banner).toBe(failure)
        expect(server.error).not.toHaveBeenCalled()
      } else {
        expect(banner).toBeUndefined()
        expect(server.error).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(/cancel/i),
        )
        expect(server.error.mock.calls[0]?.[0]).not.toContain(failure.message)
        await act(() => choose('Cancel invitation'))
        expect(confirm).toBeDefined()
      }
    },
  )
})
