import type { Meta, StoryObj } from '@storybook/react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ServerFunctionError } from '#/shared/auth/server-function-error'
import { reviewId } from '#/shared/domain/ids'
import { inboxKeys } from '#/shared/queries/query-keys'
import {
  createInboxContainer,
  inboxTestIds,
  makeInboxItem,
} from '../../../../../../.storybook/in-memory/inbox-container'
import { makeInboxFns } from '../../../../../../.storybook/in-memory/inbox-fns'
import { SidebarStoryProvider } from '../../../../../../.storybook/SidebarStoryProvider'
import { savedReply } from '../../../replies/ui/composer/reviewed-editor-fixtures'
import { inboxPageFrame, InboxPageHarness } from './inbox-page.stories.decorators'
import type { InboxServerFns } from './types'

const frame = inboxPageFrame(SidebarStoryProvider)
const meta: Meta<typeof InboxPageHarness> = {
  title: 'Pages/Inbox/Mobile note focus',
  component: InboxPageHarness,
  ...frame,
  parameters: { ...frame.parameters, viewport: { defaultViewport: 'mobileStaff' } },
}
export default meta
type Story = StoryObj<typeof InboxPageHarness>

const id = '20000000-0000-4000-8000-000000000101'
const scope = { reviewId: reviewId(id), organizationId: inboxTestIds.ORG }
const live = {
  ...scope,
  kind: 'google_observation',
  id: 'observation-1',
  text: 'Thank you for staying with us.',
  status: 'published',
  source: 'google_sync',
  publishedAt: new Date(),
  updatedAt: new Date(),
} as const

function scenario(pending: boolean) {
  const item = makeInboxItem({ id, sourceType: 'review' })
  const container = createInboxContainer()
  container.seed([item])
  const base = makeInboxFns(container)
  const initial = pending ? savedReply({ ...scope, status: 'pending_approval' }) : null
  let observed = false
  let refused = false
  const release = Promise.withResolvers<void>()
  const inboxFns: InboxServerFns = {
    ...base,
    getInboxItemDetail: (async (input: Parameters<typeof base.getInboxItemDetail>[0]) => {
      if (refused)
        throw new ServerFunctionError('InboxError', 'Access changed', 'forbidden', 403)
      if (observed) await release.promise
      const detail = structuredClone(await base.getInboxItemDetail(input))
      return { ...detail, reply: observed ? live : initial }
    }) as typeof base.getInboxItemDetail,
  }
  let client: QueryClient
  function Page() {
    const qc = useQueryClient()
    useEffect(() => {
      client = qc
    }, [qc])
    return (
      <InboxPageHarness
        ctx={{ activeOrganization: { id: String(inboxTestIds.ORG) } }}
        inboxFns={inboxFns}
        initialSearch={{ queue: 'open' }}
        recordInboxVisit={false}
      />
    )
  }
  const refresh = () => client.invalidateQueries({ queryKey: inboxKeys.detail(id) })
  return {
    Page,
    close: () => {
      Object.assign(item, { status: 'closed', commandRevision: 2 })
      return client.invalidateQueries({ queryKey: inboxKeys.lists() })
    },
    observe: () => {
      observed = true
      return refresh()
    },
    release: release.resolve,
    revoke: () => {
      refused = true
      return refresh()
    },
    notes: () => base.getInboxNotes({ data: { inboxItemId: id } }),
  }
}

function noteStory(end: 'rewrite' | 'leave' | 'revoke'): Story {
  let test: ReturnType<typeof scenario>
  return {
    beforeEach: () => {
      test = scenario(end === 'leave')
    },
    render: () => <test.Page />,
    play: async ({ canvasElement }) => {
      expect(window.innerWidth).toBe(390)
      const canvas = within(canvasElement)
      const sheet = within(document.body)
      await userEvent.click(
        await canvas.findByRole('button', { name: /Open review from Jane Doe/ }),
      )
      if (end === 'leave') {
        await userEvent.click(await sheet.findByRole('button', { name: 'Add a note…' }))
        const field = sheet.getByRole('textbox', { name: 'Add a note' })
        expect(field).toHaveFocus()
        const conversation = sheet.getByRole('region', { name: 'Conversation' })
        await userEvent.click(conversation)
        expect(conversation).toHaveFocus()
        test.release()
        await test.observe()
        await sheet.findByText(live.text)
        expect(conversation).toHaveFocus()
        await test.close()
      } else {
        await userEvent.click(await sheet.findByRole('button', { name: 'Reply…' }))
        await userEvent.click(sheet.getByRole('tab', { name: 'Internal note' }))
        const field = sheet.getByRole('textbox', { name: 'Add a note' })
        await userEvent.type(field, 'Draft')
        if (end === 'revoke') {
          await test.revoke()
          await canvas.findByText('This review is no longer available to you.')
        } else {
          await userEvent.clear(field)
          expect(field).toHaveFocus()
          const read = test.observe()
          await test.close()
          await waitFor(() => expect(canvas.queryByText('Jane Doe')).toBeNull())
          test.release()
          await read
          await sheet.findByText(live.text)
          expect(sheet.getByRole('textbox', { name: 'Add a note' })).toBe(field)
          expect(field).toHaveFocus()
          const group = sheet.getByRole('group', {
            name: 'Internal note, not visible to the customer',
          })
          expect(group).toContainElement(field)
          expect(group).not.toHaveAttribute('tabindex')
          const note = 'Call the night desk'
          await userEvent.keyboard(note)
          await userEvent.click(sheet.getByRole('button', { name: 'Add note' }))
          await waitFor(async () =>
            expect((await test.notes()).map((n) => n.text)).toContain(note),
          )
        }
      }
      await waitFor(() =>
        expect(sheet.queryByRole('button', { name: 'Back to list' })).toBeNull(),
      )
    },
  }
}

export const RewriteDuringClosure = noteStory('rewrite')
export const LeaveBlankNoteBeforeClosure = noteStory('leave')
export const ClearNoteOnRefusal = noteStory('revoke')
