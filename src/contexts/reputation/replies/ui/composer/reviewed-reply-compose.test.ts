import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '#/components/ui/tooltip'
import type { InboxItemDetailResult } from '#/contexts/reputation/public-api'
import type { ReplyEditorDetails } from '../../reply-editor-inputs.contracts'
import { editorRead, scope } from './reviewed-editor-fixtures'
import type { ReviewedEditorActions } from './reviewed-editor-actions'
import { ReviewedReplyCompose } from './reviewed-reply-compose'

const unexpected = async (): Promise<never> => {
  throw new Error('Rendering a disclosure must not start a reply command')
}
const actions = {
  refresh: unexpected,
  transport: unexpected,
  ordinary: unexpected,
  send: unexpected,
  acknowledge: () => undefined,
  submit: unexpected,
  remove: unexpected,
  measure: () => undefined,
  check: unexpected,
  list: unexpected,
  load: unexpected,
  previewEdit: unexpected,
  commitEdit: unexpected,
} satisfies ReviewedEditorActions

function render(
  route: ReplyEditorDetails['route'],
  useStream: boolean,
  available = true,
) {
  const detail = {
    item: {
      sourceId: scope.reviewId,
      propertyId: scope.propertyId,
      sourceType: 'review',
    },
    replyInputVersion: scope.replyInputVersion,
    reviewText: 'We enjoyed breakfast and the lovely garden.',
    reply: null,
    replyEditor: editorRead(null, { route }),
    replyDraftingAvailable: available,
  } as InboxItemDetailResult
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(ReviewedReplyCompose, {
        detail,
        actions,
        caretRequest: 0,
        isSaving: false,
        useStream,
      }),
    ),
  )
}

describe('reviewed reply drafting disclosure', () => {
  it.each([true, false])(
    'describes the pilot before drafting when streaming is %s',
    (useStream) => {
      const markup = render('written', useStream)
      expect(
        /current redacted review.*You write the reply for serious reports.*revise it once.*declines for safety.*no automatic template.*Nothing publishes automatically.*Draft with AI/.test(
          markup,
        ),
      ).toBe(true)
    },
  )

  it.each(['rating', 'short_phrase', 'manual'] as const)(
    'omits the notice for the %s route even with drafting permission',
    (route) => {
      expect(render(route, true)).not.toContain('current redacted review')
    },
  )

  it('omits the notice when drafting permission is unavailable', () => {
    const markup = render('written', true, false)
    expect(markup).not.toContain('current redacted review')
    expect(markup).toContain('Write a reply…')
  })
})
