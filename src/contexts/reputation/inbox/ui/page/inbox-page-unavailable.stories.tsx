// A review whose words are gone: the open item gives the reason its row gives.
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import {
  createInboxContainer,
  makeInboxItem,
  inboxTestIds,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import type { InboxItem } from '#/contexts/reputation/public-api'
import { InboxPageV2 } from './inbox-page-v2'
import { InboxPageHarness, inboxPageFrame } from './inbox-page.stories.decorators'
import type { InboxServerFns } from './types'

const withoutWords = (
  id: string,
  unavailableReason: InboxItem['unavailableReason'],
): InboxItem => ({
  ...makeInboxItem({ id, sourceType: 'review' }),
  rating: null,
  contentAvailability: 'unavailable',
  unavailableReason,
  snippet: null,
  reviewerName: null,
})

const container = createInboxContainer()
container.seed([
  withoutWords('gone', 'gone_from_google'),
  withoutWords('lapsed', 'copy_expired'),
  withoutWords('unexplained', null),
])
const fns = makeInboxFns(container)

// As the server answers for an erased review: no words, and no reason either.
const inboxFns: InboxServerFns = {
  ...fns,
  getInboxItemDetail: (async (
    ...request: Parameters<InboxServerFns['getInboxItemDetail']>
  ) => {
    const detail = await fns.getInboxItemDetail(...request)
    return {
      ...detail,
      item: { ...detail.item, unavailableReason: undefined },
      reviewText: null,
      reviewTranslatedText: null,
      reviewRating: null,
      reviewContentStatus: 'not_found',
    }
  }) as InboxServerFns['getInboxItemDetail'],
}

const meta: Meta<typeof InboxPageV2> = {
  title: 'Pages/Inbox/Review without words',
  component: InboxPageV2,
  ...inboxPageFrame(SidebarStoryProvider),
}
meta.parameters = { ...meta.parameters, viewport: { defaultViewport: 'desktopManager' } }
export default meta
type Story = StoryObj<typeof InboxPageV2>

export const OpenItemGivesTheReasonOfItsRow: Story = {
  render: () => (
    <InboxPageHarness
      ctx={{ activeOrganization: { id: String(inboxTestIds.ORG) } }}
      inboxFns={inboxFns}
      initialSearch={{ queue: 'open' }}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const sentence of [
      'This review is no longer on Google',
      'Our saved copy of this review has expired',
      'Review text is not available',
    ]) {
      const list = within(await canvas.findByRole('list', { name: 'Inbox items' }))
      await userEvent.click(await list.findByText(sentence))
      await expect(
        await canvas.findByText(sentence, { selector: 'article *' }),
      ).toBeVisible()
    }
  },
}
