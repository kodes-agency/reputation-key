import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type {
  ReplyDetailWarningGroup,
  ReplyDetailWarningPart,
} from '#/contexts/reputation/replies/reply-detail.contracts'
import { ReplyDetailHighlights } from './reply-detail-highlights'
import { ReplyDetailRepair } from './reply-detail-repair'
import { groupTitle, partReasons, reviewWords } from './reply-detail-repair-words'
import type { DetailRepairPreview } from './reply-detail-repair-model'

const SIGNER = '0b8f6a52-6f4e-4d38-9d1f-3c5a8a1f0c11'
const CONTACT = '4c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const TEXT = 'Thank you for staying with us.\n\nMaya'

const part = (
  overrides: Partial<ReplyDetailWarningPart> = {},
): ReplyDetailWarningPart => ({
  blockId: SIGNER,
  kind: 'signer',
  attachedLanguageTag: 'en-Latn',
  highlights: [{ start: 32, end: 36 }],
  absent: false,
  cleanupRequired: false,
  reasons: ['edited'],
  actions: ['remove', 'reapply'],
  ...overrides,
})

const group = (...parts: ReplyDetailWarningPart[]): ReplyDetailWarningGroup => ({
  blockIds: parts.map((p) => p.blockId),
  highlights: parts.flatMap((p) => p.highlights),
  parts,
})

const preview = (overrides: Partial<DetailRepairPreview> = {}): DetailRepairPreview => ({
  status: 'detail_preview',
  outcome: 'text',
  resultText: 'Thank you for staying with us.',
  removed: [{ start: 30, end: 36 }],
  inserted: [],
  resolvedBlockIds: [SIGNER],
  ...overrides,
})

const render = (
  warnings: readonly ReplyDetailWarningGroup[],
  disabled = false,
  text = TEXT,
): string =>
  renderToStaticMarkup(
    createElement(ReplyDetailRepair, {
      text,
      warnings,
      disabled,
      onPreview: vi.fn(async () => preview()),
      onResolve: vi.fn(async () => undefined),
    }),
  )

describe('detail repair words', () => {
  it('names the kinds a group holds', () => {
    expect(groupTitle(group(part()))).toBe('Signature needs review')
    expect(groupTitle(group(part({ blockId: CONTACT, kind: 'contact' })))).toBe(
      'Contact details need review',
    )
    expect(groupTitle(group(part({ blockId: CONTACT, kind: 'contact' }), part()))).toBe(
      'Contact details and signature need review',
    )
  })

  it('says why, including a detail that is gone and text that may be prose', () => {
    expect(
      partReasons(
        part({ reasons: ['edited', 'language_changed'], cleanupRequired: true }),
      ),
    ).toEqual([
      'It was edited after it was added.',
      'The reply language changed since it was added, so it cannot be reapplied.',
      'Some highlighted text may be your own words. Check it before removing.',
    ])
    expect(partReasons(part({ absent: true, reasons: ['edited'] }))).toEqual([
      'Nothing of it is left in the reply.',
    ])
    expect(partReasons(part({ reasons: ['reference_erased'] }))).toEqual([
      'Its directory entry is no longer available. You can only remove it.',
    ])
  })

  it('words an ordinary change as a reversible review', () => {
    expect(reviewWords(TEXT, preview())).toEqual({
      title: 'Review the change',
      description: 'The highlighted text is removed. Nothing else in the draft changes.',
      confirmLabel: 'Apply change',
      pendingLabel: 'Applying…',
      cancelLabel: 'Cancel',
      tone: 'neutral',
    })
    expect(
      reviewWords(TEXT, preview({ inserted: [{ start: 32, end: 50 }] })).description,
    ).toBe(
      'The highlighted text is removed and the approved detail is put back. Nothing else in the draft changes.',
    )
    expect(
      reviewWords(TEXT, preview({ resultText: TEXT, removed: [], inserted: [] }))
        .description,
    ).toBe('The words stay as they are. The warning is cleared.')
  })

  it('says exactly what happens when removal leaves nothing', () => {
    expect(
      reviewWords(TEXT, preview({ outcome: 'removed', resultText: '' })),
    ).toMatchObject({
      title: 'Remove this empty draft',
      confirmLabel: 'Delete draft',
      cancelLabel: 'Keep draft',
      tone: 'destructive',
    })
    expect(
      reviewWords(TEXT, preview({ outcome: 'cleared', resultText: '' })),
    ).toMatchObject({
      title: 'Clear this draft and keep its publication record',
      confirmLabel: 'Clear draft',
      cancelLabel: 'Keep draft',
      tone: 'destructive',
    })
  })
})

describe('ReplyDetailHighlights', () => {
  it('marks code-point ranges and names the highlight for assistive technology', () => {
    const markup = renderToStaticMarkup(
      createElement(ReplyDetailHighlights, {
        text: 'Danke 😊 Maya',
        ranges: [{ start: 8, end: 12 }],
      }),
    )
    expect(markup).toContain('Danke 😊 ')
    expect(markup).toMatch(/<mark[^>]*>.*Maya.*<\/mark>/)
    expect(markup).toContain('Highlight start')
    expect(markup).toContain('highlight end')
  })

  it('draws the words plain when a range does not fit them', () => {
    const markup = renderToStaticMarkup(
      createElement(ReplyDetailHighlights, {
        text: 'Maya',
        ranges: [{ start: 1, end: 9 }],
      }),
    )
    expect(markup).not.toContain('<mark')
    expect(markup).toContain('Maya')
  })
})

describe('ReplyDetailRepair', () => {
  it('draws nothing without a warning', () => {
    expect(render([])).toBe('')
  })

  it('shows one warning per group with its choice and a review action, never a block ID', () => {
    const markup = render([group(part())])
    expect(markup).toContain('Signature needs review')
    expect(markup).toContain('It was edited after it was added.')
    expect(markup).toContain('Reapply')
    expect(markup).toContain('Remove')
    expect(markup).toContain('Review change')
    expect(markup).not.toContain(SIGNER)
  })

  it('offers no choice where removal is the only action', () => {
    const markup = render([group(part({ actions: ['remove'], reasons: ['retired'] }))])
    expect(markup).not.toContain('Reapply')
    expect(markup).toContain('Review removal')
  })

  it('holds every control while the caller disables the repair', () => {
    const markup = render([group(part())], true)
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Review change/)
    expect(markup.match(/role="radio"[^>]*disabled=""/g)).toHaveLength(2)
  })

  it('cannot review a part with no permitted action', () => {
    const markup = render([group(part({ actions: [] }))])
    expect(markup).toContain('No change can be made here.')
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>[^<]*Review removal/)
  })
})
