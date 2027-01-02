// How far back the Inbox goes, asked inside the whole step: only for properties nobody
// answered it for, and saved through the same call as the reply language.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import { AuthedRouterDecorator } from '../../../../.storybook/AuthedRouterDecorator'
import { SetupPropertiesStep } from './setup-properties-step'
import {
  answerOneProperty,
  ATHENS,
  batch,
  BERLIN,
  createSetupFnsFixture,
  imported,
  LISBON,
  next,
  reviewWithAiAnswer,
  skip,
  STORY_ADMIN,
} from './setup.stories.fixtures'

/** The first `count` properties, as an import leaves them: nobody said how far back. */
const newlyImported = (count: number) => ({
  properties: imported.slice(0, count),
  viewerUserId: STORY_ADMIN.userId,
  fns: createSetupFnsFixture({
    properties: batch
      .slice(0, count)
      .map((property) => ({ ...property, inboxHistory: null })),
  }),
})

const meta = {
  title: 'PropertySetup/SetupInboxStartQuestion',
  component: SetupPropertiesStep,
  parameters: { layout: 'padded' },
  decorators: [AuthedRouterDecorator],
} satisfies Meta<typeof SetupPropertiesStep>

export default meta
type Story = StoryObj<typeof meta>

/** The question comes right after the name. */
async function openTheQuestion(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  await expect(canvas.findByText('Question 1 of 5')).resolves.toBeVisible()
  await expect(canvas.getByText(/^Which names? should customers see/)).toBeVisible()
  await next(canvasElement)
  await expect(canvas.getByText('How far back should your Inbox go?')).toBeVisible()
  await expect(canvas.getByRole('radio', { name: 'Last 30 days' })).toBeChecked()
  return canvas
}

/** What the review shows beside "Inbox start", in order. */
const inboxStarts = (review: ReturnType<typeof within>) =>
  review
    .getAllByText('Inbox start', { selector: 'dt' })
    .map((term: HTMLElement) => term.nextElementSibling?.textContent)

async function save(canvas: ReturnType<typeof within>) {
  await userEvent.click(canvas.getByRole('button', { name: 'Save setup' }))
  await expect(canvas.findByText('Setup saved')).resolves.toBeVisible()
}

/** One answer covers the import, and one property takes another. */
export const OnePropertyGoesFurtherBack: Story = {
  args: newlyImported(3),
  play: async ({ canvasElement, args }) => {
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>
    const canvas = await openTheQuestion(canvasElement)
    await expect(
      canvas.getByText(
        'Older reviews wait in a separate list. You can still reply to them.',
      ),
    ).toBeVisible()

    await userEvent.click(canvas.getByRole('radio', { name: 'Last 12 months' }))
    await answerOneProperty(
      canvasElement,
      /^Inbox start for Athens Rooms$/,
      'All reviews',
    )
    await expect(
      await canvas.findByRole('combobox', { name: 'Inbox start for Casa Lisboa' }),
    ).toHaveTextContent('Last 12 months')
    await next(canvasElement)
    // The reply language is saved through the same call, so it stays out of this story.
    await skip(canvasElement)
    // The suggested manager stays.
    await next(canvasElement)

    const review = await reviewWithAiAnswer(canvasElement, /not now/i)
    await expect(review.queryByRole('table')).toBeNull()
    await expect(inboxStarts(review)).toEqual([
      'Last 12 months',
      'Last 12 months',
      'All reviews',
    ])
    await save(canvas)

    await expect(fns.updateProperty).toHaveBeenCalledTimes(3)
    for (const [propertyId, inboxHistory] of [
      [BERLIN, '12_months'],
      [LISBON, '12_months'],
      [ATHENS, 'all'],
    ]) {
      await expect(fns.updateProperty).toHaveBeenCalledWith({
        data: { propertyId, inboxHistory },
      })
    }
  },
}

/** Skipped, it writes nothing, and the review still says which days apply. */
export const SkippedKeepsThirtyDays: Story = {
  args: newlyImported(3),
  play: async ({ canvasElement, args }) => {
    const fns = args.fns as ReturnType<typeof createSetupFnsFixture>
    const canvas = await openTheQuestion(canvasElement)
    await skip(canvasElement)
    await next(canvasElement)
    await next(canvasElement)

    const review = await reviewWithAiAnswer(canvasElement, /not now/i)
    await expect(inboxStarts(review)).toEqual(['Last 30 days'])
    await expect(
      review.getByRole('heading', { name: 'For all 3 properties' }).parentElement,
    ).toHaveTextContent('Inbox start')
    await save(canvas)

    await expect(fns.updateProperty).toHaveBeenCalledTimes(3)
    for (const [call] of fns.updateProperty.mock.calls) {
      await expect(call).toEqual({
        data: {
          propertyId: expect.any(String),
          defaultReplyLanguage: expect.any(String),
        },
      })
    }
  },
}

/** One property: the same question, with no answer per property under it. */
export const OneProperty: Story = {
  args: newlyImported(1),
  play: async ({ canvasElement }) => {
    const canvas = await openTheQuestion(canvasElement)
    await expect(canvas.getAllByRole('radio')).toHaveLength(4)
    await expect(canvas.queryByRole('switch')).toBeNull()
  },
}
