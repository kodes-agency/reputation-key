// The Inbox list and count server functions with reply publication off
// (BETA_CAPABILITIES_OFF=google switches the reply capability off for the whole
// process, so this is a file of its own). Counts and the Open list are still
// served, without reply stages; the stage queues are refused.

import { describe, expect, it, vi } from 'vitest'
import { setupServerFunctionHarness } from '#/shared/testing/server-function-harness'
import { REVIEW_SEED_TABLES } from '#/shared/testing/server-function-review-seeds'
import { setInboxStart } from '../inbox/inbox-database.test-fixtures'

vi.mock(
  '@tanstack/react-start',
  async () => (await import('#/shared/testing/compiled-server-fns')).startServerBuild,
)

import {
  getInboxItemsFn,
  getInboxPropertyCountsFn,
  getInboxQueueCountsFn,
} from './inbox-queries'

const harness = setupServerFunctionHarness({
  env: { BETA_CAPABILITIES_OFF: 'google' },
  cleanupTables: [...REVIEW_SEED_TABLES],
})

async function hotel() {
  const organization = await harness.seedOrganization()
  const admin = await harness.seedMember(organization, 'AccountAdmin')
  const property = await harness.seedProperty(organization)
  const plain = await harness.seedReview(property)
  const withReply = await harness.seedReview(property)
  const plainItem = await harness.seedInboxItem({ review: plain })
  const repliedItem = await harness.seedInboxItem({ review: withReply })
  await harness.seedReply(withReply, { status: 'pending_approval' })
  const feedback = await harness.seedInboxItem({ feedback: property })
  return { admin, property, plainItem, repliedItem, feedback }
}

describe('Inbox reads with reply publication off', () => {
  it('serves the queue counts without stages: Open holds every open Review', async () => {
    const { admin, property } = await hotel()

    const counts = await harness.callAs(admin, () =>
      getInboxQueueCountsFn({ data: { propertyId: property.id } }),
    )

    expect(counts).toMatchObject({
      replyStages: false,
      reply: 2,
      approval: null,
      waiting: null,
      feedback: 1,
      open: 3,
    })
  })

  it('serves the reply queue as every open Review, with no stage withheld', async () => {
    const { admin, property, plainItem, repliedItem } = await hotel()

    const page = await harness.callAs(admin, () =>
      getInboxItemsFn({ data: { queue: 'reply', propertyId: property.id } }),
    )

    expect(page.items.map((item) => item.id).sort()).toEqual(
      [plainItem.id, repliedItem.id].sort(),
    )
  })

  it('still serves a queue that depends on no reply', async () => {
    const { admin, feedback } = await hotel()

    const page = await harness.callAs(admin, () =>
      getInboxItemsFn({ data: { queue: 'feedback' } }),
    )

    expect(page.items.map((item) => item.id)).toEqual([feedback.id])
  })

  it.each(['approval', 'waiting'] as const)(
    'refuses the %s queue, which exists only with the stages',
    async (queue) => {
      const { admin, property } = await hotel()

      await expect(
        harness.callAs(admin, () =>
          getInboxItemsFn({ data: { queue, propertyId: property.id } }),
        ),
      ).rejects.toMatchObject({ code: 'capability_disabled', status: 403 })
    },
  )

  it('counts the reply queue per Property without stages', async () => {
    const { admin, property } = await hotel()

    const counts = await harness.callAs(admin, () =>
      getInboxPropertyCountsFn({ data: { queue: 'reply' } }),
    )

    expect(counts).toEqual({
      queue: 'reply',
      total: 2,
      byProperty: { [property.id]: 2 },
      replyStages: false,
    })
  })

  it.each(['approval', 'waiting'] as const)(
    'refuses a %s queue count per Property',
    async (queue) => {
      const { admin } = await hotel()

      await expect(
        harness.callAs(admin, () => getInboxPropertyCountsFn({ data: { queue } })),
      ).rejects.toMatchObject({ code: 'capability_disabled', status: 403 })
    },
  )

  it('Older rule: serves Older without stages, as a list and per Property', async () => {
    const { admin, property } = await hotel()
    const older = await harness.seedInboxItem(
      { review: await harness.seedReview(property) },
      { sourceDate: new Date('2026-06-01T10:00:00Z') },
    )
    await setInboxStart(harness.pool(), property.id, new Date('2026-06-02T00:00:00Z'))

    const page = await harness.callAs(admin, () =>
      getInboxItemsFn({ data: { queue: 'older', propertyId: property.id } }),
    )
    const counts = await harness.callAs(admin, () =>
      getInboxPropertyCountsFn({ data: { queue: 'older' } }),
    )

    expect(page.items.map((item) => item.id)).toEqual([older.id])
    expect(counts).toEqual({
      queue: 'older',
      total: 1,
      byProperty: { [property.id]: 1 },
      replyStages: false,
    })
  })
})
