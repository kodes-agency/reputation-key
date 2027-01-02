// IBX-01-T9 — the full Inbox handling-cycle journeys.
//
// One Inbox Item, many numbered work episodes. These specs walk both sources
// through new → unassigned → claim → assigned → escalated → handled →
// corrected → reopened → withdrawn, and assert the two things the Handling
// Cycle model exists to guarantee:
//
//   * Closing is SOURCE-specific. A manager can never close Google work, and
//     private feedback closes only on an explicit chosen outcome.
//   * Nothing is edited in place. A reopen opens cycle N+1; a correction
//     appends a superseding outcome and leaves the original completion time and
//     timing result untouched.
//
// Provider truth (a reply observed live on Google, a reply deleted at Google)
// is supplied as a fixture rather than driven through the publication
// pipeline: `reply-lifecycle.spec.ts` already covers that pipeline end to end,
// and duplicating it here would test Review rather than the Inbox journey.
//
// The Handling History is asserted through `getInboxItemHistoryFn` — the exact
// server contract the manager history panel renders — so this journey stays
// valid whether the panel is present or still landing.

import type { Page, Route } from '@playwright/test'
import { test, expect } from '../../helpers/error-detection'
import { expectPhoneLayout } from '../../helpers/phone-layout'
import { signIn } from '../../helpers/auth'
import { requireE2eSeedState } from '../../helpers/seed-state'
import { e2eRunId } from '../../helpers/fixture-db'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import {
  cleanupE2ePrivateFeedback,
  seedReviewInboxItemWithCycle,
  seedPrivateFeedbackInboxItem,
  withdrawPrivateFeedbackInboxItem,
  closeInboxItemBySourceAuthority,
  reopenInboxItemBySourceAuthority,
  getInboxHandlingCycles,
  getInboxHandlingCycleHead,
  getInboxHandlingTransitions,
  getFeedbackHandlingOutcomes,
} from '../../helpers/fixture-inbox-seeds'
import { seedReview, seedMemberUserWithGrant } from '../../helpers/fixture-seeds'
import { getInboxItemById } from '../../helpers/fixture-reads'
import { callServerFn, callServerFnGet, serverFnUrl } from '../../helpers/server-fn'
import { waitFor } from '../../helpers/wait-for'

const PREFIX = 'e2e-hc-'
const seed = requireE2eSeedState()

type HistoryEntry = Readonly<{
  kind: string
  cycleNumber: number
  detail: Readonly<Record<string, unknown>>
}>

type HistoryResult = Readonly<{ entries: readonly HistoryEntry[]; truncated: boolean }>

const readHistory = (page: Parameters<typeof callServerFnGet>[0], inboxItemId: string) =>
  callServerFnGet<HistoryResult>(page, {
    file: 'src/contexts/reputation/server/inbox-item-queries.ts',
    exportName: 'getInboxItemHistoryFn',
    data: { inboxItemId },
  })

async function assignFeedback(
  page: Page,
  inboxItemId: string,
  assignedToUserId: string | null = seed.managerUserId,
) {
  const current = await getInboxItemById(inboxItemId)
  await callServerFn(page, {
    file: 'src/contexts/reputation/server/inbox-item-actions.ts',
    exportName: 'assignInboxItemFn',
    data: {
      inboxItemId,
      assignedToUserId,
      expectedCommandRevision: Number(current?.command_revision),
    },
  })
}

async function startFeedbackDecision(page: Page, message: string) {
  await page.getByRole('button', { name: 'Mark as handled', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Mark feedback as handled' })
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Follow-up completed' }).click()
  const note = dialog.getByPlaceholder('Add context that will help other managers')
  await note.fill(message)
  const submit = dialog.getByRole('button', { name: 'Mark as handled' })
  return { dialog, note, submit }
}

test.describe('Critical workflow: Inbox handling cycle journeys', () => {
  test.beforeEach(async () => {
    await cleanupE2ePrivateFeedback({
      organizationId: seed.organizationId,
      prefix: PREFIX,
    })
    await cleanupE2eData({ organizationId: seed.organizationId, prefix: PREFIX })
  })

  test('A refused feedback decision keeps the note for an explicit retry after assignment', async ({
    page,
  }) => {
    const { inboxItemId } = await seedPrivateFeedbackInboxItem({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      slug: `${PREFIX}retry-${e2eRunId}`,
      body: 'Room key replacement at the desk',
      rating: 2,
    })
    await signIn(page)
    await assignFeedback(page, inboxItemId)
    await page.goto(`/inbox?queue=mine&itemId=${inboxItemId}`)
    const row = page.locator(`[data-inbox-list-row="${inboxItemId}"]`)
    await expect(row).toBeVisible()
    const message = 'Guest picked up the new key'
    const { dialog, note, submit } = await startFeedbackDecision(page, message)
    await assignFeedback(page, inboxItemId, null)
    await submit.click()
    await expect(row).toHaveCount(0)
    await expect(
      dialog.getByText(
        'This item changed while you were working. Check it and try again.',
      ),
    ).toBeVisible()
    await expect(note).toHaveValue(message)
    expect(await getFeedbackHandlingOutcomes(inboxItemId)).toHaveLength(0)
    await submit.click()
    await expect(dialog).toHaveCount(0)
    const outcomes = await getFeedbackHandlingOutcomes(inboxItemId)
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0]?.internal_note).toBe(message)
  })

  test('A colleague’s new note is available before confirming the revised decision', async ({
    page,
  }) => {
    const { inboxItemId } = await seedPrivateFeedbackInboxItem({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      slug: `${PREFIX}note-retry-${e2eRunId}`,
      body: 'Guest called about a bag',
      rating: 2,
    })
    await signIn(page)
    await page.goto(`/inbox?queue=feedback&itemId=${inboxItemId}`)
    const { dialog, note, submit } = await startFeedbackDecision(page, 'Sent the bag')
    const current = await getInboxItemById(inboxItemId)
    const update = 'Keep this open until the courier confirms'
    await callServerFn(page, {
      file: 'src/contexts/reputation/server/inbox-item-actions.ts',
      exportName: 'addInboxNoteFn',
      data: {
        inboxItemId,
        text: update,
        expectedCommandRevision: Number(current?.command_revision),
      },
    })
    const pending = Promise.withResolvers<void>()
    const path = serverFnUrl(
      'src/contexts/reputation/server/inbox-item-queries.ts',
      'getInboxNotesFn',
    )
    let reading = false
    await page.route(`**${path}*`, async (route) => {
      reading = true
      await pending.promise
      await route.continue()
    })
    try {
      await submit.click()
      await expect.poll(() => reading).toBe(true)
      await expect(
        dialog.getByText('This item changed. Waiting for the latest details.'),
      ).toBeVisible()
      await expect(submit).toBeDisabled()
    } finally {
      pending.resolve()
    }
    await expect(dialog.getByText(update)).toBeVisible()
    await expect(submit).toBeEnabled()
    await expect(note).toHaveValue('Sent the bag')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(await getFeedbackHandlingOutcomes(inboxItemId)).toHaveLength(0)
  })

  test('Back during a feedback decision cannot send the note to the other guest', async ({
    page,
  }) => {
    const feedback = (name: string) =>
      seedPrivateFeedbackInboxItem({
        organizationId: seed.organizationId,
        propertyId: seed.propertyId,
        slug: `${PREFIX}back-${name}-${e2eRunId}`,
        body: `${name} follow-up at the desk`,
        rating: 2,
      })
    const first = await feedback('hills')
    const second = await feedback('vale')
    await signIn(page)
    await page.goto(`/inbox?queue=feedback&itemId=${first.inboxItemId}`)
    const mark = page.getByRole('button', { name: 'Mark as handled', exact: true })
    await expect(mark).toBeVisible()
    await page
      .getByRole('button', { name: /Open feedback from/ })
      .filter({ hasText: 'vale follow-up at the desk' })
      .click()
    await expect(page).toHaveURL(new RegExp(second.inboxItemId))
    const thread = page.getByRole('region', { name: 'Conversation' })
    await expect(thread).toContainText('vale follow-up at the desk')
    const { dialog, note, submit } = await startFeedbackDecision(
      page,
      'Contact the desk about Vale',
    )
    const pending = Promise.withResolvers<void>()
    const path = serverFnUrl(
      'src/contexts/reputation/server/inbox-feedback-handling.ts',
      'markFeedbackHandledFn',
    )
    let requests = 0
    await page.route(`**${path}*`, async (route) => {
      requests++
      await pending.promise
      await route.continue()
    })
    try {
      await submit.click()
      await expect.poll(() => requests).toBe(1)
      // Another manager claims the item before the held decision arrives.
      // The server returns a real revision conflict after Back.
      await assignFeedback(page, second.inboxItemId)
      await page.goBack()
      await expect(page).toHaveURL(new RegExp(first.inboxItemId))
      await expect(thread).toContainText('hills follow-up at the desk')
      await expect(dialog).toHaveCount(0)
      await expect(mark).toBeDisabled()
    } finally {
      pending.resolve()
    }
    await expect(
      page
        .getByText(
          'Couldn’t confirm the outcome. Check the original feedback before trying again.',
        )
        .first(),
    ).toBeVisible()
    await expect(mark).toBeEnabled()
    await mark.click()
    await expect(note).toHaveValue('')
    await expect(dialog.getByRole('alert')).toHaveCount(0)
    expect(requests).toBe(1)
    expect(await getFeedbackHandlingOutcomes(second.inboxItemId)).toHaveLength(0)
    expect(await getFeedbackHandlingOutcomes(first.inboxItemId)).toHaveLength(0)
  })

  test('Google journey: unassigned → claim → assign → escalate → resolve → closed on Google → provider deletion reopens cycle 2', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const { reviewId } = await seedReview({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      externalId: `${PREFIX}review-${e2eRunId}`,
      rating: 2,
      text: 'Google journey review body — the room was not ready on arrival.',
      reviewerName: 'Handling Cycle Reviewer',
    })
    const { inboxItemId } = await seedReviewInboxItemWithCycle({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      reviewId,
    })
    // role 'owner', not the fixture's default Member: assignment authorizes the
    // ASSIGNEE as its own principal now, and Member is not a beta-interactive
    // role, so the hand-off is refused before any grant is read.
    const colleague = await seedMemberUserWithGrant({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      email: `${PREFIX}colleague-${e2eRunId}@example.com`,
      name: 'E2E Handling Colleague',
      role: 'owner',
    })

    // NEW — the item arrives unassigned. Assignment is never implied by who
    // happened to look at it first.
    expect((await getInboxItemById(inboxItemId))?.assigned_to).toBeNull()

    await signIn(page)
    await page.goto(`/inbox?itemId=${inboxItemId}`)
    await expect(page.getByText('Handling Cycle Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })
    await expectPhoneLayout(page)

    // CLAIM — the signed-in manager takes the work.
    const unassigned = await getInboxItemById(inboxItemId)
    await callServerFn(page, {
      file: 'src/contexts/reputation/server/inbox-item-actions.ts',
      exportName: 'assignInboxItemFn',
      data: {
        inboxItemId,
        assignedToUserId: seed.managerUserId,
        expectedCommandRevision: Number(unassigned?.command_revision),
      },
    })
    await waitFor(
      async () => {
        const item = await getInboxItemById(inboxItemId)
        return item?.assigned_to === seed.managerUserId ? item : null
      },
      { timeoutMs: 10_000, description: 'inbox item claimed' },
    )

    // ASSIGNED — handed to a colleague with access to the same Property.
    const claimed = await getInboxItemById(inboxItemId)
    await callServerFn(page, {
      file: 'src/contexts/reputation/server/inbox-item-actions.ts',
      exportName: 'assignInboxItemFn',
      data: {
        inboxItemId,
        assignedToUserId: colleague.userId,
        expectedCommandRevision: Number(claimed?.command_revision),
      },
    })
    await waitFor(
      async () => {
        const item = await getInboxItemById(inboxItemId)
        return item?.assigned_to === colleague.userId ? item : null
      },
      { timeoutMs: 10_000, description: 'inbox item reassigned' },
    )

    // ESCALATED — orthogonal to the cycle: the head stays open.
    await page.goto(`/inbox?itemId=${inboxItemId}`)
    await expect(page.getByText('Handling Cycle Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: 'Escalate', exact: true }).click()
    await waitFor(
      async () => {
        const item = await getInboxItemById(inboxItemId)
        return item?.is_escalated === true ? item : null
      },
      { timeoutMs: 10_000, description: 'inbox item escalated' },
    )
    expect((await getInboxHandlingCycleHead(inboxItemId))?.status).toBe('open')

    // RESOLVED — still one cycle, still open.
    await page.getByRole('button', { name: 'Resolve', exact: true }).click()
    await waitFor(
      async () => {
        const item = await getInboxItemById(inboxItemId)
        return item?.is_escalated === false ? item : null
      },
      { timeoutMs: 10_000, description: 'escalation resolved' },
    )
    expect(await getInboxHandlingCycles(inboxItemId)).toHaveLength(1)

    // CLOSED BY OBSERVED LIVE REPLY — source authority, not a manager action.
    await closeInboxItemBySourceAuthority({
      organizationId: seed.organizationId,
      inboxItemId,
      closeReason: 'external_reply_observed',
    })
    expect((await getInboxHandlingCycleHead(inboxItemId))?.status).toBe('closed')

    // PROVIDER REPLY DELETED — a NEW numbered cycle, never an edit of cycle 1.
    await reopenInboxItemBySourceAuthority({
      organizationId: seed.organizationId,
      inboxItemId,
      openedReason: 'provider_reply_deleted',
    })
    const cycles = await getInboxHandlingCycles(inboxItemId)
    expect(cycles).toHaveLength(2)
    expect(cycles[0]).toMatchObject({ cycle_number: 1, opened_reason: 'review_observed' })
    expect(cycles[1]).toMatchObject({
      cycle_number: 2,
      opened_reason: 'provider_reply_deleted',
      supersedes_cycle_number: 1,
    })
    expect(
      (await getInboxHandlingTransitions(inboxItemId)).map(
        (row) => row.transition_reason,
      ),
    ).toEqual(['review_observed', 'external_reply_observed', 'provider_reply_deleted'])

    // The item is workable again and reads as open in the product.
    await page.goto(`/inbox?itemId=${inboxItemId}`)
    await expect(page.getByText('Handling Cycle Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })

    // HISTORY — both cycles with their reasons, told as one ordered story.
    const history = await readHistory(page, inboxItemId)
    expect(history.truncated).toBe(false)
    const cycleStory = history.entries
      .filter(
        (entry) => entry.kind === 'cycle_opened' || entry.kind === 'cycle_transition',
      )
      .map((entry) => ({
        cycleNumber: entry.cycleNumber,
        reason: entry.detail.openedReason ?? entry.detail.transitionReason ?? null,
      }))
    expect(cycleStory).toEqual([
      { cycleNumber: 1, reason: 'review_observed' },
      { cycleNumber: 1, reason: 'review_observed' },
      { cycleNumber: 1, reason: 'external_reply_observed' },
      { cycleNumber: 2, reason: 'provider_reply_deleted' },
      { cycleNumber: 2, reason: 'provider_reply_deleted' },
    ])
    expect(
      history.entries.some(
        (entry) => entry.kind === 'escalation' && entry.detail.escalation === 'escalated',
      ),
    ).toBe(true)
    expect(history.entries.some((entry) => entry.kind === 'assignment')).toBe(true)
  })

  test('private-feedback journey: submitted → claimed → handled → corrected → reopened, and a withdrawn item claims no outcome', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const handled = await seedPrivateFeedbackInboxItem({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      slug: `${PREFIX}portal-a-${e2eRunId}`,
      body: 'Private feedback journey — the shower ran cold every morning.',
      rating: 2,
    })
    const withdrawn = await seedPrivateFeedbackInboxItem({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      slug: `${PREFIX}portal-b-${e2eRunId}`,
      body: 'Withdrawn private feedback journey body.',
      rating: 1,
    })
    await withdrawPrivateFeedbackInboxItem({
      organizationId: seed.organizationId,
      inboxItemId: withdrawn.inboxItemId,
      responseId: withdrawn.responseId,
    })

    await signIn(page)

    // CLAIM the live private-feedback item.
    await page.goto(`/inbox?itemId=${handled.inboxItemId}`)
    // The deleted card's heading was the load gate here. The pane has no
    // section headings any more (PR 5), so the gate is the control this journey
    // is about to use — strictly tighter than a heading beside it.
    await expect(page.getByRole('button', { name: 'Mark as handled' })).toBeVisible({
      timeout: 15_000,
    })
    const unclaimed = await getInboxItemById(handled.inboxItemId)
    await callServerFn(page, {
      file: 'src/contexts/reputation/server/inbox-item-actions.ts',
      exportName: 'assignInboxItemFn',
      data: {
        inboxItemId: handled.inboxItemId,
        assignedToUserId: seed.managerUserId,
        expectedCommandRevision: Number(unclaimed?.command_revision),
      },
    })
    await waitFor(
      async () => {
        const item = await getInboxItemById(handled.inboxItemId)
        return item?.assigned_to === seed.managerUserId ? item : null
      },
      { timeoutMs: 10_000, description: 'private feedback claimed' },
    )

    // MARK AS HANDLED — one approved outcome closes the cycle.
    await page.reload()
    await expect(page.getByRole('button', { name: 'Mark as handled' })).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: 'Mark as handled' }).click()
    const markDialog = page.getByRole('dialog')
    await expect(markDialog.getByText('Mark feedback as handled')).toBeVisible()
    await markDialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Follow-up completed' }).click()
    await markDialog
      .getByPlaceholder('Add context that will help other managers')
      .fill('Called the guest and arranged a boiler service.')
    await markDialog.getByRole('button', { name: 'Mark as handled' }).click()
    await waitFor(
      async () => {
        const outcomes = await getFeedbackHandlingOutcomes(handled.inboxItemId)
        return outcomes.length === 1 ? outcomes : null
      },
      { timeoutMs: 10_000, description: 'handling outcome recorded' },
    )
    const first = (await getFeedbackHandlingOutcomes(handled.inboxItemId))[0]
    expect(first).toMatchObject({ outcome: 'follow_up_completed', outcome_revision: 1 })
    expect((await getInboxHandlingCycleHead(handled.inboxItemId))?.status).toBe('closed')

    // CORRECT THE OUTCOME — a superseding fact. The completion time and the
    // timing result are the two things a correction must never rewrite.
    await page.goto(`/inbox?queue=handled&itemId=${handled.inboxItemId}`)
    // `Current outcome` was the card's outcome box; the recorded outcome is a
    // thread event now, and the gate is the correction control itself.
    await expect(page.getByRole('button', { name: 'Correct outcome' })).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: 'Correct outcome' }).click()
    const correctDialog = page.getByRole('dialog')
    await expect(correctDialog.getByText('Correct handling outcome')).toBeVisible()
    await correctDialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Handled with the team' }).click()
    await correctDialog.getByRole('button', { name: 'Save correction' }).click()
    await waitFor(
      async () => {
        const outcomes = await getFeedbackHandlingOutcomes(handled.inboxItemId)
        return outcomes.length === 2 ? outcomes : null
      },
      { timeoutMs: 10_000, description: 'handling outcome corrected' },
    )
    const [original, correction] = await getFeedbackHandlingOutcomes(handled.inboxItemId)
    expect(correction).toMatchObject({
      outcome: 'handled_with_team',
      outcome_revision: 2,
    })
    expect(correction.completion_at).toEqual(original.completion_at)
    expect(correction.deadline_result).toBe(original.deadline_result)
    // Both facts are shown; the original is never overwritten.
    // Both are thread events now, not rows of the deleted card's `Outcome
    // history` list, so the sentences are the ones
    // `presentFeedbackHandlingOutcomeEvent` builds: the first completion names
    // the outcome it recorded, the correction names the one that replaced it.
    // Naming the outcome is also what keeps the second locator off the toast
    // ("Handling outcome corrected"), which the old `·` suffix was there for.
    //
    // Plan v2.1 row 11 leads a line with the person who acted, so with the
    // manager's display name resolved these read `<name> handled — Follow-up
    // completed` and `<name> corrected the outcome — Handled with the team`
    // (`history-event-line.ts`); with no name they keep the capitalised forms
    // above. `exact: false` is case-insensitive, so the first locator already
    // matches both leads. A correction's led form is not its actor-less form
    // lowered — `outcome corrected` cannot follow a name — so the second
    // accepts exactly those two wordings and nothing looser.
    await expect(
      page.getByText('Handled — Follow-up completed', { exact: false }),
    ).toBeVisible()
    await expect(
      page.getByText(
        /(?:Outcome corrected|corrected the outcome) — Handled with the team/,
      ),
    ).toBeVisible()

    // MANUAL REOPEN with reason 'other' plus a short explanation.
    // Work status is now a case-strip chip BUTTON whose menu offers `Reopen`
    // (role `menuitem`, not `option`) — see inbox-triage.spec.ts.
    await page.getByRole('button', { name: 'Work status' }).click()
    await page.getByRole('menuitem', { name: 'Reopen' }).click()
    await expect(page.getByRole('dialog').getByText('Open this again?')).toBeVisible()
    await page.getByRole('combobox', { name: 'Reason for reopening' }).click()
    await page.getByRole('option', { name: 'Other', exact: true }).click()
    await page
      .getByLabel('Short explanation')
      .fill('Regional manager asked for a second call.')
    await page.getByRole('button', { name: 'Reopen', exact: true }).click()
    await waitFor(
      async () => {
        const head = await getInboxHandlingCycleHead(handled.inboxItemId)
        return head?.current_cycle_number === 2 ? head : null
      },
      { timeoutMs: 10_000, description: 'private feedback reopened as cycle 2' },
    )
    const feedbackCycles = await getInboxHandlingCycles(handled.inboxItemId)
    expect(feedbackCycles[1]).toMatchObject({
      cycle_number: 2,
      opened_reason: 'manual_reopen',
      manual_reopen_reason: 'other',
      manual_reopen_explanation: 'Regional manager asked for a second call.',
    })
    // The two outcomes belong to cycle 1 and are not carried into cycle 2.
    expect(
      (await getFeedbackHandlingOutcomes(handled.inboxItemId)).every(
        (row) => row.cycle_number === 1,
      ),
    ).toBe(true)

    // WITHDRAWN — a separate item that must claim no manager handling at all.
    await page.goto(`/inbox?queue=handled&itemId=${withdrawn.inboxItemId}`)
    await expect(
      page.getByText(
        'This feedback was withdrawn by the customer. No manager outcome was recorded.',
      ),
    ).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('button', { name: 'Mark as handled' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Correct outcome' })).toHaveCount(0)
    expect(await getFeedbackHandlingOutcomes(withdrawn.inboxItemId)).toEqual([])
    expect(
      (await getInboxHandlingTransitions(withdrawn.inboxItemId)).map(
        (row) => row.transition_reason,
      ),
    ).toEqual(['feedback_submitted', 'guest_withdrawn'])
  })

  test('a stale second tab is refused with a visible conflict and overwrites nothing', async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000)
    const item = await seedPrivateFeedbackInboxItem({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      slug: `${PREFIX}portal-stale-${e2eRunId}`,
      body: 'Stale client journey — the breakfast queue was very long.',
      rating: 2,
    })

    await signIn(page)
    await page.goto(`/inbox?itemId=${item.inboxItemId}`)
    await expect(page.getByRole('button', { name: 'Mark as handled' })).toBeVisible({
      timeout: 15_000,
    })

    // The second tab loads the SAME revision, then the first tab moves on.
    const stale = await context.newPage()
    await stale.goto(`/inbox?itemId=${item.inboxItemId}`)
    await expect(stale.getByRole('button', { name: 'Mark as handled' })).toBeVisible({
      timeout: 15_000,
    })
    // Keep this tab stale. It refetches on focus and on a timer, and on a slow run a
    // refresh landing mid-dialog makes it current, clearing the choice and leaving
    // nothing to refuse. Its reads go unanswered until it reloads below.
    const holdReads = async (route: Route) => {
      if (route.request().method() !== 'GET') await route.continue()
    }
    await stale.route('**/_serverFn/**', holdReads)

    await page.getByRole('button', { name: 'Mark as handled' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Follow-up completed' }).click()
    await dialog.getByRole('button', { name: 'Mark as handled' }).click()
    await waitFor(
      async () => {
        const outcomes = await getFeedbackHandlingOutcomes(item.inboxItemId)
        return outcomes.length === 1 ? outcomes : null
      },
      { timeoutMs: 10_000, description: 'first tab recorded the outcome' },
    )

    // The stale tab still believes the work is open and submits its own outcome.
    await stale.getByRole('button', { name: 'Mark as handled' }).click()
    const staleDialog = stale.getByRole('dialog')
    await staleDialog.getByRole('combobox').first().click()
    await stale.getByRole('option', { name: 'Content concern reviewed' }).click()
    await staleDialog.getByRole('button', { name: 'Mark as handled' }).click()

    // Visible refusal, not a silent overwrite.
    await expect(staleDialog.getByText('Unable to complete this action')).toBeVisible({
      timeout: 15_000,
    })
    const outcomes = await getFeedbackHandlingOutcomes(item.inboxItemId)
    expect(outcomes).toHaveLength(1)
    expect(outcomes[0]).toMatchObject({
      outcome: 'follow_up_completed',
      outcome_revision: 1,
    })

    // Reloading the stale tab shows the CURRENT state, not its own attempt.
    await stale.unroute('**/_serverFn/**', holdReads)
    await stale.reload()
    await stale.goto(`/inbox?queue=handled&itemId=${item.inboxItemId}`)
    await expect(stale.getByText('Follow-up completed').first()).toBeVisible({
      timeout: 15_000,
    })
    await expect(stale.getByText('Content concern reviewed')).toHaveCount(0)
    await stale.close()
  })

  test('no Bulk Close control is reachable anywhere in the bulk toolbar', async ({
    page,
  }) => {
    const { reviewId } = await seedReview({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      externalId: `${PREFIX}bulk-${e2eRunId}`,
      rating: 3,
      text: 'Bulk toolbar review body.',
      reviewerName: 'Bulk Toolbar Reviewer',
    })
    await seedReviewInboxItemWithCycle({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      reviewId,
    })

    await signIn(page)
    await page.goto('/inbox')
    await expect(page.getByText('Bulk Toolbar Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })

    // Selecting work reveals the bulk toolbar. Bulk Reopen and Assign exist;
    // Bulk Close is deliberately absent until it has per-cycle compatibility
    // preview and settled closure outcomes.
    await page
      .getByRole('checkbox', { name: /^select item from/i })
      .first()
      .check()
    await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible()
    for (const forbidden of ['Close', 'Close selected', 'Mark as closed', 'Bulk close']) {
      await expect(
        page.getByRole('button', { name: forbidden, exact: true }),
      ).toHaveCount(0)
    }
    await expect(page.getByRole('menuitem', { name: /close/i })).toHaveCount(0)
  })
})
