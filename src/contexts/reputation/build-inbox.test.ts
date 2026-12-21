import { describe, expect, it, vi } from 'vitest'
import type { Database } from '#/shared/db'
import { createConsumerRegistry } from '#/shared/outbox'
import { createMockLogger } from '#/shared/testing/mock-logger'
import type { StaffPublicApi } from '#/contexts/identity/public-api'
import type { ReviewLookupPort } from './inbox/review-lookup.port.server'
import type { InboxContextBuildInput } from './build-inbox'
import { buildInboxContext } from './build-inbox'

const projectionRebuild = vi.hoisted(() => vi.fn())
const rebuildFactory = vi.hoisted(() => vi.fn(() => projectionRebuild))

vi.mock('./inbox/rebuild-inbox-projection.server', () => ({
  rebuildInboxProjection: rebuildFactory,
}))

const detailFactory = vi.hoisted(() => vi.fn((_deps: unknown) => async () => undefined))

vi.mock('./inbox/get-inbox-item-detail.server', () => ({
  getInboxItemDetail: detailFactory,
}))

const readReplyDetailInputs = vi.hoisted(() =>
  vi.fn(async () => ({ status: 'unavailable' as const })),
)

describe('buildInboxContext', () => {
  function build() {
    return buildInboxContext({
      db: {} as Database,
      clock: () => new Date('2026-08-28T00:00:00.000Z'),
      idGen: () => '00000000-0000-4000-8000-000000000001',
      staffPublicApi: {} as StaffPublicApi,
      reviewLookup: {} as ReviewLookupPort,
      sources: {
        feedback: {},
        property: {},
        reply: { readReplyDetailInputs },
        review: {},
        replyObservationAuthority: {},
        responseTargetAuthority: {},
        sourceTransitionAuthority: {},
        googleReviewCheck: {},
      } as unknown as InboxContextBuildInput['sources'],
      rateLimiter: {
        check: async () => {
          throw new Error('unused')
        },
      },
      logger: createMockLogger(),
      authorizeCommand: async () => ({ allowed: true }),
    })
  }

  it('separates request, maintenance, and worker capabilities', () => {
    const context = build()

    // Export and erasure run through the rights request executors, never from
    // this build.
    expect(Object.keys(context).sort()).toEqual([
      // Named member-authority and scheduled-release capabilities.
      'assignments',
      'maintenance',
      'publicApi',
      'runtime',
      'worker',
    ])
    expect(Object.keys(context.publicApi)).not.toContain('organizationExport')
    expect(Object.keys(context.publicApi)).not.toContain('organizationLifecycle')
    // No raw item creation: the durable source consumers create Inbox Items,
    // under their receipts and after their source checks (Invariant 1).
    for (const capability of [context.publicApi, context.maintenance, context.worker]) {
      expect(Object.keys(capability)).not.toContain('createInboxItem')
      expect(Object.keys(capability)).not.toContain('startReviewHandlingCycle')
    }
    expect(Object.keys(context.maintenance)).toEqual([
      'rebuildInboxProjection',
      'responseTargetExclusions',
    ])
    expect(Object.keys(context.worker)).toEqual(['registerOutboxConsumers'])
    expect(Object.isFrozen(context.maintenance)).toBe(true)
  })

  it('binds each named capability to the one Inbox-owned implementation', () => {
    rebuildFactory.mockClear()
    const context = build()

    // The maintenance capability is the Inbox-owned projection rebuild, built
    // once from this context's own stores and ports.
    expect(rebuildFactory).toHaveBeenCalledTimes(1)
    expect(context.maintenance.rebuildInboxProjection).toBe(projectionRebuild)
    expect(Object.keys(context.maintenance.responseTargetExclusions).sort()).toEqual([
      'apply',
      'findProperty',
      'scan',
    ])
  })

  it("hands Review's reply detail input read to the detail use case", () => {
    detailFactory.mockClear()
    build()

    expect(detailFactory).toHaveBeenCalledTimes(1)
    expect(detailFactory.mock.calls[0]![0]).toMatchObject({ readReplyDetailInputs })
    // Building reads nothing.
    expect(readReplyDetailInputs).not.toHaveBeenCalled()
  })

  it('registers durable consumers unconditionally', () => {
    const context = build()
    const registry = createConsumerRegistry()

    context.worker.registerOutboxConsumers(registry)

    expect(registry.listFor('review.created')).toHaveLength(1)
    expect(registry.listFor('property.archived')).toHaveLength(1)
    expect(
      registry.list().map(({ eventType, consumerName }) => [eventType, consumerName]),
    ).toEqual([
      ['review.created', 'inbox.on-review-created'],
      ['review.updated', 'inbox.on-review-updated'],
      ['review.source_transitioned', 'inbox.on-review-source-transitioned'],
      ['review.reply.observed', 'inbox.on-reply-observed'],
      ['review.reply.submitted', 'inbox.on-reply-submitted'],
      ['guest.feedback.submitted', 'inbox.on-guest-feedback-submitted'],
      ['guest.feedback.retracted', 'inbox.on-guest-feedback-retracted'],
      ['property.archived', 'inbox.on-property-archived'],
      ['identity.member.removed', 'inbox.on-member-removed'],
    ])
  })
})
