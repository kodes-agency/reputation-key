import { z } from 'zod/v4'
import { MERCHANT_AI_NOTICES_IN_FORCE } from '../merchant-ai-notice-contract'
import {
  ACTIVE_AI_RUNTIME_POLICY,
  AI_REGISTERED_REPLY_RUNTIME,
  parseAiRuntimeSelection,
  type AiRuntimePolicy,
} from './ai-runtime-capability-contract'

type Scope = Readonly<{ organizationId: string; propertyId: string }>

// The private pilot uses the standing drafting permission under the November
// 6 notice (including equivalent grants still in force). Revisit the approval
// when the notice changes. Registration alone must never extend the pilot.
const approvedNotices = MERCHANT_AI_NOTICES_IN_FORCE.reply_drafting
const covered =
  approvedNotices[0]?.noticeVersion === 'merchant-ai-notice-2026-11-06.v2' &&
  approvedNotices[0]?.noticeDigest ===
    'ede9faf088b4ce52da16d194639e780ab05b0349ac896f129f05fb185f53a5f7'

// Keep the evidence recorded for standing grants independent of the runtime
// used for a particular request. A registered operation alone grants no access.
export const BETA_REPLY_POLICY: AiRuntimePolicy = Object.freeze({
  runtimes: parseAiRuntimeSelection([
    ...ACTIVE_AI_RUNTIME_POLICY.runtimes.filter((r) => r.capability !== 'reply_drafting'),
    AI_REGISTERED_REPLY_RUNTIME,
  ]),
  compatibility: Object.freeze([
    ...ACTIVE_AI_RUNTIME_POLICY.compatibility,
    ...AI_REGISTERED_REPLY_RUNTIME.bindings.map((binding) =>
      Object.freeze({
        ...binding,
        noticesInForce: covered ? approvedNotices : binding.noticesInForce,
      }),
    ),
  ]),
})

const uuid = z.uuid()

/** Private deployment configuration. Never include a listing in diagnostics. */
export function parseReplyBeta(value?: string) {
  // The capacity decision covers one property. Refuse an expanded deployment
  // before either process can admit traffic for a second property.
  const pair = value?.trim()
  if (pair) {
    const [organizationId, propertyId, extra] = pair.split(':')
    if (
      extra !== undefined ||
      !organizationId ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(organizationId) ||
      !propertyId ||
      propertyId.toLowerCase() !== propertyId ||
      !uuid.safeParse(propertyId).success
    )
      throw new TypeError('Invalid reply beta scope')
  }
  function includes({ organizationId, propertyId }: Scope) {
    // PostgreSQL uuid equality is case-insensitive. A caller cannot select a
    // different policy by formatting the same key with upper-case hex.
    return (
      typeof propertyId === 'string' &&
      pair === `${organizationId}:${propertyId.toLowerCase()}`
    )
  }
  return Object.freeze({
    enabled: Boolean(pair),
    includes,
    policyFor: (scope: Scope) =>
      includes(scope) ? BETA_REPLY_POLICY : ACTIVE_AI_RUNTIME_POLICY,
  })
}

export type ReplyBeta = ReturnType<typeof parseReplyBeta>
