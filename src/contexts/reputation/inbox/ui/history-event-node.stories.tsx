// One event line on a phone: its date wraps as a whole, never in two halves.
import type { Meta, StoryObj } from '@storybook/react'
import { expect } from 'storybook/test'
import { Timeline } from '#/components/ui/timeline'
import { inboxItemId, userId } from '#/shared/domain/ids'
import { HistoryEventNode } from './history-event-node'
import type { InboxHistoryEntry } from './inbox-thread-model'

const assigned: InboxHistoryEntry = {
  id: 'hist-assignment',
  inboxItemId: inboxItemId('11111111-1111-4111-8111-111111111111'),
  kind: 'assignment',
  occurredAt: new Date('2026-01-30T12:00:00.000Z'),
  cycleNumber: 1,
  stateRevision: 1,
  actorUserId: userId('user-ada'),
  actorDisplayName: 'Ada Lovelace',
  legacy: false,
  detail: {
    kind: 'assignment',
    reason: 'assign',
    previousAssignee: null,
    nextAssignee: userId('user-grace'),
    previousAssigneeDisplayName: null,
    nextAssigneeDisplayName: 'Grace Hopper',
    bulkId: null,
  },
}

const meta: Meta<typeof HistoryEventNode> = {
  title: 'Inbox/History Event',
  component: HistoryEventNode,
  parameters: { layout: 'fullscreen' },
  args: { entry: assigned },
  render: (args) => (
    <div className="bg-background px-4 text-foreground">
      <Timeline>
        <HistoryEventNode {...args} />
      </Timeline>
    </div>
  ),
}
export default meta
type Story = StoryObj<typeof meta>

const playWholeDate: NonNullable<Story['play']> = async ({ canvasElement }) => {
  const date = canvasElement.querySelector('time')
  await expect(date?.getClientRects()).toHaveLength(1)
}

export const Phone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileStaff' } },
  play: playWholeDate,
}

export const NarrowPhone: Story = {
  parameters: { viewport: { defaultViewport: 'mobileNarrow' } },
  play: playWholeDate,
}
