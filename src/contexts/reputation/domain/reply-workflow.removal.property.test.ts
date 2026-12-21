// Model tests for a reviewed removal that leaves nothing, and for Undo of a
// replaced draft (fast-check).
//
// The oracle is `reply-workflow-oracle.test-fixtures.ts`, written by hand from
// the Review CONTEXT and the reply voice design. Two production decisions are
// held to it: what a confirmed detail change may do to a saved draft
// (`draftDisposal`), and the Delete precondition the Undo of a new draft runs
// as its guarded delete. Receipt signatures, deadlines, digests and access
// are checked by the server under its locks; the PostgreSQL delivery tests
// (replies/draft-delivery.integration.test.ts) hold that part. Here they are
// evidence the oracle is given, and generated histories hold the oracle's
// account of Undo to laws stated over the history itself: a receipt is good
// for the one revision it names and for nothing written after it.

import { describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import { hasPublicationRecord, replyCommandMayStart } from './reply-command-preconditions'
import { draftDisposal } from './reply-draft-disposal'
import {
  detailChangeVerdict,
  managerVerdict,
  PUBLICATION_EVENTS,
  afterPublicationEvent,
  receiptOnReplace,
  restoreVerdict,
  sameReplyState,
  undoNewDraftVerdict,
  type ManagerCommand,
  type ManagerVerdict,
  type OracleReply,
  type OracleState,
  type PublicationEvent,
  type ReplyOnScreen,
  type RestoreReceipt,
} from './reply-workflow-oracle.test-fixtures'
import {
  everyReplyState,
  NEVER_SENT,
  subject,
} from './reply-workflow-states.test-fixtures'

const describeReply = (reply: OracleReply): string =>
  `${reply.status}/${String(reply.publication)}/cycle ${reply.cycle}/${reply.authorship}`

/** Every state, legal or not, with words and blank, and with attempts claimed. */
const ALL_STATES: ReadonlyArray<OracleReply> = [
  ...everyReplyState(),
  ...everyReplyState(''),
  ...everyReplyState().map((reply) => ({ ...reply, attempts: reply.cycle })),
]

/** The production disposal agrees with the workflow's account of `state`. */
function assertDisposalAgrees(state: OracleState): void {
  if (state === null) return
  for (const [result, text] of [
    ['text', 'Kept words'],
    ['empty', ''],
  ] as const) {
    const oracle = detailChangeVerdict(state, text)
    expect(
      draftDisposal(result, subject(state)),
      `${result} from ${describeReply(state)}`,
    ).toBe(oracle.accepted ? oracle.outcome : null)
  }
}

describe('a reviewed removal against the hand-written workflow', () => {
  it('disposes of exactly what the workflow allows, from every reply state', () => {
    for (const state of ALL_STATES) assertDisposalAgrees(state)
  })

  it('removes only a draft Delete would remove, and never a row with a publication record', () => {
    for (const state of ALL_STATES) {
      if (draftDisposal('empty', subject(state)) !== 'removed') continue
      expect(hasPublicationRecord(subject(state)), describeReply(state)).toBe(false)
      expect(replyCommandMayStart('delete', subject(state))).toBe(true)
    }
  })

  it('clears in place only a draft kept after a cancelled cycle, which Delete refuses', () => {
    for (const state of ALL_STATES) {
      if (draftDisposal('empty', subject(state)) !== 'cleared') continue
      expect([state.status, state.publication], describeReply(state)).toEqual([
        'draft',
        'cancelled',
      ])
      expect(state.cycle).toBeGreaterThan(0)
      expect(replyCommandMayStart('delete', subject(state))).toBe(false)
    }
  })

  it('never disposes of an open, uncertain or ended publication, nor of anything not a draft', () => {
    for (const state of ALL_STATES) {
      const outsidePublication =
        state.publication === null || state.publication === 'cancelled'
      if (state.status === 'draft' && outsidePublication) continue
      expect(draftDisposal('empty', subject(state)), describeReply(state)).toBeNull()
      expect(draftDisposal('text', subject(state)), describeReply(state)).toBeNull()
    }
  })

  it('keeps the cycle, attempts and cancelled state of a cleared row', () => {
    const kept: OracleReply = {
      status: 'draft',
      publication: 'cancelled',
      lastFailure: null,
      cycle: 2,
      attempts: 3,
      text: 'Signed, Maya',
      authorship: 'human',
    }
    expect(detailChangeVerdict(kept, '')).toEqual({
      accepted: true,
      outcome: 'cleared',
      next: { ...kept, text: '' },
    })
    expect(draftDisposal('empty', subject(kept))).toBe('cleared')
  })
})

// ── Histories ─────────────────────────────────────────────────────────

type Actor = 'maya' | 'sam'

/** The last is the first padded: the same words to a draft save. */
const WORDS = ['Thank you!', 'We are sorry.', ' Thank you!\n'] as const

type Step =
  | Readonly<{ kind: 'save'; text: string; actor: Actor }>
  | Readonly<{ kind: 'adopt_ai'; text: string; actor: Actor }>
  | Readonly<{ kind: 'submit' | 'approve' | 'reject' | 'delete' }>
  | Readonly<{ kind: 'event'; event: PublicationEvent }>
  /** Confirm a reviewed removal of every marked part, leaving nothing. */
  | Readonly<{ kind: 'remove_details' }>
  /** Undo with a receipt the composer holds, and the words it submits. */
  | Readonly<{ kind: 'undo'; pick: number; words: 'prior' | string; actor: Actor }>
  /** Undo of the draft last saved over no reply. */
  | Readonly<{ kind: 'undo_new_draft' }>
  | Readonly<{ kind: 'access'; mayManage: boolean }>
  /** Ten minutes pass: every receipt held so far lapses. */
  | Readonly<{ kind: 'receipts_lapse' }>

/** A receipt as the history knows it, independent of what it names. */
type Held = Readonly<{
  receipt: RestoreReceipt
  /** Writes to the reply since the save that returned the receipt. */
  writesSince: number
  /** The words the reply held when the receipt was returned. */
  successorText: string
  lapsed: boolean
  usedOnce: boolean
}>

type World = Readonly<{
  state: OracleState
  stored: ReplyOnScreen | null
  replies: number
  held: ReadonlyArray<Held>
  /** The screen of the draft last saved over no reply. */
  newDraft: ReplyOnScreen | null
  mayManage: boolean
}>

const EMPTY_WORLD: World = {
  state: null,
  stored: null,
  replies: 0,
  held: [],
  newDraft: null,
  mayManage: true,
}

type Coverage = {
  restored: number
  restoredBlank: number
  staleWithTheSameWords: number
  replayRefused: number
  lostAccessRefused: number
  otherManagerRefused: number
  removed: number
  cleared: number
  newDraftUndone: number
}

const newCoverage = (): Coverage => ({
  restored: 0,
  restoredBlank: 0,
  staleWithTheSameWords: 0,
  replayRefused: 0,
  lostAccessRefused: 0,
  otherManagerRefused: 0,
  removed: 0,
  cleared: 0,
  newDraftUndone: 0,
})

/** The world after `next` is stored. `rewrites`: the write makes a new
 * revision even when the state reads the same (a clear, a restoration). */
function stored(world: World, next: OracleState, rewrites = false): World {
  const { state, stored: before } = world
  if (!rewrites && state !== null && next !== null && sameReplyState(state, next)) {
    return { ...world, state: next }
  }
  const created = state === null || before === null
  const screen: ReplyOnScreen | null =
    next === null
      ? null
      : created
        ? { id: `reply-${world.replies + 1}`, revision: 1 }
        : { id: before.id, revision: before.revision + 1 }
  return {
    ...world,
    state: next,
    stored: screen,
    replies: created && next !== null ? world.replies + 1 : world.replies,
    newDraft: created && next !== null ? screen : world.newDraft,
    held: world.held.map((held) => ({ ...held, writesSince: held.writesSince + 1 })),
  }
}

const evidenceFor = (world: World) => ({ ...NEVER_SENT, stored: world.stored })

/** A save or adoption, and the receipt it returns when it replaced words. */
function saved(world: World, command: ManagerCommand, actor: Actor): World {
  const verdict = managerVerdict(world.state, command, evidenceFor(world))
  if (!verdict.accepted || verdict.next === null) return world
  const after = stored(world, verdict.next)
  const replacedWords =
    world.state !== null &&
    after.stored !== null &&
    verdict.next.text !== world.state.text
  const receipt =
    replacedWords && after.stored
      ? receiptOnReplace(world.state, after.stored, actor)
      : null
  if (!receipt) return after
  const held: Held = {
    receipt,
    writesSince: 0,
    successorText: verdict.next.text,
    lapsed: false,
    usedOnce: false,
  }
  return { ...after, held: [...after.held, held] }
}

function commanded(world: World, command: ManagerCommand): World {
  const verdict = managerVerdict(world.state, command, evidenceFor(world))
  return verdict.accepted ? stored(world, verdict.next) : world
}

function removedDetails(world: World, coverage: Coverage): World {
  const before = world.state
  const verdict = detailChangeVerdict(before, '')
  if (!verdict.accepted || before === null) return world
  const after = stored(world, verdict.next, true)
  if (verdict.outcome === 'removed') {
    coverage.removed += 1
    // Nothing of a publication record goes with the row.
    expect([before.cycle, before.attempts, before.publication]).toEqual([0, 0, null])
    expect(after.stored).toBeNull()
  }
  if (verdict.outcome === 'cleared' && after.state !== null) {
    coverage.cleared += 1
    expect(after.stored?.id).toBe(world.stored?.id)
    expect(after.stored?.revision).toBe((world.stored?.revision ?? 0) + 1)
    const { cycle, attempts, publication, status } = after.state
    expect({ cycle, attempts, publication, status }).toEqual({
      cycle: before.cycle,
      attempts: before.attempts,
      publication: 'cancelled',
      status: 'draft',
    })
  }
  return after
}

function noteRefusal(
  world: World,
  step: Extract<Step, { kind: 'undo' }>,
  held: Held,
  words: string,
  coverage: Coverage,
) {
  if (!world.mayManage) coverage.lostAccessRefused += 1
  else if (step.actor !== held.receipt.actor) coverage.otherManagerRefused += 1
  if (held.usedOnce) coverage.replayRefused += 1
  const sameWordsNow = world.state !== null && world.state.text === held.successorText
  if (held.writesSince > 0 && sameWordsNow && words === held.receipt.prior.text) {
    coverage.staleWithTheSameWords += 1
  }
}

function undone(
  world: World,
  step: Extract<Step, { kind: 'undo' }>,
  coverage: Coverage,
): World {
  if (world.held.length === 0) return world
  const index = step.pick % world.held.length
  const held = world.held[index]
  if (!held) throw new Error('Missing receipt in the generated history')
  const words = step.words === 'prior' ? held.receipt.prior.text : step.words
  const verdict: ManagerVerdict = restoreVerdict(world.state, held.receipt, words, {
    actor: step.actor,
    mayManage: world.mayManage,
    receiptCurrent: !held.lapsed,
    stored: world.stored,
  })
  if (!verdict.accepted || verdict.next === null) {
    noteRefusal(world, step, held, words, coverage)
    return world
  }
  // The laws, stated over the history rather than over what the receipt
  // names: the receipt's own manager, with access, before it lapsed, and with
  // nothing written since the save that returned it. Once.
  expect(world.mayManage).toBe(true)
  expect(step.actor).toBe(held.receipt.actor)
  expect(held.lapsed).toBe(false)
  expect(held.writesSince).toBe(0)
  expect(held.usedOnce).toBe(false)
  const before = world.state as OracleReply
  const after = stored(world, verdict.next, true)
  const restored = after.state as OracleReply
  // Words come back; the record and the row stay.
  expect(restored.text).toBe(held.receipt.prior.text)
  expect([
    restored.cycle,
    restored.attempts,
    restored.publication,
    restored.status,
  ]).toEqual([before.cycle, before.attempts, before.publication, 'draft'])
  expect(after.stored?.id).toBe(world.stored?.id)
  coverage.restored += 1
  if (words === '') coverage.restoredBlank += 1
  return {
    ...after,
    held: after.held.map((entry, i) =>
      i === index ? { ...entry, usedOnce: true } : entry,
    ),
  }
}

/** Undo of a new draft: the workflow's verdict, and the production Delete
 * precondition the guarded delete of its exact revision runs. */
function undoneNewDraft(world: World, coverage: Coverage): World {
  const onScreen = world.newDraft
  if (onScreen === null) return world
  const verdict = undoNewDraftVerdict(world.state, onScreen, world.stored)
  const exact =
    world.stored !== null &&
    world.stored.id === onScreen.id &&
    world.stored.revision === onScreen.revision
  const production =
    world.state !== null &&
    exact &&
    world.state.status === 'draft' &&
    replyCommandMayStart('delete', subject(world.state))
  expect(
    production,
    `undo of a new draft from ${world.state && describeReply(world.state)}`,
  ).toBe(verdict.accepted)
  if (!verdict.accepted) return world
  coverage.newDraftUndone += 1
  return { ...stored(world, null), newDraft: null }
}

function afterStep(world: World, step: Step, coverage: Coverage): World {
  const managing = world.mayManage
  switch (step.kind) {
    case 'save':
      return managing
        ? saved(world, { kind: 'draft', text: step.text }, step.actor)
        : world
    case 'adopt_ai':
      return managing
        ? saved(world, { kind: 'adopt_ai', text: step.text }, step.actor)
        : world
    case 'submit':
    case 'reject':
    case 'delete':
      return managing ? commanded(world, { kind: step.kind }) : world
    case 'approve':
      return managing && world.stored
        ? commanded(world, { kind: 'approve', onScreen: world.stored })
        : world
    case 'event': {
      const next = world.state && afterPublicationEvent(world.state, step.event)
      return next ? stored(world, next) : world
    }
    case 'remove_details':
      return managing ? removedDetails(world, coverage) : world
    case 'undo':
      return undone(world, step, coverage)
    case 'undo_new_draft':
      return managing ? undoneNewDraft(world, coverage) : world
    case 'access':
      return { ...world, mayManage: step.mayManage }
    case 'receipts_lapse':
      return { ...world, held: world.held.map((held) => ({ ...held, lapsed: true })) }
  }
}

function run(steps: ReadonlyArray<Step>, coverage = newCoverage()): World {
  return steps.reduce((world, step) => {
    const next = afterStep(world, step, coverage)
    assertDisposalAgrees(next.state)
    return next
  }, EMPTY_WORLD)
}

const arbActor = fc.constantFrom<Actor>('maya', 'maya', 'sam')
const arbWords = fc.constantFrom(...WORDS)
const arbStep: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('save' as const),
      text: arbWords,
      actor: arbActor,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('adopt_ai' as const),
      text: arbWords,
      actor: arbActor,
    }),
  },
  {
    weight: 4,
    arbitrary: fc.constantFrom<Step>(
      { kind: 'submit' },
      { kind: 'approve' },
      { kind: 'reject' },
      { kind: 'delete' },
    ),
  },
  {
    weight: 3,
    arbitrary: fc
      .constantFrom(...PUBLICATION_EVENTS)
      .map((event): Step => ({ kind: 'event', event })),
  },
  { weight: 3, arbitrary: fc.constant<Step>({ kind: 'remove_details' }) },
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant('undo' as const),
      pick: fc.nat(8),
      words: fc.constantFrom<'prior' | string>('prior', 'prior', 'prior', '', ...WORDS),
      actor: arbActor,
    }),
  },
  { weight: 2, arbitrary: fc.constant<Step>({ kind: 'undo_new_draft' }) },
  {
    weight: 2,
    arbitrary: fc.boolean().map((mayManage): Step => ({ kind: 'access', mayManage })),
  },
  { weight: 1, arbitrary: fc.constant<Step>({ kind: 'receipts_lapse' }) },
)

/** A retained row: confirmed, cancelled before anything was sent. */
const KEPT_AFTER_CANCELLATION: ReadonlyArray<Step> = [
  { kind: 'save', text: 'Thank you!', actor: 'maya' },
  { kind: 'submit' },
  { kind: 'approve' },
  { kind: 'event', event: 'cancel' },
]

/** Where histories start: no reply, a kept row, and a kept row whose words
 * were removed and then replaced, so Undo may bring back its blank. */
const STARTS: ReadonlyArray<ReadonlyArray<Step>> = [
  [],
  KEPT_AFTER_CANCELLATION,
  [
    ...KEPT_AFTER_CANCELLATION,
    { kind: 'remove_details' },
    { kind: 'save', text: 'We are sorry.', actor: 'maya' },
  ],
]

describe('Undo and a reviewed removal in generated histories', () => {
  it('restore once, for the revision a receipt names, and never delete a kept row', () => {
    const coverage = newCoverage()
    fc.assert(
      fc.property(
        fc.constantFrom(...STARTS),
        fc.array(arbStep, { minLength: 1, maxLength: 30 }),
        (start, steps) => {
          run([...start, ...steps], coverage)
        },
      ),
      { numRuns: 600 },
    )
    for (const [reached, count] of Object.entries(coverage)) {
      expect(count, `histories reached ${reached}`).toBeGreaterThan(0)
    }
  })
})

// ── Named histories ───────────────────────────────────────────────────

const save = (text: string, actor: Actor = 'maya'): Step => ({
  kind: 'save',
  text,
  actor,
})
const undo = (words = 'prior', actor: Actor = 'maya', pick = 0): Step => ({
  kind: 'undo',
  pick,
  words,
  actor,
})

describe('Undo of a replaced draft', () => {
  it('survives a save of the same words, which writes nothing, and restores in one new revision', () => {
    const coverage = newCoverage()
    const world = run(
      [save('Thank you!'), save('We are sorry.'), save(' We are sorry.\n'), undo()],
      coverage,
    )
    expect(coverage.restored).toBe(1)
    expect(world.state?.text).toBe('Thank you!')
    expect(world.stored).toEqual({ id: 'reply-1', revision: 3 })
  })

  it('is stale after a rejection reopened with the same words', () => {
    const coverage = newCoverage()
    const world = run(
      [
        save('Thank you!'),
        save('We are sorry.'),
        { kind: 'submit' },
        { kind: 'reject' },
        save('We are sorry.'),
        undo(),
      ],
      coverage,
    )
    expect(world.state?.text).toBe('We are sorry.')
    expect(coverage.restored).toBe(0)
    expect(coverage.staleWithTheSameWords).toBe(1)
  })

  it('is stale after the words are typed back by hand', () => {
    const coverage = newCoverage()
    run(
      [
        save('Thank you!'),
        save('We are sorry.'),
        save('Thank you!'),
        undo('Thank you!', 'maya', 0),
      ],
      coverage,
    )
    expect(coverage.restored).toBe(0)
  })

  it('restores once: a replay after a lost acknowledgement is refused', () => {
    const coverage = newCoverage()
    run([save('Thank you!'), save('We are sorry.'), undo(), undo()], coverage)
    expect([coverage.restored, coverage.replayRefused]).toEqual([1, 1])
  })

  it('is refused without access, to another manager, after it lapses, and with other words', () => {
    const refusals = [
      [{ kind: 'access', mayManage: false }, undo()],
      [undo('prior', 'sam')],
      [{ kind: 'receipts_lapse' }, undo()],
      [undo('See you again.')],
    ] satisfies ReadonlyArray<ReadonlyArray<Step>>
    for (const tail of refusals) {
      const coverage = newCoverage()
      const world = run([save('Thank you!'), save('We are sorry.'), ...tail], coverage)
      expect(coverage.restored, JSON.stringify(tail)).toBe(0)
      expect(world.state?.text).toBe('We are sorry.')
    }
  })

  it('never brings back adopted AI text, whose replacement invalidated it', () => {
    const coverage = newCoverage()
    const world = run(
      [
        save('Thank you!'),
        { kind: 'adopt_ai', text: 'We are sorry.', actor: 'maya' },
        save('See you again.'),
        undo('prior', 'maya', 1),
      ],
      coverage,
    )
    expect(world.held.map((held) => held.receipt.prior.text)).toEqual(['Thank you!'])
    expect(coverage.restored).toBe(0)
    expect(world.state).toMatchObject({ text: 'See you again.', authorship: 'human' })
  })

  it('restores the blank of a cleared row in place and keeps its record', () => {
    const coverage = newCoverage()
    const world = run(
      [
        ...KEPT_AFTER_CANCELLATION,
        { kind: 'remove_details' },
        save('We are sorry.'),
        undo(''),
      ],
      coverage,
    )
    expect(coverage).toMatchObject({ cleared: 1, restored: 1, restoredBlank: 1 })
    expect(world.state).toMatchObject({
      status: 'draft',
      publication: 'cancelled',
      cycle: 1,
      text: '',
    })
    expect(world.stored?.id).toBe('reply-1')
  })

  it('never restores blank text into a row without a record, nor over a deleted reply', () => {
    const blank: RestoreReceipt = {
      actor: 'maya',
      successor: { id: 'reply-1', revision: 2 },
      prior: { text: '', cycle: 0 },
    }
    const fresh: OracleReply = {
      status: 'draft',
      publication: null,
      lastFailure: null,
      cycle: 0,
      attempts: 0,
      text: 'We are sorry.',
      authorship: 'human',
    }
    const evidence = {
      actor: 'maya',
      mayManage: true,
      receiptCurrent: true,
      stored: blank.successor,
    }
    expect(restoreVerdict(fresh, blank, '', evidence).accepted).toBe(false)
    expect(restoreVerdict(null, blank, '', { ...evidence, stored: null }).accepted).toBe(
      false,
    )
    expect(receiptOnReplace({ ...fresh, text: '' }, blank.successor, 'maya')).toBeNull()
  })
})

describe('a reviewed removal and Undo of a new draft', () => {
  it('removes a never-authorised draft, after which a save starts another reply', () => {
    const coverage = newCoverage()
    const world = run(
      [save('Thank you!'), { kind: 'remove_details' }, save('We are sorry.')],
      coverage,
    )
    expect(coverage.removed).toBe(1)
    expect(world.stored).toEqual({ id: 'reply-2', revision: 1 })
  })

  it('clears a kept row once, and Undo of its replaced words is then stale', () => {
    const coverage = newCoverage()
    const world = run(
      [
        ...KEPT_AFTER_CANCELLATION,
        save('We are sorry.'),
        { kind: 'remove_details' },
        undo(),
      ],
      coverage,
    )
    expect([coverage.cleared, coverage.restored]).toEqual([1, 0])
    expect(world.state).toMatchObject({ text: '', cycle: 1, publication: 'cancelled' })
  })

  it('refuses an open or uncertain publication', () => {
    const coverage = newCoverage()
    const world = run(
      [
        save('Thank you!'),
        { kind: 'submit' },
        { kind: 'approve' },
        { kind: 'event', event: 'claim' },
        { kind: 'event', event: 'fail_unknown' },
        { kind: 'remove_details' },
      ],
      coverage,
    )
    expect(world.state).toMatchObject({
      status: 'publish_failed',
      publication: 'ambiguous',
    })
    expect([coverage.removed, coverage.cleared]).toEqual([0, 0])
  })

  it('deletes a new draft at its exact revision only, and never a replacement or a kept row', () => {
    const exact = newCoverage()
    expect(run([save('Thank you!'), { kind: 'undo_new_draft' }], exact).stored).toBeNull()
    expect(exact.newDraftUndone).toBe(1)
    const replaced = newCoverage()
    run([save('Thank you!'), save('We are sorry.'), { kind: 'undo_new_draft' }], replaced)
    const kept = newCoverage()
    run([...KEPT_AFTER_CANCELLATION, { kind: 'undo_new_draft' }], kept)
    expect([replaced.newDraftUndone, kept.newDraftUndone]).toEqual([0, 0])
  })
})
