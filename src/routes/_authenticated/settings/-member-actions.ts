import { useState } from 'react'
import { toast } from 'sonner'
import {
  queryOptions,
  useQueryClient,
  type QueryClient,
  type QueryKey,
  type UseQueryResult,
} from '@tanstack/react-query'
import type { ListInvitationsOutput } from '#/contexts/identity/members/invitation.contracts'
import { useTenantScope } from '#/shared/hooks/useTenantScope'
import {
  createKeys,
  propertyKeys,
  staffKeys,
  portalKeys,
} from '#/shared/queries/query-keys'
import type { TenantScope } from '#/shared/queries/tenant-scope'
import type { BetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import { retainedAccess } from '#/components/layout/route-query-cache'
import { invalidateShellContext } from '#/shared/queries/shell-context-cache'
import { useMemberEditorAction } from '#/contexts/identity/members/ui/use-member-editor-action'
import {
  actionErrorMessage,
  useActionMutation,
} from '#/components/hooks/use-action-mutation'
import {
  inviteMember,
  updateMemberRole,
  removeMember,
} from '#/contexts/identity/server/organizations.members'
import {
  listInvitations,
  resendInvitation,
  cancelInvitation,
} from '#/contexts/identity/server/organizations.invitations'
import { listMemberPropertyAccess } from '#/contexts/identity/server/organizations.member-access'
import type { ReplaceInviteTarget } from '#/contexts/identity/members/ui/invite-member-form'
import type { RoleChangeTarget } from '#/contexts/identity/members/ui/change-role-dialog'
import type { MemberRow } from '#/contexts/identity/members/ui/member-table'

export const invitationsQuery = (scope: TenantScope) =>
  queryOptions({
    ...retainedAccess,
    queryKey: createKeys(scope).identityKeys.organizationInvitations(),
    queryFn: () => listInvitations(),
    staleTime: 30_000,
  })

// Every member's active Property grants. Below identityKeys.members(), so any
// mutation that invalidates the member list refreshes it too.
export const memberPropertyAccessQuery = (scope: TenantScope) =>
  queryOptions({
    ...retainedAccess,
    queryKey: createKeys(scope).identityKeys.memberPropertyAccess(),
    queryFn: () => listMemberPropertyAccess(),
    staleTime: 30_000,
  })

const INVITATION_EMAIL_UNSENT =
  'Invitation created, but the email could not be sent. Use Resend.'
const RENEWAL_EMAIL_UNSENT =
  'Invitation renewed, but the email could not be sent. Try Resend again.'

// A refused read can dismiss a pending save or removal. Each opening owns
// its close callback, even when the same member is reopened. Key the access
// mutation by this opening so React Query cannot replace a pending callback.
function useMemberEditor<T>() {
  const [editor, setEditor] = useState<{ target: T | null; key: number }>({
    target: null,
    key: 0,
  })
  const open = (target: T) => setEditor((current) => ({ target, key: current.key + 1 }))
  const close = () =>
    setEditor((current) =>
      current === editor && current.target ? { ...current, target: null } : current,
    )
  return { ...editor, open, close }
}

type InvitationRead = Pick<UseQueryResult, 'isEnabled' | 'data'>

// A confirmed withdrawal outlives a failed list refresh. Remove just that
// row, preserving the read error and Try again for the rest of the list.
function forgetInvitation(client: QueryClient, queryKey: QueryKey, id: string) {
  const query = client.getQueryCache().find<ListInvitationsOutput>({ queryKey })
  const rows = query?.state.data?.invitations
  if (!query || !rows?.some((row) => row.id === id)) return
  query.setState({ data: { invitations: rows.filter((row) => row.id !== id) } })
}

function useInvitationEditor(invitations: InvitationRead) {
  const { identityKeys } = createKeys(useTenantScope())
  const queryClient = useQueryClient()
  // Both entry points submit the same command. A new invitation starts
  // with a role, a replacement with an existing invitation.
  const { target, key, open, close } = useMemberEditor<
    BetaInteractiveRole | ReplaceInviteTarget
  >()
  const replacement = typeof target === 'string' ? null : target
  if (
    replacement?.target.kind === 'manager' &&
    (!invitations.isEnabled || !invitations.data)
  ) {
    close()
  }
  const invite = useActionMutation(inviteMember, {
    invalidateKeys: [identityKeys.members(), identityKeys.invitations()],
    onSuccess: async ({ emailSent }, { data }) => {
      if (data.replace?.kind === 'manager')
        forgetInvitation(
          queryClient,
          identityKeys.organizationInvitations(),
          data.replace.invitationId,
        )
      if (emailSent) toast.success('Invitation sent')
      else toast.warning(INVITATION_EMAIL_UNSENT)
      if (data.replace?.kind === 'staff') {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: staffKeys.all }),
          queryClient.invalidateQueries({ queryKey: portalKeys.all }),
        ])
      }
    },
  })
  // The mutation outlives a refused read. Capture this opening's close
  // callback at submit time and never share its refusal with a later form.
  const action = useMemberEditorAction(invite, target ? key : null, 'invite')
  const [submitted, setSubmitted] = useState<number>()
  const submit = async (input: Parameters<typeof action>[0]) => {
    setSubmitted(key)
    const result = await action(input)
    close()
    return result
  }
  return {
    inviteRole: typeof target === 'string' ? target : null,
    replacement,
    openInvitation: invite.isPending ? undefined : open,
    closeInvitation: close,
    inviteMutation: Object.assign(submit, action, {
      error: submitted === key ? action.error : null,
    }),
  }
}

// The account directory and property Team surface share the same actions,
// confirmations and tenant-scoped caches.
export function useMemberActions(keepAccessEditor: boolean, invitations: InvitationRead) {
  const { identityKeys } = createKeys(useTenantScope())
  const queryClient = useQueryClient()
  const refreshMembership = async () => {
    invalidateShellContext(queryClient)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: propertyKeys.all }),
      queryClient.invalidateQueries({ queryKey: staffKeys.all }),
    ])
  }
  const invitation = useInvitationEditor(invitations)
  const role = useMemberEditor<RoleChangeTarget>()
  const access = useMemberEditor<MemberRow>()
  if (access.target && !keepAccessEditor) access.close()
  // A resend has no inline error surface, so it reports a refusal (the resend
  // rate limit) by toast. The invite form, and the Change role, Remove and Cancel
  // invitation confirmations, stay open and show their own banner, so those
  // mutations do not: that would report it twice.
  // A role change or a removal can be the reader's own (an admin among admins), and
  // the shell remembers the reader's role for 30 seconds: forget it, so
  // the next page is opened with the role the server now holds.
  const updateRole = useActionMutation(updateMemberRole, {
    successMessage: 'Role updated',
    invalidateKeys: [identityKeys.members(), identityKeys.invitations()],
    onSuccess: refreshMembership,
  })
  const updateRoleMutation = useMemberEditorAction(
    updateRole,
    role.target ? role.key : null,
    'role',
  )
  const removeMemberMutation = useActionMutation(removeMember, {
    successMessage: 'Member removed',
    invalidateKeys: [identityKeys.members(), identityKeys.invitations()],
    onSuccess: refreshMembership,
  })
  const resendMutation = useActionMutation(resendInvitation, {
    errorMessage: actionErrorMessage,
    invalidateKeys: [identityKeys.members(), identityKeys.invitations()],
    onSuccess: async ({ emailSent }) => {
      if (emailSent) toast.success('Invitation renewed and sent')
      else toast.warning(RENEWAL_EMAIL_UNSENT)
    },
  })
  const cancelMutation = useActionMutation(cancelInvitation, {
    successMessage: 'Invitation cancelled',
    invalidateKeys: [identityKeys.members(), identityKeys.invitations()],
    onSuccess: (_, { data }) =>
      forgetInvitation(
        queryClient,
        identityKeys.organizationInvitations(),
        data.invitationId,
      ),
  })

  return {
    ...invitation,
    roleTarget: role.target,
    setRoleTarget: role.open,
    closeRoleEditor: role.close,
    accessTarget: access.target,
    accessEditorKey: access.key,
    closeAccessEditor: access.close,
    setAccessTarget: access.open,
    updateRoleMutation,
    removeMemberMutation,
    resendMutation,
    cancelMutation,
  }
}
