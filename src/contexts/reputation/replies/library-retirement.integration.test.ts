import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { Database } from '#/shared/db'
import type { ReplyLibraryRetirementScope } from '#/shared/db/reply-scope-effects'
import { properties } from '#/shared/db/schema/property.schema'
import { replyTemplates } from '#/shared/db/schema/reply-library.schema'
import { reviewSourceContents } from '#/shared/db/schema/review-source-content.schema'
import { replies, reviews } from '#/shared/db/schema/review.schema'
import { holdTransaction } from '#/shared/db/testing/held-transaction'
import { replyScopeEffects } from './scope-effects.server'

const NOW = new Date(Date.now() - 60_000)
const DIGEST = 'a'.repeat(64)
const CHOICES = {
  closing: 1,
  signOff: 0,
  contactSentence: 0,
  emoji: 0,
  includeContact: false,
}
const BUILTIN_TUPLE = {
  templateLayer: 'builtin',
  templateRef: 'builtin:P-GEN',
  templateRevision: 1,
  templateWordingKey: 'p-gen-1',
  voiceDigest: DIGEST,
  voiceChoices: CHOICES,
} as const

type ReplySeed = Partial<typeof replies.$inferInsert>
type SeedOptions = Readonly<{ source?: boolean; reviewState?: 'source_expired' }>

/** Every column retirement must leave alone, as the reply row stands. */
const replyFacts = (db: Database, id: string) =>
  db
    .select({
      text: replies.text,
      status: replies.status,
      approvedBy: replies.approvedBy,
      approvedAt: replies.approvedAt,
      publishedAt: replies.publishedAt,
      publicationState: replies.publicationState,
      publicationCycle: replies.publicationCycle,
      stateRevision: replies.stateRevision,
      authorship: replies.authorship,
      updatedAt: replies.updatedAt,
    })
    .from(replies)
    .where(eq(replies.id, id))
    .then((rows) => rows[0])

const libraryFields = (db: Database, id: string) =>
  db
    .select({
      templateLayer: replies.templateLayer,
      templateRef: replies.templateRef,
      templateRevision: replies.templateRevision,
      templateWordingKey: replies.templateWordingKey,
      voiceDigest: replies.voiceDigest,
      voiceChoices: replies.voiceChoices,
    })
    .from(replies)
    .where(eq(replies.id, id))
    .then((rows) => rows[0])

const reviewRevision = (db: Database, id: string) =>
  db
    .select({ revision: reviews.replyStateRevision })
    .from(reviews)
    .where(eq(reviews.id, id))
    .then((rows) => rows[0]?.revision)

async function seedTenant(db: Database) {
  const organizationId = `library-retirement-${randomUUID()}`
  const propertyId = randomUUID()
  await db.execute(sql`
    INSERT INTO organization (id, name, slug, "createdAt")
    VALUES (${organizationId}, 'Library retirement', ${organizationId}, ${NOW})
  `)
  await db.insert(properties).values({
    id: propertyId,
    organizationId,
    name: 'Library retirement property',
    slug: `library-retirement-${propertyId.slice(0, 8)}`,
    timezone: 'America/New_York',
    countryCode: 'US',
    sourceEpoch: 1,
  })
  return { organizationId, propertyId }
}

async function seedReply(
  db: Database,
  tenant: Readonly<{ organizationId: string; propertyId: string }>,
  reply: ReplySeed,
  options: SeedOptions = {},
): Promise<ReplyLibraryRetirementScope> {
  const reviewId = randomUUID()
  await db.insert(reviews).values({
    id: reviewId,
    ...tenant,
    platform: 'google',
    firstFetchedAt: NOW,
    sourceEpoch: 1,
    sourceRevision: 1,
    analysisSequence: 0,
    ...(options.reviewState
      ? { sourceContentState: options.reviewState, sourceContentErasedAt: NOW }
      : {}),
  })
  if (options.source !== false) {
    await db.insert(reviewSourceContents).values({
      reviewId,
      ...tenant,
      platform: 'google',
      externalId: `library-retirement-${reviewId}`,
      externalLocationId: 'locations/library-retirement',
      rating: 5,
      reviewedAt: NOW,
      firstFetchedAt: NOW,
      lastFetchedAt: NOW,
      contentExpiresAt: new Date(NOW.getTime() + 30 * 24 * 60 * 60_000),
      sourceEpoch: 1,
      sourceRevision: 1,
      aiSourceByteLength: 20,
      aiSourceDigest: 'e'.repeat(64),
    })
  }
  const [row] = await db
    .insert(replies)
    .values({
      organizationId: tenant.organizationId,
      reviewId,
      text: 'Thank you for staying with us.',
      status: 'draft',
      source: 'internal',
      ...BUILTIN_TUPLE,
      ...reply,
    })
    .returning({
      id: replies.id,
      stateRevision: replies.stateRevision,
      publicationCycle: replies.publicationCycle,
    })
  if (!row) throw new Error('The reply was not seeded')
  return {
    ...tenant,
    reviewId,
    replyId: row.id,
    stateRevision: row.stateRevision,
    publicationCycle: row.publicationCycle,
  }
}

async function seedTemplate(
  db: Database,
  tenant: Readonly<{ organizationId: string }>,
  template: Partial<typeof replyTemplates.$inferInsert>,
): Promise<string> {
  const [row] = await db
    .insert(replyTemplates)
    .values({
      organizationId: tenant.organizationId,
      createdBy: 'library-retirement',
      updatedBy: 'library-retirement',
      ...template,
    })
    .returning({ id: replyTemplates.id })
  if (!row) throw new Error('The template was not seeded')
  return row.id
}

async function withLegacyRows<T>(
  seed: (db: Database) => Promise<T>,
  check: (db: Database, seeded: T) => Promise<void>,
): Promise<void> {
  const { db, rollBack } = await holdTransaction()
  try {
    const seeded = await seed(db)
    await check(db, seeded)
  } finally {
    await rollBack()
  }
}

const retire = (db: Database, scope: ReplyLibraryRetirementScope) =>
  db.transaction((tx) => replyScopeEffects.retireLegacyLibraryLinks(tx, scope))

const CLEARED = {
  templateLayer: null,
  templateRef: null,
  templateRevision: null,
  templateWordingKey: null,
  voiceDigest: null,
  voiceChoices: null,
}

describe('retireLegacyLibraryLinks', () => {
  it('clears only the layered tuple and its voice fields, leaving content and both counters', async () => {
    await withLegacyRows(
      async (db) => {
        const tenant = await seedTenant(db)
        return {
          draft: await seedReply(db, tenant, {}),
          published: await seedReply(db, tenant, {
            status: 'published',
            publicationState: 'published',
            approvedBy: 'manager',
            approvedAt: NOW,
            publishedAt: NOW,
          }),
        }
      },
      async (db, { draft, published }) => {
        for (const scope of [draft, published]) {
          const facts = await replyFacts(db, scope.replyId)
          const revision = await reviewRevision(db, scope.reviewId)
          const [source] = await db
            .select()
            .from(reviewSourceContents)
            .where(eq(reviewSourceContents.reviewId, scope.reviewId))

          await expect(retire(db, scope)).resolves.toBe('changed')

          expect(await libraryFields(db, scope.replyId)).toEqual(CLEARED)
          expect(await replyFacts(db, scope.replyId)).toEqual(facts)
          expect(await reviewRevision(db, scope.reviewId)).toBe(revision)
          expect(
            await db
              .select()
              .from(reviewSourceContents)
              .where(eq(reviewSourceContents.reviewId, scope.reviewId)),
          ).toEqual([source])

          await expect(retire(db, scope)).resolves.toBe('already_clear')
          expect(await replyFacts(db, scope.replyId)).toEqual(facts)
          expect(await reviewRevision(db, scope.reviewId)).toBe(revision)
        }
      },
    )
  })

  it('retires account and property tuples only when the library owns their reference', async () => {
    await withLegacyRows(
      async (db) => {
        const tenant = await seedTenant(db)
        const other = await seedTenant(db)
        const account = await seedTemplate(db, tenant, {})
        const base = await seedTemplate(db, tenant, {})
        await seedTemplate(db, tenant, {
          propertyId: tenant.propertyId,
          basedOnTemplateId: base,
        })
        const builtinCopy = await seedTemplate(db, tenant, {
          propertyId: tenant.propertyId,
          builtinKey: 'P-GEN',
        })
        const propertyOwn = await seedTemplate(db, tenant, {
          propertyId: tenant.propertyId,
        })
        const foreign = await seedTemplate(db, other, {})
        const tuple = (layer: 'builtin' | 'account' | 'property', ref: string) => ({
          templateLayer: layer,
          templateRef: ref,
        })
        return {
          owned: [
            await seedReply(db, tenant, tuple('account', `template:${account}`)),
            await seedReply(db, tenant, tuple('property', 'builtin:P-GEN')),
            await seedReply(db, tenant, tuple('property', `template:${base}`)),
            await seedReply(db, tenant, tuple('property', `template:${propertyOwn}`)),
          ],
          unowned: [
            // An orphan: no template of this organisation has the reference.
            await seedReply(db, tenant, tuple('account', `template:${randomUUID()}`)),
            // Another organisation's template.
            await seedReply(db, tenant, tuple('account', `template:${foreign}`)),
            // An account template the property never customised.
            await seedReply(db, tenant, tuple('property', `template:${account}`)),
            // A built-in customisation is referenced by its key, never its ID.
            await seedReply(db, tenant, tuple('property', `template:${builtinCopy}`)),
            // No property customisation of this built-in.
            await seedReply(db, tenant, tuple('property', 'builtin:RO4')),
            // A built-in layer must name a built-in.
            await seedReply(db, tenant, tuple('builtin', `template:${account}`)),
          ],
        }
      },
      async (db, { owned, unowned }) => {
        for (const scope of owned) {
          await expect(retire(db, scope)).resolves.toBe('changed')
          expect(await libraryFields(db, scope.replyId)).toEqual(CLEARED)
        }
        for (const scope of unowned) {
          const before = await libraryFields(db, scope.replyId)
          await expect(retire(db, scope)).resolves.toBe('blocked')
          expect(await libraryFields(db, scope.replyId)).toEqual(before)
        }
      },
    )
  })

  it('never infers ownership from a voice digest alone', async () => {
    await withLegacyRows(
      async (db) =>
        seedReply(db, await seedTenant(db), {
          templateLayer: null,
          templateRef: null,
          templateRevision: null,
          templateWordingKey: null,
        }),
      async (db, scope) => {
        await expect(retire(db, scope)).resolves.toBe('already_clear')
        expect(await libraryFields(db, scope.replyId)).toMatchObject({
          voiceDigest: DIGEST,
          voiceChoices: CHOICES,
        })
      },
    )
  })

  it('reports a stale state revision or publication cycle without writing', async () => {
    await withLegacyRows(
      async (db) => seedReply(db, await seedTenant(db), {}),
      async (db, scope) => {
        const before = await libraryFields(db, scope.replyId)
        for (const stale of [
          { ...scope, stateRevision: scope.stateRevision + 1 },
          { ...scope, publicationCycle: scope.publicationCycle + 1 },
        ]) {
          await expect(retire(db, stale)).resolves.toBe('stale')
        }
        expect(await libraryFields(db, scope.replyId)).toEqual(before)

        // A material edit moves the reply past the caller's expected revision.
        await db
          .update(replies)
          .set({ text: 'Edited after selection.' })
          .where(eq(replies.id, scope.replyId))
        await expect(retire(db, scope)).resolves.toBe('stale')
        await expect(
          retire(db, { ...scope, stateRevision: scope.stateRevision + 1 }),
        ).resolves.toBe('changed')
      },
    )
  })

  it('leaves a reply under an active organisation hold and retires it once released', async () => {
    await withLegacyRows(
      async (db) => {
        const scope = await seedReply(db, await seedTenant(db), {})
        const holdId = randomUUID()
        await db.execute(sql`
          INSERT INTO operational_action_history_legal_holds
            (id, organization_id, reason_code, protects_from, placed_at, placed_by_actor_id)
          VALUES (${holdId}, ${scope.organizationId}, 'litigation', ${NOW}, ${NOW}, 'operator')
        `)
        return { scope, holdId }
      },
      async (db, { scope, holdId }) => {
        const before = await libraryFields(db, scope.replyId)
        await expect(retire(db, scope)).resolves.toBe('held')
        expect(await libraryFields(db, scope.replyId)).toEqual(before)

        await db.execute(sql`
          UPDATE operational_action_history_legal_holds
          SET released_at = now(), released_by_actor_id = 'operator',
              release_reason_code = 'released'
          WHERE id = ${holdId}
        `)
        await expect(retire(db, scope)).resolves.toBe('changed')
      },
    )
  })

  it('blocks approval and publication dependencies', async () => {
    await withLegacyRows(
      async (db) => {
        const tenant = await seedTenant(db)
        return [
          await seedReply(db, tenant, {
            status: 'pending_approval',
            submittedBy: 'author',
          }),
          await seedReply(db, tenant, {
            status: 'approved',
            approvedBy: 'manager',
            approvedAt: NOW,
          }),
          await seedReply(db, tenant, {
            status: 'published',
            publicationState: 'ambiguous',
            publicationLastErrorClass: 'ambiguous',
            reconcileDueAt: NOW,
          }),
        ]
      },
      async (db, scopes) => {
        for (const scope of scopes) {
          const before = await libraryFields(db, scope.replyId)
          const facts = await replyFacts(db, scope.replyId)
          await expect(retire(db, scope)).resolves.toBe('blocked')
          expect(await libraryFields(db, scope.replyId)).toEqual(before)
          expect(await replyFacts(db, scope.replyId)).toEqual(facts)
        }
      },
    )
  })

  it('blocks an unknown or mismatched scope and a reply it cannot own', async () => {
    await withLegacyRows(
      async (db) => {
        const tenant = await seedTenant(db)
        const other = await seedTenant(db)
        return {
          scope: await seedReply(db, tenant, {}),
          otherScope: await seedReply(db, other, {}),
          mirror: await seedReply(db, tenant, {
            source: 'google_sync',
            status: 'published',
          }),
        }
      },
      async (db, { scope, otherScope, mirror }) => {
        const before = await libraryFields(db, scope.replyId)
        for (const unknown of [
          { ...scope, propertyId: otherScope.propertyId },
          { ...scope, organizationId: otherScope.organizationId },
          { ...scope, reviewId: otherScope.reviewId },
          { ...scope, replyId: randomUUID() },
          { ...scope, reviewId: randomUUID() },
          { ...scope, propertyId: 'not-a-uuid' },
          { ...scope, stateRevision: 1.5 },
          { ...scope, publicationCycle: -1 },
        ]) {
          await expect(retire(db, unknown)).resolves.toBe('blocked')
        }
        expect(await libraryFields(db, scope.replyId)).toEqual(before)
        await expect(retire(db, mirror)).resolves.toBe('blocked')
      },
    )
  })

  it('blocks a malformed tuple', async () => {
    await withLegacyRows(
      async (db) => {
        await db.execute(
          sql`ALTER TABLE replies DROP CONSTRAINT replies_layered_template_provenance_valid`,
        )
        const tenant = await seedTenant(db)
        return [
          await seedReply(db, tenant, {
            templateLayer: null,
            templateRevision: null,
            templateWordingKey: null,
          }),
          await seedReply(db, tenant, { templateWordingKey: null }),
          await seedReply(db, tenant, { templateLayer: 'shared' }),
          await seedReply(db, tenant, { templateRevision: 0 }),
        ]
      },
      async (db, scopes) => {
        for (const scope of scopes) {
          const before = await libraryFields(db, scope.replyId)
          await expect(retire(db, scope)).resolves.toBe('blocked')
          expect(await libraryFields(db, scope.replyId)).toEqual(before)
        }
      },
    )
  })

  it('retires a reply whose source has expired or is gone', async () => {
    await withLegacyRows(
      async (db) =>
        seedReply(
          db,
          await seedTenant(db),
          {},
          { source: false, reviewState: 'source_expired' },
        ),
      async (db, scope) => {
        await expect(retire(db, scope)).resolves.toBe('changed')
        expect(await libraryFields(db, scope.replyId)).toEqual(CLEARED)
      },
    )
  })

  it('rolls the row back when the guarded statement changes a counter', async () => {
    await withLegacyRows(
      async (db) => {
        const scope = await seedReply(db, await seedTenant(db), {})
        // A rogue trigger that edits the text alongside metadata retirement.
        await db.execute(sql`
          CREATE FUNCTION public.library_retirement_rogue_v0() RETURNS trigger
          LANGUAGE plpgsql AS $$ BEGIN
            IF OLD.template_ref IS NOT NULL AND NEW.template_ref IS NULL THEN
              NEW.text := NEW.text || '!';
            END IF;
            RETURN NEW;
          END $$`)
        await db.execute(sql`
          CREATE TRIGGER aa_library_retirement_rogue BEFORE UPDATE ON replies
          FOR EACH ROW EXECUTE FUNCTION public.library_retirement_rogue_v0()`)
        return scope
      },
      async (db, scope) => {
        const before = await libraryFields(db, scope.replyId)
        const facts = await replyFacts(db, scope.replyId)
        await expect(retire(db, scope)).rejects.toThrow(
          'Library retirement changed more than its links',
        )
        expect(await libraryFields(db, scope.replyId)).toEqual(before)
        expect(await replyFacts(db, scope.replyId)).toEqual(facts)
      },
    )
  })
})
