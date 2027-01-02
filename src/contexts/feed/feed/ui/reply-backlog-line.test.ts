// The Inbox's count, already read, drawn as the line. What a story cannot hold
// still: a line that is absent because of the answer, not because it has not come.

import { createElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { InboxPropertyCounts } from '#/contexts/reputation/public-api'
import { inboxKeys } from '#/shared/queries/query-keys'
import { needsReplyCountsFixture } from './notification.stories.fixtures'
import { ReplyBacklogLine } from './reply-backlog-line'

const PROPERTY = '10000000-0000-4000-8000-000000000101'
const counted = needsReplyCountsFixture(292, { [PROPERTY]: 3 })

function render(counts: InboxPropertyCounts, propertyId?: string): string {
  const client = new QueryClient()
  client.setQueryData(inboxKeys.propertyCountsFor('reply'), counts)
  const line = createElement(ReplyBacklogLine, {
    getInboxPropertyCounts: vi.fn(),
    propertyId,
  })
  return renderToStaticMarkup(
    createElement(RouterContextProvider, {
      router: createRouter({
        routeTree: createRootRoute(),
        history: createMemoryHistory(),
      }),
      children: createElement(QueryClientProvider, { client }, line),
    }),
  )
}

describe('ReplyBacklogLine', () => {
  it('names the reviews that need a reply, in all or at one Property', () => {
    expect(render(counted)).toContain('292 reviews need a reply')
    expect(render(counted, PROPERTY)).toContain('3 reviews need a reply')
  })

  it('draws nothing when the count is of every open review, replied to or not', () => {
    const withoutStages = { ...counted, replyStages: false }

    expect(render(withoutStages)).toBe('')
    expect(render(withoutStages, PROPERTY)).toBe('')
  })
})
