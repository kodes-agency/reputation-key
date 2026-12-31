import { INVITATION_BUDGET_MESSAGE } from '#/shared/domain/invitation-budget-limits'
import { z } from 'zod/v4'
import type { AuthContext } from '#/shared/domain/auth-context'
import { canForContext } from '#/shared/domain/permissions'
import {
  STAFF_ONBOARDING_STEPS,
  staffAccountError,
  staffOnboardingResult,
  type StaffOnboarding,
  type StaffRowCode,
} from '../domain/staff-account'
import type {
  StaffAccountStore,
  StaffAddressFacts,
} from './staff-account-store.port.server'
import type {
  StaffPortalPlan,
  StaffPortalProvisioner,
} from './staff-portal-provisioner.port.server'

export type AddStaffInput = StaffPortalPlan &
  Readonly<{ operationId: string; email: string; displayName: string }>
export type StaffAccountDeps = Readonly<{
  staffScanTargetsEnabled?: boolean
  authorizeProperty: (
    ctx: AuthContext,
    propertyId: string,
    action: 'staff.invite' | 'staff.remove' | 'staff.read' | 'staff.settings',
  ) => Promise<void>
  store: StaffAccountStore
  portals: StaffPortalProvisioner
  idGen: () => string
  spendAddressCheckBudget: (ctx: AuthContext, units: number) => Promise<void>
  reportAddressRefusal?: (reason: 'other_organization') => void
  reportStepFailure?: (row: StaffOnboarding, error: unknown) => void
  reportDeliveryFailure: (row: StaffOnboarding) => void
  invitationBudget: (ctx: AuthContext) => Promise<number>
  spendInvitationBudget: (ctx: AuthContext) => Promise<void>
  deliverAccess: (
    row: StaffOnboarding,
    access: Readonly<{ invited: boolean; userId: string | null }>,
  ) => Promise<void>
}>

export async function requireStaffProperty(
  store: Pick<StaffAccountStore, 'propertyIds'>,
  ctx: AuthContext,
  propertyId: string,
  permission: 'staff.invite' | 'staff.remove' | 'staff.read' | 'staff.settings',
) {
  if (!canForContext(ctx, permission))
    throw staffAccountError('forbidden', 'This account cannot manage staff')
  const allowed = await store.propertyIds(ctx)
  if (allowed !== null && !allowed.includes(propertyId))
    throw staffAccountError('forbidden', 'Choose a Property you can work at')
}

export function staffRowProblem(
  input: Readonly<{ email: string; displayName: string }>,
  facts?: StaffAddressFacts,
  organizationId?: string,
): StaffRowCode | null {
  if (!z.email().max(320).safeParse(input.email.trim()).success) return 'invalid_email'
  if (!input.displayName.trim() || input.displayName.trim().length > 100)
    return 'name_required'
  if ((facts?.staffDisplayName?.length ?? 0) > 100) return 'name_required'
  if (facts?.organizationIds.some((id) => id !== organizationId))
    return 'other_organization'
  if (facts?.alreadyInvited) return 'already_invited'
  return facts?.alreadyStaffHere ? 'already_staff_here' : null
}

/** Only an AccountAdmin learns an address belongs to another Organization. */
function refusedAddressCode(
  ctx: AuthContext,
  report?: StaffAccountDeps['reportAddressRefusal'],
): 'other_organization' | 'cannot_add' {
  if (ctx.role === 'AccountAdmin') return 'other_organization'
  report?.('other_organization')
  return 'cannot_add'
}

export function staffRowCodeForActor(
  code: StaffRowCode | null,
  ctx: AuthContext,
  report?: StaffAccountDeps['reportAddressRefusal'],
): StaffRowCode | null {
  return code === 'other_organization' ? refusedAddressCode(ctx, report) : code
}

const failureCodeOf = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  typeof error.code === 'string' &&
  /^[a-z0-9_]{1,64}$/.test(error.code)
    ? error.code
    : 'step_failed'

const REFUSED_ADDRESS = {
  cannot_add: "This email can't be added.",
  other_organization: 'This address belongs to another Organization',
} as const

const rowMessages: Partial<Record<StaffRowCode, string>> = {
  ...REFUSED_ADDRESS,
  already_invited:
    "This address already has an open invitation. Add them here once they've accepted.",
}

/** A write refused the address because another Organization holds it. */
export const refusedAddress = (error: unknown): boolean =>
  failureCodeOf(error) === 'other_organization'

export function staffAddressRefusal(
  ctx: AuthContext,
  report?: StaffAccountDeps['reportAddressRefusal'],
) {
  const code = refusedAddressCode(ctx, report)
  return staffAccountError(code, REFUSED_ADDRESS[code])
}

async function runSteps(
  deps: StaffAccountDeps,
  store: StaffAccountStore,
  initial: StaffOnboarding,
  ctx: AuthContext,
) {
  let row = initial
  // Only this run can attest to the page just created from Property wording.
  let creationDigest: string | undefined
  try {
    const start = STAFF_ONBOARDING_STEPS.indexOf(row.step)
    for (const step of STAFF_ONBOARDING_STEPS.slice(start)) {
      const actor = await store.currentActor(ctx)
      if (!actor)
        throw staffAccountError(
          'forbidden',
          'Your manager access has changed. Ask an Account Admin to continue this operation',
        )
      await requireStaffProperty(store, actor, row.propertyId, 'staff.invite')
      await deps.authorizeProperty(actor, row.propertyId, 'staff.invite')
      row = await store.checkpoint(row.id, step, 'running', null)
      const plan = {
        propertyId: row.propertyId,
        ...(row.sourcePortalId ? { sourcePortalId: row.sourcePortalId } : {}),
        ...(row.portalGroupId ? { portalGroupId: row.portalGroupId } : {}),
      }
      switch (step) {
        case 'person':
          await store.createPerson(row)
          break
        case 'portal': {
          const created = await deps.portals.create(
            { ...plan, portalId: row.portalId, displayName: row.displayName! },
            actor,
          )
          creationDigest = created?.creationDigest
          break
        }
        case 'responsibility':
          await store.assignPortal(row, (transaction, displayName) =>
            deps.portals.rename(
              { portalIds: [row.portalId], displayName },
              actor,
              transaction,
            ),
          )
          break
        case 'code':
          await deps.portals.issueCode(row.portalId, actor)
          break
        case 'publication':
          await deps.portals.publish(
            row.portalId,
            actor,
            row.sourcePortalId,
            creationDigest,
          )
          break
        case 'access': {
          const access = await store.grantAccess(row, () =>
            deps.spendInvitationBudget(actor),
          )
          const completed = await store.checkpoint(row.id, 'access', 'done', null)
          // Delivery follows the commit. Resend is the repair for a failed send.
          let deliveryCode: string | null = null
          await deps.deliverAccess(row, access).catch(async () => {
            deps.reportDeliveryFailure(row)
            if (!access.invited) return
            deliveryCode = 'invitation_delivery_failed'
            await store.markDeliveryProblem(
              row.organizationId,
              row.staffParticipationId,
              true,
            )
          })
          return {
            ...staffOnboardingResult(completed),
            code: deliveryCode,
            access: access.invited ? ('invited' as const) : ('active' as const),
          }
        }
      }
    }
  } catch (error) {
    deps.reportStepFailure?.(row, error)
    const code = failureCodeOf(error)
    return staffOnboardingResult(
      await store.checkpoint(
        row.id,
        row.step,
        'failed',
        code === 'other_organization'
          ? refusedAddressCode(ctx, deps.reportAddressRefusal)
          : code,
      ),
    )
  }
  throw new Error('Staff onboarding has no access step')
}

async function resumeStaffOperation(
  deps: StaffAccountDeps,
  store: StaffAccountStore,
  previous: StaffOnboarding,
  input: AddStaffInput,
  ctx: AuthContext,
  email: string,
) {
  if (
    previous.propertyId !== input.propertyId ||
    (previous.email !== null && previous.email !== email)
  )
    throw staffAccountError(
      'operation_conflict',
      'Use a new operation for a different person',
    )
  if (previous.status === 'done') {
    const facts = await store.addressFacts(ctx.organizationId, input.propertyId, email)
    return {
      ...staffOnboardingResult(previous),
      access:
        facts.userId && facts.organizationIds.includes(ctx.organizationId)
          ? ('active' as const)
          : ('invited' as const),
    }
  }
  if (previous.status === 'cancelled') return staffOnboardingResult(previous)
  return runSteps(deps, store, previous, ctx)
}

export const addStaffMember =
  (deps: StaffAccountDeps) => async (input: AddStaffInput, ctx: AuthContext) => {
    await requireStaffProperty(deps.store, ctx, input.propertyId, 'staff.invite')
    await deps.authorizeProperty(ctx, input.propertyId, 'staff.invite')
    const email = input.email.trim().toLowerCase()
    await deps.spendAddressCheckBudget(ctx, 1)
    return deps.store.withAddressLock(email, async (store) => {
      const previous = await store.findOperation(ctx.organizationId, input.operationId)
      if (previous) return resumeStaffOperation(deps, store, previous, input, ctx, email)
      const facts = await store.addressFacts(ctx.organizationId, input.propertyId, email)
      const code = staffRowCodeForActor(
        staffRowProblem(input, facts, ctx.organizationId),
        ctx,
        deps.reportAddressRefusal,
      )
      if (code)
        throw staffAccountError(
          code,
          rowMessages[code] ??
            'Check the staff name and email, or use Resend for someone already added',
        )
      if (
        (!facts.userId || !facts.organizationIds.includes(ctx.organizationId)) &&
        (await deps.invitationBudget(ctx)) === 0
      )
        throw staffAccountError('rate_limited', INVITATION_BUDGET_MESSAGE)
      await deps.portals.check(
        { ...input, displayNames: [facts.staffDisplayName ?? input.displayName] },
        ctx,
      )
      const row = await store.reserve({
        id: input.operationId,
        organizationId: ctx.organizationId,
        propertyId: input.propertyId,
        email,
        displayName: facts.staffDisplayName ?? input.displayName.trim(),
        sourcePortalId: input.sourcePortalId ?? null,
        portalGroupId: input.portalGroupId ?? null,
        requestedBy: ctx.userId,
        status: 'running',
        step: 'person',
        staffParticipantId: facts.staffParticipantId ?? deps.idGen(),
        staffParticipationId: deps.idGen(),
        portalId: deps.idGen(),
        invitationId: deps.idGen(),
        failureCode: null,
      })
      return runSteps(deps, store, row, ctx)
    })
  }
