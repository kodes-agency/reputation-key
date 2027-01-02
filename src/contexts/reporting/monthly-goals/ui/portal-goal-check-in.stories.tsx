// The Monthly portal goal's month-start check-in, the strip above its card:
// Dec 1 with November still read, Use 45
// (sent once, as the change now, recommended, first) and Keep 40 (then gone),
// "Other number", "How we worked this out", November closed met and not met,
// December at the recommended number already (one line under the card), nothing
// counted, a refusal, someone who may not change the goal, and Dec 8 (folded
// away). The card under the strip is the running month on its ruler. At 320, 390,
// 820 and 1440 px and on the light theme. The Storybook Vitest project compiles no
// Tailwind, so the plays assert words, roles, order, what is sent, where the focus
// goes, and the classes that wrap the buttons and keep them touch-sized.
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { toast } from 'sonner'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { PortalGoalCardView } from '#/contexts/reporting/monthly-goals/contracts'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { withPermissions } from '../../../../../.storybook/AuthedRouterDecorator'
import { ToasterDecorator } from '../../../../../.storybook/ToasterDecorator'
import type { PortalGoalCheckInCommands } from './portal-goal-check-in'
import {
  CARD_CHECK_IN,
  CARD_CHECK_IN_ANSWERED,
  CARD_CHECK_IN_CLOSED_MET,
  CARD_CHECK_IN_CLOSED_NOT_MET,
  CARD_CHECK_IN_MISSED_ONE,
  CARD_CHECK_IN_MISSED_SEVERAL,
  CARD_CHECK_IN_NOTHING,
  CARD_CHECK_IN_SAME,
  CARD_CHECK_IN_SAME_MISSED,
  CARD_DAY_8,
} from './portal-goal-check-in.stories.fixtures'
import type { PortalGoalCommands } from './portal-goal-card-ready'
import { MIN_TARGET_PX } from '#/shared/testing/phone-width'
import { PortalGoalSection } from './portal-goal-section'
import { SEAVIEW } from '#/contexts/reporting/monthly-goals/ui/portal-goal.stories.fixtures'
import {
  expectAnsweredOnTheCard,
  expectRunningCardUnderTheStrip,
} from '#/contexts/reporting/monthly-goals/ui/portal-goal.stories.play'
import { playInThemes } from '../../../../../.storybook/play-in-themes'

const changeNowMock = fn<PortalGoalCheckInCommands['changeMonthlyPortalGoalNowFn']>(
  async () => ({ changed: true }),
)
const keepMock = fn<PortalGoalCheckInCommands['keepMonthlyPortalGoalFn']>(async () => ({
  month: '2026-12',
}))
const onSetMock = fn<PortalGoalCommands['onSet']>(async () => undefined)
const openSheetMock = fn<NonNullable<PortalGoalCommands['openSheet']>>()

const read = (data: PortalGoalCardView) => ({
  data,
  failed: false,
  retrying: false,
  retry: fn(),
})

const commands = (checkIn: Partial<PortalGoalCheckInCommands> = {}) => ({
  setMonthlyPortalGoalFn: fn(),
  onSet: onSetMock,
  openSheet: openSheetMock,
  checkIn: {
    changeMonthlyPortalGoalNowFn: changeNowMock,
    keepMonthlyPortalGoalFn: keepMock,
    ...checkIn,
  },
})

const meta: Meta<typeof PortalGoalSection> = {
  title: 'Goals/PortalGoalCheckIn',
  component: PortalGoalSection,
  parameters: { layout: 'padded' },
  args: {
    propertyId: SEAVIEW.propertyId,
    card: read(CARD_CHECK_IN),
    canCreatePortal: true,
    commands: commands(),
  },
  decorators: [ToasterDecorator],
  beforeEach: () => {
    // Sonner's store outlives a story; a Toaster that mounts replays what still shows.
    toast.dismiss()
    changeNowMock.mockClear()
    keepMock.mockClear()
    onSetMock.mockClear()
    openSheetMock.mockClear()
  },
  // As wide as the Goals page draws the section.
  render: (args) => (
    <div className="max-w-5xl">
      <PortalGoalSection {...args} />
    </div>
  ),
}

export default meta
type Story = StoryObj<typeof meta>
type Canvas = ReturnType<typeof within>

const MISSED = 'Missed two months in a row. Is the code where customers can see it?'
const RECEPTION_SHARE = `/properties/${SEAVIEW.propertyId}/portals/portal-reception?tab=share`

/** The line about two missed months, and where "Print the code" leads. */
async function expectMissedLine(canvas: Canvas, href: string) {
  await expect(canvas.getByText(MISSED)).toBeVisible()
  await expect(canvas.getByRole('link', { name: 'Print the code' })).toHaveAttribute(
    'href',
    href,
  )
}

const FOOT = 'Nothing changes unless you choose. December counts against 40 until then.'

/** A toast in the page, once it has faded in. */
async function expectToast(text: string) {
  const shown = await within(document.body).findByText(text)
  await waitFor(() => expect(shown).toBeVisible())
}

/** The check-in's region, named for the month: never the Google goal's "Last week". */
const regionOf = (canvas: Canvas) =>
  within(canvas.getByRole('region', { name: 'For December' }))

/** The card the strip is above: found by its title, whichever page draws it. */
const cardOf = (canvas: Canvas) =>
  canvas
    .getByRole('heading', { level: 3, name: 'Monthly portal goal' })
    .closest('[data-slot="portal-goal-card"]')

/** The strip is outside the card and right before it, as the Google goal's Monday check-in is. */
async function expectAboveTheCard(canvas: Canvas) {
  const strip = canvas.getByRole('region', { name: 'For December' })
  const card = cardOf(canvas)
  await expect(card).not.toBeNull()
  if (card === null) return
  await expect(card).not.toContainElement(strip)
  await expect(card.previousElementSibling).toBe(strip)
}

async function expectCheckIn(canvas: Canvas) {
  await expect(
    canvas.getByRole('heading', { level: 3, name: 'Monthly portal goal' }),
  ).toBeVisible()
  // A region named by its title, not a heading in the page's outline.
  await expect(canvas.queryByRole('heading', { name: 'For December' })).toBeNull()
  await expectAboveTheCard(canvas)
  // Said once: the card under the strip leaves the month before to it.
  await expect(
    canvas.getByText('November: 36 of 40 so far. Final figure on Dec 2.'),
  ).toBeVisible()
  const region = regionOf(canvas)
  await expect(
    region.getByText(
      'Your goal is 40 a month. 45 is recommended for December, a bit above your usual of about 38.',
    ),
  ).toBeVisible()
  await expect(region.getByRole('button', { name: 'Use 45' })).toBeVisible()
  await expect(region.getByRole('button', { name: 'Keep 40' })).toBeVisible()
  await expect(region.getByRole('button', { name: 'Other number' })).toBeVisible()
  // Recommended first, as the one to take; the others outlined.
  const choices = region
    .getAllByRole('button')
    .filter((button) => button.textContent !== 'How we worked this out')
  await expect(choices.map((button) => button.textContent)).toEqual([
    'Use 45',
    'Keep 40',
    'Other number',
  ])
  await expect(choices.map((button) => button.dataset.variant)).toEqual([
    'default',
    'outline',
    'outline',
  ])
  await expect(region.getByText(FOOT)).toBeVisible()
  await expect(canvas.queryByRole('region', { name: 'Last week' })).toBeNull()
  // The card under it is the running month, from its first day, with its pill.
  await expectRunningCardUnderTheStrip(canvas)
  await expect(canvas.getByRole('link', { name: 'View details' })).toHaveAttribute(
    'href',
    '/properties/p1/goals/portals',
  )
}

/** G4, Dec 1: Use 45 changes December now, as recommended, says so, and the title takes the focus. */
export const CheckIn: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectCheckIn(canvas)
    await userEvent.click(regionOf(canvas).getByRole('button', { name: 'Use 45' }))
    await expect(changeNowMock).toHaveBeenCalledOnce()
    await expect(changeNowMock).toHaveBeenCalledWith({
      data: {
        propertyId: SEAVIEW.propertyId,
        programId: 'program-monthly',
        month: '2026-12',
        targetValue: 45,
        expectedTarget: 40,
        expectedVersion: 1,
        expectedFollowingMonth: '2027-01',
        targetSource: 'recommended',
      },
    })
    await expect(keepMock).not.toHaveBeenCalled()
    await expectAnsweredOnTheCard('December goal: 45 private ratings', onSetMock)
  },
}

/**
 * At 320 px every button of the card is there and carries the wrap and touch-size
 * classes; this runner compiles no Tailwind, so it measures neither.
 */
export const CheckIn320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectCheckIn(canvas)
    const region = regionOf(canvas)
    for (const name of ['Use 45', 'Keep 40', 'Other number']) {
      const button = region.getByRole('button', { name })
      const box = button.getBoundingClientRect()
      await expect(box.height).toBeGreaterThanOrEqual(MIN_TARGET_PX)
      // The touch size itself, not a height the button happens to reach.
      const view = canvasElement.ownerDocument.defaultView!
      await expect(
        parseFloat(view.getComputedStyle(button).minHeight),
      ).toBeGreaterThanOrEqual(MIN_TARGET_PX)
      await expect(view.getComputedStyle(button.parentElement!).flexWrap).toBe('wrap')
      // Wrapped onto the line below, not pushed past the screen's edge.
      await expect(box.right).toBeLessThanOrEqual(
        canvasElement.ownerDocument.documentElement.clientWidth,
      )
    }
  },
}

export const CheckInOnAPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: playInThemes(async ({ canvasElement }) => expectCheckIn(within(canvasElement))),
}

export const CheckInOnADesktop: Story = {
  ...CheckInOnAPhone,
  parameters: { viewport: { defaultViewport: 'desktopManager' } },
}

/** The sums behind 45, for a whole 31-day December. */
export const CheckInHowWeWorkedThisOut: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = regionOf(canvas).getByRole('button', {
      name: 'How we worked this out',
    })
    await userEvent.click(trigger)
    const popover = within(
      await within(document.body).findByRole('dialog', {
        name: 'How we worked this out',
      }),
    )
    await expect(
      popover.getByText(
        'Reception, Restaurant and Spa brought in 34 private ratings in the 4 weeks to Nov 30.',
      ),
    ).toBeVisible()
    await expect(
      popover.getByText(
        'At that pace, a 31-day month gets about 38: your usual. The recommendation is a bit more, rounded up: 45.',
      ),
    ).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(trigger).toHaveFocus())
  },
}

/** The Goals page's section, read again once answered: Keep's card has no check-in then. */
function AnsweringSection(args: Meta<typeof PortalGoalSection>['args']) {
  const [card, setCard] = useState<PortalGoalCardView>(CARD_CHECK_IN)
  if (!args?.commands || !args.propertyId) return null
  return (
    <div className="max-w-5xl">
      <PortalGoalSection
        propertyId={args.propertyId}
        canCreatePortal
        card={read(card)}
        commands={{
          ...args.commands,
          onSet: async () => {
            await onSetMock()
            setCard(CARD_CHECK_IN_ANSWERED)
          },
        }}
      />
    </div>
  )
}

/** Keep 40: December keeps its number, the check-in is gone, and the title takes the focus. */
export const CheckInKeep: Story = {
  render: (args) => <AnsweringSection {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(regionOf(canvas).getByRole('button', { name: 'Keep 40' }))
    await expect(keepMock).toHaveBeenCalledOnce()
    await expect(keepMock).toHaveBeenCalledWith({
      data: {
        propertyId: SEAVIEW.propertyId,
        programId: 'program-monthly',
        month: '2026-12',
      },
    })
    await expect(changeNowMock).not.toHaveBeenCalled()
    await expectAnsweredOnTheCard('December stays at 40', onSetMock)
    await waitFor(() =>
      expect(canvas.queryByRole('region', { name: 'For December' })).toBeNull(),
    )
    // The running month is back: December's ruler, from its first day.
    await expect(
      canvas.getByRole('img', { name: '0 of 40 private ratings so far.' }),
    ).toBeVisible()
  },
}

/** "Other number" opens the change sheet on the goal, on December now. */
export const CheckInOtherNumber: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(regionOf(canvas).getByRole('button', { name: 'Other number' }))
    await expect(openSheetMock).toHaveBeenCalledWith({
      mode: 'change',
      measure: 'portal_rating_count',
    })
    await expect(changeNowMock).not.toHaveBeenCalled()
    await expect(keepMock).not.toHaveBeenCalled()
  },
}

/** While Use is on its way, both answers wait, and a double click sends once. */
export const CheckInPending: Story = {
  args: {
    commands: commands({
      changeMonthlyPortalGoalNowFn: fn(() => new Promise<never>(() => undefined)),
    }),
  },
  play: async ({ canvasElement, args }) => {
    const region = regionOf(within(canvasElement))
    await userEvent.dblClick(region.getByRole('button', { name: 'Use 45' }))
    const busy = await region.findByRole('button', { name: 'Saving…' })
    await expect(busy).toHaveAttribute('aria-busy', 'true')
    await expect(region.getByRole('button', { name: 'Keep 40' })).toBeDisabled()
    await expect(region.getByRole('button', { name: 'Other number' })).toBeDisabled()
    await expect(
      args.commands?.checkIn?.changeMonthlyPortalGoalNowFn,
    ).toHaveBeenCalledOnce()
  },
}

/** Pressed after the 7th in a tab left open: it has closed, and the card is read again. */
export const CheckInRefusedClosed: Story = {
  args: {
    commands: commands({
      keepMonthlyPortalGoalFn: fn(async () => {
        throw new ServerFunctionError(
          'GoalProgramError',
          'check_in_closed',
          'check_in_closed',
          409,
        )
      }),
    }),
  },
  play: async ({ canvasElement }) => {
    const region = regionOf(within(canvasElement))
    await userEvent.click(region.getByRole('button', { name: 'Keep 40' }))
    await expectToast('This month’s check-in has closed.')
    await waitFor(() => expect(onSetMock).toHaveBeenCalledOnce())
  },
}

/**
 * Dec 3: November closed and met, with a check; December still asks, for the
 * rest of it on top of what counts, as the change sheet offers it.
 */
export const CheckInClosedMet: Story = {
  args: { card: read(CARD_CHECK_IN_CLOSED_MET) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('November met: 41 of 40')).toBeVisible()
    const region = regionOf(canvas)
    await expect(region.getByRole('button', { name: 'Use 45' })).toBeVisible()
    await userEvent.click(region.getByRole('button', { name: 'How we worked this out' }))
    const popover = within(
      await within(document.body).findByRole('dialog', {
        name: 'How we worked this out',
      }),
    )
    await expect(
      popover.getByText(
        '3 already count this month. At your usual, the 29 days left add about 35. A bit more, rounded up: 45.',
      ),
    ).toBeVisible()
  },
}

/** Dec 3: November closed, not met: neutral, never red. */
export const CheckInClosedNotMet: Story = {
  args: { card: read(CARD_CHECK_IN_CLOSED_NOT_MET) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('November: 36 of 40 · not met')).toBeVisible()
    await expect(regionOf(canvas).getByRole('button', { name: 'Keep 40' })).toBeVisible()
    await expect(canvas.queryByText(MISSED)).toBeNull()
  },
}

/** Two missed months: one line under the strip, with the way to the one Portal's code. */
export const CheckInMissedTwice: Story = {
  args: { card: read(CARD_CHECK_IN_MISSED_ONE) },
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: playInThemes(async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectMissedLine(canvas, RECEPTION_SHARE)
    // Under the strip, above the card.
    const line = canvas
      .getByText(MISSED)
      .closest('[data-slot="portal-goal-missed-twice"]')
    await expect(line?.previousElementSibling).toBe(
      canvas.getByRole('region', { name: 'For December' }),
    )
    await expect(line?.nextElementSibling).toBe(cardOf(canvas))
    const link = canvas.getByRole('link', { name: 'Print the code' })
    await expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(
      MIN_TARGET_PX,
    )
  }),
}

export const CheckInMissedTwiceSeveralPortals: Story = {
  args: { card: read(CARD_CHECK_IN_MISSED_SEVERAL) },
  play: async ({ canvasElement }) =>
    expectMissedLine(within(canvasElement), `/properties/${SEAVIEW.propertyId}/portals`),
}

/** Someone who may change the goal and not read Portals: the sentence alone. */
export const CheckInMissedTwiceWithoutPortals: Story = {
  args: { card: read(CARD_CHECK_IN_MISSED_ONE) },
  decorators: [withPermissions(['goal.read', 'goal.update', 'property.read'])],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText(MISSED)).toBeVisible()
    await expect(canvas.queryByRole('link', { name: 'Print the code' })).toBeNull()
  },
}

/** The same number again: the line stands under the sentence that says so. */
export const CheckInSameMissedTwice: Story = {
  args: { card: read(CARD_CHECK_IN_SAME_MISSED) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText('December stays at 45. It is still the recommended number.'),
    ).toBeVisible()
    await expectMissedLine(canvas, RECEPTION_SHARE)
  },
}

/** December at 45 already: one line under the running card, and "Change". */
export const CheckInSameLine: Story = {
  args: { card: read(CARD_CHECK_IN_SAME) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.getByText('December stays at 45. It is still the recommended number.'),
    ).toBeVisible()
    // December's progress stays, against its 45: no region, no choice.
    await expect(
      canvas.getByRole('img', { name: '0 of 45 private ratings so far.' }),
    ).toBeVisible()
    await expect(canvas.queryByText(MISSED)).toBeNull()
    await expect(canvas.queryByRole('region', { name: 'For December' })).toBeNull()
    await expect(canvas.queryByRole('button', { name: /Use|Keep/u })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Change' }))
    await expect(openSheetMock).toHaveBeenCalledWith({
      mode: 'change',
      measure: 'portal_rating_count',
    })
  },
}

/** No private ratings in the 4 weeks: no number to use; Keep 40 and another number stay. */
export const CheckInNothingCounted: Story = {
  args: { card: read(CARD_CHECK_IN_NOTHING) },
  play: async ({ canvasElement }) => {
    const region = regionOf(within(canvasElement))
    // The month before has nothing either: the headline agrees with the fact under it.
    await expect(
      region.getByText('November: 0 of 40 so far. Final figure on Dec 2.'),
    ).toBeVisible()
    await expect(
      region.getByText(
        'No recommendation this month: no private ratings in the last 4 weeks.',
      ),
    ).toBeVisible()
    await expect(region.queryByRole('button', { name: /^Use/u })).toBeNull()
    // With no number to use, Keep is the one to take.
    await expect(region.getByRole('button', { name: 'Keep 40' })).toHaveAttribute(
      'data-variant',
      'default',
    )
    await expect(region.getByRole('button', { name: 'Other number' })).toHaveAttribute(
      'data-variant',
      'outline',
    )
    await expect(region.getByText(FOOT)).toBeVisible()
  },
}

/** Without `goal.update` (a restricted reader) nothing is asked: the running card shows. */
export const CheckInNotAllowed: Story = {
  decorators: [withPermissions(['goal.read', 'portal.read', 'property.read'])],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('region', { name: 'For December' })).toBeNull()
    await expect(
      canvas.getByRole('img', { name: '0 of 40 private ratings so far.' }),
    ).toBeVisible()
  },
}

/** Dec 8: the check-in has folded away, and December keeps 40. */
export const Day8Hidden: Story = {
  args: { card: read(CARD_DAY_8) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('region', { name: 'For December' })).toBeNull()
    await expect(canvas.queryByRole('button', { name: /Keep|Use/u })).toBeNull()
    // 9 of 40 on the 8th: a steady month would be at about 10.
    await expect(
      canvas.getByRole('img', {
        name: '9 of 40 private ratings so far. A steady month would be at about 10 by today.',
      }),
    ).toBeVisible()
  },
}

export const CheckInOnATablet: Story = {
  ...CheckInOnAPhone,
  parameters: { viewport: { defaultViewport: 'tablet' } },
}
