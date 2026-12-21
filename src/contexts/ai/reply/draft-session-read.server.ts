import { isDeepStrictEqual } from 'node:util'
import { and, eq } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { aiOperations as operations } from '#/shared/db/schema'
import type { Tx } from '#/shared/outbox/commit'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { DraftSession } from '#/shared/reply/draft-session'
import type { DraftingInputs } from '#/contexts/reputation/public-api'
import type { VerifiedReplyScenario } from '../analysis/reply-urgent-conflict.server'
import {
  readCurrentReviewSource,
  sourceHoldsOperation,
} from '../execution/ai-review-source-fence.server'
import { isCurrentAuthorizedEffect } from '../execution/ai-authorized-effect.server'
import { mapOperation } from '../execution/ai-operation-row.server'
import type { DraftAccess } from './drafting-checks.server'
import { readDraftAuthority, type DraftAuthority } from './draft-grant.server'

type Dependencies = Readonly<{
  db: Database
  access: DraftAccess
  inputs: DraftingInputs
}>
type Source = Awaited<ReturnType<DraftingInputs['read']>>
export type WrittenSource = Extract<Source, { route: 'written' }>
type Decision = Readonly<{ verified: VerifiedReplyScenario; operationId: string }>

async function currentDecision(
  tx: Tx,
  deps: Dependencies,
  actor: AuthContext,
  session: DraftSession,
  facts: WrittenSource,
  authority: DraftAuthority,
  decision: Decision,
  boundary: 'writer_start' | 'delivery',
) {
  const { organizationId, propertyId, reviewId, googleConnectionId, replyInputVersion } =
    facts
  const { operationId, verified } = decision
  const [row] = await tx
    .select()
    .from(operations)
    .where(
      and(
        eq(operations.id, operationId),
        eq(operations.organizationId, organizationId),
        eq(operations.propertyId, propertyId),
        eq(operations.reviewId, reviewId),
        eq(operations.actorUserId, actor.userId),
        eq(operations.draftRequestKey, session.requestKey),
      ),
    )
    .for('share')
  if (
    !row ||
    row.replyInputVersion !== replyInputVersion ||
    row.draftStage !== 'classify' ||
    !row.draftIsFirst ||
    row.executionAttempt !== 1 ||
    !row.executionPermitId ||
    row.state !== 'succeeded' ||
    row.draftSettlement !== 'known_success' ||
    !row.budgetSettledAt ||
    row.actualMicros === null ||
    row.failureCode !== null ||
    row.replyAdoptionDisposition !== 'none' ||
    row.baseReplyStateRevision !== facts.baseReplyStateRevision ||
    row.expiresAt <= deps.access.now() ||
    !row.draftDeadlineEpochMillis ||
    row.draftDeadlineEpochMillis <= deps.access.now().getTime()
  )
    return false
  const source = await readCurrentReviewSource(tx, {
    organizationId,
    propertyId,
    reviewId,
    lockContents: true,
  })
  if (!source || !sourceHoldsOperation(source, row, facts, deps.access.now()))
    return false
  const fence = mapOperation(row).binding.capabilityFence
  if (
    fence.capability !== 'reply_drafting' ||
    !(await isCurrentAuthorizedEffect(tx, {
      operation: row,
      capability: 'reply_drafting',
      capabilityFence: fence,
      runtimePolicy: deps.access.policy,
      stageCountry: authority.profile.countryCode,
    }))
  )
    return false
  return (
    (
      await deps.access.urgent.checkLocked(tx, {
        organizationId,
        propertyId,
        reviewId,
        googleConnectionId,
        replyInputVersion,
        actorUserId: actor.userId,
        actor,
        boundary,
        verification: verified,
      })
    ).status === 'clear'
  )
}

function sameSource(current: Source, facts: Source) {
  return (
    current.expiresAt >= facts.expiresAt &&
    current.route === facts.route &&
    current.sourceEpoch === facts.sourceEpoch &&
    current.sourceRevision === facts.sourceRevision &&
    current.replyInputVersion === facts.replyInputVersion &&
    current.baseReplyStateRevision === facts.baseReplyStateRevision &&
    current.googleConnectionId === facts.googleConnectionId
  )
}

/** A continuous renewal may keep the same response eligible without
 * extending the original deadline. A regrant is a different request. */
export async function beginDraftSession(
  deps: Dependencies,
  session: DraftSession,
  actor: AuthContext,
) {
  const load = async (tx: Tx) => {
    const facts = await deps.inputs.read(tx, session, actor)
    // An explicit local choice can skip AI consent, never the pilot boundary.
    if (deps.access.appliesTo && !deps.access.appliesTo(facts)) return null
    const needsGrant = facts.route === 'written' || session.preparation === 'automatic'
    const authorization = needsGrant
      ? await readDraftAuthority(tx, deps.access, { actor, facts })
      : null
    if ((needsGrant && !authorization) || facts.expiresAt <= deps.access.now().getTime())
      return null
    // An assignment can expire while COMMIT is awaited. Bind the original
    // grant end to the request that reaches the connector, even after renewal.
    const expiresAt = Math.min(
      facts.expiresAt,
      authorization?.accessExpiresAtEpochMillis ?? facts.expiresAt,
    )
    return { facts, authorization, expiresAt }
  }
  const first = await deps.db.transaction(load)
  if (!first) return null
  const { facts, authorization, expiresAt } = first
  let decision: Decision | null = null
  let delivering = false
  const check = async (tx: Tx) => {
    const current = await load(tx)
    if (
      !current ||
      current.expiresAt < expiresAt ||
      !sameSource(current.facts, facts) ||
      !isDeepStrictEqual(current.authorization?.grant, authorization?.grant) ||
      !isDeepStrictEqual(current.authorization?.profile, authorization?.profile) ||
      !isDeepStrictEqual(current.authorization?.stopFence, authorization?.stopFence)
    )
      return false
    if (facts.route === 'written' && current.facts.route === 'written') {
      if (
        !authorization ||
        !isDeepStrictEqual(current.facts.shorter, facts.shorter) ||
        current.facts.googlePrimaryCategory !== facts.googlePrimaryCategory
      )
        return false
      if (
        decision &&
        !(await currentDecision(
          tx,
          deps,
          actor,
          session,
          facts,
          authorization,
          decision,
          delivering ? 'delivery' : 'writer_start',
        ))
      )
        return false
    }
    return deps.access.now().getTime() < expiresAt
  }
  const revalidate = () => deps.db.transaction(check)
  return {
    facts,
    authorization,
    expiresAt,
    actor,
    session,
    revalidate,
    check,
    delivering() {
      delivering = true
    },
    onDecision(verified: VerifiedReplyScenario, operationId: string) {
      if (decision) return Promise.resolve(false)
      decision = { verified, operationId }
      return revalidate()
    },
  }
}
export type LiveDraft = NonNullable<Awaited<ReturnType<typeof beginDraftSession>>>
