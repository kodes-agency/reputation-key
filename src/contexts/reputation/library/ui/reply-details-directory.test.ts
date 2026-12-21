import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ScenarioChanges } from '../scenario-voice.contracts'
import {
  ReplyDetailsDirectory,
  type ReplyDetailsDirectoryProps,
} from './reply-details-directory'
import {
  DESK_ID,
  NO_CHANGES,
  detailsState,
  managerReplaced,
} from './reply-details-fixtures'

const noop = () => undefined
const render = (props: Partial<ReplyDetailsDirectoryProps> = {}) =>
  renderToStaticMarkup(
    createElement(ReplyDetailsDirectory, {
      state: detailsState,
      changes: NO_CHANGES,
      onChange: noop,
      ...props,
    }),
  )
/** The visible words, without markup. */
const text = (html: string) => html.replace(/<[^>]+>/gu, ' ').replace(/\s+/gu, ' ')
const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*>(.*?)<\/button>/gu)].map((match) =>
    text(match[1] ?? '').trim(),
  )

describe('ReplyDetailsDirectory', () => {
  it('lists signatures and contacts with every language and how widely each is shared', () => {
    const words = text(render())

    expect(words).toContain('Signatures')
    expect(words).toContain('Contacts')
    expect(words).toContain('All languages Maria Ivanova, Front office manager')
    expect(words).toContain('Spanish Maria Ivanova, Gerente de recepción')
    expect(words).toContain('Shared by 9 reply situations, from 3 settings.')
    expect(words).toContain('Shared by 6 reply situations, from 2 settings.')
  })

  it('starts calm: where a detail is used stays folded and nothing is staged', () => {
    const html = render()

    expect(text(html)).not.toContain('Chosen for Billing dispute')
    expect(buttons(html)).toEqual(
      expect.arrayContaining([
        'Add detail',
        'Edit Front office manager',
        'Remove Front desk email',
        'Show where',
      ]),
    )
    expect(html).not.toContain('not in your changes yet')
  })

  it('shows a staged replacement with its new wording and a way to undo it', () => {
    const html = render({ changes: managerReplaced })

    expect(text(html)).toContain('Front office manager Changed')
    expect(text(html)).toContain('Daniel Brooks, Gerente de recepción')
    expect(buttons(html)).toContain('Undo change Front office manager')
  })

  it('keeps a removal open until every remaining use has a replacement or is left out', () => {
    const changes: ScenarioChanges = {
      rows: [],
      details: [{ action: 'retire', id: DESK_ID, expectedRevision: 1 }],
    }

    const html = render({ changes })

    expect(text(html)).toContain('Front desk email Being removed')
    expect(text(html)).toContain('Remove Front desk email?')
    expect(text(html)).toContain('Instead, in 2 settings that choose it')
    expect(text(html)).toContain(
      'No other contact has a version for every language these settings use.',
    )
    expect(buttons(html)).not.toContain('Edit Front desk email')
    expect(buttons(html)).toEqual(
      expect.arrayContaining(['Keep contact', 'Remove contact']),
    )
  })

  it('says when there is nothing of a type yet', () => {
    const words = text(render({ state: { ...detailsState, rows: [], details: [] } }))

    expect(words).toContain('No signatures yet.')
    expect(words).toContain('No contacts yet.')
  })

  it('disables every control while the parent is busy', () => {
    const html = render({ disabled: true })

    const tags = [...html.matchAll(/<button[^>]*>/gu)].map((match) => match[0])
    expect(tags.length).toBeGreaterThan(0)
    expect(
      tags.filter((tag) => !tag.includes('disabled') && !tag.includes('aria-controls')),
    ).toEqual([])
  })
})
