import { isDeepStrictEqual } from 'node:util'
import { and, eq } from 'drizzle-orm'
import { aiOperations as operations } from '#/shared/db/schema'
import type { Tx } from '#/shared/outbox/commit'
import type { LocalDraftingChecks } from '#/contexts/reputation/public-api'
import { isServedAiExecution } from '#/shared/merchant-ai-notice/ai-runtime-capability-contract'
import { digestAiReplyBrandDisplayName } from '#/shared/reply/ai-reply-brand-profile.server'
import { mapOperation, sameLineage } from '../execution/ai-operation-row.server'
import {
  replyStageKeys,
  REPLY_STAGE_PROVIDER,
} from '../execution/reply-stage-claims.server'
import { isCurrentAuthorizedEffect } from '../execution/ai-authorized-effect.server'
import {
  readCurrentReviewSource,
  sourceHoldsOperation,
} from '../execution/ai-review-source-fence.server'
import { draftReviewScope } from './draft-review-scope.server'
import type { ReplyUrgentConflictCheck } from '../analysis/reply-urgent-conflict.server'
import {
  readDraftAuthority,
  lockedDraftProfile,
  type DraftAuthorityDependencies,
} from './draft-grant.server'

export type DraftAccess = DraftAuthorityDependencies &
  Readonly<{ urgent: ReplyUrgentConflictCheck }>
type Check = Parameters<LocalDraftingChecks['classifier']>[1]
type Row = typeof operations.$inferSelect

function definitive(row: Row) {
  return (
    row.state === 'failed' &&
    ((row.failureCode === 'output_invalid' &&
      row.draftSettlement === 'known_output_invalid') ||
      (row.failureCode === 'output_truncated' && row.draftSettlement === 'known_other'))
  )
}

function failedChain(rows: Row[], proof: Check['proof']) {
  const root = rows.find((row) => row.draftStage === 'classify')
  const write = rows.find((row) => row.draftStage === 'write')
  const repair = rows.find((row) => row.draftStage === 'repair')
  if (
    !root ||
    !write ||
    rows.length !== (repair ? 3 : 2) ||
    !root.draftIsFirst ||
    root.id !== proof.operationId ||
    root.state !== 'succeeded' ||
    root.draftSettlement !== 'known_success' ||
    write.draftClassifierOperationId !== root.id ||
    !definitive(write) ||
    (repair &&
      (repair.draftClassifierOperationId !== root.id ||
        !definitive(repair) ||
        repair.repairParentOperationId !== write.id ||
        !write.draftEligibleFaults?.length ||
        write.draftStyleDigest !== repair.draftStyleDigest ||
        !isDeepStrictEqual(write.draftEligibleFaults, repair.draftRepairFaults))) ||
    (repair ?? write).id !== proof.failedOperationId
  )
    return null
  return root
}

function settledBeforeDeadline(
  row: Row,
  facts: Check['facts'],
  deadline: number,
  now: () => Date,
) {
  return (
    row.executionAttempt === 1 &&
    !!row.executionPermitId &&
    !!row.budgetSettledAt &&
    row.budgetSettledAt.getTime() < deadline &&
    row.actualMicros !== null &&
    row.expiresAt > now() &&
    row.replyAdoptionDisposition === 'none' &&
    row.sourceEpoch === facts.sourceEpoch &&
    row.sourceRevision === facts.sourceRevision
  )
}

async function currentFailureStage(
  tx: Tx,
  deps: DraftAccess,
  input: Check,
  row: Row,
  root: Row,
  source: NonNullable<Awaited<ReturnType<typeof readCurrentReviewSource>>>,
  stageCountry: string,
) {
  const { facts, proof, result } = input
  if (result.route !== 'explicit_template') return false
  const { identity, binding, providerLineage } = mapOperation(row)
  const { capabilityFence: fence } = binding
  if (
    identity.command !== 'reply' ||
    fence.capability !== 'reply_drafting' ||
    !binding.replyDraftingV3 ||
    !settledBeforeDeadline(row, facts, proof.deadline, () => deps.now()) ||
    !sourceHoldsOperation(source, row, facts, deps.now()) ||
    row.requestFingerprint !== root.requestFingerprint ||
    row.requestFingerprint !== replyStageKeys(identity, binding).requestFingerprint ||
    row.draftDecisionId !== proof.decisionId ||
    row.draftDeadlineEpochMillis !== proof.deadline ||
    binding.replyDraftingV3.replyInputVersion !== facts.replyInputVersion ||
    row.baseReplyStateRevision !== facts.replyStateRevision ||
    row.concreteReplyLanguageTag !== result.choice.languageTag ||
    row.replyBrandProfileVersion !== facts.brandVersion ||
    row.replyBrandDisplayNameDigest !==
      digestAiReplyBrandDisplayName(facts.propertyName) ||
    !sameLineage(providerLineage, REPLY_STAGE_PROVIDER) ||
    !isServedAiExecution(binding, deps.policy) ||
    !(await isCurrentAuthorizedEffect(tx, {
      operation: row,
      capability: 'reply_drafting',
      capabilityFence: fence,
      runtimePolicy: deps.policy,
      stageCountry,
    }))
  )
    return false
  return true
}

/** The live owner establishes the non-policy failure and pins the exact
 * choice. Recheck the whole settled chain before issuing and again when a
 * different replica receives its sealed selection. Never reconstruct a case
 * or an offer from ledger rows. */
async function dedicatedFailure(tx: Tx, deps: DraftAccess, input: Check) {
  const { facts, proof, requestKey, actor, result } = input
  const { organizationId, propertyId, reviewId } = facts
  if (
    proof.deadline <= deps.now().getTime() ||
    result.route !== 'explicit_template' ||
    result.choice.scenario === null ||
    !facts.googleConnectionId ||
    !facts.original ||
    facts.originalStatus !== 'original_present'
  )
    return false
  const profile = await lockedDraftProfile(tx, facts)
  const source = await readCurrentReviewSource(tx, {
    organizationId,
    propertyId,
    reviewId,
    lockContents: true,
  })
  if (!profile || !source || source.replyStateRevision !== facts.replyStateRevision)
    return false
  const rows = await tx
    .select()
    .from(operations)
    .where(
      and(
        draftReviewScope({ organizationId, propertyId, reviewId }),
        eq(operations.actorUserId, actor.userId),
        eq(operations.draftRequestKey, requestKey),
      ),
    )
    .orderBy(operations.id)
    .limit(4)
    .for('share')
  const root = failedChain(rows, proof)
  if (!root) return false
  for (const row of rows) {
    if (
      !(await currentFailureStage(
        tx,
        deps,
        input,
        row,
        root,
        source,
        profile.countryCode,
      ))
    )
      return false
  }
  return proof.deadline > deps.now().getTime() && source.contentExpiresAt > deps.now()
}

export function createDraftingChecks(deps: DraftAccess): LocalDraftingChecks {
  return {
    profile: async (tx, facts) =>
      (await lockedDraftProfile(tx, facts))?.profileVersion ?? null,
    grant: async (tx, input) =>
      (await readDraftAuthority(tx, deps, input))?.grant ?? null,
    classifier: (tx, input) => dedicatedFailure(tx, deps, input),
    async clear(tx, { actor, facts, result, boundary }) {
      const {
        organizationId,
        propertyId,
        reviewId,
        googleConnectionId,
        replyInputVersion,
      } = facts
      if (!googleConnectionId) return false
      // An explicit phrase still requires a current urgent check with the
      // manager's existing access, including when provider drafting is off.
      const verdict = await deps.urgent.checkAttested(
        tx,
        {
          organizationId,
          propertyId,
          reviewId,
          googleConnectionId,
          actor,
          actorUserId: actor.userId,
          replyInputVersion,
          boundary: result.route === 'short_phrase' ? 'acceptance' : boundary,
        },
        result.route === 'explicit_template' && result.choice.scenario === 'serious',
      )
      return verdict.status === 'clear'
    },
  }
}
