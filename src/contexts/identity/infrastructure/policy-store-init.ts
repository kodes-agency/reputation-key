// Identity composition seam for the static capability policy.
//
// Capability fate and environment controls are immutable for the process
// lifetime. Tenant-specific authorization remains live through grant and
// consent repositories; no database policy snapshot or background poller is
// involved.

import type { AiRuntimePolicySource } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import type { Database } from '#/shared/db'
import type {
  CapabilityPolicyEnv,
  CapabilityPolicyStore,
} from '#/shared/auth/beta-capabilities'
import { createEnvCapabilityPolicyStore } from '#/shared/auth/beta-capabilities'
import {
  createExecutionPolicy,
  parseOperatorIdentities,
  type ExecutionPolicy,
  type MerchantAiConsentFence,
} from '#/shared/auth/execution-policy'
import {
  createDelayedExecutionPolicy,
  type DelayedExecutionPolicy,
} from '#/shared/auth/system-execution-policy'
import type { PropertyAccessLookup } from '#/shared/domain/property-access'
import { organizationId, userId } from '#/shared/domain/ids'
import { createGrantAccessLookup } from '../members/grant-access-lookup.adapter.server'
import { hasActiveMerchantAiConsent } from '../consent/merchant-ai-authorization.repository.server'

const MERCHANT_AI_PURPOSES: Readonly<Record<string, true>> = Object.freeze({
  'ai.analyze': true,
  'ai.generate_reply': true,
  'ai.detect_trends': true,
})

/** Stable revision of the TypeScript capability configuration. */
const STATIC_CAPABILITY_POLICY_VERSION = 1

export type PolicyStoreHandle = Readonly<{
  /**
   * ARC-03-T8: the trio is RETURNED, never installed here. Making the process
   * installation a separate, named step (shared/auth/process-policy-binding)
   * stops a second container in the same process from silently re-pointing the
   * singletons at its own policy state and consent reader.
   */
  capabilityPolicyStore: CapabilityPolicyStore
  executionPolicy: ExecutionPolicy
  delayedExecutionPolicy: DelayedExecutionPolicy
  currentVersion: () => number
}>

/** Reuse the caller's connection for policy reads while it holds locks.
 * These decisions never replace the process policy binding. */
export function buildExecutionAccess(deps: {
  env: CapabilityPolicyEnv
  aiRuntimePolicy?: AiRuntimePolicySource
  clock: () => Date
}) {
  // BQC-2.4: build the ExecutionPolicy with identity-owned dependencies —
  // the grant adapter (property scope) and consent reader (purpose classes).
  // Binding this handle's trio together (ARC-03-T8) keeps tenant state
  // consistent across interactive and delayed decisions.
  // BQC-7.5: the operator branch's named-operator allowlist binds from
  // OPS_OPERATOR_IDENTITIES (absent/empty = every operator command denies).
  const operatorIdentities = parseOperatorIdentities(deps.env)

  return (
    db: Pick<Database, 'execute'>,
  ): Readonly<{
    propertyAccess: PropertyAccessLookup
    executionPolicy: ExecutionPolicy
  }> => {
    const grantLookup = createGrantAccessLookup(db, deps.clock)
    const hasActiveConsent = async (input: {
      organizationId: string
      subjectType: 'organization' | 'property' | 'user'
      subjectId: string
      purpose: string
      expectedFence?: MerchantAiConsentFence
      at: Date
    }): Promise<boolean> => {
      if (MERCHANT_AI_PURPOSES[input.purpose]) {
        if (input.subjectType !== 'property') return false
        return hasActiveMerchantAiConsent(
          db,
          {
            organizationId: input.organizationId,
            propertyId: input.subjectId,
            purpose: input.purpose,
            expectedFence: input.expectedFence,
          },
          deps.aiRuntimePolicy,
        )
      }
      return false
    }

    const executionPolicy = Object.freeze(
      createExecutionPolicy({
        listAccessiblePropertyIds: async (orgId, uid) => {
          const ids = await grantLookup(organizationId(orgId), userId(uid))
          return ids.map((id) => id as string)
        },
        hasActiveConsent,
        isRegisteredOperator: (id) => operatorIdentities.has(id),
      }),
    )

    return Object.freeze({
      executionPolicy,
      propertyAccess: async (org, user, orgWide) =>
        orgWide ? null : grantLookup(org, user),
    })
  }
}
export function buildCapabilityPolicyHandle(deps: {
  db: Database
  env: CapabilityPolicyEnv
  aiRuntimePolicy?: AiRuntimePolicySource
  clock: () => Date
}): PolicyStoreHandle {
  // Throws when BETA_CAPABILITIES_OFF names something that is not a switch, so
  // the web process refuses to start rather than run with an unread stop.
  const capabilityPolicyStore = Object.freeze(createEnvCapabilityPolicyStore(deps.env))

  const accessFor = buildExecutionAccess(deps)
  const { executionPolicy } = accessFor(deps.db)
  const delayedExecutionPolicy = Object.freeze(createDelayedExecutionPolicy())

  return {
    capabilityPolicyStore,
    executionPolicy,
    delayedExecutionPolicy,
    currentVersion: () => STATIC_CAPABILITY_POLICY_VERSION,
  }
}
