// Inbox detail sheet — the mobile slide-over detail view. Same detailState
// branching as the desktop panel (loading / error / populated), mounted inside
// a Sheet. Renders InboxDetailContent when loaded, which is permission-gated.
// The sheet is a Radix portal, so its markup lives on document.body rather than
// in the story canvas — queries below are scoped accordingly.
// Its writing view has its own stories (`inbox-detail-sheet-writing.stories.tsx`).
import type { Meta, StoryObj } from '@storybook/react'
import { expect, waitFor, userEvent, within } from 'storybook/test'
import { withRole } from '../../../../../.storybook/AuthedRouterDecorator'
import {
  detailFns,
  InboxDetailSheet,
  item,
  makeDetailState,
  openArgs,
  reviewDetail,
  waitingReply,
} from '../../../../../.storybook/inbox-detail-sheet-fixtures'
import {
  actionsOf,
  caseToolbar,
  expectActions,
  expectFacts,
  expectHeader,
  expectHeaderButtonsFree,
  expectRingOnScreen,
  factsOf,
} from '../../../../../.storybook/inbox-case-area'
import type { InboxItem, ResponseTargetView } from '#/contexts/reputation/public-api'
import { atWindowSize } from '#/shared/testing/phone-width'

const meta: Meta<typeof InboxDetailSheet> = {
  title: 'Inbox/Detail Sheet',
  component: InboxDetailSheet,
  tags: ['autodocs'],
  parameters: {
    layout: 'fullscreen',
    viewport: { defaultViewport: 'mobileStaff' },
  },
}
export default meta
type Story = StoryObj<typeof InboxDetailSheet>

// Open + loaded review → InboxDetailContent inside the slide-over (PM grants
// reply.manage, so the editor renders).
export const Open: Story = {
  decorators: [withRole('PropertyManager')],
  args: openArgs,
  play: async () => {
    const body = within(document.body)
    // The case toolbar rides inside the sheet's bounded column, above the
    // single scroller, and the assignment directory reaches it through the
    // sheet.
    const toolbar = within(body.getByRole('region', { name: 'Case status' }))
    await expect(
      toolbar.getByRole('button', { name: 'Assignment: Unassigned' }),
    ).toBeVisible()
    // Escalate is the toolbar's third member, not a
    // header button — and the ONLY one in the sheet, so the e2e journeys'
    // page-wide `exact` lookup still resolves to a single control.
    await expect(toolbar.getByRole('button', { name: 'Escalate' })).toBeVisible()
    await expect(body.getAllByRole('button', { name: 'Escalate' })).toHaveLength(1)
  },
}

// Opening puts focus on the sheet itself, so the back arrow's label stays shut;
// the arrow is still the first stop for a keyboard.
export const OpensWithoutALabel: Story = {
  ...Open,
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async () => {
    const body = within(document.body)
    const back = await body.findByRole('button', { name: 'Back to list' })
    const sheet = document.body.querySelector('[data-slot="sheet-content"]')
    await waitFor(() => expect(document.activeElement).toBe(sheet))
    await expect(document.querySelector('[data-slot="tooltip-content"]')).toBeNull()
    await userEvent.tab()
    await expect(back).toHaveFocus()
  },
}

const headerBar = async () =>
  (await within(document.body).findByRole('button', { name: 'Back to list' })).closest(
    'header',
  )!

/** The header names the kind. With one property on screen it says no property. */
export const HeaderNamesTheKind: Story = {
  ...Open,
  play: async () => {
    const bar = await headerBar()
    await expect(bar).toHaveTextContent(/^Google review$/)
    await expect(bar.querySelector('svg.lucide-star')).toBeNull()
  },
}

/** Where several properties are on screen, it also says which one this is. */
export const HeaderNamesTheProperty: Story = {
  ...Open,
  args: { ...Open.args, showPropertyName: true },
  play: async () => {
    const bar = await headerBar()
    await expect(bar).toHaveTextContent(/^Google review· Acme Hotel$/)
  },
}

const escalatedAtLongName: InboxItem = {
  ...item,
  isEscalated: true,
  propertyName: 'Seaside Rooms at Whitstable Harbour Inn',
}

/**
 * The narrowest supported phone. The property's name is the one thing in the header
 * that may give, so the way back and the menu stay on the screen beside a long one.
 */
export const HeaderAt320: Story = {
  ...Open,
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  args: {
    ...Open.args,
    item: escalatedAtLongName,
    showPropertyName: true,
    detailState: makeDetailState({
      ...Open.args?.detailState,
      currentItem: escalatedAtLongName,
    }),
  },
  play: async () => {
    const body = within(document.body)
    const bar = await headerBar()
    const name = within(bar).getByText('· Seaside Rooms at Whitstable Harbour Inn')
    await expect(name).toBeVisible()
    expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth)
    await expect(body.getByRole('button', { name: 'Back to list' })).toBeVisible()
    await expect(
      body.getByRole('button', { name: 'More actions for this review' }),
    ).toBeVisible()
    const toolbar = within(body.getByRole('region', { name: 'Case status' }))
    await expect(toolbar.getByRole('button', { name: 'Resolve' })).toBeVisible()
    // The only way out of the sheet is named for where it goes.
    expect(body.queryByRole('button', { name: 'Close' })).toBeNull()
  },
}

const DAY_MS = 24 * 60 * 60_000
const overdueByADay: ResponseTargetView = {
  inboxItemId: item.id,
  cycleNumber: 1,
  organizationId: item.organizationId,
  propertyId: item.propertyId,
  targetKind: 'google_review_response',
  eligibility: 'measured',
  durationMinutes: 2_880,
  policySource: 'organization_policy',
  policyVersion: 1,
  startAt: new Date(Date.now() - 3 * DAY_MS),
  dueAt: new Date(Date.now() - DAY_MS),
  completionAt: null,
  result: null,
  stopReason: null,
  propertyTimezone: 'America/New_York',
  excludedFromReporting: false,
  evaluation: { state: 'active', overdue: true, elapsedMinutes: 4_320 },
}

/** The phones the top of a review is measured on: the narrowest, a common and a large one. */
const PHONES = [320, 390, 440] as const

const onEachPhone = async (check: () => void) => {
  for (const width of PHONES) {
    await atWindowSize({ width, height: 844 }, async () => {
      await waitFor(check)
    })
  }
}

/**
 * The facts stand under the title in the header's lower half, at the title's own x, and
 * lie over neither of its two buttons; then one even row of three.
 */
export const FactsUnderTheTitle: Story = {
  ...Open,
  args: {
    ...Open.args,
    showPropertyName: true,
    detailState: makeDetailState({
      detail: { ...reviewDetail, responseTarget: overdueByADay },
    }),
  },
  play: async () => {
    await headerBar()
    await onEachPhone(() => {
      expectHeader('above its facts')
      expectHeaderButtonsFree()
      expectFacts(['Open', 'Overdue by 24 h'])
      expectActions(['Assignment: Unassigned', 'Priority: not set', 'Escalate'])
    })
  },
}

/** From `md` the menu keeps the box of the controls it stands among. */
export const MenuOnATablet: Story = {
  ...Open,
  parameters: { viewport: { defaultViewport: 'tablet' } },
  play: async () => {
    const more = await within(document.body).findByRole('button', {
      name: 'More actions for this review',
    })
    expect(more).toHaveStyle({ borderTopWidth: '1px', borderTopStyle: 'solid' })
  },
}

/** A keyboard goes through the top as it is drawn: the header, the facts, the buttons. */
export const TabOrder: Story = {
  ...FactsUnderTheTitle,
  play: async () => {
    const back = await within(document.body).findByRole('button', {
      name: 'Back to list',
    })
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('data-slot', 'sheet-content'),
    )
    const names: Array<string | null> = []
    for (let stop = 0; stop < 6; stop += 1) {
      await userEvent.tab()
      const at = document.activeElement
      if (!(at instanceof HTMLElement)) throw new Error('the focus is on no control')
      names.push(at.getAttribute('aria-label') ?? at.textContent)
      expectRingOnScreen(at)
    }
    await expect(names).toEqual([
      back.getAttribute('aria-label'),
      'More actions for this review',
      'Overdue by 24 h. Show timing details',
      'Assignment: Unassigned',
      'Priority: not set',
      'Escalate',
    ])
  },
}

// The phone grid's 16 px gutter on every surface of the sheet, and no 1 px border-l at
// x=0 (the sheet is full width below `sm`).
// The composer keeps its horizontal gutter even when its vertical padding shrinks.
export const PhoneGutters: Story = {
  ...Open,
  play: async () => {
    const body = within(document.body)
    const sheet = document.body.querySelector('[data-slot="sheet-content"]')
    expect(sheet).toHaveClass('max-sm:border-l-0')
    const bar = await headerBar()
    const [back, more] = within(bar).getAllByRole('button')
    expect(back?.querySelector('svg')?.getBoundingClientRect().left).toBe(16)
    expect(more?.querySelector('svg')?.getBoundingClientRect().right).toBe(
      window.innerWidth - 16,
    )
    expect(actionsOf(caseToolbar())).toHaveStyle({
      paddingLeft: '16px',
      paddingRight: '16px',
    })
    expect(
      body.getByRole('region', { name: 'Conversation' }).firstElementChild,
    ).toHaveClass('max-md:px-4')
    const composer = document.body.querySelector('[class*="@container/reply-workspace"]')
    expect(composer).toHaveClass('px-4', 'max-md:py-2.5')
    expect(composer).toHaveStyle({ paddingLeft: '16px', paddingRight: '16px' })
  },
}

// Open + loading → the toolbar row, the conversation and the composer dock as
// placeholders in the sheet body.
export const Loading: Story = {
  args: {
    open: true,
    onOpenChange: () => {},
    item,
    showPropertyName: false,
    detailState: makeDetailState({ isLoading: true, currentItem: null, detail: null }),
    detailFns,
  },
  play: async () => {
    const body = within(document.body)
    await expect(
      await body.findByRole('region', { name: 'Conversation' }),
    ).toHaveAttribute('aria-busy', 'true')
    expect(body.queryByRole('button', { name: 'Try again' })).toBeNull()
    // The title already stands above its facts, and the facts where they will be.
    expectHeader('above its facts')
    const placeholder = document.body.querySelector('[data-case-toolbar-placeholder]')!
    const title = within(await headerBar()).getByText('Google review')
    const waiting = factsOf(placeholder).querySelector('[data-slot="skeleton"]')!
    expect(waiting.getBoundingClientRect().left).toBe(title.getBoundingClientRect().left)
    expect(factsOf(placeholder).getBoundingClientRect().top).toBe(
      title.getBoundingClientRect().bottom,
    )
    // The composer's placeholder is one bar, as tall as the closed reply bar.
    const dock = body.getByRole('region', { name: 'Conversation' }).nextElementSibling
    if (!(dock instanceof HTMLElement)) throw new Error('no composer placeholder')
    const drawn = [...dock.querySelectorAll('[data-slot="skeleton"]')].filter(
      (skeleton) => skeleton.getClientRects().length > 0,
    )
    await expect(drawn).toHaveLength(1)
    await expect(Math.abs(dock.getBoundingClientRect().height - 69)).toBeLessThanOrEqual(
      4,
    )
  },
}

// A reply the manager cannot write on leaves only the note on a phone.
export const WaitingReplyOffersOnlyTheNote: Story = {
  ...Open,
  args: {
    ...Open.args,
    detailState: makeDetailState({ detail: { ...reviewDetail, reply: waitingReply } }),
  },
  play: async () => {
    const body = within(document.body)
    await expect(await body.findByRole('button', { name: 'Add a note…' })).toBeVisible()
    await expect(body.queryByRole('tab', { name: 'Public reply' })).toBeNull()
    await expect(body.queryByRole('button', { name: 'Reply…' })).toBeNull()
  },
}

// Open + error → region error + Try again.
export const ErrorState: Story = {
  args: {
    open: true,
    onOpenChange: () => {},
    item,
    detailState: makeDetailState({
      error: 'This item couldn’t be loaded.',
      currentItem: item,
      detail: null,
    }),
    detailFns,
  },
  // No facts come, so the title stands in the middle of its bar.
  play: async () => {
    await expect(
      await within(document.body).findByRole('button', { name: 'Try again' }),
    ).toBeVisible()
    await onEachPhone(() => expectHeader('alone'))
  },
}

// Closed — the sheet is dismissed (renders null since item gates render too,
// but open=false keeps the trigger state visible for documentation).
export const Closed: Story = {
  args: {
    open: false,
    onOpenChange: () => {},
    item,
    detailState: makeDetailState(),
    detailFns,
  },
}
