// Both editors of a reply that is live on Google, in a phone's writing view: `Cancel`, and
// the one button that moves the change forward.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { ReviewReplyPublishedEditor } from './reply-editor-views'
import { pair, scope } from './reviewed-editor-fixtures'
import { ReviewedPublishedEditor } from './reviewed-published-editor'
import {
  expectFilled,
  expectNoMessage,
  expectRow,
  shownMessages,
  WIDE_PHONE,
  WritingFrame,
} from './writing-frame-story'
import { withRole } from '../../../../../../.storybook/AuthedRouterDecorator'

const LIVE = 'Thank you for staying with us.'
const onCancel = fn(() => undefined)

function Box({
  reviewed = false,
  text = LIVE,
}: Readonly<{ reviewed?: boolean; text?: string }>) {
  return (
    <WritingFrame width={320} height={308}>
      {reviewed ? (
        <ReviewedPublishedEditor
          screen={{
            reviewId: scope.reviewId,
            expectedReply: pair,
            expectedInputVersion: scope.replyInputVersion,
            observedCycle: 1,
          }}
          text={text}
          invalidated={false}
          isSaving={false}
          onPreview={async () => {
            throw new Error('offline')
          }}
          onCommit={async () => undefined}
          onCancel={onCancel}
        />
      ) : (
        <ReviewReplyPublishedEditor
          reply={{ text, publishedAt: new Date(0), rejectionReason: null }}
          isSaving={false}
          onSave={async () => undefined}
          onCancel={onCancel}
        />
      )}
    </WritingFrame>
  )
}

const meta: Meta<typeof Box> = {
  title: 'Inbox/WritingLiveEdit',
  component: Box,
  decorators: [withRole('PropertyManager')],
  parameters: WIDE_PHONE,
}
export default meta
type Story = StoryObj<typeof Box>

export const Update: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectRow(canvasElement, ['Cancel', 'Review update'])
    await expectFilled(canvasElement, 'Review update')
    await expectNoMessage(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Cancel' }))
    await expect(onCancel).toHaveBeenCalled()
  },
}

export const Blocked: Story = {
  args: { text: `${LIVE} {guest_name}` },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const reason = 'Fill every template placeholder before publishing: {guest_name}.'
    await expect(shownMessages(canvasElement)).toEqual([reason])
    await expect(
      canvas.getByRole('button', { name: 'Review update' }),
    ).toHaveAccessibleDescription(reason)
  },
}

export const TooLong: Story = {
  args: { text: 'a'.repeat(4097) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(shownMessages(canvasElement)).toEqual([
      'Shorten the reply before sending.',
    ])
    await expect(canvas.getByText('4097/4096')).toBeVisible()
  },
}

export const ReviewedChanges: Story = {
  args: { reviewed: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expectRow(canvasElement, ['Cancel', 'Review changes'])
    await userEvent.type(canvas.getByRole('textbox'), ' Come again.')
    await userEvent.click(canvas.getByRole('button', { name: 'Review changes' }))
    await expect(
      await canvas.findByRole('button', { name: 'Review changes' }),
    ).toBeEnabled()
    await expect(shownMessages(canvasElement)).toHaveLength(1)
    await expectRow(canvasElement, ['Cancel', 'Review changes'])
  },
}
