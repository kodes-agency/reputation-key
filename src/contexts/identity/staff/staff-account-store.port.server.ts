import type { AuthContext } from '#/shared/domain/auth-context'
import type { Tx } from '#/shared/outbox/commit'
import type { StaffOnboarding, StaffOnboardingStep } from '../domain/staff-account'

export type RequirePublishedPersonalPortal = (
  tx: Tx,
  scope: Pick<StaffOnboarding, 'organizationId' | 'propertyId' | 'portalId'>,
) => Promise<void>

export type StaffAddressFacts = Readonly<{
  userId: string | null
  organizationIds: readonly string[]
  alreadyStaffHere: boolean
  staffParticipantId: string | null
  staffDisplayName?: string
  alreadyInvited: boolean
}>
export type StaffAccountStore = Readonly<{
  /** Serialize staff commands on these addresses, across Organizations. */
  withAddressLocks<T>(
    emails: readonly string[],
    run: (store: StaffAccountStore) => Promise<T>,
  ): Promise<T>
  withAddressLock<T>(
    email: string,
    run: (store: StaffAccountStore) => Promise<T>,
  ): Promise<T>
  addressFacts(
    organizationId: string,
    propertyId: string,
    email: string,
  ): Promise<StaffAddressFacts>
  findOperation(
    organizationId: string,
    operationId: string,
  ): Promise<StaffOnboarding | null>
  reserve(row: StaffOnboarding): Promise<StaffOnboarding>
  checkpoint(
    id: string,
    step: StaffOnboardingStep,
    status: StaffOnboarding['status'],
    failureCode: string | null,
  ): Promise<StaffOnboarding>
  createPerson(row: StaffOnboarding): Promise<void>
  assignPortal(
    row: StaffOnboarding,
    writePortalName: (transaction: unknown, displayName: string) => Promise<void>,
  ): Promise<void>
  grantAccess(
    row: StaffOnboarding,
    spendInvitationBudget: () => Promise<void>,
  ): Promise<Readonly<{ invited: boolean; userId: string | null }>>
  markDeliveryProblem(
    organizationId: string,
    participationId: string,
    failed: boolean,
  ): Promise<void>
  currentActor(ctx: AuthContext): Promise<AuthContext | null>
  propertyIds(ctx: AuthContext): Promise<readonly string[] | null>
}>
