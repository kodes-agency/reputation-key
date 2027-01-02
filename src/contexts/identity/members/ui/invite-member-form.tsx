// Invite member form — used in the members page dialog
// Per architecture: receives mutation as prop, uses Zod schema for validation.
// The `allowedRoles` prop controls which roles are offered; the invitation
// starts as a Property Manager, the least privilege. The `properties` prop
// feeds the property picker, which only a Property Manager needs: an Account
// Admin sees every property.
// The server still validates — this is UI-level gating for UX, not security.

import { useState } from 'react'
import { Button } from '#/components/ui/button'
import { BackButton } from '#/components/ui/back-link'
import { useForm } from '@tanstack/react-form'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
  DialogCancel,
  DialogFooter,
} from '#/components/ui/dialog'
import { FieldGroup } from '#/components/ui/field'
import { FormTextField } from '#/components/forms/form-text-field'
import type { BaseFieldApi } from '#/components/forms/form-text-field'
import { SubmitButton } from '#/components/forms/submit-button'
import { DialogErrorBanner } from '#/components/forms/dialog-error-banner'
import { submitHandler } from '#/components/forms/form-submit'
import {
  inviteMemberInputSchema,
  type InvitationReplacement,
  type OrganizationInvitation,
} from '#/contexts/identity/members/invitation.contracts'
import type { BetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import { isGrantScopedRole } from '#/shared/domain/beta-interactive-role'
import { z } from 'zod/v4'
import { RoleSelector } from './role-selector'
import { roleLabel } from './role-utils'
import { PropertyAssignmentSelector } from './property-assignment-selector'

// Form-specific schema: propertyIds is required (not optional) in the form
// since we always provide [] as default. Derives from DTO to inherit rules.
const inviteFormSchema = inviteMemberInputSchema.extend({
  propertyIds: z.array(z.string().min(1)),
})

type PropertyOption = Readonly<{
  id: string
  name: string
}>

type InviteVariables = {
  email: string
  role: BetaInteractiveRole
  propertyIds: string[]
}

import type { AnyAction } from '#/components/hooks/use-action'

export type ReplaceInviteTarget = Readonly<{
  email: string
  role: BetaInteractiveRole
  propertyIds: readonly string[]
  target: InvitationReplacement
}>

export function managerReplacement(
  invitation: OrganizationInvitation,
): ReplaceInviteTarget {
  return {
    email: invitation.email,
    role: invitation.role === 'AccountAdmin' ? 'AccountAdmin' : 'PropertyManager',
    propertyIds: invitation.properties.map((p) => p.id),
    target: { kind: 'manager', invitationId: invitation.id },
  }
}

type Props = Readonly<{
  replacement?: ReplaceInviteTarget
  mutation: AnyAction
  initialPropertyId?: string
  reviewBeforeSend?: boolean
  allowedRoles: ReadonlyArray<BetaInteractiveRole>
  properties: ReadonlyArray<PropertyOption>
}>

/** Least privilege first: an invitation is a Property Manager's unless chosen otherwise. */
function defaultRole(
  allowedRoles: ReadonlyArray<BetaInteractiveRole>,
): BetaInteractiveRole {
  return allowedRoles.includes('PropertyManager')
    ? 'PropertyManager'
    : (allowedRoles[0] ?? 'PropertyManager')
}

export function InviteMemberForm({
  mutation,
  allowedRoles,
  properties,
  initialPropertyId,
  replacement,
  reviewBeforeSend = false,
}: Props) {
  const [review, setReview] = useState<InviteVariables | null>(null)
  const form = useForm({
    defaultValues: {
      email: replacement?.email ?? '',
      role: replacement?.role ?? defaultRole(allowedRoles),
      propertyIds: replacement
        ? replacement.propertyIds.filter((id) =>
            properties.some((property) => property.id === id),
          )
        : initialPropertyId
          ? [initialPropertyId]
          : ([] as string[]),
    } satisfies InviteVariables,
    validators: {
      onSubmit: inviteFormSchema,
    },
    onSubmit: async ({ value }) => {
      // An Account Admin reaches every property, so no grants are sent for one.
      if (isGrantScopedRole(value.role) && !value.propertyIds.length) return
      if (reviewBeforeSend) {
        setReview({
          ...value,
          propertyIds: isGrantScopedRole(value.role) ? [...value.propertyIds] : [],
        })
        return
      }
      await mutation({
        data: {
          ...value,
          propertyIds: isGrantScopedRole(value.role) ? value.propertyIds : [],
          ...(replacement ? { replace: replacement.target } : {}),
        },
      })
    },
  })

  /** TanStack Form's getFieldValue returns unknown; defaultValues types propertyIds as string[] */
  const getPropertyIds = (): string[] => {
    const raw = form.getFieldValue('propertyIds')
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : []
  }

  const toggleProperty = (propertyId: string) => {
    const current = getPropertyIds()
    const next = current.includes(propertyId)
      ? current.filter((id) => id !== propertyId)
      : [...current, propertyId]
    form.setFieldValue('propertyIds', next)
  }

  const removeProperty = (propertyId: string) => {
    const current = getPropertyIds()
    form.setFieldValue(
      'propertyIds',
      current.filter((id) => id !== propertyId),
    )
  }

  if (review) {
    const grants = properties.filter((property) =>
      review.propertyIds.includes(property.id),
    )
    const unavailable =
      !allowedRoles.includes(review.role) ||
      (isGrantScopedRole(review.role) &&
        (grants.length === 0 || grants.length !== review.propertyIds.length))
    return (
      <div className="space-y-5">
        <div className="space-y-2 wrap-anywhere">
          <p className="font-semibold" role="status">
            Review invitation
          </p>
          <p>{review.email}</p>
          {isGrantScopedRole(review.role) ? (
            <>
              <p>{roleLabel(review.role)} for</p>
              <ul className="list-inside list-disc">
                {grants.map((p) => (
                  <li key={p.id}>{p.name}</li>
                ))}
              </ul>
            </>
          ) : (
            <p>{roleLabel(review.role)} · all properties, including future ones</p>
          )}
        </div>
        {unavailable && (
          <p role="alert">Access has changed. Go back and check the invitation.</p>
        )}
        <DialogErrorBanner error={mutation.error} />
        <DialogFooter>
          <BackButton
            label="Back to details"
            disabled={mutation.isPending}
            onClick={() => setReview(null)}
          />
          <Button
            type="button"
            disabled={unavailable}
            pending={mutation.isPending}
            onClick={() => void mutation({ data: review }).catch(() => undefined)}
          >
            Send invitation
          </Button>
        </DialogFooter>
      </div>
    )
  }
  return (
    <form onSubmit={submitHandler(form)} className="flex flex-col gap-4">
      <FieldGroup>
        {replacement ? (
          <div className="space-y-2 text-sm">
            <p className="font-medium wrap-anywhere">{replacement.email}</p>
            <p>
              {replacement.target.kind === 'staff'
                ? 'Their staff invitation and QR code will stop working. They’ll get a new link to join as a manager.'
                : 'Their original link will stop working. They’ll get a new invitation with the access you choose.'}
            </p>
          </div>
        ) : (
          <form.Field name="email">
            {(field: BaseFieldApi) => (
              <FormTextField
                field={field}
                label="Email address"
                id="invite-email"
                type="email"
                placeholder="colleague@example.com"
                autoComplete="email"
              />
            )}
          </form.Field>
        )}

        <form.Field name="role">
          {(field) => <RoleSelector field={field} allowedRoles={allowedRoles} />}
        </form.Field>

        <form.Subscribe selector={(state) => state.values.role}>
          {(role) =>
            isGrantScopedRole(role) ? (
              <form.Field name="propertyIds">
                {(field) => (
                  <PropertyAssignmentSelector
                    field={field}
                    properties={properties}
                    onToggleProperty={toggleProperty}
                    onRemoveProperty={removeProperty}
                  />
                )}
              </form.Field>
            ) : (
              <p className="text-sm text-muted-foreground">
                Account Admins can access every property.
              </p>
            )
          }
        </form.Subscribe>
      </FieldGroup>

      <DialogErrorBanner error={mutation.error} />
      <DialogFooter>
        <DialogCancel />
        <form.Subscribe
          selector={({ values }) =>
            isGrantScopedRole(values.role) && values.propertyIds.length === 0
          }
        >
          {(missingProperty) => (
            <SubmitButton disabled={missingProperty} mutation={mutation} form={form}>
              {replacement
                ? 'Replace invitation'
                : reviewBeforeSend
                  ? 'Review invitation'
                  : 'Send invitation'}
            </SubmitButton>
          )}
        </form.Subscribe>
      </DialogFooter>
    </form>
  )
}

export function ReplaceInvitationDialog({
  replacement,
  onClose,
  ...form
}: Omit<Props, 'replacement' | 'initialPropertyId'> &
  Readonly<{ replacement: ReplaceInviteTarget | null; onClose: () => void }>) {
  if (!replacement) return null
  return (
    <Dialog
      open
      busy={form.mutation.isPending}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {replacement.target.kind === 'staff'
              ? 'Give manager access'
              : 'Change invitation'}
          </DialogTitle>
          <DialogDescription>
            Review the role and properties before sending the new link.
          </DialogDescription>
        </DialogHeader>
        <InviteMemberForm {...form} replacement={replacement} />
      </DialogContent>
    </Dialog>
  )
}
