import { useTenantScope } from '#/shared/hooks/useTenantScope'
// Loads and saves one manager's access for the Members page's Manage access
// sheet: which of the member's properties they are a Responsible manager of
// (one read per granted property the checklist lists, only while the sheet is
// open), and the save sequence. The sheet itself is presentation, and it keeps
// its own baseline, so these reads moving under an open sheet change nothing
// the person is editing.

import { useEffect, useMemo } from 'react'
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { Action } from '#/components/hooks/use-action'
import { useActionMutation } from '#/components/hooks/use-action-mutation'
import {
  MemberAccessSheet,
  type MemberAccessTarget,
  type ResponsibilityState,
  type SaveMemberAccessInput,
} from '#/contexts/identity/members/ui/member-access-sheet'
import {
  grantsOnListedProperties,
  joinNames,
} from '#/contexts/identity/members/ui/member-access-diff'
import type { PropertyRef } from '#/contexts/identity/members/ui/member-table'
import {
  listPropertyResponsibleManagers,
  updatePropertyResponsibleManagers,
} from '#/contexts/property/server/property-responsible-managers'
import { setMemberPropertyAccess } from '#/contexts/identity/server/organizations.member-access'
import { responsibleManagersQuery } from '#/routes/_authenticated/properties/$propertyId/-settings-queries'
import { eligibleAssignments } from '#/contexts/property/responsibility/ui/selection'
import { propertyKeys, createKeys } from '#/shared/queries/query-keys'
import { invalidateShellContext } from '#/shared/queries/shell-context-cache'
import { isUnavailableRead } from '#/shared/security/expected-refusal'
import { useMemberEditorAction } from '#/contexts/identity/members/ui/use-member-editor-action'
import {
  createSaveMemberAccess,
  responsibilityFailureReason,
  type SaveMemberAccessResult,
} from './-member-access-save'

type Props = Readonly<{
  member: MemberAccessTarget | null
  onClose: () => void
  properties: ReadonlyArray<PropertyRef>
  /** userId → the member's active grants, from the Organization's access read. */
  propertyIdsByUser: ReadonlyMap<string, ReadonlyArray<string>>
  canRemove: boolean
  removeMemberAction: Action<{ data: { memberId: string } }>
  /**
   * Hands a responsibility failure to monitoring. A refusal (a 4xx) is a
   * product outcome the toast already explains, so the router's reporter drops
   * it; anything else, a network failure included, is worth seeing. Injected
   * rather than imported: see `reportUnexpectedFailure` in router.tsx.
   */
  reportFailure: (error: unknown) => void
}>

export function MemberAccessContainer({
  member,
  onClose,
  properties,
  propertyIdsByUser,
  canRemove,
  removeMemberAction,
  reportFailure,
}: Props) {
  const { identityKeys } = createKeys(useTenantScope())
  const queryClient = useQueryClient()
  const saveMemberAccess = useMemo(
    () =>
      createSaveMemberAccess({
        setAccess: setMemberPropertyAccess,
        listResponsible: listPropertyResponsibleManagers,
        updateResponsible: updatePropertyResponsibleManagers,
        reportFailure,
      }),
    [reportFailure],
  )
  const currentPropertyIds = member ? (propertyIdsByUser.get(member.userId) ?? []) : []

  // Responsibility is read per Property the member already holds, and only for
  // one the checklist lists: that is all the sheet can change, and each read is
  // a request. A Property they are about to be granted cannot have them as a
  // Responsible manager yet.
  const readPropertyIds = grantsOnListedProperties(
    currentPropertyIds,
    properties.map((property) => property.id),
  )
  const responsibleReads = useQueries({
    queries: readPropertyIds.map((propertyId) => ({
      ...responsibleManagersQuery(propertyId),
      enabled: member !== null,
    })),
  })
  // The sheet keeps a snapshot through outages. A refusal on any property
  // ends that edit, including when Team's own roster is still available.
  const refused = responsibleReads.some((read) => isUnavailableRead(read.error))
  useEffect(() => {
    if (refused) onClose()
  }, [refused, onClose])
  const responsibility: ResponsibilityState = responsibleReads.some(
    (read) => read.isError,
  )
    ? { status: 'unavailable' }
    : responsibleReads.some((read) => read.isPending)
      ? { status: 'loading' }
      : {
          status: 'ready',
          responsibleIds: readPropertyIds.filter((_, index) => {
            const state = responsibleReads[index]?.data
            return (
              state &&
              eligibleAssignments(state).some((row) => row.userId === member?.userId)
            )
          }),
        }

  const nameOf = (propertyId: string) =>
    properties.find((property) => property.id === propertyId)?.name ?? propertyId

  const saveAction = useActionMutation<SaveMemberAccessInput, SaveMemberAccessResult>(
    saveMemberAccess,
    {
      invalidateKeys: [identityKeys.members()],
      onSuccess: async (result, input) => {
        // The member may be the reader, whose Property access the shell remembers
        // for 30 seconds.
        invalidateShellContext(queryClient)
        const touched = new Set([
          ...result.grantedPropertyIds,
          ...result.revokedPropertyIds,
          ...input.responsibleOnPropertyIds,
          ...input.responsibleOffPropertyIds,
        ])
        await Promise.all(
          [...touched].map((propertyId) =>
            queryClient.invalidateQueries({
              queryKey: propertyKeys.responsibleManagers(propertyId),
            }),
          ),
        )
        if (result.responsibilityFailures.length > 0) {
          toast.warning(
            `Access saved, but review alerts could not be updated for ${joinNames(
              result.responsibilityFailures.map(
                ({ propertyId, code }) =>
                  `${nameOf(propertyId)} (${responsibilityFailureReason(code)})`,
              ),
            )}. Open Team for each property to change review alerts.`,
          )
        } else {
          toast.success('Access updated')
        }
        onClose()
      },
    },
  )

  // Both routes mount a fresh container per opening, including for the same
  // member. A refusal hides the sheet before the parent clears its target.
  const opening = refused ? null : (member?.id ?? null)
  const save = useMemberEditorAction(saveAction, opening, 'access')
  const remove = useMemberEditorAction(
    removeMemberAction,
    canRemove ? opening : null,
    'remove',
  )
  if (refused) return null
  return (
    <MemberAccessSheet
      member={member}
      onClose={onClose}
      properties={properties}
      currentPropertyIds={currentPropertyIds}
      responsibility={responsibility}
      canRemove={canRemove}
      saveAction={save}
      removeMemberAction={remove}
    />
  )
}
