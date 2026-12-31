import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, within } from 'storybook/test'
import { Button } from '#/components/ui/button'
import { inboxKeys } from '#/shared/queries/query-keys'
import { propertyId } from '#/shared/domain/ids'
import { makeInboxItem } from '../../../../../../.storybook/in-memory/inbox-container'
import { CLEARED_INBOX_LIST_FILTERS } from './inbox-filters'
import { useInboxState } from './use-inbox-state'
import type { InboxServerFns } from './types'
import type { InboxSearchParams } from './inbox-search-schema'

const first = makeInboxItem({ id: 'first-review', sourceType: 'review' })
const next = { ...first, id: 'next-review', propertyId: propertyId('second') }
function PropertyChange({ denied = false }: { denied?: boolean }) {
  const qc = useQueryClient()
  const [loading, setLoading] = useState(false)
  const [second, setSecond] = useState(false)
  const [late] = useState(() => Promise.withResolvers<void>())
  const filters = {
    ...CLEARED_INBOX_LIST_FILTERS,
    propertyId: second ? next.propertyId : first.propertyId,
    q: undefined,
    sort: undefined,
  }
  const read = (async () => {
    if (second) {
      setLoading(true)
      await late.promise
    }
    return {
      items: [second ? next : first],
      nextCursor: null,
      totalCount: 1,
      responseCutoff: new Date(),
      viewedUpTo: null,
    }
  }) as unknown as InboxServerFns['getInboxItems']
  const list = useInboxState('org', 'reply', 'viewer', filters, undefined, () => {}, read)
  const withdraw = () => {
    const queryKey = inboxKeys.detail(first.id)
    if (denied)
      return qc.prefetchQuery({
        queryKey,
        queryFn: () => Promise.reject({ status: 403 }),
        retry: false,
      })
    qc.setQueryData(queryKey, { item: first, reviewContentStatus: 'expired' })
  }
  return (
    <main>
      <p>{loading ? 'Reading next property' : 'First property'}</p>
      <p>Rows: {list.items.map((item) => item.id).join(', ') || 'none'}</p>
      <Button onClick={() => setSecond(true)}>Switch property</Button>
      <Button onClick={() => void withdraw()}>Withdraw first review</Button>
      <Button onClick={() => late.resolve()}>Finish request</Button>
    </main>
  )
}

export default {
  title: 'Inbox/Hooks/Changing properties',
  component: PropertyChange,
} satisfies Meta<typeof PropertyChange>
type Story = StoryObj<typeof PropertyChange>
async function switchProperty(canvas: ReturnType<typeof within>) {
  await canvas.findByText('Rows: first-review')
  await userEvent.click(canvas.getByRole('button', { name: 'Switch property' }))
  await canvas.findByText('Reading next property')
  await userEvent.click(canvas.getByRole('button', { name: 'Withdraw first review' }))
  await canvas.findByText('Rows: none')
  await userEvent.click(canvas.getByRole('button', { name: 'Finish request' }))
  expect(await canvas.findByText('Rows: next-review')).toBeVisible()
}

export const ExpiryDuringSwitch: Story = { play: ({ canvas }) => switchProperty(canvas) }
export const DenialDuringSwitch: Story = {
  args: { denied: true },
  play: ({ canvas }) => switchProperty(canvas),
}

const allProperties = {
  ...CLEARED_INBOX_LIST_FILTERS,
  propertyId: undefined,
  q: undefined,
  sort: undefined,
}
const readNotifications = (async () => ({
  items: [first, next],
  nextCursor: null,
  totalCount: 2,
  responseCutoff: new Date(),
  viewedUpTo: null,
})) as unknown as InboxServerFns['getInboxItems']

function Notification({ id }: { id: string }) {
  const qc = useQueryClient()
  const [search, setSearch] = useState<InboxSearchParams>({ itemId: id })
  const list = useInboxState(
    'org',
    'reply',
    'viewer',
    allProperties,
    search.itemId,
    ({ search }) => setSearch(search),
    readNotifications,
  )
  return (
    <main>
      <p>Link: {search.itemId ?? 'none'}</p>
      <p>Selected: {list.selectedItemId ?? 'none'}</p>
      <p>Loaded: {list.items.length}</p>
      <Button
        onClick={() =>
          void qc.prefetchQuery({
            queryKey: inboxKeys.notes(first.id),
            queryFn: () => Promise.reject({ status: 403 }),
            retry: false,
          })
        }
      >
        Deny first review
      </Button>
      <Button onClick={() => setSearch({ itemId: next.id })}>Open here</Button>
    </main>
  )
}

function Notifications() {
  const [id, setId] = useState<string>(first.id)
  return (
    <>
      <Button onClick={() => setId(next.id)}>Reopen Inbox</Button>
      <Notification key={id} id={id} />
    </>
  )
}

async function followNotification(canvas: ReturnType<typeof within>, button: string) {
  await canvas.findByText('Loaded: 2')
  await userEvent.click(canvas.getByRole('button', { name: 'Deny first review' }))
  await canvas.findByText('Link: none')
  await userEvent.click(canvas.getByRole('button', { name: button }))
  await canvas.findByText('Selected: next-review')
  expect(canvas.getByText('Link: next-review')).toBeVisible()
}

export const AnotherNotification: Story = {
  render: () => <Notifications />,
  play: ({ canvas }) => followNotification(canvas, 'Reopen Inbox'),
}
export const AnotherNotificationWhileMounted: Story = {
  render: () => <Notifications />,
  play: ({ canvas }) => followNotification(canvas, 'Open here'),
}
