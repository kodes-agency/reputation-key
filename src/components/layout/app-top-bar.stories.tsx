// Storybook stories for AppTopBar — the authenticated header bar.
// AppTopBar renders the sidebar trigger, the notification bell (with an unread
// count badge fed by NotificationPanel), and the signed-in user's avatar/menu.
// Stateful: useThemeMode() reads the persisted theme on mount and the menu holds
// the Light / Dark / System control; the sign-out item calls authClient.signOut()
// on click.
//
// notificationFns is a prop bundle (Phase-1 fn-as-prop channel). Each entry is
// wrapped by useActionMutation(useServerFn(...)) inside the notification hooks, so the
// story feeds plain callables cast to each fn brand — the same pattern every
// notification/inbox story uses. No value import from #/contexts/*/server/**.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { useSidebar } from '#/components/ui/sidebar'
import { SidebarStoryProvider } from '../../../.storybook/SidebarStoryProvider'
import { textBox } from '../../../.storybook/text-box'
import type { NotificationServerFns } from '#/contexts/feed/feed/ui/types'
import { PRODUCT_UPDATES } from '#/shared/whats-new/entries'
import {
  productUpdatesStoryClient,
  productUpdatesStoryState,
} from '../../../.storybook/stubs/product-updates-server'
import { AppTopBar } from './app-top-bar'

// Build a notification-fn bundle from a desired unread count. getList returns
// an empty page so the panel (mounted on open) renders its empty state
// gracefully; the mutation fns are inert. User settings are pulled only when
// the panel opens so timestamps can use the persisted locale and timezone.
function makeNotificationFns(count: number): NotificationServerFns {
  const inert = <K extends keyof NotificationServerFns>(
    result: unknown,
  ): NotificationServerFns[K] =>
    (async () => result) as unknown as NotificationServerFns[K]

  return {
    getFeedHead: inert<'getFeedHead'>({
      page: { notifications: [], hasMore: false, nextCursor: null },
      unreadCount: count,
      filterUnreadCount: count,
      watermark: 'app-top-bar-story',
    }),
    getList: inert<'getList'>({ notifications: [], hasMore: false, nextCursor: null }),
    markRead: inert<'markRead'>(undefined),
    markUnread: inert<'markUnread'>(undefined),
    markAllRead: inert<'markAllRead'>(undefined),
    dismiss: inert<'dismiss'>(undefined),
    dismissAll: inert<'dismissAll'>(undefined),
    muteCategory: inert<'muteCategory'>({ previous: null }),
    restore: inert<'restore'>(null),
    undoMuteCategory: inert<'undoMuteCategory'>(undefined),
    getUserSettings: inert<'getUserSettings'>(null),
    getInboxPropertyCounts: async () => ({
      queue: 'reply',
      total: 0,
      byProperty: {},
      replyStages: true,
    }),
  }
}

const user = {
  id: 'user-1',
  name: 'Ada Lovelace',
  email: 'ada@example.com',
  image: null,
}

/**
 * The sidebar the trigger names in `aria-controls`. The shell draws the bar beside
 * a real sidebar; these stories draw the bar alone, so an empty stand-in carries
 * the id, or the reference would point at nothing (axe: aria-valid-attr-value).
 */
function SidebarStandIn() {
  const { sidebarId } = useSidebar()
  return <div id={sidebarId} hidden />
}

const meta: Meta<typeof AppTopBar> = {
  title: 'Layout/AppTopBar',
  component: AppTopBar,
  tags: ['autodocs'],
  parameters: { layout: 'fullscreen' },
  decorators: [
    (Story) => (
      <SidebarStoryProvider>
        <SidebarStandIn />
        <main className="relative flex w-full flex-1 flex-col bg-background">
          <Story />
        </main>
      </SidebarStoryProvider>
    ),
  ],
}
export default meta
type Story = StoryObj<typeof AppTopBar>

// Default: no avatar image → initials fallback, unread count of 3 → badge.
export const Default: Story = {
  args: { user, notificationFns: makeNotificationFns(3) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // User menu trigger shows the initials fallback (image is null).
    expect(await canvas.findByText(/^al$/i)).toBeInTheDocument()
    // Every other page keeps its 52 px bar: only a full-bleed surface shrinks it
    // to 44 px on a phone. The height is `--app-top-bar-height` (styles.css), the
    // one the page's sticky elements sit under, and the bar is sticky itself. A
    // class pin.
    const bar = canvasElement.querySelector('header')
    expect(bar).toHaveClass(
      'sticky',
      'top-0',
      'z-20',
      'h-(--app-top-bar-height)',
      'bg-card',
    )
    expect(bar).not.toHaveAttribute('data-full-bleed')
  },
}

// Avatar image supplied → the <img> renders instead of the initials block.
export const WithAvatarImage: Story = {
  args: {
    user: { ...user, image: 'https://placehold.co/64?text=avatar' },
    notificationFns: makeNotificationFns(3),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // The avatar <img> uses alt="" (decorative), so it has no role="img" in
    // the accessibility tree — query the element directly and assert its src.
    const avatar = await canvas.findByAltText('')
    expect(avatar).toHaveAttribute('src', 'https://placehold.co/64?text=avatar')
  },
}

// Zero unread → no count badge on the bell.
export const NoNotifications: Story = {
  args: { user, notificationFns: makeNotificationFns(0) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Bell trigger still renders; no count badge.
    expect(
      await canvas.findByRole('button', { name: /notification/i }),
    ).toBeInTheDocument()
  },
}

// A full-bleed surface (Inbox, Reviews, the workspace): the phone bar is 44 px.
// The trigger stays on every page, because the sidebar is the person's to fold
// wherever they are.
export const FullBleed: Story = {
  args: {
    user,
    notificationFns: makeNotificationFns(0),
    isFullBleed: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = await canvas.findByRole('button', { name: /toggle sidebar/i })
    expect(trigger).not.toHaveClass('md:hidden')
    // Phone grid: a 44 px bar, a 44 px trigger whose glyph (not its box) lands
    // on the 16 px gutter, and the 28 px avatar's right edge on the gutter. The
    // controls read the 44 px touch token from the Button; the margins pull the
    // glyphs onto the gutter. This pins what produces the geometry: the full-bleed
    // mark, under which styles.css sets `--app-top-bar-height` to 44 px below md.
    const header = canvasElement.querySelector('header')
    expect(header).toHaveAttribute('data-full-bleed', 'true')
    expect(header).toHaveClass('h-(--app-top-bar-height)')
    expect(trigger).toHaveClass('max-md:min-w-(--control-touch)', 'max-md:-ml-3.5')
    expect(canvas.getByRole('button', { name: 'Account menu' })).toHaveClass(
      'max-md:min-w-(--control-touch)',
      'max-md:-mr-2',
    )
  },
}

// A role with no sidebar (outside Settings) has nothing for the trigger to open.
export const WithoutSidebar: Story = {
  args: { user, notificationFns: makeNotificationFns(0), hasSidebar: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Account menu' })
    expect(canvas.queryByRole('button', { name: /toggle sidebar/i })).toBeNull()
  },
}

// The trigger says whether it opens or folds the sidebar, and which one.
export const TriggerStatesTheSidebar: Story = {
  args: { user, notificationFns: makeNotificationFns(0) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = await canvas.findByRole('button', { name: /toggle sidebar/i })
    expect(trigger).toHaveAttribute('aria-controls')
    const before = trigger.getAttribute('aria-expanded')
    expect(['true', 'false']).toContain(before)
    await userEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).not.toBe(before)
  },
}

// The account menu holds the theme control: Light, Dark, System (the order
// Preferences uses), reachable with the menu's own arrow keys. Choosing leaves
// the menu open and writes the choice where the page reads it.
export const ThemeInTheAccountMenu: Story = {
  args: { user, notificationFns: makeNotificationFns(0) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    const trigger = await canvas.findByRole('button', { name: 'Account menu' })
    trigger.focus()
    await userEvent.keyboard('{Enter}')

    const group = await page.findByRole('group', { name: 'Theme' })
    expect(
      within(group)
        .getAllByRole('menuitemradio')
        .map((item) => item.textContent),
    ).toEqual(['Light', 'Dark', 'System'])

    // Opened from the keyboard, the menu focuses its first item: the Light
    // segment. Arrow Down steps to the next segment.
    expect(page.getByRole('menuitemradio', { name: 'Light' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(page.getByRole('menuitemradio', { name: 'Dark' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(page.getByRole('menuitemradio', { name: 'Dark' })).toBeChecked()
    expect(window.localStorage.getItem('theme')).toBe('dark')
    expect(document.documentElement).toHaveClass('dark')
    expect(page.getByRole('menu')).toBeVisible()
    // Sign out is still the last item, after the three segments.
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    expect(page.getByRole('menuitem', { name: 'Sign out' })).toHaveFocus()
  },
}

/** A picture that needs no network, so the dot is judged against a real photo's colours. */
const PHOTO_AVATAR =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#d9c7a3"/><circle cx="32" cy="25" r="11" fill="#7a5c3e"/><rect x="12" y="40" width="40" height="24" rx="12" fill="#7a5c3e"/></svg>',
  )

const getProductUpdatesClient = async () => productUpdatesStoryClient

/** The view the server sends a person who has seen none of the published updates. */
function personWithUnseenUpdates() {
  productUpdatesStoryState.reads = 0
  productUpdatesStoryState.view = {
    entries: PRODUCT_UPDATES,
    unseenIds: PRODUCT_UPDATES.map(({ id }) => id),
    autoShow: false,
    shouldAutoOpen: false,
  }
}

// A person with updates they have not seen is told on the closed account button,
// not only inside the menu. The name stays "Account menu" (people and tests find
// the button by it); the dot adds a description.
export const WithUnseenProductUpdates: Story = {
  args: {
    user,
    notificationFns: makeNotificationFns(0),
    getProductUpdatesClient,
  },
  beforeEach: personWithUnseenUpdates,
  play: async ({ canvasElement }) => {
    const trigger = await within(canvasElement).findByRole('button', {
      name: 'Account menu',
    })
    await waitFor(() => expect(trigger).toHaveAccessibleDescription('New updates'))
    expect(trigger).toHaveAccessibleName('Account menu')

    // The dot rides the top right edge of the avatar circle, clear of the initials.
    const photo = trigger.querySelector('img')
    const initials = photo ? null : within(trigger).getByText('AL')
    const circle = (photo ?? initials!).getBoundingClientRect()
    const dot = trigger.querySelector('span[aria-hidden="true"]')!.getBoundingClientRect()
    expect(circle.width).toBeCloseTo(28, 0)
    expect(dot.top).toBeLessThan(circle.top)
    expect(dot.right).toBeGreaterThan(circle.right)
    expect(dot.bottom).toBeGreaterThan(circle.top)
    expect(dot.left).toBeLessThan(circle.right)
    if (initials) {
      const letters = textBox(initials)
      // The text box has air above the capitals, so a corner may graze it by a
      // fraction of a pixel; a dot over a letter shares far more on both axes.
      const shared = Math.min(
        Math.min(dot.right, letters.right) - Math.max(dot.left, letters.left),
        Math.min(dot.bottom, letters.bottom) - Math.max(dot.top, letters.top),
      )
      expect(shared).toBeLessThan(1)
    }
  },
}

// The same marker over a photo: the ring keeps the dot apart from any picture.
export const WithUnseenProductUpdatesOnPhoto: Story = {
  ...WithUnseenProductUpdates,
  args: { ...WithUnseenProductUpdates.args, user: { ...user, image: PHOTO_AVATAR } },
}

// The button's dot and the menu item's dot read one query: opening the menu
// makes no second request.
export const UnseenProductUpdatesInTheMenu: Story = {
  ...WithUnseenProductUpdates,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    const trigger = await within(canvasElement).findByRole('button', {
      name: 'Account menu',
    })
    await waitFor(() => expect(trigger).toHaveAccessibleDescription('New updates'))
    await userEvent.click(trigger)
    const item = await page.findByRole('menuitem', { name: /What's new.*Unseen updates/ })
    await waitFor(() => expect(item).toBeVisible())
    expect(productUpdatesStoryState.reads).toBe(1)
  },
}

/** What the shell hands the bar; a phone never shows the computer title. */
function phoneWorkspace(
  phone: {
    title: string
    group?: string
    back: { to: string; label: string } | null
  },
  propertyName: string | null = 'Hotel Aurora',
) {
  return {
    user,
    notificationFns: makeNotificationFns(0),
    workspace: {
      mayReport: false,
      propertyCount: 2,
      propertyName,
      title: 'Settings',
      feedbackTrigger: { current: null },
      phone: { group: undefined, ...phone },
    },
  }
}

const PHONE = { viewport: { defaultViewport: 'mobileStaff' } }

// A page with a parent: one back arrow stands where the sidebar button would.
export const PhoneWithBackArrow: Story = {
  parameters: PHONE,
  args: phoneWorkspace({
    title: 'Goal',
    back: { to: '/properties/p1/goals', label: 'Back to goals' },
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByRole('link', { name: 'Back to goals' })).toBeVisible()
    expect(canvas.queryByRole('button', { name: /toggle sidebar/i })).toBeNull()
    expect(canvas.getByText('Goal')).toBeVisible()
    expect(canvas.getByText('Hotel Aurora')).toBeVisible()
  },
}

async function expectAccountWords(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  expect(await canvas.findByText('Profile')).toBeVisible()
  expect(canvas.getByText('Only you')).toBeVisible()
  return canvas
}

// An account page belongs to no one property, so its line names the group.
export const PhoneAccountPage: Story = {
  parameters: PHONE,
  args: phoneWorkspace({
    title: 'Profile',
    group: 'Only you',
    back: { to: '/settings', label: 'Back to settings' },
  }),
  play: async ({ canvasElement }) => {
    const canvas = await expectAccountWords(canvasElement)
    expect(canvas.getByText('Hotel Aurora')).not.toBeVisible()
  },
}

// Before the browser has measured itself, the server may have guessed a wide
// window. The words must not depend on that guess.
export const PhoneWordsWhenTheWidthGuessIsWrong: Story = {
  ...PhoneAccountPage,
  beforeEach: () => {
    const real = window.matchMedia
    window.matchMedia = (query: string) =>
      real.call(window, query.includes('width') ? 'not all' : query)
    return () => {
      window.matchMedia = real
    }
  },
  play: async ({ canvasElement }) => {
    const canvas = await expectAccountWords(canvasElement)
    expect(canvas.getByText('Settings')).not.toBeVisible()
  },
}

export const PhoneWithoutParent: Story = {
  parameters: PHONE,
  args: phoneWorkspace({ title: 'Ratings', back: null }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByRole('button', { name: /toggle sidebar/i })).toBeVisible()
    expect(canvas.getByText('Ratings')).toBeVisible()
    expect(canvas.queryByRole('link', { name: /^Back to/ })).toBeNull()
  },
}

// The Google import is about properties that are not in the app yet: neither a
// property nor "All properties" is true there, so the bar holds the title alone.
export const WithoutPropertyLine: Story = {
  args: phoneWorkspace({ title: 'Import from Google', back: null }, null),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText('Settings')).toBeVisible()
    expect(canvas.queryByText('All properties')).toBeNull()
    const words = canvas.getByText('Settings').parentElement
    expect(words).toHaveTextContent(/^Import from GoogleSettings$/)
  },
}

export const PhoneWithoutPropertyLine: Story = {
  ...WithoutPropertyLine,
  parameters: PHONE,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    expect(await canvas.findByText('Import from Google')).toBeVisible()
    expect(canvas.queryByText('All properties')).toBeNull()
  },
}

// With no property line under it, a long title takes the second line and is not cut.
export const PhoneLongTitleAlone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  args: phoneWorkspace(
    { title: 'Import Google properties', back: { to: '/properties', label: 'Back' } },
    null,
  ),
  play: async ({ canvasElement }) => {
    const title = await within(canvasElement).findByText('Import Google properties')
    expect(title.scrollWidth).toBeLessThanOrEqual(title.clientWidth)
    expect(title.scrollHeight).toBeLessThanOrEqual(title.clientHeight)
    const bar = title.closest('header')?.getBoundingClientRect()
    expect(title.getBoundingClientRect().top).toBeGreaterThanOrEqual(bar?.top ?? 0)
    expect(title.getBoundingClientRect().bottom).toBeLessThanOrEqual(bar?.bottom ?? 0)
  },
}
