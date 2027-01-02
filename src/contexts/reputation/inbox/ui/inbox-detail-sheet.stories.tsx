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
import type { InboxItem } from '#/contexts/reputation/public-api'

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

// The phone grid's 16 px gutter on every surface of the sheet, a header bar with
// at least 2 px of air above and below its 44 px buttons, and no 1 px border-l at
// x=0 (the sheet is full width below `sm`).
// The composer keeps its horizontal gutter even when its vertical padding shrinks.
export const PhoneGutters: Story = {
  ...Open,
  play: async () => {
    const body = within(document.body)
    const sheet = document.body.querySelector('[data-slot="sheet-content"]')
    expect(sheet).toHaveClass('max-sm:border-l-0')
    const bar = await headerBar()
    expect(bar).toHaveClass('max-md:h-[49px]', 'max-md:px-4')
    const inside = bar.getBoundingClientRect().top
    for (const button of within(bar).getAllByRole('button')) {
      const { top, bottom } = button.getBoundingClientRect()
      expect(top - inside).toBeGreaterThanOrEqual(2)
      expect(inside + bar.clientHeight - bottom).toBeGreaterThanOrEqual(2)
    }
    expect(body.getByRole('region', { name: 'Case status' })).toHaveClass('max-md:px-4')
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
