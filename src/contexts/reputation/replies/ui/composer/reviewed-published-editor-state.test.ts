import { describe, expect, it } from 'vitest'
import type { inspectPublishedEdit } from '../../reviewed-edit.server'
import type { ReplyDetailWarningGroup } from '../../reply-detail.contracts'
import type { ReviewedCycle } from '../../reviewed-reply.contracts'
import {
  blockedMessage,
  commitInput,
  groupDecision,
  initialEditorState,
  mergedHighlights,
  previewInput,
  reduceEditor,
  type EditorState,
  type PublishedEditPreview,
} from './reviewed-published-editor-state'

// The browser type must accept exactly what the server read returns.
type ServerPreview = Awaited<ReturnType<typeof inspectPublishedEdit>>
const serverShapeFits = (preview: ServerPreview): PublishedEditPreview => preview
void serverShapeFits

const SCREEN: ReviewedCycle = {
  reviewId: '11111111-1111-4111-8111-111111111111',
  expectedReply: { id: '22222222-2222-4222-8222-222222222222', stateRevision: 3 },
  expectedInputVersion: '33333333-3333-4333-8333-333333333333',
  observedCycle: 2,
}
const PUBLISHED = 'Thank you for staying.\nMaya, General Manager'
const EDITED = 'Thank you for staying with us.\nMaya'
const SIGNER = '44444444-4444-4444-8444-444444444444'
const CONTACT = '55555555-5555-4555-8555-555555555555'

function part(
  blockId: string,
  kind: 'signer' | 'contact',
  overrides: Partial<ReplyDetailWarningGroup['parts'][number]> = {},
): ReplyDetailWarningGroup['parts'][number] {
  return {
    blockId,
    kind,
    attachedLanguageTag: 'en',
    highlights: [{ start: 31, end: 35 }],
    absent: false,
    cleanupRequired: false,
    reasons: ['edited', 'retired'],
    actions: ['remove'],
    ...overrides,
  }
}

const SIGNER_GROUP: ReplyDetailWarningGroup = {
  blockIds: [SIGNER],
  highlights: [{ start: 31, end: 35 }],
  parts: [part(SIGNER, 'signer')],
}
const ABSENT_CONTACT: ReplyDetailWarningGroup = {
  blockIds: [CONTACT],
  highlights: [],
  parts: [
    part(CONTACT, 'contact', { highlights: [], absent: true, reasons: ['edited'] }),
  ],
}

function ready(
  groups: readonly ReplyDetailWarningGroup[],
  resultText = 'Thank you for staying with us.',
  overrides: Partial<PublishedEditPreview> = {},
): PublishedEditPreview {
  return {
    kind: 'edit_preview',
    ...SCREEN,
    publishedText: PUBLISHED,
    editedText: EDITED,
    preview: {
      status: 'ready',
      resultText,
      unchanged: resultText === PUBLISHED,
      groups,
      removalBlockIds: groups.flatMap((group) => group.blockIds),
      removed: groups.flatMap((group) => group.highlights),
    },
    ...overrides,
  }
}

function edited(text = EDITED): EditorState {
  return reduceEditor(initialEditorState(SCREEN, PUBLISHED), { type: 'typed', text })
}
function settled(state: EditorState, result: PublishedEditPreview, id = 1): EditorState {
  const pending = reduceEditor(state, { type: 'requested', id })
  return reduceEditor(pending, { type: 'settled', id, result })
}

describe('previewInput', () => {
  it('sends the frozen references with the proposed text and nothing else', () => {
    expect(previewInput(SCREEN, EDITED)).toEqual({
      kind: 'preview_edit',
      ...SCREEN,
      text: EDITED,
    })
  })
})

describe('reduceEditor', () => {
  it('opens on the published text with nothing reviewed', () => {
    const state = initialEditorState(SCREEN, PUBLISHED)
    expect(state.text).toBe(PUBLISHED)
    expect(state.review).toEqual({ status: 'none' })
  })

  it('freezes the references it opened on', () => {
    const screen = { ...SCREEN, expectedReply: { ...SCREEN.expectedReply } }
    const state = initialEditorState(screen, PUBLISHED)
    expect(state.origin.screen).toEqual(SCREEN)
    expect(Object.isFrozen(state.origin)).toBe(true)
  })

  it('holds a ready comparison with every group undecided', () => {
    const state = settled(edited(), ready([SIGNER_GROUP, ABSENT_CONTACT]))
    expect(state.review).toMatchObject({ status: 'ready', decided: [false, false] })
  })

  it('discards a reviewed result on typing', () => {
    const state = settled(edited(), ready([SIGNER_GROUP]))
    const next = reduceEditor(state, { type: 'typed', text: `${EDITED}!` })
    expect(next.review).toEqual({ status: 'none' })
    expect(next.text).toBe(`${EDITED}!`)
  })

  it('ignores a comparison that settles after the manager typed again', () => {
    const pending = reduceEditor(edited(), { type: 'requested', id: 1 })
    const typed = reduceEditor(pending, { type: 'typed', text: 'Other words' })
    const late = reduceEditor(typed, {
      type: 'settled',
      id: 1,
      result: ready([SIGNER_GROUP]),
    })
    expect(late.review).toEqual({ status: 'none' })
  })

  it('ignores an older request once a newer one is pending', () => {
    const first = reduceEditor(edited(), { type: 'requested', id: 1 })
    const second = reduceEditor(first, { type: 'requested', id: 2 })
    const late = reduceEditor(second, { type: 'settled', id: 1, result: ready([]) })
    expect(late.review).toEqual({ status: 'pending', id: 2 })
  })

  it('refuses a comparison of other words', () => {
    const state = settled(edited(), ready([], 'x', { editedText: 'Different words' }))
    expect(state.review.status).toBe('failed')
  })

  it.each([
    ['review', { reviewId: '66666666-6666-4666-8666-666666666666' }],
    ['reply', { expectedReply: { id: SCREEN.expectedReply.id, stateRevision: 4 } }],
    ['guest input', { expectedInputVersion: '77777777-7777-4777-8777-777777777777' }],
    ['cycle', { observedCycle: 3 }],
    ['published text', { publishedText: 'Something newer' }],
  ] as const)('refuses a comparison made against another %s', (_name, overrides) => {
    const state = settled(edited(), ready([SIGNER_GROUP], undefined, overrides))
    expect(state.review.status).toBe('failed')
  })

  it('keeps a blocked comparison for the manager to clean up', () => {
    const blocked = ready([SIGNER_GROUP], undefined, {
      preview: { status: 'blocked', reason: 'cleanup_required', groups: [SIGNER_GROUP] },
    })
    expect(settled(edited(), blocked).review.status).toBe('blocked')
  })

  it('reports an unchanged result rather than offering an update', () => {
    expect(settled(edited(), ready([], PUBLISHED)).review.status).toBe('unchanged')
  })

  it('records a refused read', () => {
    const pending = reduceEditor(edited(), { type: 'requested', id: 1 })
    const failed = reduceEditor(pending, {
      type: 'failed',
      id: 1,
      error: new Error('no'),
    })
    expect(failed.review).toMatchObject({ status: 'failed' })
  })

  it('records each group decision and drops the comparison when dismissed', () => {
    const state = settled(edited(), ready([SIGNER_GROUP, ABSENT_CONTACT]))
    const decided = reduceEditor(state, { type: 'decided', group: 1, checked: true })
    expect(decided.review).toMatchObject({ decided: [false, true] })
    const undone = reduceEditor(decided, { type: 'decided', group: 1, checked: false })
    expect(undone.review).toMatchObject({ decided: [false, false] })
    expect(reduceEditor(decided, { type: 'dismissed' }).review).toEqual({
      status: 'none',
    })
  })

  it('ignores a decision for a group that does not exist', () => {
    const state = settled(edited(), ready([SIGNER_GROUP]))
    expect(reduceEditor(state, { type: 'decided', group: 3, checked: true })).toBe(state)
  })
})

describe('commitInput', () => {
  it('only confirms the removal returned by this comparison', () => {
    const state = settled(edited(), ready([], EDITED, { removalRevision: 7 }))
    expect(commitInput(state)).toMatchObject({ expectedRemovalRevision: 7 })
    const next = settled(state, ready([], EDITED), 2)
    expect(commitInput(next)).not.toHaveProperty('expectedRemovalRevision')
  })

  it('needs an explicit decision for every group', () => {
    const state = settled(edited(), ready([SIGNER_GROUP, ABSENT_CONTACT]))
    const one = reduceEditor(state, { type: 'decided', group: 0, checked: true })
    expect(commitInput(one)).toBeNull()
    const both = reduceEditor(one, { type: 'decided', group: 1, checked: true })
    expect(commitInput(both)).toEqual({
      kind: 'edit_text',
      ...SCREEN,
      text: EDITED,
      removals: [
        { blockIds: [SIGNER], action: 'remove' },
        { blockIds: [CONTACT], action: 'confirm_absent' },
      ],
      reviewedResult: 'Thank you for staying with us.',
    })
  })

  it('sends an empty list for an unaffected edit', () => {
    const state = settled(edited(), ready([], 'Thank you for staying with us.\nMaya'))
    expect(commitInput(state)).toMatchObject({ removals: [], reviewedResult: EDITED })
  })

  it('offers nothing to commit unless a ready comparison changes the reply', () => {
    expect(commitInput(edited())).toBeNull()
    expect(commitInput(settled(edited(), ready([], PUBLISHED)))).toBeNull()
  })
})

describe('mergedHighlights', () => {
  it('unites overlapping and duplicate ranges across groups, in order', () => {
    const other: ReplyDetailWarningGroup = {
      ...SIGNER_GROUP,
      highlights: [
        { start: 2, end: 4 },
        { start: 33, end: 40 },
      ],
    }
    expect(mergedHighlights([SIGNER_GROUP, other, SIGNER_GROUP])).toEqual([
      { start: 2, end: 4 },
      { start: 31, end: 40 },
    ])
  })

  it('joins touching ranges', () => {
    const touching = { ...SIGNER_GROUP, highlights: [{ start: 35, end: 37 }] }
    expect(mergedHighlights([SIGNER_GROUP, touching])).toEqual([{ start: 31, end: 37 }])
  })
})

describe('groupDecision', () => {
  it('offers removal of what remains', () => {
    expect(groupDecision(SIGNER_GROUP)).toEqual({
      action: 'remove',
      label: 'Remove remaining signature',
      explanation:
        'Signature: It was edited after it was added. Its directory entry was retired. You can only remove it.',
    })
  })

  it('asks to confirm the absence of a detail with nothing left to highlight', () => {
    expect(groupDecision(ABSENT_CONTACT)).toEqual({
      action: 'confirm_absent',
      label: 'Confirm the contact details are gone',
      explanation: 'Contact details: Nothing of it is left in the reply.',
    })
  })

  it('names every kind in an overlapping group and explains an empty part', () => {
    const overlap: ReplyDetailWarningGroup = {
      blockIds: [SIGNER, CONTACT],
      highlights: [{ start: 31, end: 35 }],
      parts: [
        part(SIGNER, 'signer', { reasons: ['overlap'] }),
        part(CONTACT, 'contact', {
          highlights: [],
          absent: true,
          reasons: ['overlap', 'not_permitted'],
        }),
      ],
    }
    expect(groupDecision(overlap)).toEqual({
      action: 'remove',
      label: 'Remove remaining signature and contact details',
      explanation:
        'Signature: It overlaps another detail. Contact details: Nothing of it is left in the reply.',
    })
  })
})

describe('blockedMessage', () => {
  it.each([
    'cleanup_required',
    'empty_result',
    'unsendable',
    'surviving_part_changed',
  ] as const)('explains %s and how to go on', (reason) => {
    const message = blockedMessage(reason)
    expect(message.title.length).toBeGreaterThan(0)
    expect(message.description).toMatch(/review/i)
  })
})
