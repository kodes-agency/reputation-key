import { isDeepStrictEqual } from 'node:util'
import { endDraftMeasurementAssignment } from '#/shared/db/ai/draft-measurement-assignment'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { ReplyRevision } from '#/shared/reply/reply-revision'
import type { Review } from '../domain/review-types'
import type { DraftWriteGuard } from '../replies/reply-repository.port.server'
import {
  managerDeliverySnapshot,
  changed,
  requireEditable,
  validateSourceDeadline,
} from '../replies/reply-delivery-snapshot.server'
import { replaceDraft, savedAck } from '../replies/draft-delivery-store.server'
import { capturePredecessor } from '../replies/reply-restore.server'
import { replyFromRow } from '../replies/reply-mapper.server'
import {
  lockedLibrarySnapshot,
  localReplacement,
  savedLocalChoice,
} from '../replies/reply-origin-check.server'
import type { DraftDeliveryDependencies } from '../replies/draft-delivery.server'
import type { ReplyTemplateLanguageTarget } from './contracts'
import {
  makeLibraryLoadChoice,
  readLibraryLoadChoice,
} from './library-load-choice.server'
import type { TemplateSelection } from './template-options.server'

type Base = Readonly<{
  review: Review
  replyInputVersion: string
  expectedReply?: ReplyRevision | null
}>
type Load = Base &
  Readonly<{
    expectedReply: ReplyRevision | null
    guard: DraftWriteGuard
    selection: TemplateSelection
    target: ReplyTemplateLanguageTarget
    expiresAt: number
  }>

const displayed = (input: Base) => ({
  reviewId: input.review.id,
  propertyId: input.review.propertyId,
  replyInputVersion: input.replyInputVersion,
})

/** A preview is never a draft, even with just one visible choice. */
export function createLibraryLoad(deps: DraftDeliveryDependencies) {
  return {
    appliesTo: deps.appliesTo,
    async check(input: Base, actor: AuthContext) {
      await deps.db.transaction(async (tx) => {
        const { facts, reply } = await managerDeliverySnapshot(
          tx,
          deps,
          displayed(input),
          actor,
        )
        const { review } = input
        if (
          !input.replyInputVersion ||
          facts.sourceRevision !== review.sourceRevision ||
          facts.sourceEpoch !== review.sourceEpoch ||
          facts.sourceDigest !== review.aiSourceDigest ||
          facts.rating !== review.rating ||
          facts.reviewerDisplayName !== review.reviewerName ||
          facts.reviewLanguage !== review.languageCode ||
          facts.googleConnectionId !== review.googleConnectionId ||
          (facts.original !== null && facts.original !== review.text) ||
          facts.originalStatus === 'original_unavailable'
        )
          changed()
        if (input.expectedReply !== undefined) requireEditable(reply, input.expectedReply)
      })
    },
    async save(input: Load, actor: AuthContext) {
      return deps.db.transaction(async (tx) => {
        const recheck = await input.guard(tx)
        const current = await managerDeliverySnapshot(tx, deps, displayed(input), actor)
        const { facts, reply } = current
        requireEditable(reply, input.expectedReply)
        await recheck()
        const snapshot = await lockedLibrarySnapshot(tx, facts)
        if (!snapshot || !input.replyInputVersion || input.expectedReply === undefined)
          changed()
        const choice = makeLibraryLoadChoice(
          facts,
          snapshot,
          input.selection,
          input.target,
        )
        const rendered = choice && readLibraryLoadChoice(facts, snapshot, choice)
        if (!choice || !rendered || rendered.text !== input.selection.text) changed()
        const at = deps.clock()
        validateSourceDeadline(facts, at)
        if (at.getTime() >= input.expiresAt) changed()
        const old = reply && (await savedLocalChoice(tx, facts, reply, at))
        const unchanged =
          reply &&
          reply.status === 'draft' &&
          old?.route === 'library_load' &&
          isDeepStrictEqual(old.choice, choice)
        const prior = unchanged
          ? null
          : await capturePredecessor(tx, deps.credentials, facts, reply, at)
        const saved = unchanged
          ? reply
          : await replaceDraft(
              tx,
              actor,
              current,
              localReplacement(facts, rendered, deps.idGen),
              {
                route: 'library_load',
                choice,
                expiresAt: facts.contentExpiresAt.getTime(),
              },
              at,
            )
        if (!unchanged && reply)
          await endDraftMeasurementAssignment(tx, { before: reply, after: saved })
        const predecessor: 'unchanged' | 'saved' | 'absent' = unchanged
          ? 'unchanged'
          : reply
            ? 'saved'
            : 'absent'
        const ack = await savedAck(tx, deps, actor, facts, saved, predecessor, prior)
        if (deps.clock().getTime() >= input.expiresAt) changed()
        return {
          draft: replyFromRow(saved),
          predecessor,
          restorationReceipt: ack.restoreReceipt,
          warnings: ack.reply.warnings,
          replyInputVersion: facts.replyInputVersion,
        }
      })
    },
  }
}
