import { isDeepStrictEqual } from 'node:util'
import { and, eq, gt } from 'drizzle-orm'
import { z } from 'zod/v4'
import { replyLocalSelections as selections } from '#/shared/db/schema/reply-local-selections.schema'
import type { Tx } from '#/shared/outbox/commit'
import { localChoiceSchema, readLocalChoice } from './local-reply-choice.server'
import { replyLocalReasonSchema } from './reply-delivery.contracts'
import {
  changed,
  type DeliveryFacts,
  type InternalReply,
} from './reply-delivery-snapshot.server'
import {
  attachRenderedDetails,
  renderedDetailReferences,
  checkedBlocks,
  currentDetails,
} from './reply-detail-authority.server'
import {
  unresolvedDetailBlockIds,
  projectDetailWarnings,
} from './draft-detail-change.server'

import { readLibrarySnapshot } from '../library/reply-library-snapshot.server'
import {
  libraryLoadChoiceSchema,
  readLibraryLoadChoice,
  type CheckedLibraryLoad,
} from '../library/library-load-choice.server'
import type { CheckedLocalChoice } from './local-reply-choice.server'

export const savedChoiceSchema = z.discriminatedUnion('route', [
  z.strictObject({
    route: replyLocalReasonSchema,
    choice: localChoiceSchema,
    expiresAt: z.int().positive(),
  }),
  z.strictObject({
    route: z.literal('library_load'),
    choice: libraryLoadChoiceSchema,
    expiresAt: z.int().positive(),
  }),
])
export type SavedChoice = z.infer<typeof savedChoiceSchema>

export function warningsFor(facts: DeliveryFacts, reply: InternalReply) {
  return projectDetailWarnings({
    text: reply.text,
    replyLanguageTag: reply.replyLanguageTag,
    blocks: checkedBlocks(reply.detailBlocks),
    approvedForm: currentDetails(facts.state),
    mode: reply.status === 'published' ? 'published' : 'draft',
  })
}
export function detailsCurrent(facts: DeliveryFacts, reply: InternalReply) {
  return (
    unresolvedDetailBlockIds(reply.text, checkedBlocks(reply.detailBlocks), {
      replyLanguageTag: reply.replyLanguageTag,
      approvedForm: currentDetails(facts.state),
    }).length === 0
  )
}

export function exactAttachments(
  facts: DeliveryFacts,
  result: Pick<CheckedLibraryLoad, 'frame' | 'text'>,
  blocks: unknown,
) {
  if (!result.frame) return checkedBlocks(blocks).length === 0
  const verified = renderedDetailReferences(facts, {
    text: result.text,
    frame: result.frame,
  })
  if (!verified) return false
  const references = (input: NonNullable<typeof verified>) =>
    input.map(({ kind, source, attachedLanguageTag, ranges, state, ambiguous }) => ({
      kind,
      source,
      attachedLanguageTag,
      ranges,
      state,
      ambiguous,
    }))
  return isDeepStrictEqual(references(verified), references(checkedBlocks(blocks)))
}

function selectionScope(facts: DeliveryFacts, replyId: string) {
  return and(
    eq(selections.organizationId, facts.organizationId),
    eq(selections.propertyId, facts.propertyId),
    eq(selections.reviewId, facts.reviewId),
    eq(selections.replyId, replyId),
  )
}

export async function lockedLibrarySnapshot(tx: Tx, facts: DeliveryFacts) {
  const snapshot = await readLibrarySnapshot(
    tx,
    facts.organizationId,
    facts.propertyId,
    undefined,
    tx,
  )
  return snapshot ? { ...snapshot, propertyName: facts.propertyName } : null
}
export async function readSavedChoice(
  tx: Tx,
  facts: DeliveryFacts,
  selection: SavedChoice,
) {
  if (selection.route !== 'library_load')
    return readLocalChoice(facts, selection.route, selection.choice)
  if (selection.choice.inputVersion !== facts.replyInputVersion) return null
  const snapshot = await lockedLibrarySnapshot(tx, facts)
  return snapshot ? readLibraryLoadChoice(facts, snapshot, selection.choice) : null
}

/** A missing record is stale. Never reconstruct it from saved words, the rating
 * or a current template. A failed read propagates, distinct from absence. */
export async function savedLocalChoice(
  tx: Tx,
  facts: DeliveryFacts,
  reply: InternalReply,
  at: Date,
): Promise<SavedChoice | null> {
  if (
    reply.originKind !== 'local' ||
    reply.originInputVersion !== facts.replyInputVersion ||
    !reply.originSelectionId
  )
    return null
  const [row] = await tx
    .select()
    .from(selections)
    .where(
      and(
        selectionScope(facts, reply.id),
        eq(selections.selectionId, reply.originSelectionId),
        eq(selections.inputVersion, facts.replyInputVersion),
        gt(selections.expiresAt, at),
      ),
    )
    .for('update')
  if (!row || row.expiresAt > facts.contentExpiresAt) return null
  const parsed = savedChoiceSchema.safeParse({
    route: row.route,
    choice: row.choice,
    expiresAt: row.expiresAt.getTime(),
  })
  if (!parsed.success) return null
  const verified = await readSavedChoice(tx, facts, parsed.data)
  if (
    !verified ||
    verified.text !== reply.text ||
    verified.choice.languageTag !== reply.replyLanguageTag ||
    !exactAttachments(facts, verified, reply.detailBlocks)
  )
    return null
  return parsed.data
}

export async function replaceSelection(
  tx: Tx,
  facts: DeliveryFacts,
  reply: InternalReply,
  selection: SavedChoice | null,
  at: Date,
) {
  await tx.delete(selections).where(selectionScope(facts, reply.id))
  if (!selection) return
  const live = savedChoiceSchema.parse(selection)
  if (
    reply.originKind !== 'local' ||
    !reply.originSelectionId ||
    reply.originInputVersion !== facts.replyInputVersion ||
    live.expiresAt <= at.getTime() ||
    live.expiresAt > facts.contentExpiresAt.getTime()
  )
    changed()
  await tx.insert(selections).values({
    selectionId: reply.originSelectionId,
    organizationId: facts.organizationId,
    propertyId: facts.propertyId,
    reviewId: facts.reviewId,
    replyId: reply.id,
    inputVersion: facts.replyInputVersion,
    route: live.route,
    choice: live.choice,
    expiresAt: new Date(live.expiresAt),
  })
}

export function localReplacement(
  facts: DeliveryFacts,
  result: CheckedLocalChoice | CheckedLibraryLoad,
  idGen: () => string,
  selectionId: string = idGen(),
) {
  const blocks = result.frame
    ? attachRenderedDetails(facts, { text: result.text, frame: result.frame }, idGen)
    : []
  if (!blocks) changed()
  return {
    text: result.text,
    replyLanguageTag: result.choice.languageTag,
    originKind: 'local',
    originInputVersion: facts.replyInputVersion,
    originSelectionId: selectionId,
    detailBlocks: blocks.length ? blocks : null,
  } as const
}
