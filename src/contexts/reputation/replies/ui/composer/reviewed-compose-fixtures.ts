// One review and what the server answers about it, for the stories of the reviewed reply
// box. The log it returns is what the box asked for.
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import type { DraftCommand, DraftResult } from '#/shared/reply/draft-session'
import { heldAnswer } from './reply-tools.stories.play'
import {
  editorRead,
  generation,
  previewDraft,
  savedReply,
  scope,
} from './reviewed-editor-fixtures'
import type { ReviewedEditorActions, SubmitReviewed } from './reviewed-editor-actions'
import type { DraftDeliveryCommand } from '../../reply-delivery.contracts'
import type { ReplyDetailWarningPart } from '../../reply-detail.contracts'
import type { SavedReply } from '../../saved-reply.contracts'
import { FIRST, LIST, loadedFrom, preview } from './reviewed-library-fixtures'

const noData = async (): Promise<never> => {
  throw Error('Unexpected request')
}
export type Mode =
  | 'manual'
  | 'save_held'
  | 'unidentified'
  | 'lost'
  | 'local'
  | 'rating_es'
  | 'phrase_es'
  | 'no_phrase'
  | 'no_opening'
  | 'no_style'
  | 'detected'
  | 'same_tag'
  | 'provider'
  | 'missing_receipt'
  | 'provider_refused'
  | 'provider_held'
  | 'refused_late'
  | 'stale'
  | 'no_language'
  | 'details_to_check'
  | 'details_refused'

/** An approved name of which the title is gone. */
const EDITED_SIGNATURE = {
  blockId: '0b8f6a52-6f4e-4d38-9d1f-3c5a8a1f0c11',
  kind: 'signer',
  attachedLanguageTag: 'en-Latn',
  highlights: [{ start: 3, end: 11 }],
  absent: false,
  cleanupRequired: false,
  reasons: ['edited'],
  actions: ['remove', 'reapply'],
} satisfies ReplyDetailWarningPart

/** The reply that is saved when the box opens. */
function storyStart(mode: Mode, explicit: boolean): SavedReply | null {
  if (mode === 'detected') return savedReply({ replyLanguageTag: 'bg-Cyrl' })
  if (explicit || mode === 'no_language') return savedReply({ replyLanguageTag: null })
  if (mode === 'missing_receipt' || mode === 'stale') return savedReply()
  if (mode !== 'details_to_check' && mode !== 'details_refused') return null
  const { blockId, highlights } = EDITED_SIGNATURE
  return savedReply({
    warnings: [{ blockIds: [blockId], highlights, parts: [EDITED_SIGNATURE] }],
  })
}

/** What is known about the languages, where that is not the usual. */
const LANGUAGES: Partial<Record<Mode, Parameters<typeof editorRead>[1]>> = {
  detected: { guestLanguage: null, propertyDefault: 'en-Latn' },
  same_tag: { propertyDefault: 'en-Latn' },
  no_language: { guestLanguage: null, propertyDefault: null },
}

function storyReplySettings(
  mode: Mode,
  local: boolean,
  missing: boolean,
  explicit: boolean,
): Parameters<typeof editorRead>[1] {
  return {
    route: mode === 'rating_es' ? 'rating' : local ? 'short_phrase' : 'written',
    ...(missing
      ? {
          guestLanguage: mode === 'no_phrase' ? null : 'en-Latn',
          localReason:
            mode === 'no_phrase'
              ? ('choose_language' as const)
              : mode === 'no_opening'
                ? ('phrase_opening_unavailable' as const)
                : ('phrase_style_unavailable' as const),
          targets: [] as const,
        }
      : {}),
    ...(explicit
      ? {
          guestLanguage: null,
          propertyDefault: null,
          localReason: 'choose_language' as const,
          targets: ['en-Latn', 'es-Latn'] as const,
        }
      : LANGUAGES[mode]),
  }
}

function storyReviewText(mode: Mode, local: boolean) {
  if (mode === 'rating_es') return null
  if (local) return 'Thank you!'
  if (mode === 'no_language') return 'Ok'
  if (mode === 'detected') return 'Kahvaltı ve bahçeniz çok güzeldi. Teşekkürler!'
  return 'We enjoyed breakfast and the lovely garden.'
}

function storySavedLanguage(
  command: Extract<DraftDeliveryCommand, { text: string }>,
  start: SavedReply | null,
  explicit: boolean,
) {
  if (command.kind === 'text') return command.replyLanguageTag
  if (command.kind === 'restore') return start?.replyLanguageTag ?? null
  return explicit ? 'es-Latn' : 'en-Latn'
}

export function scenario(mode: Mode) {
  const explicit = mode === 'rating_es' || mode === 'phrase_es'
  const missing = mode === 'no_phrase' || mode === 'no_opening' || mode === 'no_style'
  const local = mode === 'local' || explicit || missing
  const provider =
    mode === 'provider' ||
    mode === 'save_held' ||
    mode === 'no_language' ||
    mode === 'lost' ||
    mode === 'detected' ||
    mode === 'same_tag' ||
    mode === 'provider_refused' ||
    mode === 'provider_held' ||
    mode === 'refused_late' ||
    mode === 'details_refused'
  const start = storyStart(mode, explicit)
  const library = { fails: true }
  const loads: Parameters<ReviewedEditorActions['load']>[0][] = []
  const requests: DraftCommand[] = []
  const writes: DraftDeliveryCommand[] = []
  const submits: SubmitReviewed[] = []
  const order: string[] = []
  const measurements: string[] = []
  let saved: SavedReply | null = start
  const save = heldAnswer<void>()
  const refusal = heldAnswer<void>()
  const detail = () => {
    const read = editorRead(saved, storyReplySettings(mode, local, missing, explicit))
    const action = read.action
    return {
      item: {
        sourceType: 'review',
        sourceId: scope.reviewId,
        propertyId: scope.propertyId,
      },
      reviewRating: 5,
      reviewText: storyReviewText(mode, local),
      replyInputVersion: scope.replyInputVersion,
      replyEditor: {
        ...read,
        action: action && {
          ...action,
          staleSelection: mode === 'stale',
          shorter: saved?.origin === 'provider',
          ...(saved?.origin === 'provider'
            ? { shorterTarget: 'review_language' as const }
            : {}),
        },
      },
      reply: saved,
      replyDraftingAvailable: provider || mode === 'missing_receipt',
    } as InboxItemDetailResult
  }
  const actions: ReviewedEditorActions = {
    refresh: async () => detail(),
    check: async () => ({ blocks: [], warnings: [], similar: false, maxSimilarity: 0 }),
    transport: noData,
    list: async (input) => {
      if (library.fails) return noData()
      return 'kind' in input ? preview('w1', FIRST) : LIST
    },
    load: async (input) => {
      if (mode !== 'detected') return noData()
      loads.push(input)
      return loadedFrom(input)
    },
    previewEdit: noData,
    commitEdit: noData,
    measure: (data) => {
      measurements.push(data.event)
    },
    ordinary: async (command, signal): Promise<DraftResult> => {
      requests.push(command)
      if (mode === 'provider_held' && command.kind === 'start' && requests.length === 1)
        await new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      if (mode === 'refused_late') await refusal.request()
      if (
        mode === 'provider_refused' ||
        mode === 'refused_late' ||
        mode === 'details_refused'
      )
        return { status: 'unavailable', reason: 'unavailable' }
      if (explicit && command.target.kind === 'explicit') {
        const draft = previewDraft(true)
        if (draft.status !== 'local_preview') return noData()
        return {
          ...draft,
          target: command.target,
          reason: mode === 'rating_es' ? 'rating' : 'short_phrase',
          scenario: mode === 'rating_es' ? 'stars_4_5' : 'praise',
          languageTag: command.target.tag,
          guestLanguage: null,
          text: 'Muchas gracias por su valoración.',
        }
      }
      if (command.target.kind === 'property_default' && command.targetTag === 'bg-Cyrl')
        return {
          ...previewDraft(),
          target: command.target,
          languageTag: command.targetTag,
          guestLanguage: null,
          text: 'Благодарим Ви за отзива за закуската и градината.',
        }
      if (mode === 'detected')
        return {
          ...previewDraft(),
          languageTag: 'tr-Latn-TR',
          guestLanguage: 'tr-Latn-TR',
          text: 'Kahvaltıyı beğenmenize çok sevindik.',
        }
      return previewDraft(local)
    },
    send: async (command) => {
      writes.push(command)
      order.push(command.kind)
      if (!('text' in command)) return noData()
      if (mode === 'lost' && writes.length === 1) throw Error('Lost acknowledgement')
      if (mode === 'save_held') await save.request()
      const writer = command.kind === 'accept_provider'
      const next = savedReply({
        stateRevision:
          mode === 'unidentified' ? 0 : (command.expectedReply?.stateRevision ?? 0) + 1,
        text: command.text,
        replyLanguageTag: storySavedLanguage(command, start, explicit),
        origin: writer
          ? 'provider'
          : command.kind === 'accept_local'
            ? 'local'
            : 'manual',
        aiGenerated: writer,
        measurementGenerationId: writer ? generation : null,
      })
      return {
        status: 'saved',
        reply: next,
        predecessor: command.kind === 'restore' ? 'none' : saved ? 'saved' : 'absent',
        restoreReceipt:
          explicit && command.kind === 'accept_local'
            ? 'rv1.reply-restore-v1.previous'
            : null,
      }
    },
    acknowledge: (_before, next) => {
      order.push('acknowledge')
      saved = next
    },
    remove: async () => {
      order.push('remove')
    },
    submit: async (data) => {
      order.push('submit')
      submits.push(data)
    },
  }
  const reset = () => {
    library.fails = mode !== 'detected' && mode !== 'save_held'
    loads.length = 0
    requests.length =
      writes.length =
      submits.length =
      order.length =
      measurements.length =
        0
    saved = start
  }
  const args = {
    detail: detail(),
    actions,
    caretRequest: 1,
    isSaving: false,
    useStream: false,
  }
  return {
    requests,
    writes,
    submits,
    order,
    measurements,
    reset,
    args,
    loads,
    library,
    finishSave: () => save.resolve(),
    refuseDraft: () => refusal.resolve(),
    current: () => saved,
  }
}
