// The Inbox's one h1 (UI consistency scan: FRAME-10). It stays in the page at every
// width. In the compact layout it is read and not drawn, because the queue button names
// the queue on screen; beside the queue rail it is drawn, also while a search is on.
// The selection toolbar takes the header over in both.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TooltipProvider } from '#/components/ui/tooltip'
import { InboxListHeader } from './inbox-list-header'
import { CLEARED_INBOX_LIST_FILTERS } from './inbox-filters'
import { ANY_AGE_LABEL } from './inbox-queues'

const baseProps = {
  queue: 'reply',
  queueLabel: 'Needs reply',
  totalCount: 18,
  queueTotal: 42,
  searchQ: undefined,
  filters: CLEARED_INBOX_LIST_FILTERS,
  sort: 'newest',
  onSearchChange: () => undefined,
  onFiltersChange: () => undefined,
  onSortChange: () => undefined,
  onClearFilters: () => undefined,
} as const

const render = (props: Partial<Parameters<typeof InboxListHeader>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(InboxListHeader, { ...baseProps, ...props }),
    ),
  )

const markup = render()
const compact = render({ isCompactLayout: true })
const headings = (html: string) => html.match(/<h1[\s>]/gu) ?? []
const DRAWN_HEADING = /<h1(?![^>]*sr-only)[^>]*>Needs reply<\/h1>/u
const READ_HEADING = /<h1[^>]*class="sr-only"[^>]*>Needs reply<\/h1>/u

describe('InboxListHeader heading', () => {
  it('draws the queue name as its one h1 beside the queue rail', () => {
    expect(headings(markup)).toHaveLength(1)
    expect(markup).toMatch(DRAWN_HEADING)
  })

  it('keeps the h1 drawn above the search field while a search is on', () => {
    const html = render({ searchQ: 'breakfast' })

    expect(headings(html)).toHaveLength(1)
    expect(html).toMatch(DRAWN_HEADING)
    expect(html).toContain('aria-label="Search reviews"')
    expect(html).toContain('value="breakfast"')
  })

  it('reads the h1 in the compact layout without drawing it, and no count beside it', () => {
    expect(headings(compact)).toHaveLength(1)
    expect(compact).toMatch(READ_HEADING)
    expect(compact).not.toContain('>18<')
  })

  it('keeps one h1, read and not drawn, while the selection toolbar is shown', () => {
    const html = render({ selectionToolbar: createElement('div', null, '3 selected') })

    expect(headings(html)).toHaveLength(1)
    expect(html).toMatch(READ_HEADING)
    expect(html).toContain('3 selected')
  })
})

describe('InboxListHeader Select button', () => {
  it('shows beside the queue rail on a touch screen only, where no pointer can hover a row', () => {
    const html = render({ onStartSelection: () => undefined })
    const select = /<button[^>]*aria-label="Select items"[^>]*>/u.exec(html)?.[0] ?? ''
    const classes = /class="([^"]*)"/u.exec(select)?.[1]?.split(' ')

    expect(classes).toEqual(
      expect.arrayContaining(['hidden', 'pointer-coarse:inline-flex']),
    )
  })
})

describe('InboxListHeader count', () => {
  const count = (html: string) => />(18|–)</u.exec(html)?.[1]

  it('quotes the list count once it is known', () => {
    expect(count(render({ queue: 'replied', queueLabel: 'Replied' }))).toBe('18')
  })

  it('shows a dash, not a count, while the list is on its way', () => {
    // A pending or kept list has no count of its own: 0 would be a claim.
    const html = render({ queue: 'replied', queueLabel: 'Replied', isLoading: true })
    expect(count(html)).toBe('–')
  })

  it('leaves the number of a whole queue to the rail', () => {
    expect(count(markup)).toBeUndefined()
    expect(count(render({ isLoading: true }))).toBeUndefined()
  })

  it('counts a queue the rail shows without a number', () => {
    expect(count(render({ queue: 'older', queueLabel: 'Older' }))).toBe('18')
    expect(count(render({ queue: 'handled', queueLabel: 'Handled' }))).toBe('18')
  })

  it('counts what a filter or a search left, which the rail does not know', () => {
    const filters = { ...CLEARED_INBOX_LIST_FILTERS, ratingMax: 3 }

    expect(count(render({ filters }))).toBe('18')
    expect(count(render({ searchQ: 'breakfast' }))).toBe('18')
  })

  it('counts All open when it holds every age, where the rail has the smaller number', () => {
    const filters = { ...CLEARED_INBOX_LIST_FILTERS, since: '2026-11-01' }

    expect(count(render({ queue: 'open', queueLabel: ANY_AGE_LABEL, filters }))).toBe(
      '18',
    )
  })
})
