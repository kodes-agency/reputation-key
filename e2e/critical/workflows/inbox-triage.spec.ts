// BQC-6.5 item 5 / IBX-01-T9 — inbox triage: status, assignment, note,
// escalation/resolve with persistence.
//
// This spec was stale against the shipped Handling Cycle contract in three
// ways, and every one of them was a product fact rather than a selector drift:
//
//   1. There is no `Close` button. Closing is source-specific — a Google review
//      closes when its current reply is observed on Google, private feedback
//      closes on an explicit manager outcome — so `updateInboxStatus` REFUSES
//      `closed`. The spec now proves the refusal and closes through source
//      authority instead.
//   2. Reopening requires a neutral reason. It runs through
//      `InboxReopenDialog`, not a bare `Reopen` button.
//   3. Every human command is optimistically fenced, so `assignInboxItemFn`
//      needs the item's current `expectedCommandRevision`.
//
// It also seeds the Handling Cycle head. Serving reads resolve status from the
// head, so an `inbox_items` row without one is invisible to the product.

import { test, expect } from '../../helpers/error-detection'
import { signIn } from '../../helpers/auth'
import { dismissToasts } from '../../helpers/interaction'
import { requireE2eSeedState } from '../../helpers/seed-state'
import { e2eRunId } from '../../helpers/fixture-db'
import { cleanupE2eData } from '../../helpers/fixture-cleanup'
import { seedReview, seedMemberUserWithGrant } from '../../helpers/fixture-seeds'
import {
  seedReviewInboxItemWithCycle,
  closeInboxItemBySourceAuthority,
  getInboxHandlingCycles,
  getInboxHandlingCycleHead,
} from '../../helpers/fixture-inbox-seeds'
import {
  getInboxItemById,
  getInboxNotes,
  getInboxPriorityHistory,
} from '../../helpers/fixture-reads'
import { callServerFn, callServerFnExpectError } from '../../helpers/server-fn'
import { waitFor } from '../../helpers/wait-for'

const PREFIX = 'e2e-tri-'
const seed = requireE2eSeedState()

async function seedFocusRows() {
  const { organizationId, propertyId } = seed
  for (const name of ['North', 'South', 'West']) {
    const { reviewId } = await seedReview({
      organizationId,
      propertyId,
      externalId: `${PREFIX}focus-${name}-${e2eRunId}`,
      rating: 4,
      text: 'Service feedback',
      reviewerName: `${name} desk`,
    })
    await seedReviewInboxItemWithCycle({ organizationId, propertyId, reviewId })
  }
}

test.describe('Critical workflow: inbox triage persists', () => {
  test.beforeEach(async () => {
    await cleanupE2eData({ organizationId: seed.organizationId, prefix: PREFIX })
  })

  for (const width of [390, 820, 1440]) {
    test(`Closing a review restores its row at ${width}px`, async ({ page }) => {
      await seedFocusRows()
      await signIn(page)
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/inbox')
      const rows = page.getByRole('button', { name: /Open review from/ })
      const second = rows.nth(1)
      await expect(rows.nth(2)).toBeVisible()
      await second.focus()
      await page.keyboard.press('Enter')
      if (width < 1000) {
        const back = page.getByRole('button', { name: 'Back to list' })
        await expect(back).toBeVisible()
        // Opening draws no label over the arrow.
        await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0)
        if (width === 390) await back.click()
        else {
          await page.getByRole('tab', { name: 'Internal note' }).click()
          const field = page.getByRole('textbox', { name: 'Add a note' })
          await field.click()
          await expect(field).toBeFocused()
          await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0)
          await page.keyboard.press('Escape')
        }
        await expect(back).toHaveCount(0)
      } else {
        const close = page.getByRole('button', { name: 'Close detail' })
        await close.click()
        await expect(close).toHaveCount(0)
      }
      await expect(second).toBeFocused({ timeout: 3000 })
      if (width === 1440) {
        await page.keyboard.press('j')
        await expect(rows.nth(2)).toHaveAttribute('aria-current', 'true')
        await expect(rows.nth(2)).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(rows.nth(2)).toHaveAttribute('aria-current', 'true')
      }
    })
  }

  test('Tab past another row leaves list navigation on the open review', async ({
    page,
  }) => {
    await seedFocusRows()
    await signIn(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/inbox')
    const rows = page.getByRole('button', { name: /Open review from/ })
    const close = page.getByRole('button', { name: 'Close detail' })
    const first = rows.nth(0)
    const second = rows.nth(1)
    const third = rows.nth(2)
    await second.click()
    await expect(second).toHaveAttribute('aria-current', 'true')
    await third.focus()
    await page.keyboard.press('Tab')
    await close.focus()
    await page.keyboard.press('k')
    await expect(first).toHaveAttribute('aria-current', 'true')
    await third.focus()
    await page.keyboard.press('Tab')
    await close.focus()
    await page.keyboard.press('j')
    await expect(second).toHaveAttribute('aria-current', 'true')
    // History should move the focused row along with the open review.
    await second.focus()
    await page.keyboard.press('j')
    await expect(third).toHaveAttribute('aria-current', 'true')
    await expect(third).toBeFocused()
    await page.goBack()
    await expect(second).toHaveAttribute('aria-current', 'true')
    await expect(second).toBeFocused()
    await page.keyboard.press('j')
    await expect(third).toHaveAttribute('aria-current', 'true')
  })

  test('Back from a focused note restores list navigation', async ({ page }) => {
    const { organizationId, propertyId } = seed
    const { reviewId } = await seedReview({
      organizationId,
      propertyId,
      externalId: `${PREFIX}back-${e2eRunId}`,
      rating: 4,
      text: 'Friendly reception.',
      reviewerName: 'Reception Guest',
    })
    await seedReviewInboxItemWithCycle({ organizationId, propertyId, reviewId })
    await signIn(page)
    await page.goto('/inbox')
    const row = page.getByRole('button', { name: /Open review from Reception Guest/ })
    await row.click()
    await page.getByRole('tab', { name: 'Internal note' }).click()
    const field = page.getByRole('textbox', { name: 'Add a note' })
    await field.fill('Call reception')
    // A real history event can commit the route between browser listeners.
    await page.goBack()
    await expect(field).toHaveCount(0)
    await expect(row).toBeFocused()
    // Works even if this is the only item on a freshly seeded property.
    await page.keyboard.press('?')
    await expect(page.getByRole('heading', { name: 'Keyboard shortcuts' })).toBeVisible()
  })

  test('status, assignment, note, escalation/resolve all persist', async ({ page }) => {
    const { reviewId } = await seedReview({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      externalId: `${PREFIX}review-${e2eRunId}`,
      rating: 4,
      text: 'Triage review body — customer had a good stay overall.',
      reviewerName: 'Triage Reviewer',
    })
    const { inboxItemId } = await seedReviewInboxItemWithCycle({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      reviewId,
    })
    // Assignment target: a manager with a grant to the property (uuid id —
    // assignInboxItemFn validates assignedToUserId as uuid).
    //
    // role 'admin': the assignee is a grant-only PropertyManager — a
    // PropertyAccessGrant and NO Staff Participation or login link. That is what
    // every real PropertyManager looks like, and it is the D3 regression: the
    // ASSIGNEE is authorized as its own principal, and this used to be refused
    // ('owner' was seeded instead) because a PropertyManager also needed a Staff
    // row nothing in the product creates. A grant alone is enough now (ADR 0052,
    // amended 2026-09-30). The default Member role would still be refused, since
    // Member is not a beta-interactive role.
    const assignee = await seedMemberUserWithGrant({
      organizationId: seed.organizationId,
      propertyId: seed.propertyId,
      email: `${PREFIX}assignee-${e2eRunId}@example.com`,
      name: 'E2E Triage Assignee',
      role: 'admin',
    })

    await signIn(page)
    await page.goto(`/inbox?itemId=${inboxItemId}`)
    // Detail panel open with the review content.
    await expect(page.getByText('Triage Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })

    // 1. Managers cannot close Google review work — no control exists, and the
    // generic status endpoint refuses the transition outright.
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
    const open = await getInboxItemById(inboxItemId)
    const refusal = await callServerFnExpectError(page, {
      file: 'src/contexts/reputation/server/inbox-status.ts',
      exportName: 'updateInboxStatusFn',
      data: {
        inboxItemId,
        status: 'closed',
        expectedCommandRevision: Number(open?.command_revision),
      },
    })
    expect(refusal.message ?? '').toContain('observed on Google')
    expect((await getInboxHandlingCycleHead(inboxItemId))?.status).toBe('open')

    // 2. Source-authoritative close: the current reply is live on Google.
    await closeInboxItemBySourceAuthority({
      organizationId: seed.organizationId,
      inboxItemId,
      closeReason: 'external_reply_observed',
    })

    // 3. Reopen from the Replied folder (a closed Review's) — through the reason dialog, durable.
    await page.goto(`/inbox?queue=replied&itemId=${inboxItemId}`)
    await expect(page.getByText('Triage Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })
    // The work-status control moved out of the header and into the case strip:
    // it is a chip BUTTON (a dropdown trigger, `aria-label="Work status"`) that
    // exists only while the item is closed, and its menu offers `Reopen`. Radix
    // menu items are role `menuitem`, so this no longer matches `option` — and
    // `Reopen` here cannot collide with the dialog's confirm button below,
    // which is role `button`.
    await page.getByRole('button', { name: 'Work status' }).click()
    await page.getByRole('menuitem', { name: 'Reopen' }).click()
    await expect(page.getByRole('dialog').getByText('Open this again?')).toBeVisible()
    await page.getByRole('combobox', { name: 'Reason for reopening' }).click()
    await page.getByRole('option', { name: 'Customer follow-up is still needed' }).click()
    await page.getByRole('button', { name: 'Reopen', exact: true }).click()
    await waitFor(
      async () => {
        const head = await getInboxHandlingCycleHead(inboxItemId)
        return head?.status === 'open' ? head : null
      },
      { timeoutMs: 10_000, description: 'inbox item reopened as a new cycle' },
    )
    const cycles = await getInboxHandlingCycles(inboxItemId)
    expect(cycles).toHaveLength(2)
    expect(cycles[1]).toMatchObject({
      cycle_number: 2,
      opened_reason: 'manual_reopen',
      manual_reopen_reason: 'guest_follow_up_still_needed',
      supersedes_cycle_number: 1,
    })

    // 4. Assign to the staff assignee (no UI control exists — the server fn is
    // the product surface). Every human command is revision-fenced, so the
    // current revision is read immediately before the call.
    const beforeAssign = await getInboxItemById(inboxItemId)
    await callServerFn(page, {
      file: 'src/contexts/reputation/server/inbox-item-actions.ts',
      exportName: 'assignInboxItemFn',
      data: {
        inboxItemId,
        assignedToUserId: assignee.userId,
        expectedCommandRevision: Number(beforeAssign?.command_revision),
      },
    })
    await waitFor(
      async () => {
        const item = await getInboxItemById(inboxItemId)
        return item?.assigned_to === assignee.userId ? item : null
      },
      { timeoutMs: 10_000, description: 'inbox item assigned' },
    )

    // The out-of-band assignment advanced the fence; reload so the UI's own
    // commands below carry the current revision rather than a stale one.
    await page.goto(`/inbox?itemId=${inboxItemId}`)
    await expect(page.getByText('Triage Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })

    // 5. Add a note (UI) — durable.
    //
    // The note form now lives in the pinned composer (region 4), behind its
    // Reply / Note mode segment. That segment is still a real Radix tab set —
    // `composer-mode-row.tsx` kept the `tab` role and the `Internal note`
    // name deliberately, because the ARIA pattern fits and because these three
    // selectors are pinned by row 17 of the rebuild contract. Only the LOOK
    // changed (a pill segment instead of an underlined strip).
    //
    // Public reply is the default mode, and both panels are force-mounted, so
    // the note field IS in the document — `hidden`, hence not visible and out
    // of the accessibility tree. The click below is therefore load-bearing for
    // a different reason than it used to be: `fill()` waits for visibility, so
    // reaching for the placeholder first would time out on a hidden node
    // rather than fail fast on a missing one.
    await page.getByRole('tab', { name: 'Internal note' }).click()
    await page.getByPlaceholder('Add a note…').fill('Triage note: called the guest back.')
    await page.getByRole('button', { name: 'Add Note' }).click()
    await waitFor(
      async () => {
        const notes = await getInboxNotes(inboxItemId)
        return notes.length === 1 ? notes : null
      },
      { timeoutMs: 10_000, description: 'inbox note persisted' },
    )

    // 6. Escalate (UI) — durable and orthogonal to the Handling Cycle.
    await page.getByRole('button', { name: 'Escalate', exact: true }).click()
    await waitFor(
      async () => {
        const item = await getInboxItemById(inboxItemId)
        return item?.is_escalated === true ? item : null
      },
      { timeoutMs: 10_000, description: 'inbox item escalated' },
    )

    // 7. Resolve the escalation (UI) — durable.
    // Steps 5 and 6 each raised a toast, and the stack now covers this button.
    await dismissToasts(page)
    await page.getByRole('button', { name: 'Resolve', exact: true }).click()
    await waitFor(
      async () => {
        const item = await getInboxItemById(inboxItemId)
        return item?.is_escalated === false && item?.escalation_resolved_at ? item : null
      },
      { timeoutMs: 10_000, description: 'escalation resolved' },
    )

    // Persistence proof: full reload — every state renders from stored data.
    await page.reload()
    await expect(page.getByText('Triage Reviewer').first()).toBeVisible({
      timeout: 15_000,
    })
    // Open work shows the Open badge, never a manager close control.
    await expect(
      page
        .getByRole('region', { name: 'Case status' })
        .getByText('Open', { exact: true }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
    // escalation resolved → the Escalate action is offered again
    await expect(
      page.getByRole('button', { name: 'Escalate', exact: true }),
    ).toBeVisible()
    // the note survived. Two things are being read here: the note itself is now
    // a message in the thread (it renders without opening anything), and the
    // mode segment still works after a reload — the composer's mode is session
    // state, so a reload returns it to the default Public reply.
    await page.getByRole('tab', { name: 'Internal note' }).click()
    await expect(page.getByText('Triage note: called the guest back.')).toBeVisible()

    // Final durable state.
    const item = await getInboxItemById(inboxItemId)
    expect(item?.assigned_to).toBe(assignee.userId)
    expect(item?.is_escalated).toBe(false)
    expect(item?.escalation_resolved_at).toBeTruthy()
    expect((await getInboxHandlingCycleHead(inboxItemId))?.status).toBe('open')
    const notes = await getInboxNotes(inboxItemId)
    expect(notes).toHaveLength(1)
    expect(notes[0].text).toBe('Triage note: called the guest back.')

    // 8. Manager priority (ADR 0071): set Urgent from the toolbar's Priority
    // menu — durable, one history row, and it alone moves the Priority filter.
    // The trigger reads the level or the review signals' suggestion, so it is
    // matched by its prefix.
    await dismissToasts(page)
    await page.getByRole('button', { name: /^Priority: / }).click()
    await page.getByRole('menuitemradio', { name: /^Urgent/ }).click()
    const urgent = await waitFor(
      async () => {
        const row = await getInboxItemById(inboxItemId)
        return row?.manager_priority === 'urgent' ? row : null
      },
      { timeoutMs: 10_000, description: 'manager priority set to Urgent' },
    )
    expect(urgent.manager_priority_set_by).toBeTruthy()
    expect(urgent.manager_priority_set_at).toBeTruthy()
    // Priority is independent: status, assignment and escalation are untouched.
    expect(urgent.assigned_to).toBe(assignee.userId)
    expect(urgent.is_escalated).toBe(false)
    expect((await getInboxHandlingCycleHead(inboxItemId))?.status).toBe('open')
    expect(await getInboxPriorityHistory(inboxItemId)).toEqual([
      expect.objectContaining({ priority: 'urgent', previous_priority: null }),
    ])
    await expect(page.getByRole('button', { name: 'Priority: Urgent' })).toBeVisible()

    // The Priority filter matches the level a person set.
    await page.goto('/inbox?queue=open&attention=urgent')
    await expect(
      page.getByRole('button', { name: /^Open review from Triage Reviewer\b.*Urgent/ }),
    ).toBeVisible({ timeout: 15_000 })

    // And the way back clears it, recording what it cleared.
    await page.goto(`/inbox?itemId=${inboxItemId}`)
    await page.getByRole('button', { name: 'Priority: Urgent' }).click()
    await page
      .getByRole('menuitem', { name: /^(Back to suggestion|Remove priority)/ })
      .click()
    await waitFor(
      async () => {
        const row = await getInboxItemById(inboxItemId)
        return row?.manager_priority === null ? row : null
      },
      { timeoutMs: 10_000, description: 'manager priority cleared' },
    )
    expect(await getInboxPriorityHistory(inboxItemId)).toEqual([
      expect.objectContaining({ priority: 'urgent', previous_priority: null }),
      expect.objectContaining({ priority: null, previous_priority: 'urgent' }),
    ])
  })
})
