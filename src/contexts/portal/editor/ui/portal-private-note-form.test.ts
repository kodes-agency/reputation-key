import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PortalPrivateNoteForm } from './portal-private-note-form'
import { PortalDraftAutosaveProvider } from './portal-draft-autosave-context'
import { action, portal } from './__fixtures__/portal-editor-fixtures'

const render = (
  skipPrivateRating: boolean,
  section: 'rating' | 'private-note' = 'rating',
) =>
  renderToStaticMarkup(
    createElement(PortalDraftAutosaveProvider, {
      children: createElement(PortalPrivateNoteForm, {
        section,
        portal: { ...portal, skipPrivateRating },
        mutation: action(async () => undefined),
      }),
    }),
  )

describe('private rating editor', () => {
  it('describes both guest paths in the setting and hides the threshold', () => {
    const html = render(true)
    expect(html).toContain('Go straight to the Google button')
    expect(html).toContain('Start with a private rating')
    expect(html).toContain('data-slot="setting-switch-row"')
    expect(html).toContain('aria-checked="true"')
    expect(html).not.toContain('Offer a private note at')
  })
  it('keeps the threshold when off', () => {
    expect(render(false, 'private-note')).toContain('Offer a private note at')
    expect(render(false, 'private-note')).not.toContain(
      'Go straight to the Google button',
    )
    expect(render(true, 'private-note')).not.toContain('Offer a private note at')
  })
})
