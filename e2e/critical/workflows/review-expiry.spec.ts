// BQC-6.5 item 8 — review expiry makes source content unavailable, and the
// purge job deletes nothing. One expired + one fresh review on the same
// property.
//
// Transitions verified:
//   expired source → typed unavailable outcome: the property review list
//     shows only the fresh review; the expired item's inbox detail says that
//     our saved copy has expired, with NO review text; dashboard aggregates
//     exclude the expired rating
//   purge (real worker path, purge-expired-reviews job) → every page of the
//     purge runs to its end and the expired review, its reply and the fresh
//     review are all still there. The spec waits for the whole chain, not only
//     the job it enqueues: that job reads the 100 oldest reviews, which are
//     the e2e seed's, and a continuation job reads this spec's. The job is
//     report-only: a Review keeps its identity after its content expires
//     (docs/BETA.md §3), and the destructive purge has no active producer
//     (src/contexts/reputation/CONTEXT.md).

import { test, expect } from '../../helpers/error-detection'
import { expectPhoneLayout } from '../../helpers/phone-layout'
import { signIn } from '../../helpers/auth'
import { requireE2eSeedState } from '../../helpers/seed-state'
import { e2eRunId } from '../../helpers/fixture-db'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import {
  drainFixtureQueue,
  waitForQueuesIdle,
  enqueuePurgeExpiredReviews,
  waitForFixtureJobSettled,
  waitForFixtureJobsFinished,
} from '../../helpers/fixture-queues'
import { seedProperty, seedReview } from '../../helpers/fixture-seeds'
import {
  seedReviewInboxItemWithCycle,
  seedApprovedReply,
} from '../../helpers/fixture-inbox-seeds'
import { getReviewById, getReplyById } from '../../helpers/fixture-reads'
import { callServerFnGet } from '../../helpers/server-fn'

const PREFIX = 'e2e-exp-'
const seed = requireE2eSeedState()

test.describe('Critical workflow: review expiry and the report-only purge', () => {
  test.beforeEach(async () => {
    // Start from a quiescent worker: the purge waits below read the whole queue.
    await drainFixtureQueue()
    await waitForQueuesIdle()
    await cleanupE2eData({ organizationId: seed.organizationId, prefix: PREFIX })
  })

  test('expired content is unavailable everywhere, and the purge job deletes nothing', async ({
    page,
  }) => {
    // Above the two worker waits' own budgets (90 s each: the first purge page,
    // then the chain it starts), so a job the worker never settles fails with
    // that wait's diagnosis and not as a bare test timeout.
    test.setTimeout(240_000)
    const { propertyId } = await seedProperty({
      organizationId: seed.organizationId,
      name: `E2E Expiry Hotel ${e2eRunId}`,
      slug: `${PREFIX}prop-${e2eRunId}`,
    })
    const { reviewId: freshId } = await seedReview({
      organizationId: seed.organizationId,
      propertyId,
      externalId: `${PREFIX}fresh-${e2eRunId}`,
      rating: 5,
      text: 'Fresh review body — still within retention.',
      reviewerName: 'Fresh Retention Reviewer',
    })
    const { reviewId: expiredId } = await seedReview({
      organizationId: seed.organizationId,
      propertyId,
      externalId: `${PREFIX}expired-${e2eRunId}`,
      rating: 1,
      text: 'Expired review body — must never render.',
      reviewerName: 'Expired Retention Reviewer',
      contentExpiresAt: new Date(Date.now() - 60 * 60 * 1000),
    })
    // IBX-01-T9: both items need their Handling Cycle. The expired one is read
    // through `/inbox?itemId=` below, and its terminal close is decided by the
    // cycle head — the source-transition command refuses to close an item whose
    // cycle is missing, so a bare `inbox_items` row could never reach 'closed'.
    // The fresh one is the control for that assertion and carries the same
    // shape so "still open" means the same thing on both.
    const { inboxItemId: freshItemId } = await seedReviewInboxItemWithCycle({
      organizationId: seed.organizationId,
      propertyId,
      reviewId: freshId,
    })
    const { inboxItemId: expiredItemId } = await seedReviewInboxItemWithCycle({
      organizationId: seed.organizationId,
      propertyId,
      reviewId: expiredId,
    })

    await signIn(page)

    // Review list: only the fresh review's content renders.
    await page.goto(`/properties/${propertyId}/reviews`)
    await expect(page.getByText('Fresh Retention Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.getByText('Expired Retention Reviewer')).toHaveCount(0)
    await expectPhoneLayout(page)
    await expect(page.getByText('Expired review body — must never render.')).toHaveCount(
      0,
    )

    // Inbox detail on the expired item: typed unavailable outcome, no text.
    await page.goto(`/inbox?itemId=${expiredItemId}`)
    // Its row in the list gives the same sentence, so the open item is asked.
    await expect(
      page
        .getByRole('article', { name: 'Customer review' })
        .getByText('Our saved copy of this review has expired'),
    ).toBeVisible({ timeout: 15_000 })
    await expectPhoneLayout(page)
    await expect(page.getByText('Expired review body — must never render.')).toHaveCount(
      0,
    )

    // Dashboard aggregates exclude the expired review's 1★ (fresh is 5★).
    const { dashboard, awaitingReply } = await callServerFnGet<{
      dashboard: {
        kpis: { avgRating: { value: number }; reviews: { value: number } }
      }
      awaitingReply: ReadonlyArray<{
        inboxItemId: string
        rating: number | null
        snippet: string | null
      }>
    }>(page, {
      file: 'src/contexts/reporting/server/dashboard.ts',
      exportName: 'getPropertyOverviewFn',
      data: { propertyId, timeRange: 'all' },
    })
    expect(dashboard.kpis.avgRating.value).toBe(5)
    expect(dashboard.kpis.reviews.value).toBe(1)
    // The expired review still waits for a reply, without its stars or its words.
    const waiting = (itemId: string) =>
      awaitingReply.find((row) => row.inboxItemId === itemId)
    expect(waiting(expiredItemId)).toMatchObject({ rating: null, snippet: null })
    expect(waiting(freshItemId)).toMatchObject({
      rating: 5,
      snippet: 'Fresh review body — still within retention.',
    })

    // Seeded only now: a review with an approved reply waits for Google, so it
    // would not be in the list above.
    const { replyId: expiredReplyId } = await seedApprovedReply({
      organizationId: seed.organizationId,
      reviewId: expiredId,
      text: 'Draft reply on the expired review',
    })

    // Purge through the real worker path. The job has no schedule today
    // (quarantined in the job catalogue); this invokes it on demand.
    //
    // The job is REPORT-ONLY. "fix(review): quarantine destructive lifecycle
    // paths" replaced the review delete with denyLegacyReviewDestruction, and
    // the job was rebuilt as an inspection over the source-content lifecycle
    // authority; the composition root wires it with no apply authorizer, so it
    // reports and deletes nothing. The schema was changed to match — replies,
    // provider observations, publication authorisations and attempts all
    // restrict deletion — so an observed Review is now structurally
    // undeletable, on purpose (src/contexts/reputation/CONTEXT.md: "destructive
    // Review purge has no active producer").
    //
    // What the product guarantees today is stable identity with read-side
    // unavailability, which the assertions above already prove. This asserts
    // the retention half: running the job leaves the rows in place rather than
    // silently doing something destructive.
    //
    // Wait for the worker before looking. The spec used to sleep five seconds
    // instead, which passed just as well when the job had not been picked up
    // yet, or never was.
    //
    // The job enqueued here is only the first page of the purge. It reads 100
    // reviews, oldest first, across every tenant, and hands the rest to a
    // continuation job under another id. The e2e seed inserts 100 reviews
    // before any spec runs, so that first page is the seed's, and this spec's
    // two reviews are read by a continuation. So there are two waits: for the
    // first page, which must have run (a job that failed, or that the
    // delayed-execution gate refused, also counts as settled), and then for
    // the chain it started. Every page adds its continuation while it is still
    // running, so once the first page has settled, "no purge job left that can
    // still run" is the end of the chain.
    const purge = await enqueuePurgeExpiredReviews()
    const firstPage = await waitForFixtureJobSettled(
      'background',
      purge.jobId,
      'first purge-expired-reviews page settled by the worker',
    )
    expect(firstPage, 'the first purge page ran to its end').toMatchObject({
      outcome: 'completed',
    })
    const pages = await waitForFixtureJobsFinished('background', purge.jobName, {
      since: firstPage.startedAt,
      description: 'every purge-expired-reviews page finished by the worker',
    })
    expect(
      pages.filter((page) => page.outcome !== 'completed'),
      'purge pages that failed or were refused',
    ).toEqual([])
    expect(await getReviewById(expiredId)).not.toBeNull()
    expect(await getReplyById(expiredReplyId)).not.toBeNull()
    expect(await getReviewById(freshId)).not.toBeNull()

    // NOT asserted, and deliberately so: source-content erasure
    // (source_content_state, text IS NULL, source_content_erased_at) and the
    // review.expired inbox close. Those depend on the destructive lifecycle
    // that REV-01 leaves unarmed by owner decision -- see the active retention
    // posture in docs/operations/backup-and-lifecycle.md. Relaxing them into
    // passing assertions would claim an erasure the product does not perform.
  })
})
