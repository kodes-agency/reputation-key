// Reviewed publication (after the cutover) inside one transaction that always
// rolls back.
//
// Rows a suite committed before, such as its organization, Property and Google
// connection, are visible inside. Everything written here rolls back.
//
// No helper reads the current guest input on a command's behalf. A test reads
// what the manager's screen shows with `displayedInput`, once, and hands that
// UUID to the seed (reviewedReplySeed) and to each command (`reviewedBy`).

import { randomBytes } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { reviewSourceContents as contents } from '#/shared/db/schema/review-source-content.schema'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import type { AuthContext } from '#/shared/domain/auth-context'
import type { OrganizationId, ReviewId } from '#/shared/domain/ids'
import type { Reply } from '../domain/review-types'
import type { PublicationChecks } from './publication-proof.server'
import type { ReplyCommandStore, ReviewedInput } from './reply-command-store.port.server'
import { createAtomicReplyCommandStore } from './reply-command-store.server'
import { replyScopeEffects } from './scope-effects.server'

export type ReviewedPublicationHold = Readonly<{
  /** The held transaction. Hand it to the code under test. */
  db: Database
  checks: PublicationChecks
  /** The command store with reviewed publication on. */
  store: ReplyCommandStore
  /** An explicit read of the reply input UUID the review shows now. */
  displayedInput: (organizationId: OrganizationId, reviewId: ReviewId) => Promise<string>
  rollBack: () => Promise<void>
}>

/**
 * Opens a held transaction and grants manager and publication-actor authority.
 * Always call `rollBack`.
 */
export async function holdReviewedPublication(
  clock: () => Date = () => new Date(),
): Promise<ReviewedPublicationHold> {
  const held = await holdTransaction()
  const checks: PublicationChecks = {
    clock,
    authority: {
      authorize: async () => true,
      readBrand: async () => null,
      confirmationKey: randomBytes(32),
    },
  }
  const store = createAtomicReplyCommandStore(
    held.db,
    clock,
    async () => true,
    replyScopeEffects,
    checks,
  )
  async function displayedInput(
    organizationId: OrganizationId,
    reviewId: ReviewId,
  ): Promise<string> {
    const [source] = await held.db
      .select({ version: contents.replyInputVersion })
      .from(contents)
      .where(
        and(eq(contents.organizationId, organizationId), eq(contents.reviewId, reviewId)),
      )
    if (!source?.version) throw new Error('The review shows no reply input version')
    return source.version
  }
  return { db: held.db, checks, store, displayedInput, rollBack: held.rollBack }
}

/** What a manager's command carries: the pair and input their screen holds. */
export function reviewedBy(
  actor: AuthContext,
  reply: Pick<Reply, 'id' | 'stateRevision'>,
  expectedInputVersion: string,
): ReviewedInput {
  return {
    actor,
    expectedInputVersion,
    expectedReply: { id: reply.id, stateRevision: reply.stateRevision },
  }
}
