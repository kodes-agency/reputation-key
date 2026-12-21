import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ScenarioComparison } from '../scenario-voice.contracts'
import {
  detailsState,
  managerComparison,
  managerReplaced,
} from './reply-details-fixtures'
import { ReplyDetailsImpact } from './reply-details-impact'

const render = (comparison: ScenarioComparison = managerComparison) =>
  renderToStaticMarkup(
    createElement(ReplyDetailsImpact, {
      comparison,
      changes: managerReplaced,
      state: detailsState,
    }),
  )
const text = (html: string) =>
  html
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&#x27;/gu, '’')
    .replace(/\s+/gu, ' ')

describe('ReplyDetailsImpact', () => {
  it('states how many situations change and what the examples are based on', () => {
    const words = text(render())

    expect(words).toContain('4 reply situations change.')
    expect(words).toContain('Harbor Hotel uses English as its default reply language.')
    expect(words).toContain('Existing drafts and published replies keep their wording.')
  })

  it('uses the editor labels for writing choices and rating groups', () => {
    const impact = managerComparison.impacts[0]
    if (!impact) throw new Error('fixture has an impact')
    const source = { beforeSource: 'builtin', afterSource: 'property' }
    const words = text(
      render({
        ...managerComparison,
        impacts: [
          {
            ...impact,
            fields: [
              { ...source, field: 'mode', before: 'new_style', after: 'close_match' },
              { ...source, field: 'order', before: 'issue_first', after: 'praise_first' },
              { ...source, field: 'split', before: 'stars_1_2', after: 'star_1' },
            ],
          },
        ],
      }),
    )
    expect(words).toContain('Before New style After Close match')
    expect(words).toContain('Before Issue first After Praise first')
    expect(words).toContain('Before 1–2 stars, no text After 1 star, no text')
  })

  it('names the role, language and old and new wording of each changed detail', () => {
    const words = text(render())

    expect(words).toContain('Changed signature Front office manager')
    expect(words).toContain(
      'Spanish Before Maria Ivanova, Gerente de recepción After Daniel Brooks, Gerente de recepción',
    )
  })

  it('groups identical changes and keeps each situation and its source', () => {
    const words = text(render())

    expect(words).toContain('Signature in 2 situations')
    expect(words).toContain(
      'Complaint · English · 2 stars Complaint · Bulgarian · 2 stars Set for Complaint · All languages',
    )
    expect(words).toContain(
      'Billing dispute · Spanish · Parking · 1 star · Set for Billing dispute · Spanish · Parking',
    )
  })

  it('labels manual examples and explains an example that cannot be written', () => {
    const words = text(render())

    expect(words.match(/Manual example/gu)).toHaveLength(2)
    expect(words).toContain(
      'This example needs a Spanish signature. Choose one or leave it out.',
    )
    expect(words).toContain('The previous short reply no longer fits these choices.')
  })

  it('shows the first changes and folds the rest behind one control', () => {
    const fields = ['register', 'detail', 'opening', 'order', 'variety'] as const
    const impact = managerComparison.impacts[0]
    if (!impact) throw new Error('fixture has an impact')
    const many: ScenarioComparison = {
      ...managerComparison,
      impacts: fields.map((field) => ({
        ...impact,
        fields: [
          {
            field,
            before: 'a',
            after: 'b',
            beforeSource: 'builtin',
            afterSource: 'property',
          },
        ],
      })),
    }

    const words = text(render(many))

    expect(words).toContain('Formality')
    expect(words).not.toContain('Varied wording')
    expect(words).toContain('Show 2 more changes')
    expect(words).toContain(
      'Complaint · English · 2 stars · Reputation Key default → This property’s reply voice',
    )
    expect(words).toContain('1 reply situation changes.')
  })

  it('says when replies read the same', () => {
    const words = text(
      render({ ...managerComparison, changed: false, impacts: [], examples: [] }),
    )

    expect(words).toContain('Replies read the same as before.')
    expect(words).not.toContain('Where replies change')
  })

  it('distinguishes a saved directory change from an unchanged request', () => {
    const words = text(
      render({ ...managerComparison, changed: true, impacts: [], examples: [] }),
    )
    expect(words).toContain('The directory changes. No reply wording changes.')
    expect(words).not.toContain('0 reply situations')
  })
})
