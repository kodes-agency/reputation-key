// Fixed Phase D histories of the reply workflow model
// (reply-workflow.model.integration.test.ts). Each history runs in its own
// held, rolled-back transaction against the real post-cutover services:
// draft delivery on two web replicas (draft-delivery.test-fixtures.ts) and
// the reviewed command store (reviewed-publication.test-fixtures.ts).
//
// A history keeps every screen it was shown, by an explicit read or an
// acknowledgement, and acts only from one of them
// (reply-workflow-commands.test-fixtures.ts). Expectations are fixed values
// checked against plain SQL (reply-workflow-evidence.test-fixtures.ts). The
// submitted and authorised guest inputs are checked apart from authorship.

import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { expect } from 'vitest'
import { replies } from '#/shared/db/schema/review.schema'
import { setup, type Case } from './draft-delivery.test-fixtures'
import { publicationFixture } from './reviewed-publication.test-fixtures'
import {
  createWorkflowCommands,
  shownPair,
  type ManagerScreen,
  type WorkflowCommands,
} from './reply-workflow-commands.test-fixtures'
import {
  expectRefused,
  factsAdded,
  readEvidence,
  type EvidenceScope,
  type Refusal,
  type WorkflowEvidence,
} from './reply-workflow-evidence.test-fixtures'

const WORDS = 'Thank you for staying with us.'
const REWORDED = 'Thank you for staying with us. We hope to welcome you back.'
const SIGNATURE = 'Maya'
const SIGNED = `${WORDS}\n\n${SIGNATURE}`
const ENGLISH = 'en-Latn'

type HistoryKit = Readonly<{
  f: Case
  cmd: WorkflowCommands
  evidence: () => Promise<WorkflowEvidence>
  refused: (label: string, attempt: () => Promise<unknown>) => Promise<Refusal>
}>

export type PublicationHistory = Readonly<{
  name: string
  run: (kit: HistoryKit) => Promise<void>
}>

function accepted<T>(value: T | null, label: string): T {
  if (value === null) throw Error(`${label}: expected the command to be accepted`)
  return value
}

const revisionOf = (screen: ManagerScreen) => shownPair(screen)?.stateRevision ?? 0

/** Stand-in for the detail check finding the signature retired: the block
 * is flagged on the stored draft, which no manager screen has seen yet. */
async function flagSignature(f: Case, screen: ManagerScreen, text: string) {
  const start = text.lastIndexOf(SIGNATURE)
  await f.db
    .update(replies)
    .set({
      detailBlocks: [
        {
          id: randomUUID(),
          kind: 'signer',
          source: null,
          attachedLanguageTag: ENGLISH,
          state: 'needs_review',
          ambiguous: false,
          ranges: [{ start, end: start + SIGNATURE.length }],
        },
      ],
    })
    .where(eq(replies.id, shownPair(screen)!.id))
}

async function rejectedTextReopened({ cmd, evidence, refused }: HistoryKit) {
  const blank = await cmd.read()
  expect(blank.reply).toBeNull()
  const first = await cmd.save(blank, WORDS)
  expect(first.ack.predecessor).toBe('absent')
  const pending = accepted(await cmd.submit(first.screen), 'submit')
  await refused('submit again from the draft screen', () => cmd.submit(first.screen))
  const rejected = accepted(await cmd.reject(pending), 'reject')
  await refused('confirm from the pending screen', () => cmd.approve(pending))
  await refused('submit the rejected screen', () => cmd.submit(rejected))

  const beforeReopen = await evidence()
  const reopened = await cmd.save(rejected, WORDS)
  const afterReopen = await evidence()
  expect(reopened.ack).toMatchObject({ predecessor: 'unchanged', restoreReceipt: null })
  expect(afterReopen.reply).toMatchObject({
    status: 'draft',
    text: WORDS,
    stateRevision: revisionOf(rejected) + 1,
    originKind: beforeReopen.reply!.originKind,
    authorship: beforeReopen.reply!.authorship,
    aiGenerated: false,
    rejectedBy: null,
    rejectionReason: null,
    submittedInputVersion: null,
  })
  // A lost acknowledgement: the replay names the rejected revision again.
  await refused('replay the reopen', () => cmd.save(rejected, WORDS))
  await refused('submit the rejected screen after the reopen', () => cmd.submit(rejected))

  const noOp = await cmd.save(reopened.screen, ` ${WORDS} `)
  expect(noOp.ack.predecessor).toBe('unchanged')
  expect(revisionOf(noOp.screen)).toBe(revisionOf(reopened.screen))
  expect(await evidence()).toEqual(afterReopen)

  const edited = await cmd.save(noOp.screen, REWORDED)
  expect(edited.ack).toMatchObject({
    predecessor: 'saved',
    restoreReceipt: expect.any(String),
  })
  expect((await evidence()).reply).toMatchObject({
    text: REWORDED,
    stateRevision: revisionOf(reopened.screen) + 1,
    originKind: 'manual',
    authorship: 'human',
  })
  await refused('submit the reopened screen after the edit', () =>
    cmd.submit(reopened.screen),
  )
  const resubmitted = accepted(await cmd.submit(edited.screen), 'resubmit')
  expect((await evidence()).reply?.submittedInputVersion).toBe(blank.inputVersion)
  const approved = accepted(await cmd.approve(resubmitted), 'approve')
  const end = await evidence()
  expect(end.reply).toMatchObject({
    status: 'approved',
    text: REWORDED,
    submittedInputVersion: null,
    publicationCycle: 1,
  })
  expect(end.authorizations).toMatchObject([
    {
      publicationCycle: 1,
      reviewedInputVersion: blank.inputVersion,
      replyStateRevision: revisionOf(approved),
    },
  ])
  expect(end.attempts).toEqual([])
  expect(end.facts).toMatchObject({
    'review.reply.submitted': 2,
    'review.reply.rejected': 1,
    'review.reply.approved': 1,
  })
}

async function guestEditWhilePending({ f, cmd, evidence, refused }: HistoryKit) {
  const draft = await cmd.save(await cmd.read(), WORDS)
  // The approver's screen, captured before the guest edits the review.
  const held = accepted(await cmd.submit(draft.screen), 'submit')
  await f.source({ rating: 3 })
  const edited = (await evidence()).liveInputVersion
  expect(edited).not.toBe(held.inputVersion)
  await refused('confirm from the held screen', () => cmd.approve(held))
  await refused('read actions for the held guest input', () => cmd.action(held))
  await refused('return from the held screen', () => cmd.returnForReview(held))

  const current = await cmd.read()
  expect(current.inputVersion).toBe(edited)
  expect(shownPair(current)).toEqual(shownPair(held))
  expect(await cmd.action(current)).toMatchObject({
    decision: { kind: 'return', cause: 'source_changed' },
  })
  await refused('confirm from the current screen', () => cmd.approve(current))

  const before = await evidence()
  const returned = await cmd.returnForReview(current)
  const after = await evidence()
  expect(after.reply).toMatchObject({
    status: 'draft',
    text: WORDS,
    stateRevision: revisionOf(current) + 1,
    submittedInputVersion: null,
    publicationCycle: 0,
    publicationState: null,
  })
  expect(factsAdded(before, after)).toEqual({ 'review.reply.publication_cancelled': 1 })
  expect(after.authorizations).toEqual([])
  await refused('return the same screen twice', () => cmd.returnForReview(current))

  const resubmitted = accepted(await cmd.submit(returned.screen), 'resubmit')
  expect((await evidence()).reply?.submittedInputVersion).toBe(edited)
  accepted(await cmd.approve(resubmitted), 'approve')
  expect((await evidence()).authorizations).toMatchObject([
    { publicationCycle: 1, reviewedInputVersion: edited },
  ])
}

async function failedPublication({ f, cmd, evidence, refused }: HistoryKit) {
  const draft = await cmd.save(await cmd.read(), WORDS)
  const reviewed = draft.screen.inputVersion
  const approved = accepted(
    await cmd.approve(accepted(await cmd.submit(draft.screen), 'submit')),
    'approve',
  )
  accepted(
    await cmd.worker.fail(accepted(await cmd.worker.claim(approved), 'claim')),
    'fail',
  )
  const failed = await cmd.read()
  expect(failed.reply).toMatchObject({
    status: 'publish_failed',
    publicationState: 'terminal',
    publicationCycle: 1,
  })
  await refused('retry from the approved screen', () => cmd.retry(approved))
  const retried = accepted(await cmd.retry(failed), 'retry')
  await refused('replay the successful retry', () => cmd.retry(failed))
  expect((await evidence()).authorizations).toMatchObject([
    { publicationCycle: 1, reviewedInputVersion: reviewed },
    { publicationCycle: 2, reviewedInputVersion: reviewed },
  ])

  accepted(
    await cmd.worker.fail(accepted(await cmd.worker.claim(retried), 'claim')),
    'fail',
  )
  const failedAgain = await cmd.read()
  await f.source({ rating: 3 })
  const { attempts, liveInputVersion: edited } = await evidence()
  expect(attempts).toMatchObject([
    { publicationCycle: 1, attemptNumber: 1, outcome: 'retryable_failure' },
    { publicationCycle: 2, attemptNumber: 1, outcome: 'retryable_failure' },
  ])
  await refused('retry from the held failure', () => cmd.retry(failedAgain))
  await refused('return from the held failure', () => cmd.returnForReview(failedAgain))
  const current = await cmd.read()
  await refused('retry from the current screen', () => cmd.retry(current))
  expect(await cmd.action(current)).toMatchObject({
    decision: { kind: 'return', cause: 'source_changed' },
  })

  const returned = await cmd.returnForReview(current)
  const after = await evidence()
  expect(after.reply).toMatchObject({
    status: 'draft',
    text: WORDS,
    publicationState: 'cancelled',
    publicationCycle: 2,
    stateRevision: revisionOf(current) + 1,
  })
  expect(after.attempts).toEqual(attempts)
  expect(after.authorizations).toHaveLength(2)
  await refused('retry the returned draft', () => cmd.retry(returned.screen))

  const resubmitted = accepted(await cmd.submit(returned.screen), 'resubmit')
  accepted(await cmd.approve(resubmitted), 'approve')
  const end = await evidence()
  expect(end.authorizations.map((row) => row.reviewedInputVersion)).toEqual([
    reviewed,
    reviewed,
    edited,
  ])
  expect(end.attempts).toEqual(attempts)
}

async function undoAroundDetailRepair({ f, cmd, evidence, refused }: HistoryKit) {
  const first = await cmd.save(await cmd.read(), WORDS, ENGLISH)
  const signed = await cmd.save(first.screen, SIGNED, ENGLISH)
  const receipt = signed.ack.restoreReceipt
  if (!receipt) throw Error('Expected a restore receipt for the replaced draft')
  const undone = await cmd.restore(signed.screen, WORDS, receipt)
  expect(revisionOf(undone.screen)).toBe(revisionOf(signed.screen) + 1)
  expect((await evidence()).reply).toMatchObject({
    text: WORDS,
    originKind: 'manual',
    replyLanguageTag: ENGLISH,
    detailStates: [],
  })
  await refused('replay the Undo', () => cmd.restore(signed.screen, WORDS, receipt))

  const resigned = await cmd.save(undone.screen, SIGNED, ENGLISH)
  await flagSignature(f, resigned.screen, SIGNED)
  // Persisting a signature warning advances the revision. An older
  // restoration receipt must never erase the newly attached warning.
  await refused('Undo over a new warning', () =>
    cmd.restore(resigned.screen, WORDS, resigned.ack.restoreReceipt!),
  )
  const flagged = await cmd.read()
  expect(shownPair(flagged)).toEqual({
    id: shownPair(resigned.screen)!.id,
    stateRevision: revisionOf(resigned.screen) + 1,
  })
  await refused('submit with an unresolved signature', () => cmd.submit(flagged))

  const wording = SIGNED.replace('Thank you', 'Many thanks')
  const edited = await cmd.save(flagged, wording, ENGLISH)
  const warning = edited.ack.reply.warnings[0]?.parts[0]
  if (!warning) throw Error('A body edit cleared an unresolved signature')
  expect((await evidence()).reply?.detailStates).toEqual(['needs_review'])
  // Before the repair: the predecessor's warning has no confirmed source left
  // to restore, so Undo shows nothing new and writes nothing.
  await refused('Undo before the repair', () =>
    cmd.restore(edited.screen, SIGNED, edited.ack.restoreReceipt!),
  )

  const decisions = [{ blockId: warning.blockId, action: 'remove' as const }]
  const beforePreview = await evidence()
  const preview = await cmd.previewDetails(edited.screen, decisions)
  const repairedText = wording.replace(`\n\n${SIGNATURE}`, '')
  expect(preview).toMatchObject({ outcome: 'text', resultText: repairedText })
  expect(await evidence()).toEqual(beforePreview)
  const requestKey = randomUUID()
  const repair = await cmd.resolveDetails(edited.screen, decisions, preview, requestKey)
  if (repair.status !== 'saved') throw Error('Expected the repaired draft')
  expect(repair).toMatchObject({
    restoreReceipt: null,
    reply: { text: repairedText, origin: 'manual', warnings: [] },
  })
  const repaired = await cmd.acknowledged(edited.screen, repair.reply)
  expect(revisionOf(repaired)).toBe(revisionOf(edited.screen) + 1)
  expect((await evidence()).reply).toMatchObject({ text: repairedText, detailStates: [] })
  await refused('replay the repair', () =>
    cmd.resolveDetails(edited.screen, decisions, preview, requestKey),
  )
  await refused('Undo after the repair', () =>
    cmd.restore(repaired, SIGNED, edited.ack.restoreReceipt!),
  )
  accepted(await cmd.submit(repaired), 'submit the repaired draft')
  expect((await evidence()).reply).toMatchObject({
    status: 'pending_approval',
    text: repairedText,
    submittedInputVersion: repaired.inputVersion,
  })
}

async function publishedEdit({ f, cmd, evidence, refused }: HistoryKit) {
  const draft = await cmd.save(await cmd.read(), WORDS)
  await cmd.seedLegacyPublication(draft.screen)
  const published = await cmd.read()
  expect(published.reply).toMatchObject({ status: 'published', publicationCycle: 0 })
  await refused('review changes from the draft screen', () =>
    cmd.previewEdit(draft.screen, REWORDED),
  )
  const before = await evidence()
  const { commit } = await cmd.previewEdit(published, REWORDED)
  expect(commit).toMatchObject({
    removals: [],
    reviewedResult: REWORDED,
    observedCycle: 0,
    expectedInputVersion: published.inputVersion,
    expectedReply: shownPair(published),
  })
  expect(await evidence()).toEqual(before)

  await f.source({ rating: 3 })
  await refused('confirm with the guest input shown before the edit', () =>
    cmd.commitEdit(published, commit),
  )
  const current = await cmd.read()
  expect(shownPair(current)).toEqual(shownPair(published))
  const { commit: confirmed } = await cmd.previewEdit(current, REWORDED)
  const republished = accepted(await cmd.commitEdit(current, confirmed), 'edit')
  const after = await evidence()
  expect(after.reply).toMatchObject({
    status: 'approved',
    text: REWORDED,
    originKind: 'manual',
    publicationCycle: 1,
    publicationState: 'authorized',
  })
  expect(after.authorizations).toMatchObject([
    {
      publicationCycle: 1,
      reviewedInputVersion: current.inputVersion,
      replyStateRevision: revisionOf(republished),
    },
  ])
  expect(factsAdded(before, after)).toMatchObject({
    'review.reply.updated': 1,
    'review.reply.publication_requested': 1,
  })
  await refused('repeat the confirmed edit', () => cmd.commitEdit(current, confirmed))
  accepted(await cmd.worker.claim(republished), 'claim')
  expect((await evidence()).attempts).toMatchObject([
    { publicationCycle: 1, attemptNumber: 1 },
  ])
}

async function replacedBeforeSubmit({ f, cmd, evidence, refused }: HistoryKit) {
  const a = await cmd.save(await cmd.read(), WORDS)
  const b = await cmd.save(await cmd.read(), REWORDED)
  expect(revisionOf(b.screen)).toBe(revisionOf(a.screen) + 1)
  await refused('A submits the revision B replaced', () => cmd.submit(a.screen))
  await refused('A saves over B from its acknowledgement', () =>
    cmd.save(a.screen, 'Thank you!'),
  )
  const aRead = await cmd.read()
  expect(aRead.reply?.text).toBe(REWORDED)
  // The pair holds still; only the guest input changes.
  await f.source({ rating: 4 })
  await refused('submit the current pair with the earlier guest input', () =>
    cmd.submit(aRead),
  )
  const aLatest = await cmd.read()
  expect(shownPair(aLatest)).toEqual(shownPair(aRead))
  expect(aLatest.inputVersion).not.toBe(aRead.inputVersion)
  accepted(await cmd.submit(aLatest), 'submit')
  expect((await evidence()).reply).toMatchObject({
    status: 'pending_approval',
    text: REWORDED,
    submittedInputVersion: aLatest.inputVersion,
  })
}

export const PUBLICATION_HISTORIES: readonly PublicationHistory[] = [
  {
    name: 'rejected text: stale submit, no-op reopen, lost replay, second edit, confirmation',
    run: rejectedTextReopened,
  },
  {
    name: 'guest edit under a pending reply: held screen refused, explicit read returns it',
    run: guestEditWhilePending,
  },
  {
    name: 'failed publication: stale and unchanged retry, return keeps every attempt',
    run: failedPublication,
  },
  { name: 'Undo before and after a detail repair', run: undoAroundDetailRepair },
  {
    name: 'published edit: viewed pair, cycle and input confirm one cycle',
    run: publishedEdit,
  },
  {
    name: 'two managers: a replaced save and a changed guest input alone',
    run: replacedBeforeSubmit,
  },
]

export async function runPublicationHistory(history: PublicationHistory) {
  const f = await setup()
  try {
    const p = await publicationFixture(f.db, f.ctx, f.property, f.review, f)
    const scope: EvidenceScope = {
      client: f.client,
      organizationId: f.org,
      reviewId: f.review,
    }
    await history.run({
      f,
      cmd: createWorkflowCommands(f, p),
      evidence: () => readEvidence(scope),
      refused: (label, attempt) => expectRefused(scope, label, attempt),
    })
  } finally {
    await f.rollBack()
  }
}
