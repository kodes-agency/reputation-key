// The Google rating goal on the Property Overview in each state it can be in:
// an active goal in its short form (opened: the headline, when the goal arrives, the
// ruler, this week and the way to the detail) with the Monday check-in above it while
// a lower pace is advised, a goal reached lately, the one-line prompt into the wizard
// (to climb, or to keep the number when nothing higher is in reach), and nothing at all
// (too few Google reviews, "Not now" chosen, a viewer who may not set goals, a read on
// its way or failed).
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { withPermissions } from '../../../../../.storybook/AuthedRouterDecorator'
import { RatingGoalOverview } from './rating-goal-overview'
import type { RatingGoalRecapCommands } from './rating-goal-recap'
import {
  CARD_RECAP_MONDAY,
  CARD_RECAP_ONE_A_WEEK,
  CARD_RECAP_ZERO,
} from './rating-goal-recap.stories.fixtures'
import {
  CARD_FAR_GOAL,
  CARD_HARBORLINE,
  CARD_LAGS_MIDDLE,
} from './rating-goal-tracking.stories.fixtures'
import {
  CARD_REACHED,
  FIXTURE_NOW,
  FIXTURE_PROPERTY_ID,
  FIXTURE_TIMEZONE,
  SETUP,
  SETUP_FEW_REVIEWS,
  SETUP_KEEP_FIRST,
} from './rating-goal.stories.fixtures'
import { playInThemes } from '../../../../../.storybook/play-in-themes'

const NOW = new Date(FIXTURE_NOW)

const meta: Meta<typeof RatingGoalOverview> = {
  title: 'Goals/RatingGoalOverview',
  component: RatingGoalOverview,
  parameters: { layout: 'padded' },
  args: {
    propertyId: FIXTURE_PROPERTY_ID,
    timezone: FIXTURE_TIMEZONE,
    now: NOW,
    card: CARD_HARBORLINE,
    cardReadAt: NOW,
    setup: undefined,
    history: undefined,
    notNowChosen: false,
    onStart: fn(),
  },
  render: (args) => (
    <div className="max-w-5xl">
      <RatingGoalOverview {...args} />
    </div>
  ),
}

export default meta
type Story = StoryObj<typeof meta>

/** Presses the one-line prompt, the Overview's door into the wizard. */
async function pressPrompt(canvasElement: HTMLElement) {
  const prompt = within(canvasElement).getByRole('button', {
    name: 'Set your Google rating goal',
  })
  await userEvent.click(prompt)
  return prompt
}

/** The words of an element, which may be split across spans (a figure in its own). */
const words = (text: string) => (_content: string, element: Element | null) =>
  element?.textContent === text &&
  Array.from(element.children).every((child) => child.textContent !== text)

/** The short form keeps the plan out of the page until asked. */
async function openPlan(card: ReturnType<typeof within>) {
  await expect(card.queryByRole('link', { name: 'View details' })).toBeNull()
  await userEvent.click(card.getByRole('button', { name: 'Review plan' }))
}

/** Harborline's plan, opened: the same words and the same ruler at every width. */
async function expectPlan(card: ReturnType<typeof within>) {
  await openPlan(card)
  await expect(card.getByText(words('18 new reviews to 4.1'))).toBeVisible()
  await expect(
    card.getByRole('img', {
      name: 'Started at 3.9. Google shows 4.0 now. Your goal is 4.1.',
    }),
  ).toBeVisible()
  await expect(card.getByText('2 of 7')).toBeVisible()
  await expect(
    card.getByText('4.1 in about 3 weeks at your 1 a day, likely 2–4 weeks.'),
  ).toBeVisible()
}

/** One short card; opened: the new reviews to the next number, the ruler, this week. */
export const ActiveGoal: Story = {
  play: playInThemes(async ({ canvasElement }) => {
    const card = within(canvasElement)
    await expect(
      card.getByRole('heading', { level: 2, name: 'Google rating goal' }),
    ).toBeVisible()
    await expect(card.getByText('18 new reviews to go')).toBeVisible()
    // One sentence, one baseline: both facts have the same letters.
    const target = card.getByText('of 4.1').getBoundingClientRect()
    const needed = card.getByText('18 new reviews to go').getBoundingClientRect()
    expect(target.bottom).toBe(needed.bottom)
    await expectPlan(card)
    await expect(card.getByRole('link', { name: 'View details' })).toHaveAttribute(
      'href',
      `/properties/${FIXTURE_PROPERTY_ID}/goals/google-rating`,
    )
    await expect(card.queryByRole('button', { name: /Set your Google/ })).toBeNull()
  }),
}

const keepMock = fn<RatingGoalRecapCommands['keepPaceFn']>(async ({ data }) => ({
  goalId: data.goalId,
  weekStart: data.weekStart,
}))

const recap: RatingGoalRecapCommands = {
  keepPaceFn: keepMock,
  changeRatingGoalFn: fn(async () => ({})),
  onAnswered: fn(async () => undefined),
}

/**
 * Below pace with a lower pace to offer: the Goals page's region above the short card,
 * wired to the page's commands, with no way to raise and no filled choice.
 */
export const WithCheckIn: Story = {
  args: { card: CARD_RECAP_ZERO, recap },
  beforeEach: () => {
    keepMock.mockClear()
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const region = canvas.getByRole('region', { name: 'Last week' })
    const title = canvas.getByRole('heading', { level: 2, name: 'Google rating goal' })
    // Above the card: the card's title follows the check-in in the page.
    await expect(
      region.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await expect(region.contains(title)).toBe(false)
    const choices = within(region).getAllByRole('button')
    await expect(choices.map((choice) => choice.textContent)).toEqual([
      'Keep 1 a day',
      'Ease to 3 a week',
    ])
    for (const choice of choices) {
      await expect(choice).toHaveAttribute('data-variant', 'outline')
    }
    // A question above it does not make the card long.
    await openPlan(canvas)

    await userEvent.click(within(region).getByRole('button', { name: 'Keep 1 a day' }))

    await waitFor(() => expect(args.recap?.onAnswered).toHaveBeenCalledOnce())
    await expect(keepMock).toHaveBeenCalledWith({
      data: {
        propertyId: FIXTURE_PROPERTY_ID,
        goalId: CARD_RECAP_ZERO.goalId,
        weekStart: '2026-10-05',
      },
    })
  },
}

/** The short card alone: nothing is asked above it. */
const playCardAlone: NonNullable<Story['play']> = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await openPlan(canvas)
  await expect(canvas.queryByRole('region', { name: 'Last week' })).toBeNull()
}

/** On pace no change is advised: the Goals page asks, the Overview does not. */
export const CheckInDueOnPace: Story = {
  args: { card: CARD_RECAP_MONDAY, recap },
  play: playCardAlone,
}

/** At the lowest pace only Keep is left, which is no advice. */
export const CheckInDueAtTheLowestPace: Story = {
  args: { card: { ...CARD_RECAP_ONE_A_WEEK, status: 'below_pace' }, recap },
  play: playCardAlone,
}

/** The page passed no commands: the card alone, even with a lower pace to offer. */
export const CheckInDueWithoutCommands: Story = {
  args: { card: CARD_RECAP_ZERO },
  play: playCardAlone,
}

/**
 * The Overview on a phone: the card's own container puts this week under the story
 * and the way to the detail under it; the ruler and the words are the wide card's.
 */
export const ActiveGoalPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement)
    await expectPlan(card)
    await expect(card.getByRole('link', { name: 'View details' })).toBeVisible()
  },
}

/**
 * Where both facts do not fit, the second starts the next line without a loose dot. The
 * frame has the app's gutters.
 */
export const ActiveGoalNarrow320: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  decorators: [
    (Story) => (
      <div className="px-4">
        <Story />
      </div>
    ),
  ],
  args: {
    card: { ...CARD_HARBORLINE, stillNeeded: 1118, exactAverageSource: 'google' },
  },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement)
    const figure = card.getByText('4.0')
    const needed = card.getByText('About 1,118 new reviews to go')
    expect(needed.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      figure.getBoundingClientRect().bottom,
    )
    // Both facts start at one edge, where a line's first dot is hidden.
    const first = needed.parentElement!.firstElementChild!
    expect(first).toContainElement(figure)
    expect(needed.getBoundingClientRect().left).toBe(first.getBoundingClientRect().left)
    expect(needed.closest('[data-slot="dot-separated"]')).not.toBeNull()
  },
}

/** A far goal: 31 to 4.4 and the goal's own total, and a ruler half the way. */
export const FarGoal: Story = {
  args: { card: CARD_FAR_GOAL },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement)
    await openPlan(card)
    await expect(card.getByText(words('31 new reviews to 4.4'))).toBeVisible()
    await expect(card.getByText('212 new reviews to your goal, 4.5.')).toBeVisible()
    await expect(
      card.getByRole('img', { name: 'Google shows 4.3 now. Your goal is 4.5.' }),
    ).toBeVisible()
  },
}

/** Google lags on 4.4: the card counts to 4.5 and says 4.4 is coming. */
export const LagsMiddle: Story = {
  args: { card: CARD_LAGS_MIDDLE },
  play: async ({ canvasElement }) => {
    const card = within(canvasElement)
    await openPlan(card)
    await expect(card.getByText(words('180 new reviews to 4.5'))).toBeVisible()
    await expect(card.getByText('Google should show 4.4 soon')).toBeVisible()
  },
}

/** No goal: one line, and it opens the wizard to climb. */
export const Prompt: Story = {
  args: { card: null, setup: SETUP, history: [] },
  play: async ({ canvasElement, args }) => {
    const prompt = await pressPrompt(canvasElement)
    await expect(prompt).toHaveAttribute('data-variant', 'link')
    await expect(args.onStart).toHaveBeenCalledWith({ kind: 'climb' })
    // One line: no numbers, no card.
    await expect(within(canvasElement).queryByText('Google shows')).toBeNull()
  },
}

/** Nothing higher is in reach (Google shows 5.0): the line opens on keeping it. */
export const PromptToKeep: Story = {
  args: { card: null, setup: SETUP_KEEP_FIRST, history: [] },
  play: async ({ canvasElement, args }) => {
    await pressPrompt(canvasElement)
    await expect(args.onStart).toHaveBeenCalledWith({ kind: 'keep', targetTenths: 50 })
  },
}

/** A goal the card read found reached: the news, and what comes next. */
export const Reached: Story = {
  args: { card: CARD_REACHED, setup: SETUP, history: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Reached')).toBeVisible()
    const next = canvas.getByRole('button', { name: 'Set your next goal' })
    await expect(next).toBeVisible()
    await expect(next).toHaveAttribute('data-variant', 'outline')
  },
}

/** Fewer than ten Google reviews: the Overview says nothing about a goal. */
export const TooFewReviews: Story = {
  args: { card: null, setup: SETUP_FEW_REVIEWS, history: [] },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toBe('')
  },
}

/** A manager chose "Not now" in the setup strip: the Overview stops asking. */
export const AfterNotNow: Story = {
  args: { card: null, setup: SETUP, history: [], notNowChosen: true },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toBe('')
  },
}

/** A viewer who may not set goals gets no prompt. */
export const CannotSetGoals: Story = {
  args: { card: null, setup: SETUP, history: [] },
  decorators: [withPermissions(['goal.read', 'portal.read', 'property.read'])],
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole('button', {
        name: 'Set your Google rating goal',
      }),
    ).toBeNull()
  },
}

/** A read on its way, or failed: nothing, and the Overview is not held back. */
export const NotReadYet: Story = {
  args: { card: undefined },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toBe('')
  },
}
