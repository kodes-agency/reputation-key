import { describe, it, expect } from 'vitest'
import { editorRead, scope, savedReply } from './reviewed-editor-fixtures'
import {
  readReviewedScreen,
  screenIdentity,
  screenChanged,
  screenCommand,
  deliveryBase,
  afterDraftChange,
} from './reviewed-screen'
const reply = savedReply()
const editor = editorRead(reply)
const detail = {
  item: {
    sourceId: scope.reviewId,
    propertyId: scope.propertyId,
    sourceType: 'review' as const,
  },
  reply,
  replyInputVersion: scope.replyInputVersion,
  replyEditor: editor,
  replyDraftingAvailable: true,
}
describe('the guest and reply the manager read', () => {
  it('uses the exact scope and acknowledged reply, excluding all extra detail fields', () => {
    expect(readReviewedScreen(detail)).toEqual(editor)
    const expectedReply = { id: reply.id, stateRevision: 7 }
    expect(deliveryBase(editor)).toEqual({ ...scope, expectedReply })
    expect(screenCommand(editor.action!)).toEqual({
      reviewId: reply.reviewId,
      expectedReply,
      expectedInputVersion: scope.replyInputVersion,
    })
  })
  it.each([
    { ...detail, replyInputVersion: crypto.randomUUID() },
    { ...detail, item: { ...detail.item, sourceId: crypto.randomUUID() } },
    { ...detail, reply: null },
    { ...detail, reply: savedReply({ stateRevision: 8 }) },
    { ...detail, reply: savedReply({ publicationCycle: 1 }) },
    { ...detail, replyEditor: { ...editor, action: null } },
    { ...detail, replyEditor: { ...editor, voiceVersion: '' } },
    {
      ...detail,
      replyEditor: { ...editor, action: { ...editor.action!, observedCycle: 1 } },
    },
  ])('refuses mismatched detail %#', (value) => {
    expect(readReviewedScreen(value)).toBeNull()
  })
  it('distinguishes a new input from changed settings and one new confirmed revision', () => {
    expect(
      screenChanged(editor, { ...editor, replyInputVersion: crypto.randomUUID() }),
    ).toBe('guest')
    expect(screenChanged(editor, editorRead(savedReply({ stateRevision: 8 })))).toBe(
      'reply',
    )
    const voice = { ...editor, voiceVersion: 'f'.repeat(64) }
    expect(screenChanged(editor, voice)).toBe('settings')
    expect(screenIdentity(voice)).not.toBe(screenIdentity(editor))
    expect(screenChanged(editor, editor)).toBeNull()
  })
  it('patches a validated save without inferring approval rights or carrying private fields', () => {
    const saved = savedReply({
      stateRevision: 8,
      origin: 'local',
      measurementGenerationId: crypto.randomUUID(),
    })
    const patched = afterDraftChange(editor, saved)
    expect(patched.expectedReply).toEqual({ id: reply.id, stateRevision: 8 })
    expect(patched.action?.decision.kind).toBe('blocked')
    expect(patched.action?.origin).toBe('local')
    expect(JSON.stringify(patched)).not.toContain(saved.measurementGenerationId)
    expect(afterDraftChange(patched, null)).toMatchObject({
      action: null,
      expectedReply: null,
      observedCycle: null,
    })
  })
})
