// Portal command store — the publication writes: the rows of a snapshot and its
// activation, the check that a snapshot says what the committed working copy
// says, and "publish changes while live" (republish). Split out of
// portal-command-store.ts (round 4 F9), which keeps publish, rollback and
// deactivate inside `updatePortal` because those are Portal state changes.
//
// Republish is not one: the Portal stays Published, so it has its own command
// instead of a mutation kind on `updatePortal`. It takes the same locks in the
// same order as publishing (ADR 0060: the Property publication fence first,
// then the Portal row). Neither locks a table.

import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '#/shared/db'
import { properties } from '#/shared/db/schema/property.schema'
import {
  portalPublicationActivations,
  portalPublicationSnapshots,
} from '#/shared/db/schema'
import { insertOutboxRow, type Tx } from '#/shared/outbox/commit'
import { trace } from '#/shared/observability/trace'
import { unbrand } from '#/shared/domain/ids'
import type {
  PortalCommandStore,
  RepublishPortalCommand,
} from './portal-command-store-port.server'
import type {
  PortalPublicationActivation,
  PortalPublicationSnapshot,
  VerifiedPublicationDestination,
} from '../domain/portal-publication-snapshot'
import { portalError } from '../domain/errors'
import {
  destinationMatchesSnapshot,
  staffCopyMatchesSource,
  workingCopyMatchesSnapshot,
} from './portal-working-copy-match.server'
import { verifiedPublicationDestination } from './portal-publication-readiness.server'
import { verifyPortalPublicationSnapshot } from './portal-publication-snapshot.server'
import { snapshotMirrorColumns } from './portal-publication-snapshot-mapper.server'
import {
  assertRevisionAdvances,
  casPortalRow,
  isFactAt,
  sameInstant,
} from './portal-command-guards.server'
import { lockPublicationRows } from './portal-publication-serialization.server'
import { resolvePortalPendingContentChanges } from './portal-pending-content-changes.server'
import { readPortalWorkingCopy } from './portal-working-copy-reader.server'
import { readLiveRecord } from './portal-publication-repository.server'

export type PortalPublicationCommandStore = Pick<PortalCommandStore, 'republishPortal'>

/** The Portal a publication write is about. Every command that publishes carries it. */
type PublicationScope = Pick<
  RepublishPortalCommand,
  'organizationId' | 'propertyId' | 'portalId'
>

export function snapshotToRow(snapshot: PortalPublicationSnapshot) {
  return {
    id: snapshot.id,
    organizationId: snapshot.organizationId,
    propertyId: snapshot.propertyId,
    portalId: snapshot.portalId,
    version: snapshot.version,
    configurationDigest: snapshot.configurationDigest,
    configuration: snapshot.configuration,
    guestLocale: snapshot.configuration.guestLocale,
    languagePackVersion: snapshot.configuration.languagePackVersion,
    ...snapshotMirrorColumns(snapshot.configuration),
    privateFeedbackThreshold:
      snapshot.configuration.reviewGateway.privateFeedbackThreshold,
    destinationUri: snapshot.destinationUri,
    destinationRetrievedAt: snapshot.destinationRetrievedAt,
    destinationSourceEpoch: snapshot.destinationSourceEpoch,
    destinationProfileVersion: snapshot.destinationProfileVersion,
    createdBy: snapshot.createdBy,
    createdAt: snapshot.createdAt,
  } satisfies typeof portalPublicationSnapshots.$inferInsert
}

export function activationToRow(activation: PortalPublicationActivation) {
  return {
    id: activation.id,
    organizationId: activation.organizationId,
    propertyId: activation.propertyId,
    portalId: activation.portalId,
    snapshotId: activation.snapshotId,
    activationSequence: activation.activationSequence,
    kind: activation.kind,
    activatedBy: activation.activatedBy,
    activatedAt: activation.activatedAt,
    deactivatedAt: activation.deactivatedAt,
    deactivationReason: activation.deactivationReason,
  } satisfies typeof portalPublicationActivations.$inferInsert
}

/** Closes the Portal's live activation, if it has one, and says how many it closed. */
export async function closeActivePublication(
  tx: Tx,
  command: PublicationScope & Readonly<{ occurredAt: Date }>,
  reason: 'disabled' | 'archived' | 'replaced',
): Promise<number> {
  const closed = await tx
    .update(portalPublicationActivations)
    .set({
      deactivatedAt: command.occurredAt,
      deactivationReason: reason,
    })
    .where(
      and(
        eq(portalPublicationActivations.organizationId, unbrand(command.organizationId)),
        eq(portalPublicationActivations.propertyId, unbrand(command.propertyId)),
        eq(portalPublicationActivations.portalId, unbrand(command.portalId)),
        isNull(portalPublicationActivations.deactivatedAt),
      ),
    )
    .returning({ id: portalPublicationActivations.id })
  return closed.length
}

// A staff copy can inherit a Property change made after copying. Hold its
// source still alongside the Property until the copy's activation commits.
async function assertReviewedStaffSource(
  tx: Tx,
  { organizationId, propertyId }: PublicationScope,
  portalId: string,
  destination: VerifiedPublicationDestination,
  initialCopy: PortalPublicationSnapshot | undefined,
) {
  const source = await readLiveRecord(tx, organizationId, portalId)
  const working =
    source && (await readPortalWorkingCopy(tx, { organizationId, propertyId, portalId }))
  if (
    !source ||
    !working ||
    !destinationMatchesSnapshot(destination, source.snapshot) ||
    !workingCopyMatchesSnapshot(working, source.snapshot)
  ) {
    throw portalError(
      'source_has_unpublished_changes',
      'Review and publish the source Portal before retrying staff setup',
    )
  }
  if (initialCopy && !staffCopyMatchesSource(working, initialCopy)) {
    throw portalError(
      'personal_portal_review_required',
      'Review and publish the personal portal before retrying staff setup',
    )
  }
}

export async function lockedPublicationDestination(
  tx: Tx,
  scope: Pick<PublicationScope, 'organizationId' | 'propertyId'>,
) {
  // Google binding writes lock the Property row, independent of the Portal
  // publication lock. Hold it through activation or copying the reviewed source.
  const [binding] = await tx
    .select({
      uri: properties.googleReviewUri,
      retrievedAt: properties.googleReviewDestinationRetrievedAt,
      sourceEpoch: properties.googleReviewDestinationSourceEpoch,
      profileVersion: properties.googleReviewDestinationProfileVersion,
    })
    .from(properties)
    .where(
      and(
        eq(properties.organizationId, unbrand(scope.organizationId)),
        eq(properties.id, unbrand(scope.propertyId)),
        isNull(properties.deletedAt),
        eq(properties.lifecycleState, 'active'),
        eq(properties.googleReviewDestinationState, 'verified'),
      ),
    )
    .for('share')
  return binding && verifiedPublicationDestination({ state: 'verified', ...binding })
}

/**
 * The snapshot about to be inserted must say exactly what the committed working
 * rows say. The rows are read by the same reader that built the snapshot, so a
 * difference means content moved between the read and this commit.
 */
export async function assertSnapshotMatchesCommittedWorkingCopy(
  tx: Tx,
  scope: PublicationScope,
  snapshot: PortalPublicationSnapshot,
): Promise<VerifiedPublicationDestination> {
  const destination = await lockedPublicationDestination(tx, scope)
  if (!destination || !destinationMatchesSnapshot(destination, snapshot)) {
    throw portalError(
      'revision_conflict',
      'The Google review destination changed during publication',
    )
  }
  const committed = await readPortalWorkingCopy(tx, {
    organizationId: unbrand(scope.organizationId),
    propertyId: unbrand(scope.propertyId),
    portalId: unbrand(scope.portalId),
  })
  if (!committed) {
    throw portalError(
      'publication_snapshot_unavailable',
      'Portal working copy disappeared while its publication snapshot was being committed',
    )
  }
  if (!workingCopyMatchesSnapshot(committed, snapshot)) {
    throw portalError(
      'revision_conflict',
      'Portal content changed while the publication snapshot was being committed',
    )
  }
  return destination
}

/**
 * Under the Portal row lock: the snapshot must say what the committed working
 * rows say, the live activation (`expectedClosed` of them) is replaced by the
 * new one, and the pending changes the snapshot covers are resolved.
 */
export async function writeActivatedSnapshot(
  tx: Tx,
  command: PublicationScope & Readonly<{ occurredAt: Date }>,
  publication: Readonly<{
    snapshot: PortalPublicationSnapshot
    activation: PortalPublicationActivation
    sourcePortalId?: string
  }>,
  expectation: Readonly<{ expectedClosed: 0 | 1; conflictMessage: string }>,
): Promise<void> {
  const { snapshot, activation } = publication
  const destination = await assertSnapshotMatchesCommittedWorkingCopy(
    tx,
    command,
    snapshot,
  )
  if (publication.sourcePortalId !== undefined) {
    await assertReviewedStaffSource(
      tx,
      command,
      publication.sourcePortalId,
      destination,
      expectation.expectedClosed === 0 ? snapshot : undefined,
    )
  }
  const closed = await closeActivePublication(tx, command, 'replaced')
  if (closed !== expectation.expectedClosed) {
    throw portalError('revision_conflict', expectation.conflictMessage)
  }
  await tx.insert(portalPublicationSnapshots).values(snapshotToRow(snapshot))
  await tx.insert(portalPublicationActivations).values(activationToRow(activation))
  await resolvePortalPendingContentChanges(tx, {
    organizationId: unbrand(command.organizationId),
    propertyId: unbrand(command.propertyId),
    portalId: unbrand(command.portalId),
    snapshotId: snapshot.id,
    resolvedAt: command.occurredAt,
  })
}

/**
 * The snapshot and its activation belong to this Portal and to each other, and
 * both were made at the command's time. A go-live and a republish each add
 * their own conditions on top.
 */
export function activationMatchesSnapshotScope(
  command: PublicationScope & Readonly<{ occurredAt: Date }>,
  snapshot: PortalPublicationSnapshot,
  activation: PortalPublicationActivation,
): boolean {
  return (
    snapshot.organizationId === unbrand(command.organizationId) &&
    snapshot.propertyId === unbrand(command.propertyId) &&
    snapshot.portalId === unbrand(command.portalId) &&
    activation.organizationId === snapshot.organizationId &&
    activation.propertyId === snapshot.propertyId &&
    activation.portalId === snapshot.portalId &&
    activation.snapshotId === snapshot.id &&
    activation.deactivatedAt === null &&
    activation.deactivationReason === null &&
    activation.activatedBy === snapshot.createdBy &&
    verifyPortalPublicationSnapshot(snapshot) &&
    sameInstant(snapshot.createdAt, command.occurredAt) &&
    sameInstant(activation.activatedAt, command.occurredAt)
  )
}

/** A republish replaces an activation, so it is never the first. */
function assertRepublishActivation(command: RepublishPortalCommand): void {
  const { snapshot, activation } = command
  if (
    !activationMatchesSnapshotScope(command, snapshot, activation) ||
    activation.kind !== 'publish' ||
    activation.activationSequence < 2
  ) {
    throw portalError(
      'publication_snapshot_unavailable',
      'Republication snapshot, activation, and Portal do not share one scope',
    )
  }
}

/** Both facts name this Portal at this revision, and the publication fact quotes this snapshot. */
function assertRepublishFacts(command: RepublishPortalCommand): void {
  const { event, lifecycleEvent, snapshot } = command
  const inScope = (fact: Readonly<PublicationScope>) =>
    fact.organizationId === command.organizationId &&
    fact.propertyId === command.propertyId &&
    fact.portalId === command.portalId
  if (
    !inScope(event) ||
    event.previousPublicationState !== 'published' ||
    event.publicationState !== 'published' ||
    !isFactAt(event, command.revision, command.occurredAt) ||
    !inScope(lifecycleEvent) ||
    !isFactAt(lifecycleEvent, command.revision, command.occurredAt) ||
    lifecycleEvent.userId !== command.actorUserId ||
    String(lifecycleEvent.userId) !== snapshot.createdBy ||
    lifecycleEvent.publicationSnapshotId !== snapshot.id ||
    lifecycleEvent.publicationVersion !== snapshot.version ||
    lifecycleEvent.publicationDigest !== snapshot.configurationDigest
  ) {
    throw portalError(
      'forbidden',
      'Portal publication facts do not match the republished snapshot',
    )
  }
}

function assertRepublishCommand(command: RepublishPortalCommand): void {
  assertRepublishActivation(command)
  assertRepublishFacts(command)
  assertRevisionAdvances(command.revision, command.expectedUpdatedAt, 'Portal')
}

export const createPortalPublicationCommands = (
  db: Database,
): PortalPublicationCommandStore => ({
  republishPortal: async (command) =>
    trace('portal.commandStore.republishPortal', async () => {
      assertRepublishCommand(command)
      await db.transaction(async (tx) => {
        await lockPublicationRows(tx, command, command.sourcePortalId)
        // The Portal must be Published right now: this is a replacement, never
        // a way to take a Portal live.
        await casPortalRow(
          tx,
          command,
          { expected: command.expectedUpdatedAt, next: command.revision },
          {
            state: 'published',
            conflictMessage: 'Portal changed while its changes were being published',
          },
        )
        // The Portal row is locked, which holds its links, categories and link
        // texts still: their writers take the same row first. The comparison
        // reads the rows under it.
        await writeActivatedSnapshot(tx, command, command, {
          expectedClosed: 1,
          conflictMessage: 'Republishing requires exactly one live Portal publication',
        })
        await insertOutboxRow(tx, command.event, {
          recordedAt: command.event.occurredAt,
        })
        await insertOutboxRow(tx, command.lifecycleEvent, {
          recordedAt: command.lifecycleEvent.occurredAt,
        })
      })
    }),
})
