// What the Google rating goal's detail page lets a manager do with an active goal
// (2026-11-01): open the Portals, change the plan, or end the goal, which confirms
// first in the destructive tone and stays open on a refusal to say it. Opening the
// Portals and ending share one menu; whichever of the two is alone is a plain button.
// The page itself is `rating-goal-detail.stories.tsx`.
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { withPermissions } from '../../../../../.storybook/AuthedRouterDecorator'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { RatingGoalDetailActions } from './rating-goal-detail-actions'
import { withRatingGoalRefusals } from './rating-goal-refusal'
import {
  DETAIL,
  FIXTURE_PROPERTY_ID,
  SETUP,
  SETUP_KEEP_FIRST,
} from './rating-goal.stories.fixtures'

const meta: Meta<typeof RatingGoalDetailActions> = {
  title: 'Goals/RatingGoalDetail/Actions',
  component: RatingGoalDetailActions,
  parameters: { layout: 'padded' },
}

export default meta
type Story = StoryObj<typeof meta>

const onChange = fn()
const onEnd = fn(async () => undefined)

const MENU = 'More actions for Google rating goal'

type ActionsProps = Parameters<typeof RatingGoalDetailActions>[0]

/** The actions as the detail page lays them out. */
const actionsOf =
  (props: Partial<Pick<ActionsProps, 'goal' | 'setup' | 'onChange' | 'onEnd'>> = {}) =>
  () => (
    <div className="flex flex-wrap gap-2">
      <RatingGoalDetailActions
        propertyId={FIXTURE_PROPERTY_ID}
        goal={DETAIL}
        setup={SETUP}
        onChange={fn()}
        onEnd={fn()}
        {...props}
      />
    </div>
  )

/** The menu, opened: its queries, and its trigger for the focus to come back to. */
async function openMenu(canvasElement: HTMLElement) {
  const trigger = within(canvasElement).getByRole('button', { name: MENU })
  await userEvent.click(trigger)
  const menu = within(await within(document.body).findByRole('menu'))
  return { menu, trigger }
}

/** The way to the Portals, and no button beside it. */
const expectOnlyPortalsLink: NonNullable<Story['play']> = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await expect(canvas.getByRole('link', { name: 'Open Portals' })).toBeVisible()
  await expect(canvas.queryByRole('button')).toBeNull()
}

/** The one red action, reached through the menu; the trigger, for the focus to come back to. */
async function chooseEndGoal(canvasElement: HTMLElement) {
  const { menu, trigger } = await openMenu(canvasElement)
  await userEvent.click(menu.getByRole('menuitem', { name: 'End goal…' }))
  return trigger
}

/** Keeping the goal closes the confirmation and gives the focus back. */
async function keepGoal(trigger: HTMLElement) {
  const dialog = within(await within(document.body).findByRole('alertdialog'))
  await userEvent.click(dialog.getByRole('button', { name: 'Keep goal' }))
  await waitFor(() => expect(trigger).toHaveFocus())
}

/** A manager finds both ways in the menu; ending confirms first, in the destructive tone. */
export const Actions: Story = {
  render: actionsOf({ onChange, onEnd }),
  play: async ({ canvasElement }) => {
    onChange.mockClear()
    onEnd.mockClear()
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: /End goal/u })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Change plan' }))
    await expect(onChange).toHaveBeenCalledOnce()

    const { menu } = await openMenu(canvasElement)
    await expect(menu.getByRole('menuitem', { name: 'Open Portals' })).toHaveAttribute(
      'href',
      `/properties/${FIXTURE_PROPERTY_ID}/portals`,
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(within(document.body).queryByRole('menu')).toBeNull())

    await keepGoal(await chooseEndGoal(canvasElement))
    await chooseEndGoal(canvasElement)
    const dialog = within(await within(document.body).findByRole('alertdialog'))
    await expect(dialog.getByText('End the Google rating goal?')).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'End goal' }))
    await waitFor(() => expect(onEnd).toHaveBeenCalledOnce())
  },
}

const refusedEnd = withRatingGoalRefusals(async (_: void): Promise<never> => {
  throw new ServerFunctionError(
    'RatingGoalError',
    'version_conflict',
    'version_conflict',
    409,
  )
})
const endRefused = fn(() => refusedEnd(undefined))

/** Ending refused (another manager changed it first): the confirmation stays and says why. */
export const EndRefused: Story = {
  render: actionsOf({ onEnd: endRefused }),
  play: async ({ canvasElement }) => {
    endRefused.mockClear()
    const trigger = await chooseEndGoal(canvasElement)
    const dialog = within(await within(document.body).findByRole('alertdialog'))
    await userEvent.click(dialog.getByRole('button', { name: 'End goal' }))
    await expect(
      await dialog.findByText(
        'This goal changed after you opened this. Close it and open it again to start from the latest.',
      ),
    ).toBeVisible()
    await expect(endRefused).toHaveBeenCalledOnce()
    await expect(dialog.getByRole('button', { name: 'Keep goal' })).toBeEnabled()
    await keepGoal(trigger)
  },
}

/** Without goal.update and goal.cancel only the way to the Portals is left. */
export const ActionsHiddenWithoutPermission: Story = {
  decorators: [withPermissions(['goal.read', 'portal.read', 'property.read'])],
  render: actionsOf(),
  play: expectOnlyPortalsLink,
}

/** A goal to keep changes only to a plan the setup offers: none while Google shows 5.0. */
export const KeepGoalWithNothingHigher: Story = {
  render: actionsOf({
    goal: { ...DETAIL, mode: 'keep', paceTenthsPerWeek: null },
    setup: SETUP_KEEP_FIRST,
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: /Change|Aim/ })).toBeNull()
    const { menu } = await openMenu(canvasElement)
    await expect(menu.getByRole('menuitem', { name: 'Open Portals' })).toBeVisible()
    await expect(menu.getByRole('menuitem', { name: 'End goal…' })).toBeVisible()
  },
}

/** A goal that was reached has nothing left to end: the Portals, and no menu. */
export const ReachedGoal: Story = {
  render: actionsOf({ goal: { ...DETAIL, state: 'reached' } }),
  play: expectOnlyPortalsLink,
}

/** Without portal.read ending is the only action: a plain button, not red, and no menu. */
export const EndWithoutPortals: Story = {
  decorators: [withPermissions(['goal.read', 'goal.cancel', 'property.read'])],
  render: actionsOf(),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const end = canvas.getByRole('button', { name: 'End goal…' })
    await expect(end).toHaveAttribute('data-variant', 'outline')
    await expect(canvas.queryByRole('button', { name: MENU })).toBeNull()
    await userEvent.click(end)
    await keepGoal(end)
  },
}
