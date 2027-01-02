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

const EXPLAIN = 'aria-label="How AI drafting works"'

describe('reviewed reply drafting disclosure', () => {
  it.each([true, false])(
    'describes the pilot from Draft with AI when streaming is %s',
    (useStream) => {
      const markup = render('written', useStream)
      expect(markup).toMatch(
        /Draft with AI.*The AI service that can also analyze your reviews reads this one, with contact details and the customer’s name removed.*Nothing is published on its own\./,
      )
      expect(markup).toContain(EXPLAIN)
    },
  )

  it.each(['rating', 'short_phrase', 'manual'] as const)(
    'omits the explanation for the %s route even with drafting permission',
    (route) => {
      const markup = render(route, true)
      expect(markup).not.toContain('name removed')
      expect(markup).not.toContain(EXPLAIN)
    },
  )

  it('omits the explanation when drafting permission is unavailable', () => {
    const markup = render('written', true, false)
    expect(markup).not.toContain('name removed')
    expect(markup).not.toContain(EXPLAIN)
    expect(markup).toContain('Write a reply…')
  })
})
