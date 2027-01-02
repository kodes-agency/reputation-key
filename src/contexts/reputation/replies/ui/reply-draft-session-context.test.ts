import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  backgroundDraftTarget,
  ReplyDraftSessionProvider,
  useDraftSessionSnapshot,
  useReplyDraftSession,
} from './reply-draft-session-context'
import { BACKGROUND_DRAFT_DWELL_MILLIS } from './reply-draft-session'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import { makeInboxItem } from '../../../../../.storybook/in-memory/inbox-container'
import { ReviewProse } from '#/contexts/reputation/inbox/ui/review-prose'
const item = makeInboxItem({
  id: '750e8400-e29b-41d4-a716-446655440020',
  sourceType: 'review',
})
const detail: InboxItemDetailResult = {
  item,
  reviewText: 'The room was very clean.',
  reviewTranslatedText: null,
  reviewerProfilePhotoUrl: null,
  googleReviewUrl: null,
  googlePropertyReviewsUrl: null,
  reviewContentStatus: 'available',
  reviewRating: 5,
  feedbackComment: null,
  feedbackRatingValue: null,
  reply: null,
  analysis: null,
  feedbackHandling: null,
  responseTarget: null,
  propertyDefaultReplyLanguage: 'en-Latn',
  replyDraftingAvailable: true,
}
function Probe() {
  const session = useReplyDraftSession()?.session
  const state = useDraftSessionSnapshot(session)
  return session && !state.visible
    ? createElement(ReviewProse, { text: 'Original words.', evidence: null })
    : null
}
function DraftingProbe() {
  return String(useReplyDraftSession()?.draftingAvailable)
}
describe('background drafting admission in the detail', () => {
  it('waits two seconds and only admits text, no reply, supported language and current user/property consent', () => {
    expect(BACKGROUND_DRAFT_DWELL_MILLIS).toBe(2000)
    expect(backgroundDraftTarget(detail)).toEqual({ kind: 'property_default' })
    for (const patch of [
      { reviewText: '' },
      { replyDraftingAvailable: false },
      { propertyDefaultReplyLanguage: 'tr-Latn' },
    ]) {
      expect(backgroundDraftTarget({ ...detail, ...patch })).toBeNull()
    }
    expect(backgroundDraftTarget(null)).toBeNull()
  })
  it('tells the editor whether drafting is on for the item in front of it', () => {
    const otherItem = makeInboxItem({
      id: '750e8400-e29b-41d4-a716-446655440099',
      sourceType: 'review',
    })
    const available = (next: InboxItemDetailResult | null) =>
      renderToStaticMarkup(
        createElement(ReplyDraftSessionProvider, {
          item,
          detail: next,
          children: createElement(DraftingProbe),
        }),
      )
    expect(available(detail)).toBe('true')
    for (const next of [
      { ...detail, replyDraftingAvailable: false },
      { ...detail, replyEditor: {} as InboxItemDetailResult['replyEditor'] },
      null,
      { ...detail, item: otherItem },
    ]) {
      expect(available(next)).toBe('false')
    }
  })
  it('owns the stream above the editor without showing hidden state or altering original prose', () => {
    const markup = renderToStaticMarkup(
      createElement(ReplyDraftSessionProvider, {
        item,
        detail,
        children: createElement(Probe),
      }),
    )
    expect(markup).toBe('Original words.')
  })
})
