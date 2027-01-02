// The rows of the narrow Inbox wait for the queue counts, because the counts decide
// whether a row stands above them. They wait for a first answer that is still coming,
// and for nothing else.
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isFirstAnswerComing } from './use-rows-loading'

const clients: QueryClient[] = []
afterEach(() => {
  for (const client of clients.splice(0)) client.clear()
})

/** The counts read, as the page reads it: one more try after a failure. */
function readCounts(queryFn: () => Promise<number>) {
  const client = new QueryClient()
  clients.push(client)
  const observer = new QueryObserver(client, {
    queryKey: ['counts'],
    queryFn,
    retry: 1,
    retryDelay: 60_000,
  })
  observer.subscribe(() => undefined)
  return { observer, isComing: () => isFirstAnswerComing(observer.getCurrentResult()) }
}

describe('isFirstAnswerComing', () => {
  it('is true until the first answer, and never again after it', async () => {
    const answers = [Promise.withResolvers<number>(), Promise.withResolvers<number>()]
    const queue = [...answers]
    const { observer, isComing } = readCounts(() => queue.shift()!.promise)
    expect(isComing()).toBe(true)

    answers[0]!.resolve(1)
    await vi.waitFor(() => expect(isComing()).toBe(false))

    void observer.refetch()
    expect(observer.getCurrentResult().isFetching).toBe(true)
    expect(isComing()).toBe(false)
  })

  it('is false from the first failure, before the second try', async () => {
    const { observer, isComing } = readCounts(() => Promise.reject(new Error('down')))
    expect(isComing()).toBe(true)

    await vi.waitFor(() => expect(observer.getCurrentResult().failureCount).toBe(1))
    expect(observer.getCurrentResult().isPending).toBe(true)
    expect(isComing()).toBe(false)
  })
})
