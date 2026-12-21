import { describe, it, expect } from 'vitest'
import { replyId } from '#/shared/domain/ids'
import {
  editorRead,
  scope,
  savedReply,
  pair,
  generation,
  previewDraft,
} from './reviewed-editor-fixtures'
import { deliveryBase } from './reviewed-screen'
import {
  acknowledgeDraft,
  acknowledgeLibrary,
  baselineFor,
  submissionFor,
} from './reviewed-acknowledgement'
import type { DraftAcknowledgement } from '../../saved-reply.contracts'
import type {
  LoadedReplyTemplateDto,
  ReplyTemplatePreviewDto,
} from '../../../library/contracts'

const preview = previewDraft()
const original = savedReply()
const screen = editorRead(original)
const first = { screen, reply: original }
const adopted = savedReply({
  stateRevision: 8,
  text: preview.text,
  origin: 'provider',
  aiGenerated: true,
  measurementGenerationId: generation,
})
const accept = {
  kind: 'accept_provider' as const,
  ...deliveryBase(screen),
  requestKey: crypto.randomUUID(),
  text: preview.text,
  credential: preview.credential,
}
const result: DraftAcknowledgement = {
  status: 'saved',
  reply: adopted,
  predecessor: 'saved',
  restoreReceipt: 'rv1.reply-restore-v1.some-proof',
}
describe('acknowledgement before publication', () => {
  it('compares the predecessor and every returned field used to adopt the suggestion', () => {
    const accepted = acknowledgeDraft(first, accept, result, preview)
    expect(accepted.reply).toEqual(adopted)
    expect(accepted.screen.expectedReply).toEqual({ id: pair.id, stateRevision: 8 })
    expect(accepted.screen.replyInputVersion).toBe(scope.replyInputVersion)
    expect(accepted.baseline).toEqual({ text: preview.text, generationId: generation })
    expect(submissionFor(accepted)).toEqual({
      reviewId: scope.reviewId,
      expectedReply: { id: pair.id, stateRevision: 8 },
      expectedInputVersion: scope.replyInputVersion,
      measurement: {
        replyId: pair.id,
        replyRevision: 8,
        generationId: generation,
        distance: 0,
      },
    })
  })
  it.each([
    { id: replyId(crypto.randomUUID()) },
    { id: replyId('') },
    { stateRevision: 7 },
    { stateRevision: 0 },
    { stateRevision: 9 },
    { stateRevision: 1.2 },
    { text: 'other' },
    { replyLanguageTag: null },
    { origin: 'local' as const },
    { aiGenerated: false },
    { status: 'pending_approval' as const },
  ])('rejects unusable credentials or scope %#', (changes) => {
    expect(() =>
      acknowledgeDraft(
        first,
        accept,
        { ...result, reply: { ...adopted, ...changes } },
        preview,
      ),
    ).toThrow(/review/i)
  })
  it('keeps the original comparison for genuine edits and never guesses a baseline after reload', () => {
    const saved = acknowledgeDraft(first, accept, result, preview)
    const ack = acknowledgeDraft(
      saved,
      {
        kind: 'text',
        ...deliveryBase(saved.screen),
        text: 'Changed',
        replyLanguageTag: 'en-Latn',
      },
      {
        ...result,
        reply: savedReply({
          stateRevision: 9,
          text: 'Changed',
          measurementGenerationId: generation,
        }),
      },
    )
    expect(ack.baseline).toEqual(saved.baseline)
    expect(submissionFor(ack).measurement!.distance).toBeGreaterThan(0)
    expect(submissionFor({ ...ack, baseline: undefined }).measurement).toMatchObject({
      replyRevision: 9,
      distance: null,
    })
    expect(baselineFor(null, ack.baseline)).toBeUndefined()
    expect(submissionFor(first).measurement).toBeUndefined()
    expect(
      submissionFor({
        ...ack,
        reply: savedReply({
          stateRevision: 9,
          measurementGenerationId: crypto.randomUUID(),
        }),
      }).measurement?.distance,
    ).toBeNull()
  })
  it('needs a positive pair even with measurement off', () => {
    expect(() => submissionFor({ reply: null, screen: editorRead() })).toThrow(/review/i)
    expect(() =>
      submissionFor({ ...first, reply: savedReply({ stateRevision: 6 }) }),
    ).toThrow(/review/i)
  })
  it('preserves normalized text and an unchanged rejected AI origin while acknowledging exactly one revision', () => {
    const rejected = savedReply({
      status: 'rejected',
      aiGenerated: true,
      origin: 'provider',
    })
    const opened = savedReply({ ...rejected, status: 'draft', stateRevision: 8 })
    const cmd = {
      kind: 'text' as const,
      ...deliveryBase(screen),
      text: ' ' + rejected.text + ' ',
      replyLanguageTag: 'en-Latn',
    }
    const ack = { ...result, predecessor: 'unchanged' as const, reply: opened }
    const saved = acknowledgeDraft({ ...first, reply: rejected }, cmd, ack)
    expect(saved.reply).toEqual(opened)
    expect(() =>
      acknowledgeDraft({ ...first, reply: rejected }, cmd, {
        ...ack,
        reply: { ...opened, origin: 'manual', aiGenerated: false },
      }),
    ).toThrow(/review/i)
    expect(
      acknowledgeDraft(saved, { ...cmd, expectedReply: saved.screen.expectedReply }, ack)
        .reply,
    ).toEqual(opened)
  })
})

const choice: ReplyTemplatePreviewDto = {
  kind: 'preview_library',
  choiceId: '3'.repeat(64),
  ref: 'builtin:RO5',
  templateRevision: 3,
  expectedReply: pair,
  text: 'Thank you for sharing your thoughts.',
  languageTag: 'en-Latn',
  bodyOnly: true,
  unfinished: [],
  hasAlternativeWording: true,
  reviewed: { wordingKey: '3', inputVersion: 'f'.repeat(64), confirmation: 'signed' },
}
const libraryResult: LoadedReplyTemplateDto = {
  ...savedReply({ stateRevision: 8, text: choice.text }),
  acknowledgement: {
    origin: 'library_load',
    choiceId: choice.choiceId,
    ref: choice.ref,
    templateRevision: 3,
    wordingKey: '3',
    successor: { id: pair.id, stateRevision: 8 },
    restorationReceipt: result.restoreReceipt,
    predecessor: 'saved',
    warnings: [],
    replyInputVersion: scope.replyInputVersion,
  },
  hasAlternativeWording: true,
  duplicateCheck: null,
}
describe('one acknowledged library write', () => {
  it('checks the review, exact displayed wording, language and the frozen input', () => {
    const saved = acknowledgeLibrary(first, choice, libraryResult, 'Appreciation')
    expect(saved).toMatchObject({
      reply: { origin: 'local', stateRevision: 8 },
      title: 'Appreciation',
    })
    expect(saved.reply).not.toHaveProperty('acknowledgement')
    expect(saved).not.toHaveProperty('baseline')
    for (const delta of [
      { replyInputVersion: crypto.randomUUID() },
      { wordingKey: '2' },
      { predecessor: 'unchanged' as const },
      { choiceId: '' },
    ]) {
      expect(() =>
        acknowledgeLibrary(
          first,
          choice,
          {
            ...libraryResult,
            acknowledgement: { ...libraryResult.acknowledgement!, ...delta },
          },
          'Appreciation',
        ),
      ).toThrow(/review/i)
    }
  })
  it('an identical already-loaded reply can return the same revision without creating another Undo', () => {
    const same = savedReply({ text: choice.text, origin: 'local' })
    const firstLoad = { ...first, reply: same }
    const result = {
      ...libraryResult,
      stateRevision: 7,
      acknowledgement: {
        ...libraryResult.acknowledgement!,
        successor: pair,
        predecessor: 'unchanged' as const,
        restorationReceipt: null,
      },
    }
    expect(acknowledgeLibrary(firstLoad, choice, result, null).reply?.stateRevision).toBe(
      7,
    )
    expect(() => acknowledgeLibrary(first, choice, result, null)).toThrow(/review/i)
  })
})
