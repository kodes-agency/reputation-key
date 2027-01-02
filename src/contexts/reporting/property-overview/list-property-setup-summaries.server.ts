import type { OrganizationId, PropertyId } from '#/shared/domain/ids'
import type { Role } from '#/shared/domain/roles'
import { isBetaInteractiveRole } from '#/shared/domain/beta-interactive-role'
import { dashboardError } from '../domain/dashboard-errors'
import {
  derivePropertySetup,
  nextPropertySetupStep,
  nextRequiredPropertySetupStep,
  propertySetupCompletedCount,
  type PropertySetupStep,
} from '../domain/property-setup'
import type { PropertySetupRepository } from './property-setup-repository.port.server'

export type PropertySetupSummary = Readonly<{
  propertyId: PropertyId
  /** Setup steps with status `pending` or `needs_admin` for this viewer. */
  attentionCount: number
  /** Steps done for this viewer; a deferred step ("Not now") counts as done. */
  completedCount: number
  stepCount: number
  /** Where to point this viewer next; `null` once every step is done. */
  nextStep: PropertySetupStep | null
  /** The same among the required steps; `null` once only optional ones are left. */
  nextRequiredStep: PropertySetupStep | null
}>

export type ListPropertySetupSummariesInput = Readonly<{
  organizationId: OrganizationId
  /** The viewer's role decides which steps read `needs_admin`. */
  role: Role
  /** `null` for Organization-wide access; otherwise the current granted Properties. */
  accessiblePropertyIds: readonly PropertyId[] | null
  /** The viewer may set Google rating goals: each Property's rating goal step is theirs. */
  ratingGoalsEnabled: boolean
}>

export type ListPropertySetupSummariesDeps = Readonly<{
  repository: PropertySetupRepository
}>

/** Setup progress for every live Property the manager can access. */
export const listPropertySetupSummaries =
  (deps: ListPropertySetupSummariesDeps) =>
  async (
    input: ListPropertySetupSummariesInput,
  ): Promise<readonly PropertySetupSummary[]> => {
    if (!isBetaInteractiveRole(input.role)) {
      throw dashboardError('forbidden', 'Property setup is unavailable for this role')
    }
    const viewer = { role: input.role, ratingGoalsEnabled: input.ratingGoalsEnabled }
    // A manager without a grant has nothing to summarise; skip the tenant read.
    if (
      input.accessiblePropertyIds !== null &&
      input.accessiblePropertyIds.length === 0
    ) {
      return []
    }

    const facts = await deps.repository.listPropertyFacts({
      organizationId: input.organizationId,
      accessiblePropertyIds: input.accessiblePropertyIds,
    })
    return facts.map((propertyFacts) => {
      const setup = derivePropertySetup(propertyFacts, viewer)
      return {
        propertyId: setup.propertyId,
        attentionCount: setup.attentionCount,
        completedCount: propertySetupCompletedCount(setup.steps),
        stepCount: setup.steps.length,
        nextStep: nextPropertySetupStep(setup.steps),
        nextRequiredStep: nextRequiredPropertySetupStep(setup.steps),
      }
    })
  }

export type ListPropertySetupSummaries = ReturnType<typeof listPropertySetupSummaries>
